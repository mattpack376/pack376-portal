import "server-only";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import type { AdventureType, Rank } from "@/generated/prisma/enums";
import { toDateOnlyString } from "@/lib/dateOnly";
import { RANK_INFO, RANK_ORDER } from "@/lib/rankConfig";
import { rankProgress, type RankProgress } from "@/lib/advancementAuditRules";

/*
 * Where each scout stands on their den's rank badge: earned or not (from
 * their adventure records, rankProgress), the stored award if the badge has
 * been handed out (ScoutRankAward), and every other rank badge on the same
 * permanent Scout row (earlier dens, and prior/transfer ranks an Admin logged).
 * Every page that shows a rank's status reads it from here — the den page's
 * cards and summary, the Parent Dashboard, the roster — and the award actions
 * use rankProgressFor inside their transactions.
 */

type Db = typeof prisma | Prisma.TransactionClient;

/** Each scout's progress on their own den's rank, read inside `db` (a transaction, or the client). */
export async function rankProgressFor(
  db: Db,
  scouts: readonly { id: string; rank: Rank }[],
): Promise<Map<string, RankProgress>> {
  const result = new Map<string, RankProgress>();
  if (scouts.length === 0) return result;
  const ranks = [...new Set(scouts.map((s) => s.rank))];
  const [adventures, records] = await Promise.all([
    db.adventure.findMany({ where: { rank: { in: ranks } }, select: { id: true, rank: true, type: true } }),
    db.advancementRecord.findMany({
      where: { scoutId: { in: [...new Set(scouts.map((s) => s.id))] }, adventure: { rank: { in: ranks } } },
      select: { scoutId: true, adventureId: true, completed: true, completedDate: true },
    }),
  ]);
  const byRank = new Map<Rank, { id: string; type: AdventureType }[]>();
  for (const a of adventures) byRank.set(a.rank, [...(byRank.get(a.rank) ?? []), a]);
  const recordsByScout = new Map<string, typeof records>();
  for (const r of records) recordsByScout.set(r.scoutId, [...(recordsByScout.get(r.scoutId) ?? []), r]);
  for (const scout of scouts) {
    const list = byRank.get(scout.rank) ?? [];
    const ids = new Set(list.map((a) => a.id));
    result.set(
      scout.id,
      rankProgress(
        list,
        (recordsByScout.get(scout.id) ?? [])
          .filter((r) => ids.has(r.adventureId))
          .map((r) => ({ adventureId: r.adventureId, completed: r.completed, completedDate: toDateOnlyString(r.completedDate) })),
      ),
    );
  }
  return result;
}

export type RankAwardInfo = {
  /** YYYY-MM-DD. */
  awardedDate: string;
  /** ISO — the card sends it back so Undo can tell the award hasn't changed since. */
  updatedAt: string;
  enteredBy: string | null;
  note: string | null;
};

export type PreviousRank = {
  rank: Rank;
  rankLabel: string;
  awardedDate: string;
  /** The season of the den the scout held that rank in; null for a rank logged from before the portal. */
  scoutingYear: string | null;
  /** True for a prior or transfer rank an Admin logged (no adventure records behind it). */
  priorOrTransfer: boolean;
  note: string | null;
};

export type ScoutRankStatus = {
  rank: Rank;
  /** "Wolf". */
  rankLabel: string;
  progress: RankProgress;
  award: RankAwardInfo | null;
  /**
   * Every earlier rank badge on this scout's record, oldest first: earned in
   * an earlier den, or logged by an Admin as a prior/transfer rank. One Scout
   * row carries all of them (Promote Den moves the scout, it doesn't copy).
   */
  previous: PreviousRank[];
};

/**
 * Rank status for every scout named, keyed by scout id — for their current
 * den's rank, or the rank `rankFor` names (a past den's page shows that den's
 * rank). Ids are deduped before any `in:` list (a repeated id breaks included
 * relations on adapter-pg). Callers decide who may see which scouts — this
 * reads whatever it's given.
 */
export async function loadRankStatuses(
  scoutIds: readonly string[],
  rankFor?: ReadonlyMap<string, Rank>,
): Promise<Map<string, ScoutRankStatus>> {
  const ids = [...new Set(scoutIds)];
  const result = new Map<string, ScoutRankStatus>();
  if (ids.length === 0) return result;

  const scouts = await prisma.scout.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      den: { select: { rank: true } },
      enrollments: { select: { den: { select: { rank: true, scoutingYear: true } } } },
      rankAwards: { include: { updatedByUser: { select: { displayName: true } } } },
    },
  });
  const rankOf = (s: (typeof scouts)[number]) => rankFor?.get(s.id) ?? s.den.rank;
  const progress = await rankProgressFor(
    prisma,
    scouts.map((s) => ({ id: s.id, rank: rankOf(s) })),
  );

  for (const scout of scouts) {
    const rank = rankOf(scout);
    const award = scout.rankAwards.find((a) => a.rank === rank) ?? null;
    const yearOfRank = new Map<Rank, string>();
    for (const e of scout.enrollments) {
      const seen = yearOfRank.get(e.den.rank);
      // A scout repeating a rank was in two dens of it; the later one is when they finished.
      if (!seen || e.den.scoutingYear > seen) yearOfRank.set(e.den.rank, e.den.scoutingYear);
    }
    // Ranks before this one — a past den's card (Lion) doesn't list the Tiger badge earned after it.
    const previous: PreviousRank[] = scout.rankAwards
      .filter((a) => RANK_ORDER.indexOf(a.rank) < RANK_ORDER.indexOf(rank))
      .map((a) => ({
        rank: a.rank,
        rankLabel: RANK_INFO[a.rank].label,
        awardedDate: toDateOnlyString(a.awardedDate) as string,
        scoutingYear: yearOfRank.get(a.rank) ?? null,
        priorOrTransfer: a.origin === "PRIOR_OR_TRANSFER",
        note: a.note,
      }))
      .sort((a, b) => a.awardedDate.localeCompare(b.awardedDate));
    result.set(scout.id, {
      rank,
      rankLabel: RANK_INFO[rank].label,
      progress: progress.get(scout.id)!,
      award: award
        ? {
            awardedDate: toDateOnlyString(award.awardedDate) as string,
            updatedAt: award.updatedAt.toISOString(),
            enteredBy: award.updatedByUser?.displayName ?? null,
            note: award.note,
          }
        : null,
      previous,
    });
  }
  return result;
}
