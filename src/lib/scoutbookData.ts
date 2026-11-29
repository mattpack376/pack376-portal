import "server-only";
import { prisma } from "@/lib/prisma";
import type { SessionPayload } from "@/lib/session";
import type { Rank } from "@/generated/prisma/enums";
import { canViewPendingAwards, pendingAwardsDenIds } from "@/lib/authorize";
import { toDateOnlyString } from "@/lib/dateOnly";
import { RANK_INFO, RANK_ORDER } from "@/lib/rankConfig";
import { rankBadgeName } from "@/lib/advancementAuditRules";
import { rankProgressFor } from "@/lib/rankStatus";
import { SPECIAL_AWARD_CATEGORY_LABELS } from "@/lib/specialAwardRules";
import {
  filterScoutbookItems,
  scoutbookStatus,
  sortScoutbookItems,
  type ScoutbookFilters,
  type ScoutbookItem,
} from "@/lib/scoutbookRules";

/*
 * Loads Scoutbook Plus Sync: every earned adventure, awarded rank badge and
 * special award of the scouts whose current den the viewer may see (Pending
 * Awards' dens: every den for Admin, Junior Admin and Committee, a Den
 * Leader's own), with where each stands in Scoutbook. Inactive and graduated
 * scouts stay on the list — their records may still need typing in.
 * A prior/transfer rank was entered by the pack it came from, so it's left off.
 */
export async function loadScoutbookSync(session: SessionPayload, filters: ScoutbookFilters) {
  if (!canViewPendingAwards(session)) throw new Error("Not authorized.");
  const denIds = pendingAwardsDenIds(session);

  const scouts = await prisma.scout.findMany({
    where: denIds === "all" ? {} : { denId: { in: denIds } },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      scouterId: true,
      active: true,
      graduatedOn: true,
      den: { select: { id: true, rank: true, label: true, scoutingYear: true } },
      records: {
        where: { OR: [{ completed: true }, { scoutbookRecordedAt: { not: null } }] },
        select: {
          id: true,
          completed: true,
          completedDate: true,
          awardedDate: true,
          note: true,
          scoutbookRecordedAt: true,
          scoutbookAwardRecorded: true,
          scoutbookRecordedByUser: { select: { displayName: true } },
          adventure: { select: { name: true, rank: true, type: true, sortOrder: true } },
        },
      },
      rankAwards: {
        where: { origin: "PORTAL" },
        select: {
          id: true,
          rank: true,
          awardedDate: true,
          note: true,
          scoutbookRecordedAt: true,
          scoutbookRecordedByUser: { select: { displayName: true } },
        },
      },
      specialAwards: {
        select: {
          id: true,
          name: true,
          category: true,
          earnedDate: true,
          awardedDate: true,
          note: true,
          scoutbookRecordedAt: true,
          scoutbookAwardRecorded: true,
          scoutbookRecordedByUser: { select: { displayName: true } },
        },
      },
    },
  });

  // The day each awarded badge was earned, one progress read per rank.
  const earnedOn = new Map<string, string | null>();
  const awardsByRank = new Map<Rank, string[]>();
  for (const s of scouts) for (const a of s.rankAwards) awardsByRank.set(a.rank, [...(awardsByRank.get(a.rank) ?? []), s.id]);
  for (const [rank, ids] of awardsByRank) {
    const progress = await rankProgressFor(prisma, ids.map((id) => ({ id, rank })));
    for (const [scoutId, p] of progress) earnedOn.set(`${scoutId}:${rank}`, p.earnedDate);
  }

  const denRows = new Map<string, { id: string; rank: Rank; label: string; scoutingYear: string }>();
  for (const s of scouts) denRows.set(s.den.id, s.den);
  const severalYears = new Set([...denRows.values()].map((d) => d.scoutingYear)).size > 1;
  const denName = (d: { rank: Rank; label: string; scoutingYear: string }) =>
    `${RANK_INFO[d.rank].label}${d.label ? ` ${d.label}` : ""} Den${severalYears ? ` ${d.scoutingYear}` : ""}`;
  const dens = [...denRows.values()]
    .sort((a, b) => RANK_ORDER.indexOf(a.rank) - RANK_ORDER.indexOf(b.rank) || b.scoutingYear.localeCompare(a.scoutingYear) || a.label.localeCompare(b.label))
    .map((d) => ({ id: d.id, name: denName(d) }));
  const denOrder = new Map(dens.map((d, i) => [d.id, i]));

  const items: ScoutbookItem[] = [];
  for (const s of scouts) {
    const base = {
      scoutId: s.id,
      firstName: s.firstName,
      lastName: s.lastName,
      scouterId: s.scouterId?.trim() || null,
      denId: s.den.id,
      denName: denName(s.den),
      scoutState: s.graduatedOn ? "Graduated" : s.active ? null : "Inactive",
    };
    for (const r of s.records) {
      const awardedDate = toDateOnlyString(r.awardedDate);
      const recordedAt = toDateOnlyString(r.scoutbookRecordedAt);
      const status = scoutbookStatus({ earned: r.completed, awardedDate, recordedAt, awardRecorded: r.scoutbookAwardRecorded });
      if (!status) continue;
      items.push({
        ...base,
        key: `a:${r.id}`,
        kind: "adventure",
        rank: r.adventure.rank,
        itemName: r.adventure.name,
        typeLabel: r.adventure.type === "REQUIRED" ? "Required adventure" : "Elective adventure",
        sortOrder: r.adventure.sortOrder,
        earnedDate: toDateOnlyString(r.completedDate),
        awardedDate: r.completed ? awardedDate : null,
        note: r.note,
        recordedAt,
        recordedBy: r.scoutbookRecordedByUser?.displayName ?? null,
        status,
      });
    }
    for (const a of s.rankAwards) {
      const recordedAt = toDateOnlyString(a.scoutbookRecordedAt);
      const awardedDate = toDateOnlyString(a.awardedDate);
      items.push({
        ...base,
        key: `r:${a.id}`,
        kind: "rank",
        rank: a.rank,
        itemName: rankBadgeName(RANK_INFO[a.rank].label),
        typeLabel: "Rank badge",
        sortOrder: -1,
        earnedDate: earnedOn.get(`${s.id}:${a.rank}`) ?? null,
        awardedDate,
        note: a.note,
        recordedAt,
        recordedBy: a.scoutbookRecordedByUser?.displayName ?? null,
        status: scoutbookStatus({ earned: true, awardedDate, recordedAt, awardRecorded: !!recordedAt })!,
      });
    }
    for (const a of s.specialAwards) {
      const recordedAt = toDateOnlyString(a.scoutbookRecordedAt);
      const awardedDate = toDateOnlyString(a.awardedDate);
      items.push({
        ...base,
        key: `s:${a.id}`,
        kind: "special",
        rank: s.den.rank,
        itemName: a.name,
        typeLabel: SPECIAL_AWARD_CATEGORY_LABELS[a.category],
        sortOrder: 10_000,
        earnedDate: toDateOnlyString(a.earnedDate),
        awardedDate,
        note: a.note,
        recordedAt,
        recordedBy: a.scoutbookRecordedByUser?.displayName ?? null,
        status: scoutbookStatus({ earned: true, awardedDate, recordedAt, awardRecorded: a.scoutbookAwardRecorded })!,
      });
    }
  }
  sortScoutbookItems(items, denOrder);

  const toDo = items.filter((i) => i.status !== "ENTERED");
  return {
    dens,
    items: filterScoutbookItems(items, filters),
    counts: {
      toDo: toDo.length,
      notEntered: toDo.filter((i) => i.status === "NOT_ENTERED").length,
      awardToAdd: toDo.filter((i) => i.status === "AWARD_TO_ADD").length,
      unchecked: toDo.filter((i) => i.status === "UNCHECKED").length,
      /** Scouts with something to enter and no Scouter ID# on file. */
      missingIdScouts: new Set(toDo.filter((i) => !i.scouterId).map((i) => i.scoutId)).size,
    },
  };
}
