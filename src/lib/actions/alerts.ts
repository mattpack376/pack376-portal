"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/auth";
import { assertAdmin } from "@/lib/authorize";
import { recordAudit, recordAuditInTransaction } from "@/lib/audit";
import { isRequestKey } from "@/lib/requestKey";
import { isPushConfigured } from "@/lib/webPush";
import { isApnsConfigured } from "@/lib/apns";
import { ALERT_LINKS, deviceWord, readAlertFields } from "@/lib/alertRules";
import { currentAlertDens, devicesFor, type AlertAudience } from "@/lib/alertDevices";
import { deliverAlert } from "@/lib/alertSend";

const ALERTS_PATH = "/portal/admin/alerts";

export type SendAlertState = {
  error?: string;
  /** What happened, in words, after a send. */
  sent?: string;
  /** Set when no answer came back at all (see orUnreachable): the outcome isn't known. */
  unreachable?: boolean;
  /** The press this answers. */
  requestKey?: string;
};

type Destination = { audience: AlertAudience; name: string };

async function readDestination(raw: unknown, userId: string): Promise<Destination | { error: string }> {
  if (raw === "all") return { audience: { kind: "ALL" }, name: "Everyone" };
  if (raw === "leaders") return { audience: { kind: "LEADERS" }, name: "Leaders" };
  if (raw === "test") return { audience: { kind: "TEST", userId }, name: "Test" };
  const denId = typeof raw === "string" && raw.startsWith("den:") ? raw.slice(4) : null;
  const den = denId ? (await currentAlertDens()).find((d) => d.id === denId) : undefined;
  if (!den) return { error: "Choose who gets this alert." };
  return { audience: { kind: "DEN", denId: den.id }, name: den.name };
}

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
  if (!isPushConfigured() && !isApnsConfigured()) return { error: "Alerts aren't switched on yet.", requestKey };

  const fields = readAlertFields({ title: formData.get("title"), body: formData.get("body"), link: formData.get("link") });
  if ("error" in fields) return { error: fields.error, requestKey };
  const destination = await readDestination(formData.get("audience"), session.userId);
  if ("error" in destination) return { error: destination.error, requestKey };

  const already = await alreadySent(requestKey);
  if (already) return already;

  const { audience, name } = destination;
  const targets = await devicesFor(audience);
  if (targets.length === 0) {
    return {
      error:
        audience.kind === "TEST"
          ? "No device of yours has leader alerts on, so there was nowhere to send the test."
          : `No devices to send to: nobody has turned on alerts for ${name === "Everyone" ? "the pack" : name} yet.`,
      requestKey,
    };
  }

  let messageId: string;
  try {
    messageId = await prisma.$transaction(async (tx) => {
      const message = await tx.pushMessage.create({
        data: {
          requestKey,
          ...fields,
          audience: audience.kind,
          denId: audience.kind === "DEN" ? audience.denId : null,
          audienceName: name,
          deviceCount: targets.length,
          sentByUserId: session.userId,
          sentByName: session.displayName,
        },
      });
      await recordAuditInTransaction(tx, session, {
        action: audience.kind === "TEST" ? "alert.test" : "alert.send",
        summary:
          audience.kind === "TEST"
            ? `Sent the test alert “${fields.title}” to themselves (${deviceWord(targets.length)})`
            : `Sent the alert “${fields.title}” to ${name} (${deviceWord(targets.length)})`,
        entityType: "PushMessage",
        entityId: message.id,
        denId: audience.kind === "DEN" ? audience.denId : null,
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

/** Takes an alert off this list and the app's home page. It can't be pulled back from phones that have it. */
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
}
