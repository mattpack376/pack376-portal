import "server-only";
import { prisma } from "@/lib/prisma";
import { getAppBaseUrl, getPublicBaseUrl } from "@/lib/appUrl";
import { ALERT_LINKS, type AlertFields } from "@/lib/alertRules";
import { createPushSender, readVapidKeys, type PushOutcome, type PushTarget } from "@/lib/webPush";
import { createApnsSender, readApnsKeys } from "@/lib/apns";
import { createFcmSender, readFcmKeys } from "@/lib/fcm";

const AT_ONCE = 20;
/** Stops starting new sends here, inside the page's 60-second limit, so the outcome still gets saved. */
const BATCH_DEADLINE_MS = 45_000;

/**
 * What the device receives. Apple shows this shape by itself (Declarative Web
 * Push, where web_push is always 8030); public/sw.js reads the same fields
 * everywhere else.
 *
 * `portal` is a device signed up on the portal's own address, which can only
 * open pages there: its alerts open the portal's list, with the real link in it.
 */
export function webPayload(fields: AlertFields, messageId: string, portal = false): Buffer {
  return Buffer.from(
    JSON.stringify({
      web_push: 8030,
      notification: {
        title: fields.title,
        body: fields.body,
        lang: "en-US",
        tag: messageId,
        navigate: portal
          ? `${getAppBaseUrl()}${fields.link === "portal" ? "/portal" : "/portal/alerts"}`
          : `${getPublicBaseUrl()}${ALERT_LINKS[fields.link].path}`,
      },
    }),
  );
}

/** The same alert for the iPhone app. `link` is the ALERT_LINKS key; the app knows which screen each one is. */
export function iosPayload(fields: AlertFields, messageId: string): Buffer {
  return Buffer.from(
    JSON.stringify({
      aps: { alert: { title: fields.title, body: fields.body }, sound: "default", "thread-id": "pack-alerts" },
      link: fields.link,
      id: messageId,
    }),
  );
}

/** And for the Android app, which makes the notification from it. Google takes only text values. */
export function androidData(fields: AlertFields, messageId: string): Record<string, string> {
  return { id: messageId, title: fields.title, body: fields.body, link: fields.link };
}

export type DeliveryCounts = { delivered: number; gone: number; failed: number };

/** Sends one alert to every device, a few at a time, and forgets the devices that are gone. */
export async function deliverAlert(
  targets: readonly PushTarget[],
  fields: AlertFields,
  messageId: string,
  deadlineMs = BATCH_DEADLINE_MS,
): Promise<DeliveryCounts> {
  const vapid = readVapidKeys();
  const apnsKeys = readApnsKeys();
  const fcmKeys = readFcmKeys();
  const sendWeb = vapid && createPushSender(vapid);
  const apns = apnsKeys && createApnsSender(apnsKeys);
  const sendAndroid = fcmKeys && createFcmSender(fcmKeys);
  const web = webPayload(fields, messageId);
  const portalWeb = webPayload(fields, messageId, true);
  const ios = iosPayload(fields, messageId);
  const android = androidData(fields, messageId);
  const deadline = AbortSignal.timeout(deadlineMs);
  const byOutcome: Record<PushOutcome, PushTarget[]> = { delivered: [], gone: [], failed: [] };
  let next = 0;

  /** A kind whose key isn't set counts as failed: its devices stay for when it is. */
  async function send(target: PushTarget): Promise<PushOutcome> {
    if (target.kind === "IOS") return apns ? apns.send(target, ios, messageId, deadline) : "failed";
    if (target.kind === "ANDROID") return sendAndroid ? sendAndroid(target, android, deadline) : "failed";
    return sendWeb ? sendWeb(target, target.portal ? portalWeb : web, deadline) : "failed";
  }

  async function worker() {
    while (next < targets.length) {
      const target = targets[next++];
      byOutcome[deadline.aborted ? "failed" : await send(target)].push(target);
    }
  }
  try {
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, targets.length) }, worker));
  } finally {
    apns?.close();
  }

  // Best effort: a device left behind is simply found gone again next time, and
  // the rest is only for the Admin's device list.
  const { delivered, gone, failed } = byOutcome;
  const these = (devices: PushTarget[]) => ({ id: { in: devices.map((t) => t.id) } });
  const now = new Date();
  await prisma
    .$transaction([
      prisma.pushDevice.deleteMany({ where: these(gone) }),
      prisma.pushDevice.updateMany({ where: these(delivered), data: { lastDeliveredAt: now } }),
      prisma.pushDevice.updateMany({ where: these(failed), data: { lastFailedAt: now } }),
    ])
    .catch(() => console.error("[alerts] couldn't save which devices were reached"));
  return { delivered: delivered.length, gone: gone.length, failed: failed.length };
}
