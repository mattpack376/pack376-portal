import Link from "next/link";
import SaveButton from "@/components/SaveButton";
import FileExportButton from "@/components/FileExportButton";
import { canExportDues, requireDuesViewSession } from "@/lib/authorize";
import { getDuesScoutingYears, getDuesOverview, formatCents } from "@/lib/duesData";
import { RANK_INFO } from "@/lib/rankConfig";
import { setDuesAmountAction } from "@/lib/actions/dues";
import { paymentStatus, paymentRowClass } from "@/lib/paymentStatus";

export default async function AdminDuesPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string }>;
}) {
  // Junior Admin and Committee Member read this page; only Admin sets fees.
  const session = await requireDuesViewSession();
  const canEdit = session.role === "ADMIN";
  const canExport = canExportDues(session);
  const years = await getDuesScoutingYears();
  const { year: requestedYear } = await searchParams;
  const scoutingYear = requestedYear && years.includes(requestedYear) ? requestedYear : years[0];

  if (!scoutingYear) {
    return <div className="info-card">No dens exist yet — create one from the Dashboard first.</div>;
  }

  const { amountCents, dens } = await getDuesOverview(scoutingYear);

  const allScouts = dens.flatMap((den) => den.scouts);
  const totalDuesCents = amountCents === null
    ? null
    : allScouts.reduce((sum, s) => sum + (s.dueCents ?? amountCents), 0);
  const collectedCents = allScouts.reduce((sum, s) => sum + s.paidCents, 0);

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">Dues</div>
          <h2>Dues Tracking</h2>
        </div>
        <form style={{ display: "flex", gap: 10, alignItems: "flex-end" }}>
          <div className="form-field" style={{ marginBottom: 0 }}>
            <label htmlFor="year">Scouting Year</label>
            <select id="year" name="year" defaultValue={scoutingYear}>
              {years.map((y) => (
                <option key={y} value={y}>{y}</option>
              ))}
            </select>
          </div>
          <button type="submit" className="btn btn-quiet">
            Go
          </button>
        </form>
      </div>

      {canExport && (
        // Admin only: Junior Admin and Committee Member read this page but don't take a copy away. The routes check it too.
        <p style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginTop: -16, marginBottom: 24 }}>
          <FileExportButton
            href={`/api/dues/export/pdf?year=${encodeURIComponent(scoutingYear)}`}
            label="Export PDF"
            className="btn btn-quiet btn-small"
          />
          <FileExportButton
            href={`/api/dues/export?year=${encodeURIComponent(scoutingYear)}`}
            label="Export CSV"
            className="btn btn-quiet btn-small"
          />
          <FileExportButton
            href={`/api/dues/export/payments?year=${encodeURIComponent(scoutingYear)}`}
            label="Payments CSV"
            className="btn btn-quiet btn-small"
          />
        </p>
      )}

      <div className="card-row">
        <div className="info-card">
          <h3>Season Fee — {scoutingYear}</h3>
          <p>
            {amountCents === null
              ? canEdit
              ? "Not set yet. Enter the amount once the pack decides on it."
              : "Not set yet."
              : `Current fee: ${formatCents(amountCents)} per scout.`}
          </p>
          {canEdit && (
          <form action={setDuesAmountAction} style={{ display: "flex", gap: 10, alignItems: "flex-end" }}>
            <input type="hidden" name="scoutingYear" value={scoutingYear} />
            <div className="form-field" style={{ marginBottom: 0, flex: 1 }}>
              <label htmlFor="amount">Amount ($)</label>
              <input
                id="amount"
                name="amount"
                type="number"
                inputMode="decimal"
                min="0"
                step="0.01"
                defaultValue={amountCents === null ? "" : (amountCents / 100).toFixed(2)}
                required
              />
            </div>
            <SaveButton className="btn btn-primary">Save</SaveButton>
          </form>
          )}
        </div>

        <div className="info-card">
          <h3>Total Dues to be Collected</h3>
          <p style={{ fontSize: 28, fontWeight: 700, color: "var(--scout-blue)", margin: 0 }}>
            {totalDuesCents === null ? "—" : formatCents(totalDuesCents)}
          </p>
          <p>
            {allScouts.length} scout{allScouts.length === 1 ? "" : "s"}
            {amountCents === null ? " (fee not set)" : ""}
          </p>
        </div>

        <div className="info-card">
          <h3>Collected So Far</h3>
          <p style={{ fontSize: 28, fontWeight: 700, color: "var(--scout-blue)", margin: 0 }}>
            {formatCents(collectedCents)}
          </p>
          <p>
            {totalDuesCents === null
              ? "Fee not set"
              : `${formatCents(Math.max(totalDuesCents - collectedCents, 0))} remaining`}
          </p>
        </div>
      </div>

      {dens.length === 0 && <div className="info-card">No dens for this scouting year.</div>}

      {dens.map((den) => (
        <div key={den.id} style={{ marginBottom: 28 }}>
          <h3 style={{ fontSize: 17, marginBottom: 10 }}>
            {RANK_INFO[den.rank].label}{den.label ? ` ${den.label}` : ""}
          </h3>
          {den.scouts.length === 0 ? (
            <p>No scouts in this den yet.</p>
          ) : (
            <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Due</th>
                  <th>Paid</th>
                  <th>Remaining</th>
                  <th>Status</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {den.scouts.map((scout) => {
                  const status = paymentStatus(scout.remainingCents, scout.paidCents);
                  return (
                    <tr key={scout.id} className={paymentRowClass(scout.remainingCents, scout.paidCents)}>
                      <td>{scout.firstName} {scout.lastName}</td>
                      <td data-label="Due">
                        {scout.dueCents === null ? "—" : formatCents(scout.dueCents)}
                        {scout.isOverridden && (
                          <span className="badge-pill badge-junior" style={{ marginLeft: 6, fontSize: 11 }}>
                            custom
                          </span>
                        )}
                      </td>
                      <td data-label="Paid">{formatCents(scout.paidCents)}</td>
                      <td data-label="Remaining">{scout.remainingCents === null ? "—" : formatCents(scout.remainingCents)}</td>
                      <td data-label="Status"><span className={`badge-pill ${status.cls}`}>{status.label}</span></td>
                      <td className="actions">
                        <Link
                          className="btn btn-quiet btn-small"
                          href={`/portal/admin/dues/${scout.id}?year=${encodeURIComponent(scoutingYear)}`}
                        >
                          {canEdit ? "Manage" : "View"}
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
          )}
        </div>
      ))}
    </>
  );
}
