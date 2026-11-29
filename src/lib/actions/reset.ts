"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/auth";
import { assertMasterAdmin } from "@/lib/authorize";
import { resetConfirmationPhrase } from "@/lib/resetConfirmation";
import { recordAudit, auditMoney } from "@/lib/audit";
import { keepPaymentRecords } from "@/lib/paymentRecords";
import { keptPaymentsNote } from "@/lib/scoutDeletion";
import { freshYearPlan, removableInYearWhere } from "@/lib/freshYear";

export type ResetState = {
  error?: string;
  deletedCount?: number;
  keptForAdvancement?: number;
  keptForOtherYears?: number;
  scoutingYear?: string;
};

/**
 * Clears one scouting year's empty sign-ups: scouts who were only ever in a
 * den that year and have no adventure, requirement or rank badge on record
 * (see freshYearPlan). Every scout with advancement is kept — a scout's one
 * Scout row carries their whole Lion-to-Arrow-of-Light history, which this
 * must never destroy — and so is anyone in a den in another year. Dens, the
 * meeting calendar, the adventure list, dues settings and every login are
 * untouched. A parent login linked to a removed scout has its sessionVersion
 * bumped (deleteScoutCascade's pattern), so an issued session can't keep
 * vouching for a scout that's gone.
 *
 * Every dues and event payment those scouts had is copied into Payment
 * Records first, in the same transaction as the delete, so a fresh year never
 * loses track of money a family paid (the page warns with the count and total).
 */
export async function resetPackDataAction(_prevState: ResetState, formData: FormData): Promise<ResetState> {
  const session = await getSession();
  if (!session) return { error: "Not authorized." };
  try {
    await assertMasterAdmin(session);
  } catch {
    return { error: "Not authorized." };
  }

  const scoutingYear = String(formData.get("scoutingYear") || "").trim();
  if (!scoutingYear) return { error: "Choose a scouting year." };

  const expected = resetConfirmationPhrase(scoutingYear);
  const confirmation = String(formData.get("confirmation") || "").trim();
  if (confirmation !== expected) {
    return { error: `Type "${expected}" exactly to confirm.` };
  }

  const { count, kept, linkedUserIds, plan } = await prisma.$transaction(
    async (tx) => {
      const plan = await freshYearPlan(tx, scoutingYear);
      const scoutIds = plan.removableIds;
      const linkedParents = await tx.parent.findMany({
        where: { scoutId: { in: scoutIds }, userId: { not: null } },
        select: { userId: true },
      });
      const linkedUserIds = [...new Set(linkedParents.map((p) => p.userId!))];
      const kept = await keepPaymentRecords(
        tx,
        { scoutIds },
        { session, reason: `Season ${scoutingYear} reset (Start a Fresh Year)` },
      );
      // The where repeats the rule, so a record saved since the plan was read
      // keeps its scout: advancement can never be deleted from here.
      const { count } = await tx.scout.deleteMany({ where: { id: { in: scoutIds }, ...removableInYearWhere(scoutingYear) } });
      for (const userId of linkedUserIds) {
        await tx.user.update({ where: { id: userId }, data: { sessionVersion: { increment: 1 } } });
      }
      return { count, kept, linkedUserIds, plan };
    },
    // A whole season is a lot of rows to copy and delete; Prisma's 5-second
    // default would be cutting it close.
    { timeout: 60_000 },
  );

  await recordAudit(session, {
    action: "reset.packData",
    summary: `Started a fresh ${scoutingYear} season — removed ${count} scout sign-up${
      count === 1 ? "" : "s"
    } with no advancement on record, kept ${plan.keptForAdvancement} with advancement${keptPaymentsNote(kept)}`,
    entityType: "Scout",
    entityId: null,
    details: [
      { label: "Scouting year", from: scoutingYear, to: "—" },
      { label: "Scouts removed", from: String(count), to: "—" },
      { label: "Kept (advancement on record)", from: "—", to: String(plan.keptForAdvancement) },
      { label: "Kept (in another year's den)", from: "—", to: String(plan.keptForOtherYears) },
      { label: "Parent logins signed out", from: String(linkedUserIds.length), to: "—" },
      ...(kept.count > 0
        ? [{ label: "Payments kept in Payment Records", from: "—", to: `${kept.count} (${auditMoney(kept.totalCents)})` }]
        : []),
    ],
  });

  revalidatePath("/portal/admin", "layout");
  revalidatePath("/portal/den", "layout");
  revalidatePath("/portal/roster");
  return {
    deletedCount: count,
    keptForAdvancement: plan.keptForAdvancement,
    keptForOtherYears: plan.keptForOtherYears,
    scoutingYear,
  };
}
