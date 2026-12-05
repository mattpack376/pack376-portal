import Link from "next/link";
import { isAdvancementAuditEditor, requirePendingAwardsSession } from "@/lib/authorize";
import { loadPendingAwards } from "@/lib/pendingAwardsData";
import {
  AWARD_TYPE_FILTERS,
  parsePendingAwardFilters,
  pendingAwardQuery,
  type PendingAwardSearchParams,
} from "@/lib/pendingAwardsRules";
import PendingAwardsView from "@/components/PendingAwardsView";
import AwardsTabs from "@/components/AwardsTabs";

/**
 * Pending Awards: every adventure, rank badge and special award scouts have
 * finished but not been handed yet, by scout or by award, with a bulk "Mark as Awarded" for
 * after a pack meeting and a Scout Shop shopping list (CSV/PDF: how many of
 * each to buy, plus a hand-out checklist in the PDF) on both views.
 *
 * Admin, Junior Admin and Committee Member see every den; a Den Leader their
 * own. Filters are search params on a plain GET form, like the audit page;
 * picking and awarding happen in PendingAwardsView.
 */
export default async function PendingAwardsPage({ searchParams }: { searchParams: Promise<PendingAwardSearchParams> }) {
  const session = await requirePendingAwardsSession();
  const filters = parsePendingAwardFilters(await searchParams);
  const data = await loadPendingAwards(session, filters);

  const allDens = session.role !== "DEN";
  // Only Admin and Junior Admin reach the audit page; everyone else gets no link to it.
  const canSeeAudit = isAdvancementAuditEditor(session);
  const denHref = (denId: string) => (allDens ? `/portal/admin/dens/${denId}` : `/portal/den?denId=${denId}`);
  const hasFilters = !!(filters.denId || filters.adventure || filters.before || filters.type !== "all");

  return (
    <>
      <div className="section-head">
        <div className="eyebrow">Advancement</div>
        <h2>Pending Awards</h2>
        <p>
          Adventures, rank badges and special awards scouts have earned but haven&apos;t been handed yet — this season&apos;s, and anything still
          waiting from an earlier rank. After a pack meeting, tick what
          was given out and mark it awarded in one go. <strong>Shopping list</strong> downloads what to buy at the Scout Shop; the PDF
          also has a hand-out checklist for the meeting. Mark items <strong>Purchased</strong> once bought, and the shopping list
          stops counting them.
        </p>
      </div>

      <AwardsTabs current="pending" />

      <form method="get" className="info-card no-print" style={{ marginBottom: 20, padding: 20 }}>
        <div className="form-row" style={{ marginBottom: 0, alignItems: "flex-end" }}>
          {data.dens.length > 1 && (
            <div className="form-field">
              <label htmlFor="pa-den">Den</label>
              <select id="pa-den" name="denId" defaultValue={filters.denId ?? ""}>
                <option value="">All dens</option>
                {data.dens.map((den) => (
                  <option key={den.id} value={den.id}>
                    {den.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="form-field">
            <label htmlFor="pa-type">Award type</label>
            <select id="pa-type" name="type" defaultValue={filters.type}>
              {Object.entries(AWARD_TYPE_FILTERS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className="form-field">
            <label htmlFor="pa-adventure">Adventure</label>
            <select id="pa-adventure" name="adventure" defaultValue={filters.adventure ?? ""}>
              <option value="">Every adventure</option>
              {/* Keeps a chosen name that has since run out, so the filter still reads what it is. */}
              {[...new Set([...(filters.adventure ? [filters.adventure] : []), ...data.adventureNames])]
                .sort((a, b) => a.localeCompare(b))
                .map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
            </select>
          </div>
          <div className="form-field">
            <label htmlFor="pa-before">Completed on or before</label>
            <input id="pa-before" name="before" type="date" defaultValue={filters.before ?? ""} />
          </div>
          <div className="form-field" style={{ flexGrow: 0 }}>
            <button className="btn btn-primary btn-small" type="submit">
              Apply
            </button>
          </div>
          {hasFilters && (
            <div className="form-field" style={{ flexGrow: 0 }}>
              <Link className="btn btn-quiet btn-small" href="/portal/awards">
                Clear
              </Link>
            </div>
          )}
        </div>
      </form>

      <PendingAwardsView
        // A new filter is a new list: start its selection afresh.
        key={pendingAwardQuery(filters).toString()}
        items={data.items}
        heldBack={data.heldBack}
        hasFilters={hasFilters}
        readyForAwardTotal={data.readyForAwardTotal}
        exportQuery={pendingAwardQuery(filters).toString()}
        ranksExportQuery={new URLSearchParams(filters.denId ? { denId: filters.denId } : {}).toString()}
        auditHref={canSeeAudit ? `/portal/audits/advancement?year=${data.year}&status=review` : null}
        denLinks={Object.fromEntries(data.dens.map((d) => [d.id, denHref(d.id)]))}
      />
    </>
  );
}
