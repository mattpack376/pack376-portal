"use server";

import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/auth";
import { parseDateOnlyString, todayDateOnlyString } from "@/lib/dateOnly";
import { recordAudit, auditDate, EMPTY, type AuditDetail } from "@/lib/audit";
import type { SessionPayload } from "@/lib/session";
import { AdvancementInputError, canEditDen, revalidateAdvancement } from "@/lib/advancementWrite";
import { readSpecialAwardForm, SPECIAL_AWARD_CATEGORY_LABELS, type SpecialAwardInput } from "@/lib/specialAwardRules";
import type { Prisma } from "@/generated/prisma/client";

/*
 * Special awards (religious emblems, Recruiter strip, pack awards) — added,
 * changed and removed from the scout's transcript page. Who: anyone who may
 * edit the scout's current den's advancement (Admin, Junior Admin, Committee
 * Member, that den's Den Leader). A graduated or inactive scout's record is
 * read-only, like their adventures. Each change is locked on the scout row
 * and logged as advancement.specialAward.*.
 */

export type SpecialAwardFormState = { error?: string; saved?: boolean };

const fail = (error: string): SpecialAwardFormState => ({ error });

/** Locks the scout and checks this session may change their special awards. */
async function lockEditableScout(tx: Prisma.TransactionClient, session: SessionPayload, scoutId: string) {
  await tx.$queryRaw`SELECT id FROM "Scout" WHERE id = ${scoutId} FOR UPDATE`;
  const scout = await tx.scout.findUnique({
    where: { id: scoutId },
    select: { id: true, firstName: true, lastName: true, denId: true, active: true, graduatedOn: true },
  });
  if (!scout) throw new AdvancementInputError("Scout not found.");
  if (!canEditDen(session, scout.denId)) throw new AdvancementInputError("Not authorized for this scout's den.");
  if (scout.graduatedOn) throw new AdvancementInputError(`${scout.firstName} has graduated — their record is read-only.`);
  if (!scout.active) throw new AdvancementInputError(`${scout.firstName} is inactive — make them active to update advancement.`);
  return scout;
}

const dateOrNull = (iso: string | null) => (iso ? (parseDateOnlyString(iso) as Date) : null);

function describe(value: { category: SpecialAwardInput["category"]; earnedDate: Date; awardedDate: Date | null }) {
  const parts = [SPECIAL_AWARD_CATEGORY_LABELS[value.category], `earned ${auditDate(value.earnedDate)}`];
  if (value.awardedDate) parts.push(`awarded ${auditDate(value.awardedDate)}`);
  return parts.join(" · ");
}

function readScoutId(formData: FormData) {
  const id = String(formData.get("scoutId") || "");
  return id && id.length <= 64 ? id : null;
}

export async function addSpecialAwardAction(_prev: SpecialAwardFormState, formData: FormData): Promise<SpecialAwardFormState> {
  const session = await getSession();
  if (!session) return fail("Not authorized.");
  const scoutId = readScoutId(formData);
  if (!scoutId) return fail("Scout not found.");
  const read = readSpecialAwardForm((n) => formData.get(n), todayDateOnlyString());
  if (!read.ok) return fail(read.error);
  const v = read.value;

  let scout;
  try {
    scout = await prisma.$transaction(async (tx) => {
      const locked = await lockEditableScout(tx, session, scoutId);
      await tx.scoutSpecialAward.create({
        data: {
          scoutId,
          name: v.name,
          category: v.category,
          earnedDate: dateOrNull(v.earnedDate)!,
          awardedDate: dateOrNull(v.awardedDate),
          note: v.note,
          updatedByUserId: session.userId,
        },
      });
      return locked;
    });
  } catch (error) {
    if (error instanceof AdvancementInputError) return fail(error.message);
    throw error;
  }

  const after = { category: v.category, earnedDate: dateOrNull(v.earnedDate)!, awardedDate: dateOrNull(v.awardedDate) };
  await recordAudit(session, {
    action: "advancement.specialAward.add",
    summary: `Added the special award “${v.name}” for ${scout.firstName} ${scout.lastName}`,
    entityType: "Scout",
    entityId: scoutId,
    denId: scout.denId,
    details: [
      { label: v.name, from: EMPTY, to: describe(after) },
      ...(v.note ? [{ label: `${v.name} · note`, from: EMPTY, to: v.note }] : []),
    ],
  });
  revalidateAdvancement([scout]);
  return { saved: true };
}

export async function updateSpecialAwardAction(_prev: SpecialAwardFormState, formData: FormData): Promise<SpecialAwardFormState> {
  const session = await getSession();
  if (!session) return fail("Not authorized.");
  const awardId = String(formData.get("awardId") || "");
  if (!awardId || awardId.length > 64) return fail("That award couldn't be found. Reload the page and try again.");
  const read = readSpecialAwardForm((n) => formData.get(n), todayDateOnlyString());
  if (!read.ok) return fail(read.error);
  const v = read.value;

  const owner = await prisma.scoutSpecialAward.findUnique({ where: { id: awardId }, select: { scoutId: true } });
  if (!owner) return fail("That award couldn't be found. Reload the page and try again.");

  let saved;
  try {
    saved = await prisma.$transaction(async (tx) => {
      const scout = await lockEditableScout(tx, session, owner.scoutId);
      const before = await tx.scoutSpecialAward.findUnique({ where: { id: awardId } });
      if (!before || before.scoutId !== scout.id) throw new AdvancementInputError("That award couldn't be found. Reload the page and try again.");
      const after = await tx.scoutSpecialAward.update({
        where: { id: awardId },
        data: {
          name: v.name,
          category: v.category,
          earnedDate: dateOrNull(v.earnedDate)!,
          awardedDate: dateOrNull(v.awardedDate),
          note: v.note,
          updatedByUserId: session.userId,
        },
      });
      return { scout, before, after };
    });
  } catch (error) {
    if (error instanceof AdvancementInputError) return fail(error.message);
    throw error;
  }

  const { scout, before, after } = saved;
  const details: AuditDetail[] = [];
  if (before.name !== after.name) details.push({ label: "Name", from: before.name, to: after.name });
  const was = describe(before);
  const now = describe(after);
  if (was !== now) details.push({ label: after.name, from: was, to: now });
  if ((before.note ?? null) !== (after.note ?? null)) {
    details.push({ label: `${after.name} · note`, from: before.note ?? EMPTY, to: after.note ?? EMPTY });
  }
  if (details.length > 0) {
    await recordAudit(session, {
      action: "advancement.specialAward.update",
      summary: `Changed the special award “${after.name}” for ${scout.firstName} ${scout.lastName}`,
      entityType: "Scout",
      entityId: scout.id,
      denId: scout.denId,
      details,
    });
    revalidateAdvancement([scout]);
  }
  return { saved: true };
}

/** Removes a special award entered by mistake (the delete button confirms first). */
export async function removeSpecialAwardAction(formData: FormData): Promise<void> {
  const session = await getSession();
  if (!session) throw new Error("Not authorized.");
  const awardId = String(formData.get("awardId") || "");
  if (!awardId || awardId.length > 64) throw new Error("That award couldn't be found.");
  const owner = await prisma.scoutSpecialAward.findUnique({ where: { id: awardId }, select: { scoutId: true } });
  if (!owner) throw new Error("That award couldn't be found.");

  let removed;
  try {
    removed = await prisma.$transaction(async (tx) => {
      const scout = await lockEditableScout(tx, session, owner.scoutId);
      const award = await tx.scoutSpecialAward.findUnique({ where: { id: awardId } });
      if (!award || award.scoutId !== scout.id) throw new AdvancementInputError("That award couldn't be found.");
      await tx.scoutSpecialAward.delete({ where: { id: awardId } });
      return { scout, award };
    });
  } catch (error) {
    if (error instanceof AdvancementInputError) throw new Error(error.message);
    throw error;
  }

  const { scout, award } = removed;
  await recordAudit(session, {
    action: "advancement.specialAward.remove",
    summary: `Removed the special award “${award.name}” from ${scout.firstName} ${scout.lastName}`,
    entityType: "Scout",
    entityId: scout.id,
    denId: scout.denId,
    details: [{ label: award.name, from: describe(award), to: EMPTY }],
  });
  revalidateAdvancement([scout]);
}
