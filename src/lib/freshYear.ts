import "server-only";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";

type Db = typeof prisma | Prisma.TransactionClient;

/**
 * Who Start a Fresh Year would remove for one scouting year. A scout keeps
 * one Scout row from Lion to Arrow of Light, so deleting a "year's roster"
 * would delete children's whole advancement history. Only empty sign-ups go:
 * scouts in no den outside this year and with no adventure, requirement or
 * rank badge on record. Everyone else is kept, and counted by why.
 */
export const NO_ADVANCEMENT = {
  records: { none: {} },
  requirementRecords: { none: {} },
  rankAwards: { none: {} },
} satisfies Prisma.ScoutWhereInput;

export function removableInYearWhere(scoutingYear: string) {
  return {
    den: { scoutingYear },
    enrollments: { every: { den: { scoutingYear } } },
    ...NO_ADVANCEMENT,
  } satisfies Prisma.ScoutWhereInput;
}

export type FreshYearPlan = {
  /** Scouts that would be deleted. */
  removableIds: string[];
  /** Kept because they have advancement on record (in this year or any other). */
  keptForAdvancement: number;
  /** Kept with no advancement, because they're in a den in another year too. */
  keptForOtherYears: number;
};

export async function freshYearPlan(db: Db, scoutingYear: string): Promise<FreshYearPlan> {
  const inYear = { OR: [{ den: { scoutingYear } }, { enrollments: { some: { den: { scoutingYear } } } }] };
  const [all, removable, withAdvancement] = await Promise.all([
    db.scout.count({ where: inYear }),
    db.scout.findMany({ where: removableInYearWhere(scoutingYear), select: { id: true } }),
    db.scout.count({
      where: {
        AND: [
          inYear,
          { OR: [{ records: { some: {} } }, { requirementRecords: { some: {} } }, { rankAwards: { some: {} } }] },
        ],
      },
    }),
  ]);
  return {
    removableIds: removable.map((s) => s.id),
    keptForAdvancement: withAdvancement,
    keptForOtherYears: all - removable.length - withAdvancement,
  };
}
