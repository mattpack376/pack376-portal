import "server-only";
import type { SessionPayload } from "@/lib/session";
import { canViewPendingAwards, pendingAwardsDenIds } from "@/lib/authorize";
import { loadAdvancementAudit, parseAdvancementAuditFilters } from "@/lib/advancementAuditData";
import { scoutingYearForDate } from "@/lib/attendanceSchedule";
import { todayDateOnly } from "@/lib/dateOnly";
import {
  adventureNameOptions,
  filterPendingItems,
  toPendingItems,
  type PendingAwardFilters,
} from "@/lib/pendingAwardsRules";

/*
 * Loads Pending Awards: every completed-but-not-awarded adventure and earned,
 * unawarded rank badge of the active scouts in the dens the viewer may award —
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
  const { awardable, heldBack } = toPendingItems(records);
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
    /** Unfiltered — every scout's items ready for award, whatever season or rank. */
    readyForAwardTotal: awardable.filter((i) => i.auditStatus === "READY_FOR_AWARD").length,
  };
}
