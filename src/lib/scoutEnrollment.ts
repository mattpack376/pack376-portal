import "server-only";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";

/*
 * Every den a scout has been in is a ScoutDenEnrollment row (see the model).
 * Scout.denId is only the current den, so anything that lists a den's scouts
 * for a given season — the den page, its attendance and dues, the audits —
 * reads the enrollments; anything about who is in the pack *now* reads
 * Scout.denId and Scout.active.
 */

type Db = typeof prisma | Prisma.TransactionClient;

/** Puts the scout on a den's enrollment list (a no-op when they're already on it). */
export async function enrollScout(db: Db, scoutId: string, denId: string, duesOverrideCents: number | null = null) {
  await db.scoutDenEnrollment.upsert({
    where: { scoutId_denId: { scoutId, denId } },
    create: { scoutId, denId, duesOverrideCents },
    update: {},
  });
}

/** A `where` for the scouts ever enrolled in this den. */
export function enrolledInDen(denId: string) {
  return { enrollments: { some: { denId } } } satisfies Prisma.ScoutWhereInput;
}

/** A `where` for the scouts enrolled in any of these dens. */
export function enrolledInDens(denIds: readonly string[]) {
  return { enrollments: { some: { denId: { in: [...new Set(denIds)] } } } } satisfies Prisma.ScoutWhereInput;
}

/**
 * The scout's enrollment for one scouting year, with its den — or null when
 * they weren't in a den that year. A scout is in at most one den a year:
 * moving within a year moves the enrollment (moveScoutToDen).
 */
export async function enrollmentForYear(db: Db, scoutId: string, scoutingYear: string) {
  return db.scoutDenEnrollment.findFirst({
    where: { scoutId, den: { scoutingYear } },
    include: { den: true },
    orderBy: { enrolledAt: "desc" },
  });
}

/**
 * Moves a scout to another den. Within the same scouting year the enrollment
 * moves with them (they were in the wrong den, and that year's den page
 * shouldn't keep listing them); to a den in another year a new enrollment is
 * added and the old one stays as history.
 */
export async function moveScoutToDen(db: Db, scoutId: string, fromDenId: string, toDenId: string) {
  if (fromDenId === toDenId) return;
  const [from, to] = await Promise.all([
    db.den.findUnique({ where: { id: fromDenId }, select: { scoutingYear: true } }),
    db.den.findUnique({ where: { id: toDenId }, select: { scoutingYear: true } }),
  ]);
  if (!to) throw new Error("Den not found.");
  await db.scout.update({ where: { id: scoutId }, data: { denId: toDenId } });
  const existing = await db.scoutDenEnrollment.findUnique({ where: { scoutId_denId: { scoutId, denId: fromDenId } } });
  if (from && existing && from.scoutingYear === to.scoutingYear) {
    const already = await db.scoutDenEnrollment.findUnique({ where: { scoutId_denId: { scoutId, denId: toDenId } } });
    if (already) {
      await db.scoutDenEnrollment.delete({ where: { id: existing.id } });
    } else {
      await db.scoutDenEnrollment.update({ where: { id: existing.id }, data: { denId: toDenId } });
    }
    return;
  }
  await enrollScout(db, scoutId, toDenId);
}

export type ScoutLifecycleStatus = "ACTIVE" | "INACTIVE" | "GRADUATED";

/** Active, on leave, or graduated (crossed over) — see Scout.graduatedOn. */
export function scoutStatus(scout: { active: boolean; graduatedOn: Date | null }): ScoutLifecycleStatus {
  if (scout.graduatedOn) return "GRADUATED";
  return scout.active ? "ACTIVE" : "INACTIVE";
}
