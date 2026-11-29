import Link from "next/link";
import { canMarkScoutbook, requirePendingAwardsSession } from "@/lib/authorize";
import { loadScoutbookSync } from "@/lib/scoutbookData";
import {
  SCOUTBOOK_STATUS_FILTERS,
  SCOUTBOOK_TYPE_FILTERS,
  parseScoutbookFilters,
  scoutbookQuery,
  type ScoutbookSearchParams,
} from "@/lib/scoutbookRules";
import ScoutbookSyncView from "@/components/ScoutbookSyncView";
import AwardsTabs from "@/components/AwardsTabs";

/**
 * Scoutbook Plus Sync: what's been earned here and still has to be typed into
 * Scouting America's Scoutbook Plus, and a CSV to type from. Entirely manual —
 * nothing here connects to Scoutbook. Admin, Junior Admin and Committee Member
 * see every den and mark items entered; a Den Leader sees their den's list and
 * CSV, read-only.
 */
export default async function ScoutbookSyncPage({ searchParams }: { searchParams: Promise<ScoutbookSearchParams> }) {
  const session = await requirePendingAwardsSession();
  const filters = parseScoutbookFilters(await searchParams);
  const data = await loadScoutbookSync(session, filters);
  const canMark = canMarkScoutbook(session);
  const hasFilters = !!(filters.denId || filters.type !== "all" || filters.status !== "todo" || filters.missingId);
  const query = scoutbookQuery(filters).toString();

  return (
    <>
      <div className="section-head">
        <div className="eyebrow">Advancement</div>
        <h2>Scoutbook Plus Sync</h2>
        <p>
          Everything earned in the portal that still needs typing into Scoutbook Plus. Download the <strong>Scoutbook CSV</strong>{" "}
          to work from, enter the items there, then {canMark ? "tick them here and mark them entered" : "ask an Admin or Committee Member to mark them entered"}.
          Nothing here connects to Scoutbook — it&apos;s a checklist.
        </p>
      </div>

      <AwardsTabs current="scoutbook" />

      <div className="aa-metrics" role="list">
        <div role="listitem" className="aa-metric">
          <span className="aa-metric-value">{data.counts.notEntered}</span>
          <span className="aa-metric-label">Not entered</span>
        </div>
        <div role="listitem" className="aa-metric">
          <span className="aa-metric-value">{data.counts.awardToAdd}</span>
          <span className="aa-metric-label">Award date to add</span>
        </div>
        {data.counts.unchecked > 0 && (
          <div role="listitem" className="aa-metric aa-metric-review">
            <span className="aa-metric-value">{data.counts.unchecked}</span>
            <span className="aa-metric-label">Unchecked since entry</span>
            <span className="aa-metric-sub">fix in Scoutbook Plus</span>
          </div>
        )}
        {data.counts.missingIdScouts > 0 && (
          <div role="listitem" className="aa-metric aa-metric-review">
            <span className="aa-metric-value">{data.counts.missingIdScouts}</span>
            <span className="aa-metric-label">Scouts missing a Scouter ID#</span>
            <Link
              className="btn btn-small btn-quiet sb-show-missing no-print"
              href={`/portal/awards/scoutbook?${new URLSearchParams({ ...Object.fromEntries(scoutbookQuery(filters)), missingId: "1" })}`}
            >
              Show them
            </Link>
          </div>
        )}
      </div>

      <form method="get" className="info-card no-print" style={{ marginBottom: 20, padding: 20 }}>
        <div className="form-row" style={{ marginBottom: 0, alignItems: "flex-end" }}>
          {data.dens.length > 1 && (
            <div className="form-field">
              <label htmlFor="sb-den">Den</label>
              <select id="sb-den" name="denId" defaultValue={filters.denId ?? ""}>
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
            <label htmlFor="sb-type">Type</label>
            <select id="sb-type" name="type" defaultValue={filters.type}>
              {Object.entries(SCOUTBOOK_TYPE_FILTERS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className="form-field">
            <label htmlFor="sb-status">Show</label>
            <select id="sb-status" name="status" defaultValue={filters.status}>
              {Object.entries(SCOUTBOOK_STATUS_FILTERS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className="form-field sb-missing-filter" style={{ flexGrow: 0 }}>
            <label className="pa-group-check">
              <input type="checkbox" name="missingId" value="1" defaultChecked={filters.missingId} />
              <span>Only missing Scouter ID#</span>
            </label>
          </div>
          <div className="form-field" style={{ flexGrow: 0 }}>
            <button className="btn btn-primary btn-small" type="submit">
              Apply
            </button>
          </div>
          {hasFilters && (
            <div className="form-field" style={{ flexGrow: 0 }}>
              <Link className="btn btn-quiet btn-small" href="/portal/awards/scoutbook">
                Clear
              </Link>
            </div>
          )}
        </div>
      </form>

      <ScoutbookSyncView key={query} items={data.items} canMark={canMark} exportQuery={query} hasFilters={hasFilters} />
    </>
  );
}
