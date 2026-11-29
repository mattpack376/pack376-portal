"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/auth";
import { assertAdmin } from "@/lib/authorize";
import { dollarsToCents } from "@/lib/formValues";
import { parseDateOnlyString, todayDateOnly } from "@/lib/dateOnly";
import { recordAudit, changedFields, auditMoney, auditDate } from "@/lib/audit";
import { keepPaymentRecords, lockPaymentRowForDelete } from "@/lib/paymentRecords";
import { enrollmentForYear } from "@/lib/scoutEnrollment";

/**
 * The scouting year a dues form is for, and the scout's enrollment that
 * year. The page sends the year it's showing; without one it's the scout's
 * current den's year. A year the scout wasn't enrolled in is refused, so a
 * payment can't land on a season the scout's dues pages never show.
 */
async function duesYearFor(scoutId: string, formData: FormData) {
  const requested = String(formData.get("scoutingYear") || "").trim();
  const scout = await prisma.scout.findUnique({ where: { id: scoutId }, select: { den: { select: { scoutingYear: true } } } });
  if (!scout) throw new Error("Scout not found.");
  const scoutingYear = requested || scout.den.scoutingYear;
  const enrollment = await enrollmentForYear(prisma, scoutId, scoutingYear);
  if (!enrollment) throw new Error(`This scout wasn't in a den in ${scoutingYear}.`);
  return { scoutingYear, enrollment };
}

/** "Tommy Smith" for audit summaries, or the raw id if the scout is already gone. */
async function scoutName(scoutId: string) {
  const scout = await prisma.scout.findUnique({
    where: { id: scoutId },
    select: { firstName: true, lastName: true, denId: true },
  });
  return {
    name: scout ? `${scout.firstName} ${scout.lastName}` : scoutId,
    denId: scout?.denId ?? null,
  };
}

export async function setDuesAmountAction(formData: FormData) {
  const session = await getSession();
  if (!session) throw new Error("Not authorized.");
  assertAdmin(session);

  const scoutingYear = String(formData.get("scoutingYear") || "").trim();
  const amountCents = dollarsToCents(String(formData.get("amount") || ""));
  if (!scoutingYear || amountCents === null) throw new Error("A valid season fee amount is required.");

  const before = await prisma.duesSettings.findUnique({ where: { scoutingYear }, select: { amountCents: true } });

  await prisma.duesSettings.upsert({
    where: { scoutingYear },
    create: { scoutingYear, amountCents },
    update: { amountCents },
  });

  await recordAudit(session, {
    action: "dues.settings.set",
    summary: `Set the ${scoutingYear} season fee to ${auditMoney(amountCents)}`,
    entityType: "DuesSettings",
    entityId: scoutingYear,
    details: changedFields({
      "Season fee": [before ? auditMoney(before.amountCents) : null, auditMoney(amountCents)],
    }),
  });

  revalidatePath("/portal/admin/dues");
}

export async function setScoutDuesOverrideAction(formData: FormData) {
  const session = await getSession();
  if (!session) throw new Error("Not authorized.");
  assertAdmin(session);

  const scoutId = String(formData.get("scoutId") || "");
  if (!scoutId) throw new Error("Missing scout id.");
  const amountCents = dollarsToCents(String(formData.get("amount") || ""));

  const { scoutingYear, enrollment: before } = await duesYearFor(scoutId, formData);

  await prisma.scoutDenEnrollment.update({
    where: { id: before.id },
    data: { duesOverrideCents: amountCents },
  });

  const { name, denId } = await scoutName(scoutId);
  await recordAudit(session, {
    action: "dues.override.set",
    summary:
      amountCents === null
        ? `Removed the ${scoutingYear} dues override for ${name} — back to the standard season fee`
        : `Set ${name}'s ${scoutingYear} dues to ${auditMoney(amountCents)} (override)`,
    entityType: "Scout",
    entityId: scoutId,
    denId,
    details: changedFields({
      "Dues override": [
        before?.duesOverrideCents === null || before?.duesOverrideCents === undefined
          ? null
          : auditMoney(before.duesOverrideCents),
        amountCents === null ? null : auditMoney(amountCents),
      ],
    }),
  });

  revalidatePath(`/portal/admin/dues/${scoutId}`);
  revalidatePath("/portal/admin/dues");
}

export async function addDuesPaymentAction(formData: FormData) {
  const session = await getSession();
  if (!session) throw new Error("Not authorized.");
  assertAdmin(session);

  const scoutId = String(formData.get("scoutId") || "");
  const amountCents = dollarsToCents(String(formData.get("amount") || ""));
  const paidOnRaw = String(formData.get("paidOn") || "").trim();
  const note = String(formData.get("note") || "").trim() || null;
  if (!scoutId || amountCents === null || amountCents === 0) {
    throw new Error("A valid payment amount is required.");
  }

  const paidOn = parseDateOnlyString(paidOnRaw, "Invalid payment date.") ?? todayDateOnly();
  const { scoutingYear } = await duesYearFor(scoutId, formData);

  const payment = await prisma.duesPayment.create({
    data: { scoutId, scoutingYear, amountCents, paidOn, note, recordedByUserId: session.userId },
  });

  const { name, denId } = await scoutName(scoutId);
  await recordAudit(session, {
    action: "dues.payment.add",
    summary: `Recorded a ${auditMoney(amountCents)} ${scoutingYear} dues payment for ${name}`,
    entityType: "DuesPayment",
    entityId: payment.id,
    denId,
    details: [
      { label: "Amount", from: "—", to: auditMoney(amountCents) },
      { label: "Paid on", from: "—", to: auditDate(paidOn) },
      { label: "Scouting year", from: "—", to: scoutingYear },
      ...(note ? [{ label: "Note", from: "—", to: note }] : []),
    ],
  });

  revalidatePath(`/portal/admin/dues/${scoutId}`);
  revalidatePath("/portal/admin/dues");
}

export async function deleteDuesPaymentAction(formData: FormData) {
  const session = await getSession();
  if (!session) throw new Error("Not authorized.");
  assertAdmin(session);

  const paymentId = String(formData.get("paymentId") || "");
  const scoutId = String(formData.get("scoutId") || "");
  if (!paymentId) throw new Error("Missing payment id.");

  // Read before deleting, for the audit entry's amount and date.
  const payment = await prisma.duesPayment.findUnique({
    where: { id: paymentId },
    select: { amountCents: true, paidOn: true, note: true },
  });

  // The payment leaves this scout's balance, but a copy stays in Payment
  // Records (written in the same transaction as the delete) so the money is
  // never lost track of — an admin can mark it refunded or entered in error there.
  // A second click waits on the row lock, then finds it gone and stops.
  const deleted = await prisma.$transaction(async (tx) => {
    if (!(await lockPaymentRowForDelete(tx, "DuesPayment", paymentId))) return false;
    await keepPaymentRecords(tx, { duesPaymentId: paymentId }, { session, reason: "Dues payment deleted" });
    await tx.duesPayment.delete({ where: { id: paymentId } });
    return true;
  });
  if (!deleted) return;

  const { name, denId } = await scoutName(scoutId);
  await recordAudit(session, {
    action: "dues.payment.delete",
    summary: payment
      ? `Deleted a ${auditMoney(payment.amountCents)} dues payment for ${name} — kept in Payment Records`
      : `Deleted a dues payment for ${name}`,
    entityType: "DuesPayment",
    entityId: paymentId,
    denId,
    details: payment
      ? [
          { label: "Amount", from: auditMoney(payment.amountCents), to: "—" },
          { label: "Paid on", from: auditDate(payment.paidOn), to: "—" },
          ...(payment.note ? [{ label: "Note", from: payment.note, to: "—" }] : []),
        ]
      : null,
  });

  revalidatePath(`/portal/admin/dues/${scoutId}`);
  revalidatePath("/portal/admin/dues");
}
