import Link from "next/link";
import SaveButton from "@/components/SaveButton";
import ConfirmSubmitButton from "@/components/ConfirmSubmitButton";
import { notFound } from "next/navigation";
import { requireDuesViewSession } from "@/lib/authorize";
import { getScoutDuesDetail, formatCents } from "@/lib/duesData";
import { formatAuditTooltip } from "@/lib/auditTooltip";
import { denDisplayName } from "@/lib/rankConfig";
import { addDuesPaymentAction, deleteDuesPaymentAction, setScoutDuesOverrideAction } from "@/lib/actions/dues";
import { todayDateOnlyString } from "@/lib/dateOnly";

export default async function AdminScoutDuesPage({
  params,
  searchParams,
}: {
  params: Promise<{ scoutId: string }>;
  searchParams: Promise<{ year?: string | string[] }>;
}) {
  // Junior Admin and Committee Member see the balance and history; only
  // Admin changes the rate or records and deletes payments.
  const session = await requireDuesViewSession();
  const canEdit = session.role === "ADMIN";
  const { scoutId } = await params;
  const { year } = await searchParams;
  const data = await getScoutDuesDetail(scoutId, typeof year === "string" ? year : null);
  if (!data) notFound();

  const { scout, den, scoutingYear, years, standardAmountCents, amountCents, overrideCents, paidCents, remainingCents, payments } = data;

  return (
    <>
      <div className="section-head">
        <div className="eyebrow">
          <Link href={`/portal/admin/dues?year=${encodeURIComponent(scoutingYear)}`}>← Dues</Link>
        </div>
        <h2>{scout.firstName} {scout.lastName}</h2>
        <p>{denDisplayName(den.rank, scoutingYear, den.label)}</p>
      </div>

      {years.length > 1 && (
        // One scout row from Lion to Arrow of Light, so each season's fee and
        // payments are kept apart — this picks which one the page shows.
        <form className="form-row" style={{ marginBottom: 24, alignItems: "flex-end" }}>
          <div className="form-field" style={{ marginBottom: 0 }}>
            <label htmlFor="year">Scouting Year</label>
            <select id="year" name="year" defaultValue={scoutingYear}>
              {years.map((y) => (
                <option key={y} value={y}>{y}</option>
              ))}
            </select>
          </div>
          <button type="submit" className="btn btn-quiet">Go</button>
        </form>
      )}

      <div className="info-card" style={{ maxWidth: 420, marginBottom: 24 }}>
        <h3>Balance</h3>
        {amountCents === null ? (
          <p>The season fee hasn&apos;t been set yet for {scoutingYear}.</p>
        ) : (
          <p>
            Paid {formatCents(paidCents)} of {formatCents(amountCents)}
            {remainingCents !== null && remainingCents > 0 && ` — ${formatCents(remainingCents)} remaining`}
            {remainingCents !== null && remainingCents === 0 && " — paid in full"}
            {remainingCents !== null && remainingCents < 0 && ` — overpaid by ${formatCents(-remainingCents)}`}
          </p>
        )}
      </div>

      <div className="info-card" style={{ maxWidth: 420, marginBottom: 24 }}>
        <h3>Custom Rate (Sibling Discount, etc.)</h3>
        <p>
          Standard fee is {standardAmountCents === null ? "not set" : formatCents(standardAmountCents)}.
          {overrideCents !== null && ` This scout is set to ${formatCents(overrideCents)} instead.`}
        </p>
        {canEdit && (
        <form action={setScoutDuesOverrideAction} style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
          <input type="hidden" name="scoutId" value={scout.id} />
          <input type="hidden" name="scoutingYear" value={scoutingYear} />
          <div className="form-field" style={{ marginBottom: 0, flex: "1 1 230px" }}>
            <label htmlFor="overrideAmount">Amount ($)</label>
            <input
              id="overrideAmount"
              name="amount"
              type="number"
              inputMode="decimal"
              min="0"
              step="0.01"
              placeholder="Leave blank for standard fee"
              defaultValue={overrideCents === null ? "" : (overrideCents / 100).toFixed(2)}
            />
          </div>
          <SaveButton className="btn btn-primary">Save</SaveButton>
        </form>
        )}
      </div>

      {canEdit && (
      <div className="info-card" style={{ maxWidth: 420, marginBottom: 24 }}>
        <h3>Record a Payment</h3>
        <form action={addDuesPaymentAction} style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-end" }}>
          <input type="hidden" name="scoutId" value={scout.id} />
          <input type="hidden" name="scoutingYear" value={scoutingYear} />
          <div className="form-field" style={{ marginBottom: 0, flex: "1 1 100px" }}>
            <label htmlFor="amount">Amount ($)</label>
            <input id="amount" name="amount" type="number" inputMode="decimal" min="0.01" step="0.01" required />
          </div>
          <div className="form-field" style={{ marginBottom: 0, flex: "1 1 140px" }}>
            <label htmlFor="paidOn">Date</label>
            <input id="paidOn" name="paidOn" type="date" defaultValue={todayDateOnlyString()} />
          </div>
          <div className="form-field" style={{ marginBottom: 0, flex: "1 1 160px" }}>
            <label htmlFor="note">Note (optional)</label>
            <input id="note" name="note" type="text" placeholder="Cash, check #, Venmo…" />
          </div>
          <button type="submit" className="btn btn-primary">Add Payment</button>
        </form>
      </div>
      )}

      <h3 style={{ marginBottom: 10 }}>Payment History</h3>
      {payments.length === 0 ? (
        <p>No payments recorded yet.</p>
      ) : (
        <div className="table-scroll">
        <table className="data-table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Amount</th>
              <th>Note</th>
              {canEdit && <th></th>}
            </tr>
          </thead>
          <tbody>
            {payments.map((payment) => (
              <tr key={payment.id}>
                <td
                  className="audit-hover"
                  data-audit={formatAuditTooltip("Recorded", payment.createdAt, payment.recordedByUsername)}
                >
                  {payment.paidOn.toLocaleDateString("en-US", { timeZone: "UTC" })}
                </td>
                <td data-label="Amount">{formatCents(payment.amountCents)}</td>
                <td data-label="Note" className="cell-block">{payment.note || "—"}</td>
                {canEdit && (
                <td className="actions">
                  <form action={deleteDuesPaymentAction}>
                    <input type="hidden" name="paymentId" value={payment.id} />
                    <input type="hidden" name="scoutId" value={scout.id} />
                    <ConfirmSubmitButton
                      className="btn btn-danger btn-small"
                      pendingLabel="Deleting…"
                      message={`Delete the ${formatCents(payment.amountCents)} dues payment from ${payment.paidOn.toLocaleDateString("en-US", { timeZone: "UTC" })}? It comes off this scout's balance and can't be undone here. ⚠ The payment record will be kept under Admin → Payment Records, where you can mark it refunded, kept by the pack, or entered by mistake.`}
                    >
                      Delete
                    </ConfirmSubmitButton>
                  </form>
                </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}
    </>
  );
}
