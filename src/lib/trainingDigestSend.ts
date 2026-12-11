import "server-only";
import { createHash } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { formatDateOnly, todayDateOnlyString } from "@/lib/dateOnly";
import { getTrainingTracker } from "@/lib/trainingData";
import { EXPIRING_SOON_DAYS, TRAINING_ITEM_LABELS, trainingDigest } from "@/lib/trainingRules";
import {
  isDeliverableAddress,
  isEmailConfigured,
  sendTrainingDigestEmail,
  trainingDigestEmail,
} from "@/lib/email";

export type TrainingDigestOutcome =
  | { status: "nothing-to-report" }
  | { status: "email-not-configured" }
  | { status: "no-recipients" }
  | { status: "sent"; sent: number; failed: number };

/** The digest email for this week's items (shared by the Monday run and the test send). */
function digestContent(items: ReturnType<typeof trainingDigest>["items"], notSet: ReturnType<typeof trainingDigest>["notSet"]) {
  return trainingDigestEmail({
    lines: items.map((item) => ({
      what: TRAINING_ITEM_LABELS[item.kind],
      name: item.name,
      detail: item.detail,
      when: formatDateOnly(item.expiresOn),
      expired: item.state === "expired",
      group: item.kind === "scoutRegistration" ? ("scout" as const) : ("leader" as const),
    })),
    notSet,
    soonDays: EXPIRING_SOON_DAYS,
  });
}

/**
 * The weekly Training & Registration email (cron: Mondays, vercel.json): one
 * email to each active Admin with an address, listing what has expired or
 * expires within EXPIRING_SOON_DAYS. Nothing is sent in a week with nothing
 * to report. Each send's idempotency key is the day plus the address, so a
 * retried run the same day doesn't send twice.
 */
export async function runTrainingDigest(now: Date = new Date()): Promise<TrainingDigestOutcome> {
  const today = todayDateOnlyString(now);
  const { items, notSet } = trainingDigest(await getTrainingTracker(today));
  if (items.length === 0) return { status: "nothing-to-report" };
  if (!isEmailConfigured()) return { status: "email-not-configured" };

  const admins = await prisma.user.findMany({
    where: { role: "ADMIN", active: true, email: { not: null } },
    select: { email: true },
  });
  const recipients = [
    ...new Set(admins.map((a) => a.email!.trim().toLowerCase()).filter((e) => isDeliverableAddress(e))),
  ];
  if (recipients.length === 0) return { status: "no-recipients" };

  const content = digestContent(items, notSet);

  let sent = 0;
  let failed = 0;
  for (const to of recipients) {
    const key = createHash("sha256").update(`training-digest:${today}:${to}`).digest("hex");
    const result = await sendTrainingDigestEmail(to, content, key);
    if (result.sent) sent += 1;
    else failed += 1;
  }
  return { status: "sent", sent, failed };
}

export type TrainingDigestTestOutcome =
  | { status: "email-not-configured" }
  | { status: "sent"; itemCount: number }
  | { status: "failed" };

/**
 * One copy of this week's digest, as it stands now, to a single address (the
 * master admin's own, from the tracker page's test button). Unlike the
 * Monday run it goes out even with nothing to report, so the layout can be
 * checked; the subject says it's a test. `requestKey` is one press of the
 * button, so a double tap doesn't send twice.
 */
export async function sendTrainingDigestTest(
  to: string,
  requestKey: string,
  now: Date = new Date(),
): Promise<TrainingDigestTestOutcome> {
  if (!isEmailConfigured()) return { status: "email-not-configured" };
  const today = todayDateOnlyString(now);
  const { items, notSet } = trainingDigest(await getTrainingTracker(today));
  const content = digestContent(items, notSet);
  const key = createHash("sha256").update(`training-digest-test:${to}:${requestKey}`).digest("hex");
  const result = await sendTrainingDigestEmail(to, { ...content, subject: `[Test] ${content.subject}` }, key);
  return result.sent ? { status: "sent", itemCount: items.length } : { status: "failed" };
}
