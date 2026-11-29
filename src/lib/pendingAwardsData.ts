import "server-only";
import type { SessionPayload } from "@/lib/session";
import { canViewPendingAwards, pendingAwardsDenIds } from "@/lib/authorize";
import { loadAdvancementAudit, parseAdvancementAuditFilters } from "@/lib/advancementAuditData";
import { scoutingYearForDate } from "@/lib/attendanceSchedule";
import { todayDateOnly, toDateOnlyString } from "@/lib/dateOnly";
import { prisma } from "@/lib/prisma";
import {
  adventureNameOptions,
  filterPendingItems,
  pendingAwardKey,
  sortItems,
  specialItemId,
  toPendingItems,
  type PendingAwardFilters,
  type PendingAwardItem,
} from "@/lib/pendingAwardsRules";

/*
 * Loads Pending Awards: every completed-but-not-awarded adventure, earned,
 * unawarded rank badge and special award of the active scouts in the dens the viewer may award —
 * whatever season or rank it's from — through the audit page's own loader (so
 * "Ready for award" means the same thing on both pages), then the screen's
 * filters. Active scouts only — the audit loader already leaves
 * inactive scouts out. Throws for a role that has no access, so a caller that
 * forgot its guard still gets nothing.
 */
export async function loadPendingAwards(session: SessionPayload, filters: PendingAwardFilters, now: Date = new Date()) {
  if (!canViewPendingAwards(session)) throw new Error("Not authorized.");
  const denIds = pendingAwardsDenIds(session);
  const year = scoutingYearForDate(todayDateOnly(now));

  // "current": every active scout in the viewer's dens now, across every rank
  // they've held — not just this scouting year's dens, which hid summer-promoted
  // dens and anything left unawarded from the rank before.
  const { records, dens } = await loadAdvancementAudit(session, parseAdvancementAuditFilters({ year }, now), {
    denIds,
    scope: "current",
  });
  const pendingItems = toPendingItems(records);
  const heldBack = pendingItems.heldBack;
  const awardable = sortItems([...pendingItems.awardable, ...(await pendingSpecialAwards(denIds, dens))]);
  /*
   * The records are already limited to the viewer's dens, so a den filter for
   * any other den (an old link, a hand-edited URL) simply matches nothing.
   */
  return {
    year,
    dens,
    /** Every adventure name with something pending in the chosen den, for the dropdown. */
    adventureNames: adventureNameOptions(filterPendingItems(awardable, { denId: filters.denId, type: filters.type, adventure: null, before: null })),
    items: filterPendingItems(awardable, filters),
    heldBack: filterPendingItems(heldBack, filters),
    /** Unfiltered — every scout's items ready for award, whatever season or rank (the audit page's number, so no special awards). */
    readyForAwardTotal: awardable.filter((i) => i.auditStatus === "READY_FOR_AWARD" && i.kind !== "special").length,
  };
}

/**
 * Special awards earned but not yet handed out, for the active scouts whose
 * current den is one of the viewer's — filed under that den, like their rank.
 * There's no audit check behind them, so each is simply ready for award.
 */
async function pendingSpecialAwards(
  denIds: "all" | string[],
  dens: readonly { id: string; name: string; rank: PendingAwardItem["rank"] }[],
): Promise<PendingAwardItem[]> {
  const denById = new Map(dens.map((d) => [d.id, d]));
  const rows = await prisma.scoutSpecialAward.findMany({
    where: {
      awardedDate: null,
      scout: { active: true, ...(denIds === "all" ? {} : { denId: { in: denIds } }) },
    },
    select: {
      id: true,
      name: true,
      category: true,
      earnedDate: true,
      purchasedAt: true,
      scout: { select: { id: true, firstName: true, lastName: true, denId: true } },
    },
  });
  return rows.flatMap((r) => {
    const den = denById.get(r.scout.denId);
    if (!den) return [];
    const adventureId = specialItemId(r.id);
    return [
      {
        kind: "special" as const,
        key: pendingAwardKey(r.scout.id, adventureId),
        scoutId: r.scout.id,
        scoutName: `${r.scout.firstName} ${r.scout.lastName}`.trim(),
        denId: den.id,
        denName: den.name,
        rank: den.rank,
        adventureId,
        adventureName: r.name,
        adventureType: null,
        specialCategory: r.category,
        // After the den's adventures.
        sortOrder: 10_000,
        completedDate: toDateOnlyString(r.earnedDate) as string,
        purchasedAt: toDateOnlyString(r.purchasedAt),
        auditStatus: "READY_FOR_AWARD" as const,
        discrepancies: [],
      },
    ];
  });
}
