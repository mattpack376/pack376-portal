import "server-only";
import { createHash } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { todayDateOnlyString } from "@/lib/dateOnly";
import { getFamilyBalances, lastRemindedByFamily } from "@/lib/balanceData";
import { balanceTotals, isSummaryDay, type FamilyBalance } from "@/lib/balanceRules";
import {
  balanceSummaryEmail,
  familyBalanceReminderEmail,
  isDeliverableAddress,
  isEmailConfigured,
  sendBalanceSummaryEmail,
  sendFamilyBalanceReminderEmails,
} from "@/lib/email";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

/** Every active Admin's address, once each. */
async function adminRecipients() {
  const admins = await prisma.user.findMany({
    where: { role: "ADMIN", active: true, email: { not: null } },
    select: { email: true },
  });
  return [...new Set(admins.map((a) => a.email!.trim().toLowerCase()).filter((e) => isDeliverableAddress(e)))];
}

async function summaryContent() {
  const { families } = await getFamilyBalances();
  const lastReminded = await lastRemindedByFamily(families.map((f) => f.key));
  return { families, content: balanceSummaryEmail({ families, totals: balanceTotals(families), lastReminded }) };
}

export type BalanceSummaryOutcome =
  | { status: "not-this-week" }
  | { status: "nothing-to-report" }
  | { status: "email-not-configured" }
  | { status: "no-recipients" }
  | { status: "sent"; sent: number; failed: number };

/**
 * The every-other-Thursday balance summary to Admins (cron: every Thursday in
 * vercel.json; isSummaryDay picks every second one). Nothing is sent when
 * nobody owes. Each send's idempotency key is the day plus the address, so a
 * retried run the same day doesn't send twice. Families are never emailed
 * from here.
 */
export async function runBalanceSummary(now: Date = new Date()): Promise<BalanceSummaryOutcome> {
  const today = todayDateOnlyString(now);
  if (!isSummaryDay(today)) return { status: "not-this-week" };
  const { families, content } = await summaryContent();
  if (families.length === 0) return { status: "nothing-to-report" };
  if (!isEmailConfigured()) return { status: "email-not-configured" };
  const recipients = await adminRecipients();
  if (recipients.length === 0) return { status: "no-recipients" };

  let sent = 0;
  let failed = 0;
  for (const to of recipients) {
    const result = await sendBalanceSummaryEmail(to, content, sha256(`balance-summary:${today}:${to}`));
    if (result.sent) sent += 1;
    else failed += 1;
  }
  return { status: "sent", sent, failed };
}

export type BalanceTestOutcome =
  | { status: "email-not-configured" }
  | { status: "sent"; families: number; sample: boolean }
  | { status: "failed" };

/**
 * The master admin's test: the Admin summary as it stands now, plus one
 * family's reminder (the first family with an address on file) as a sample —
 * both to `to` only, subjects marked [Test]. The summary goes even when
 * nobody owes, so the layout can be checked. `requestKey` is one press.
 */
export async function sendBalanceTest(to: string, requestKey: string): Promise<BalanceTestOutcome> {
  if (!isEmailConfigured()) return { status: "email-not-configured" };
  const { families, content } = await summaryContent();
  const summary = await sendBalanceSummaryEmail(
    to,
    { ...content, subject: `[Test] ${content.subject}` },
    sha256(`balance-summary-test:${to}:${requestKey}`),
  );
  if (!summary.sent) return { status: "failed" };

  const sampleFamily = families.find((f) => f.emails.length > 0) ?? families[0];
  if (!sampleFamily) return { status: "sent", families: 0, sample: false };
  const sample = familyBalanceReminderEmail(sampleFamily);
  const sampleResult = await sendBalanceSummaryEmail(
    to,
    {
      ...sample,
      subject: `[Test — sample for the ${sampleFamily.name} family, sent only to you] ${sample.subject}`,
    },
    sha256(`balance-reminder-test:${to}:${requestKey}`),
  );
  return sampleResult.sent ? { status: "sent", families: families.length, sample: true } : { status: "failed" };
}

export type FamilyReminderResult = {
  family: FamilyBalance;
  /** The addresses it was sent to (every one of the family's). */
  sentTo: string[];
  /** Some address may have gone out: Resend didn't say. */
  unconfirmed: boolean;
  /** Nothing went out this time because the list changed since a press with the same key. */
  listChanged: boolean;
  failed: boolean;
};

export type FamilyRemindersOutcome =
  | { status: "email-not-configured" }
  | { status: "done"; results: FamilyReminderResult[]; skippedToday: number; noEmail: number };

/**
 * Sends the balance reminder to the families asked for ("all", or one family
 * by key), one email per parent address. Recomputed here from the database —
 * nothing about who owes or where it goes comes from the form.
 *
 * Two guards against a second copy:
 *  - a family already sent a reminder today (the pack's date, from the audit
 *    log the caller writes) is skipped;
 *  - the Idempotency-Key is made from today's date and the emails
 *    themselves, so a repeat of the same send the same day — a double tap,
 *    two Admins at once, a retry after no answer — gets Resend's first result
 *    back instead of sending again.
 */
export async function sendFamilyReminders(which: "all" | string, now: Date = new Date()): Promise<FamilyRemindersOutcome> {
  if (!isEmailConfigured()) return { status: "email-not-configured" };
  const today = todayDateOnlyString(now);
  const { families } = await getFamilyBalances();
  const chosen = which === "all" ? families : families.filter((f) => f.key === which);
  const lastReminded = await lastRemindedByFamily(chosen.map((f) => f.key));
  const remindedToday = (f: FamilyBalance) => {
    const at = lastReminded.get(f.key);
    return !!at && todayDateOnlyString(at) === today;
  };
  const withEmail = chosen.filter((f) => f.emails.length > 0);
  const targets = withEmail.filter((f) => !remindedToday(f));
  const skippedToday = withEmail.length - targets.length;
  const noEmail = chosen.length - withEmail.length;
  if (targets.length === 0) return { status: "done", results: [], skippedToday, noEmail };

  const messages = targets.flatMap((family) => family.emails.map((to) => ({ to, family })));
  const fingerprint = sha256(
    JSON.stringify(messages.map((m) => [m.to, familyBalanceReminderEmail(m.family)])),
  ).slice(0, 40);
  const { sent, unconfirmed, listChanged } = await sendFamilyBalanceReminderEmails(messages, {
    requestKey: `${today}/${fingerprint}`,
  });

  const results = targets.map((family) => {
    const indexes = messages.flatMap((m, i) => (m.family === family ? [i] : []));
    const sentTo = indexes.filter((i) => sent[i]).map((i) => messages[i].to);
    return {
      family,
      sentTo,
      unconfirmed: indexes.some((i) => unconfirmed[i]),
      listChanged: indexes.some((i) => listChanged[i]),
      failed: indexes.some((i) => !sent[i] && !unconfirmed[i] && !listChanged[i]),
    };
  });
  return { status: "done", results, skippedToday, noEmail };
}
