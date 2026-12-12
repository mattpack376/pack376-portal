"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/auth";
import { assertAdmin, assertMasterAdmin } from "@/lib/authorize";
import { isDeliverableAddress } from "@/lib/email";
import { recordAudit } from "@/lib/audit";
import { REMINDER_AUDIT_ACTION, REMINDER_AUDIT_ENTITY } from "@/lib/balanceData";
import { sendBalanceTest, sendFamilyReminders } from "@/lib/balanceReminderSend";
import { textField } from "@/lib/formValues";

const BALANCES_PATH = "/portal/admin/balances";

export type BalanceTestState = { message?: string; tone?: "ok" | "alert" };

/**
 * Master admin only: the Admin summary and one sample family reminder, to the
 * signed-in account's own address — never a family's.
 */
export async function sendBalanceTestAction(_prev: BalanceTestState, formData: FormData): Promise<BalanceTestState> {
  const session = await getSession();
  if (!session) throw new Error("Not authorized.");
  assertAdmin(session);
  await assertMasterAdmin(session);

  const requestKey = String(formData.get("requestKey") ?? "");
  if (!/^[A-Za-z0-9_-]{16,100}$/.test(requestKey)) return { message: "Please reload the page and try again.", tone: "alert" };

  const user = await prisma.user.findUnique({ where: { id: session.userId }, select: { email: true } });
  const to = user?.email?.trim().toLowerCase() ?? "";
  if (!to || !isDeliverableAddress(to)) {
    return { message: "Your login has no email address on file — add one under Users first.", tone: "alert" };
  }

  const outcome = await sendBalanceTest(to, requestKey);
  if (outcome.status === "email-not-configured") return { message: "Email isn't configured on this site.", tone: "alert" };
  if (outcome.status === "failed") return { message: "The email didn't go through. Try again in a minute.", tone: "alert" };

  await recordAudit(session, {
    action: "dues.reminder.test",
    summary: `Sent a test balance summary${outcome.sample ? " and a sample family reminder" : ""} to ${to}`,
    entityType: "User",
    entityId: session.userId,
  });
  return {
    message: outcome.sample
      ? `Sent the Admin summary and one sample family reminder to ${to}. No family was emailed.`
      : `Sent the Admin summary to ${to} — nobody owes right now, so there's no family sample.`,
    tone: "ok",
  };
}

export type FamilyReminderState = {
  error?: string;
  /** Families every address of which was sent to. */
  sent?: number;
  failed?: number;
  unconfirmed?: number;
  /** Already reminded today, so left alone. */
  skippedToday?: number;
  noEmail?: number;
  configured?: boolean;
  /** Set by the page, not this action: the request never got an answer. */
  unreachable?: boolean;
};

/**
 * Admin only: emails the balance reminder (with How to Pay) to every family
 * that owes and has an address on file, or to one family (`family`, its key).
 * Who owes and where it goes are worked out again here; see
 * sendFamilyReminders for the guards against a second copy.
 */
export async function sendFamilyRemindersAction(
  _prev: FamilyReminderState,
  formData: FormData,
): Promise<FamilyReminderState> {
  const session = await getSession();
  if (!session) throw new Error("Not authorized.");
  assertAdmin(session);

  const family = textField(formData.get("family"));
  const which = family === "all" ? "all" : /^[0-9a-f]{20}$/.test(family) ? family : null;
  if (!which) return { error: "Please reload the page and try again." };

  const outcome = await sendFamilyReminders(which);
  if (outcome.status === "email-not-configured") return { configured: false };

  let sent = 0;
  let failed = 0;
  let unconfirmed = 0;
  for (const result of outcome.results) {
    const total = (result.family.totalCents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
    if (result.sentTo.length > 0) {
      await recordAudit(session, {
        action: REMINDER_AUDIT_ACTION,
        summary: `Emailed the ${result.family.name} family a balance reminder (${total} due) to ${result.sentTo.join(", ")}`,
        entityType: REMINDER_AUDIT_ENTITY,
        entityId: result.family.key,
      });
    } else if (result.unconfirmed) {
      await recordAudit(session, {
        action: "dues.reminder.unconfirmed",
        summary: `Tried to email the ${result.family.name} family a balance reminder, but Resend didn't confirm whether it went out`,
        entityType: REMINDER_AUDIT_ENTITY,
        entityId: result.family.key,
      });
    }
    if (result.sentTo.length > 0 && !result.failed && !result.unconfirmed) sent += 1;
    else if (result.unconfirmed || result.listChanged) unconfirmed += 1;
    else failed += 1;
  }

  revalidatePath(BALANCES_PATH);
  return {
    sent,
    failed,
    unconfirmed,
    skippedToday: outcome.skippedToday,
    noEmail: outcome.noEmail,
    configured: true,
  };
}
