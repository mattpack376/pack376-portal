import "server-only";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { assertAdvancementDenAccess } from "@/lib/authorize";
import { auditDate, EMPTY } from "@/lib/audit";
import type { SessionPayload } from "@/lib/session";
import { Prisma } from "@/generated/prisma/client";
import type { Rank } from "@/generated/prisma/enums";

/*
 * What every advancement write shares — the Apply Changes card, bulk awards,
 * Den Quick Entry, Purchased and Scoutbook Plus marks, special awards: who may
 * edit which ranks of a scout, locking scouts in a fixed order, the audit
 * strings, and the pages to refresh. Kept out of the "use server" action
 * files, which may only export actions.
 */

/** Something wrong with what was sent — returned as the screen's error message, with nothing saved. */
export class AdvancementInputError extends Error {}

export function canEditDen(session: SessionPayload, denId: string) {
  try {
    assertAdvancementDenAccess(session, denId);
    return true;
  } catch {
    return false;
  }
}

/**
 * The ranks whose adventures this session may change for one scout. A scout
 * keeps one row from Lion to Arrow of Light, so their record holds every
 * rank they've been enrolled in. Whoever may edit the scout's current den may
 * edit all of those (a late Lion adventure, logged from the Tiger den);
 * someone who may only edit an earlier den (that year's den login) may edit
 * that den's rank. A rank they were never enrolled in is never editable.
 */
export function editableRanks(
  session: SessionPayload,
  scout: { denId: string; den: { rank: Rank }; enrollments: { denId: string; den: { rank: Rank } }[] },
): Set<Rank> {
  const ranks = new Set<Rank>();
  const enrolled = [{ denId: scout.denId, den: scout.den }, ...scout.enrollments];
  const current = canEditDen(session, scout.denId);
  for (const e of enrolled) {
    if (current || canEditDen(session, e.denId)) ranks.add(e.den.rank);
  }
  return ranks;
}

export const RANK_SCOPE_SELECT = {
  denId: true,
  den: { select: { rank: true } },
  enrollments: { select: { denId: true, den: { select: { rank: true } } } },
} as const;

export type LockedScout = {
  id: string;
  denId: string;
  firstName: string;
  lastName: string;
  active: boolean;
  den: { rank: Rank };
  /** The ranks this session may change for this scout (see editableRanks). */
  ranks: Set<Rank>;
  /** Whether this session may edit the scout's current den — what special awards go by. */
  currentDenEditable: boolean;
};

/**
 * Locks every scout in `scoutIds` (sorted — the same order every batch takes
 * them in, so two batches can't each hold one scout the other is waiting for)
 * and re-checks each one the way Apply Changes does: still there, still in a
 * den this session may edit, still active. Any one failing fails the batch.
 */
export async function lockScoutsForAdvancement(tx: Prisma.TransactionClient, session: SessionPayload, scoutIds: string[]) {
  const sorted = [...new Set(scoutIds)].sort();
  await tx.$queryRaw`SELECT id FROM "Scout" WHERE id IN (${Prisma.join(sorted)}) ORDER BY id FOR UPDATE`;
  const rows = await tx.scout.findMany({
    where: { id: { in: sorted } },
    select: { id: true, firstName: true, lastName: true, active: true, ...RANK_SCOPE_SELECT },
  });
  if (rows.length !== sorted.length) {
    throw new AdvancementInputError("One or more of those scouts couldn't be found. Reload the page and try again.");
  }
  const scouts: LockedScout[] = rows.map((r) => ({
    ...r,
    ranks: editableRanks(session, r),
    currentDenEditable: canEditDen(session, r.denId),
  }));
  for (const scout of scouts) {
    if (scout.ranks.size === 0) throw new AdvancementInputError("Not authorized for this den.");
    if (!scout.active) {
      throw new AdvancementInputError(
        `${scout.firstName} ${scout.lastName} is inactive — make them active to update advancement. Nothing was saved.`,
      );
    }
  }
  return new Map(scouts.map((s) => [s.id, s]));
}

/** Turns away, before any lock, a request naming a scout this session can't edit. */
export async function precheckScouts(session: SessionPayload, scoutIds: string[]): Promise<string | null> {
  const ids = [...new Set(scoutIds)];
  const found = await prisma.scout.findMany({ where: { id: { in: ids } }, select: RANK_SCOPE_SELECT });
  if (found.length !== ids.length) return "One or more of those scouts couldn't be found. Reload the page and try again.";
  if (found.some((s) => editableRanks(session, s).size === 0)) return "Not authorized for this den.";
  return null;
}

/** One requirement's state as a single audit string: "Done Sep 10, 2026". */
export function describeRequirementState(completed: boolean, completedDate: Date | null): string {
  return completed ? `Done ${auditDate(completedDate)}` : EMPTY;
}

/** One adventure's state as a single audit string: "Complete Sep 10, 2026 · awarded Oct 1, 2026". */
export function describeAdventureState(completed: boolean, completedDate: Date | null, awardedDate: Date | null): string {
  if (!completed) return EMPTY;
  const parts = [`Complete ${auditDate(completedDate)}`];
  if (awardedDate) parts.push(`awarded ${auditDate(awardedDate)}`);
  return parts.join(" · ");
}

/** The rank badge's state in the audit log's from → to. */
export function describeRankAward(awardedDate: Date | null): string {
  return awardedDate ? `Awarded ${auditDate(awardedDate)}` : EMPTY;
}

/**
 * Every page that shows advancement. Den pages refresh as a group: a scout's
 * record also shows on the past dens they were enrolled in.
 */
export function revalidateAdvancement(scouts: Iterable<{ id: string; denId: string }>) {
  revalidatePath("/portal/den", "layout");
  revalidatePath("/portal/parent", "layout");
  revalidatePath("/portal/roster");
  revalidatePath("/portal/awards", "layout");
  revalidatePath("/portal/audits/advancement");
  revalidatePath("/portal/admin/dens", "layout");
  for (const scout of scouts) {
    revalidatePath(`/portal/admin/users/scouts/${scout.id}`);
    revalidatePath(`/portal/scouts/${scout.id}/transcript`);
  }
}

/** Longest note on an adventure, rank badge or special award. */
export const MAX_ADVANCEMENT_NOTE = 300;

/**
 * A note from a form or a card: trimmed, blank → null, and over the limit
 * refused. `undefined` (the field wasn't sent) stays undefined — "leave it".
 */
export function readNote(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "string") throw new AdvancementInputError("That note couldn't be read. Reload the page and try again.");
  const note = value.trim();
  if (note.length > MAX_ADVANCEMENT_NOTE) {
    throw new AdvancementInputError(`Keep the note to ${MAX_ADVANCEMENT_NOTE} characters or fewer.`);
  }
  return note || null;
}
