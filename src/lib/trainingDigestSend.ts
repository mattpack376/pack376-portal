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

  const content = trainingDigestEmail({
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
