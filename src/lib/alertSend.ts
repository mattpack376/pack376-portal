import "server-only";
import { prisma } from "@/lib/prisma";
import { getPublicBaseUrl } from "@/lib/appUrl";
import { ALERT_LINKS, type AlertFields } from "@/lib/alertRules";
import { createPushSender, type PushOutcome, type PushTarget, type VapidKeys } from "@/lib/webPush";

const AT_ONCE = 20;
/** Stops starting new sends here, inside the page's 60-second limit, so the outcome still gets saved. */
const BATCH_DEADLINE_MS = 45_000;

/**
 * What the device receives. Apple shows this shape by itself (Declarative Web
 * Push, where web_push is always 8030); public/sw.js reads the same fields
 * everywhere else.
 */
export function alertPayload(fields: AlertFields, messageId: string): Buffer {
  return Buffer.from(
    JSON.stringify({
      web_push: 8030,
      notification: {
        title: fields.title,
        body: fields.body,
        lang: "en-US",
        tag: messageId,
        navigate: `${getPublicBaseUrl()}${ALERT_LINKS[fields.link].path}`,
      },
    }),
  );
}

export type DeliveryCounts = { delivered: number; gone: number; failed: number };

/** Sends one alert to every device, a few at a time, and forgets the devices that are gone. */
export async function deliverAlert(
  targets: readonly PushTarget[],
  payload: Buffer,
  keys: VapidKeys,
  deadlineMs = BATCH_DEADLINE_MS,
): Promise<DeliveryCounts> {
  const send = createPushSender(keys);
  const deadline = AbortSignal.timeout(deadlineMs);
  const outcomes: PushOutcome[] = [];
  const gone: PushTarget[] = [];
  let next = 0;

  async function worker() {
    while (next < targets.length) {
      const target = targets[next++];
      const outcome = deadline.aborted ? "failed" : await send(target, payload, deadline);
      outcomes.push(outcome);
      if (outcome === "gone") gone.push(target);
    }
  }
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, targets.length) }, worker));

  if (gone.length > 0) {
    // Best effort: a device left behind is simply found gone again next time.
    await prisma.pushDevice
      .deleteMany({ where: { id: { in: gone.map((t) => t.id) } } })
      .catch(() => console.error("[alerts] couldn't remove devices that are gone"));
  }
  const count = (wanted: PushOutcome) => outcomes.filter((o) => o === wanted).length;
  return { delivered: count("delivered"), gone: count("gone"), failed: count("failed") };
}
