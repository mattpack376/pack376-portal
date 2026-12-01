"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/auth";
import { assertAdmin } from "@/lib/authorize";
import { recordAudit, recordAuditInTransaction } from "@/lib/audit";
import { isRequestKey } from "@/lib/requestKey";
import { isPushConfigured } from "@/lib/webPush";
import { isApnsConfigured } from "@/lib/apns";
import { isFcmConfigured } from "@/lib/fcm";
import { ALERT_LINKS, alertDeviceName, alertDeviceSource, deviceWord, isPushEndpoint, readAlertFields } from "@/lib/alertRules";
import { alertDevices, endpointHash } from "@/lib/alertDevices";
import { deliverAlert } from "@/lib/alertSend";

const ALERTS_PATH = "/portal/admin/alerts";
const DEVICES_PATH = "/portal/admin/alerts/devices";
/** The app's feed, cached for 5 minutes; without this it would keep showing an alert that was removed. */
const APP_FEED_PATH = "/api/app/home";

export type SendAlertState = {
  error?: string;
  /** What happened, in words, after a send. */
  sent?: string;
  /** Set when no answer came back at all (see orUnreachable): the outcome isn't known. */
  unreachable?: boolean;
  /** The press this answers. */
  requestKey?: string;
};

/**
 * Sends an alert now. The message row and its audit entry are saved first,
 * together, under the press's unique key; only the press that saved them goes
 * on to send. So a double tap, a retry or a resent form can't send it twice.
 */
export async function sendAlertAction(_previous: SendAlertState, formData: FormData): Promise<SendAlertState> {
  const session = await getSession();
  if (!session) throw new Error("Not authorized.");
  assertAdmin(session);

  const requestKey = formData.get("requestKey");
  if (!isRequestKey(requestKey)) return { error: "This page is out of date. Reload it and try again." };
  if (!isPushConfigured() && !isApnsConfigured() && !isFcmConfigured()) return { error: "Alerts aren't switched on yet.", requestKey };

  const fields = readAlertFields({ title: formData.get("title"), body: formData.get("body"), link: formData.get("link") });
  if ("error" in fields) return { error: fields.error, requestKey };
  // A page opened before alerts only ever went to everyone might be asking for a test or for leaders.
  const asked = formData.get("audience");
  if (asked !== null && asked !== "all") return { error: "This page is out of date. Reload it and try again.", requestKey };

  const already = await alreadySent(requestKey);
  if (already) return already;

  const targets = await alertDevices();
  if (targets.length === 0) return { error: "No devices to send to: nobody has turned on alerts yet.", requestKey };

  let messageId: string;
  try {
    messageId = await prisma.$transaction(async (tx) => {
      const message = await tx.pushMessage.create({
        data: {
          requestKey,
          ...fields,
          audience: "ALL",
          audienceName: "Everyone",
          deviceCount: targets.length,
          sentByUserId: session.userId,
          sentByName: session.displayName,
        },
      });
      await recordAuditInTransaction(tx, session, {
        action: "alert.send",
        summary: `Sent the alert “${fields.title}” to Everyone (${deviceWord(targets.length)})`,
        entityType: "PushMessage",
        entityId: message.id,
        details: [
          { label: "Title", from: "—", to: fields.title },
          { label: "Message", from: "—", to: fields.body },
          { label: "Opens", from: "—", to: ALERT_LINKS[fields.link].label },
        ],
      });
      return message.id;
    });
  } catch (error) {
    // Another press with this key got there first.
    const raced = (error as { code?: unknown })?.code === "P2002" ? await alreadySent(requestKey) : null;
    if (raced) return raced;
    throw error;
  }

  const counts = await deliverAlert(targets, fields, messageId);
  try {
    await prisma.pushMessage.update({
      where: { id: messageId },
      data: { deliveredCount: counts.delivered, goneCount: counts.gone, failedCount: counts.failed, finishedAt: new Date() },
    });
  } catch (error) {
    // It went out; only the tally is missing (the page shows it as unfinished).
    console.error(`[alerts] sent, but couldn't save the result: ${error instanceof Error ? error.name : "error"}`);
  }
  revalidatePath(ALERTS_PATH);
  revalidatePath(APP_FEED_PATH);

  const problems = [
    counts.gone > 0 ? `${deviceWord(counts.gone)} had turned alerts off and ${counts.gone === 1 ? "was" : "were"} removed` : "",
    counts.failed > 0 ? `${deviceWord(counts.failed)} couldn't be reached` : "",
  ].filter(Boolean);
  return {
    sent: `Sent to ${deviceWord(counts.delivered)}.${problems.length ? ` ${problems.join("; ")}.` : ""}`,
    requestKey,
  };
}

async function alreadySent(requestKey: string): Promise<SendAlertState | null> {
  const message = await prisma.pushMessage.findUnique({ where: { requestKey } });
  if (!message) return null;
  return {
    sent: message.finishedAt
      ? `Already sent to ${deviceWord(message.deliveredCount)}. It was not sent again.`
      : "Already being sent. It was not sent again.",
    requestKey,
  };
}

/**
 * Takes an alert off this list, the site's app page and the apps. The apps also clear its
 * notification the next time they're opened; one in a browser or on a lock screen can't be pulled back.
 */
export async function deleteAlertAction(formData: FormData) {
  const session = await getSession();
  if (!session) throw new Error("Not authorized.");
  assertAdmin(session);

  const id = String(formData.get("id") || "");
  if (!id) throw new Error("Missing alert id.");
  const message = await prisma.pushMessage.findUnique({ where: { id } });
  if (!message) return;
  await prisma.pushMessage.deleteMany({ where: { id } });

  await recordAudit(session, {
    action: "alert.delete",
    summary: `Removed the alert “${message.title}” (sent to ${message.audienceName}) from the list`,
    entityType: "PushMessage",
    entityId: id,
    denId: message.denId,
    details: [
      { label: "Title", from: message.title, to: "—" },
      { label: "Message", from: message.body, to: "—" },
    ],
  });
  revalidatePath(ALERTS_PATH);
  revalidatePath(APP_FEED_PATH);
}

/** An Admin takes one device off the list. Its address never reaches the page or the log. */
export async function removeAlertDeviceAction(formData: FormData) {
  const session = await getSession();
  if (!session) throw new Error("Not authorized.");
  assertAdmin(session);

  const id = String(formData.get("id") || "");
  if (!id) throw new Error("Missing device id.");
  await prisma.$transaction(async (tx) => {
    const device = await tx.pushDevice.findUnique({ where: { id } });
    if (!device) return;
    // Only the press that actually removed it goes on to write the entry.
    const { count } = await tx.pushDevice.deleteMany({ where: { id } });
    if (count === 0) return;
    if (device.kind !== "WEB") {
      const hash = endpointHash(device.endpoint);
      await tx.removedAppDevice.upsert({
        where: { endpointHash: hash },
        create: { endpointHash: hash, kind: device.kind, signedUpAt: device.createdAt },
        update: {},
      });
    }
    const name = alertDeviceName(device);
    const source = alertDeviceSource(device);
    await recordAuditInTransaction(tx, session, {
      action: "alert.deviceRemove",
      summary: `Removed a device from Pack Alerts: ${name} (${source})`,
      entityType: "PushDevice",
      entityId: id,
      details: [
        { label: "Device", from: name, to: "—" },
        { label: "Signed up through", from: source, to: "—" },
      ],
    });
  });
  revalidatePath(ALERTS_PATH);
  revalidatePath(DEVICES_PATH);
}

/** Lets an app install an Admin removed sign up again, the next time the app is opened. */
export async function allowAppDeviceAction(formData: FormData) {
  const session = await getSession();
  if (!session) throw new Error("Not authorized.");
  assertAdmin(session);

  const id = String(formData.get("id") || "");
  if (!id) throw new Error("Missing device id.");
  await prisma.$transaction(async (tx) => {
    const device = await tx.removedAppDevice.findUnique({ where: { id } });
    const { count } = await tx.removedAppDevice.deleteMany({ where: { id } });
    if (!device || count === 0) return;
    await recordAuditInTransaction(tx, session, {
      action: "alert.deviceAllow",
      summary: `Allowed a removed ${alertDeviceSource({ kind: device.kind, portal: false })} device back on Pack Alerts`,
      entityType: "RemovedAppDevice",
      entityId: id,
    });
  });
  revalidatePath(DEVICES_PATH);
}

/** Which device on the list is the one in the Admin's hand, from the address only its own browser knows. */
export async function thisAlertDeviceIdAction(endpoint: string): Promise<string | null> {
  const session = await getSession();
  if (!session) throw new Error("Not authorized.");
  assertAdmin(session);
  if (!isPushEndpoint(endpoint)) return null;
  return (await prisma.pushDevice.findUnique({ where: { endpoint }, select: { id: true } }))?.id ?? null;
}
