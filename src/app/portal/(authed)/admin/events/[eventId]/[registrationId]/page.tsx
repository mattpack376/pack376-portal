import Link from "next/link";
import SaveButton from "@/components/SaveButton";
import ConfirmSubmitButton from "@/components/ConfirmSubmitButton";
import { notFound } from "next/navigation";
import { requireEventsViewSession } from "@/lib/authorize";
import { getRegistrationDetail } from "@/lib/eventsData";
import { formatCents } from "@/lib/duesData";
import { formatAuditTooltip } from "@/lib/auditTooltip";
import { denDisplayName } from "@/lib/rankConfig";
import { formatDueDate } from "@/lib/deadlineCategories";
import { addEventPaymentAction, deleteEventPaymentAction, updateRegistrationAmountAction } from "@/lib/actions/events";
import { todayDateOnlyString } from "@/lib/dateOnly";
import ActionForm from "@/components/ActionForm";
import TripAdminForm from "@/components/TripAdminForm";
import SubmitButton from "@/components/SubmitButton";
import PermissionSlipDetail from "@/components/PermissionSlipDetail";
import { MAX_NOTE_LENGTH } from "@/lib/formValues";
import { registrationEditVersion } from "@/lib/eventEditVersion";

/**
 * Added to a payment's Delete prompt: deleting it doesn't lose the money
 * record (see src/lib/paymentRecords.ts).
 */
const KEPT_PAYMENT_NOTE =
  " The payment record will be kept under Admin → Payment Records, where you can mark it refunded or kept by the pack.";

export default async function AdminEventRegistrationPage({
  params,
}: {
  params: Promise<{ eventId: string; registrationId: string }>;
}) {
  // Junior Admin reads the balance and payment history; only Admin changes
  // the amount owed or records and deletes payments.
  const session = await requireEventsViewSession();
  const canEdit = session.role === "ADMIN";
  const { eventId, registrationId } = await params;

  const reg = await getRegistrationDetail(registrationId);
  if (!reg || reg.event.id !== eventId) notFound();

  return (
    <>
      <div className="section-head">
        <div className="eyebrow">
          <Link href={`/portal/admin/events/${eventId}`}>← {reg.event.title}</Link>
        </div>
        <h2>{reg.scout.firstName} {reg.scout.lastName}</h2>
        <p>
          {denDisplayName(reg.scout.den.rank, reg.scout.den.scoutingYear, reg.scout.den.label)} · {formatDueDate(reg.event.eventDate)}
        </p>
      </div>

      <PermissionSlipDetail registrationId={registrationId} isAdmin={canEdit} />

      <div className="info-card card-narrow" style={{ marginBottom: 24 }}>
        <h3>Balance</h3>
        <p>
          Paid {formatCents(reg.paidCents)} of {formatCents(reg.amountOwedCents)}
          {reg.remainingCents > 0 && ` — ${formatCents(reg.remainingCents)} remaining`}
          {reg.remainingCents === 0 && " — paid in full"}
          {reg.remainingCents < 0 && ` — overpaid by ${formatCents(-reg.remainingCents)}`}
        </p>
        {canEdit && (
        // TripAdminForm: a refusal is shown above the field. If another Admin
        // changed the amount since this page loaded (the version below no
        // longer matches), it says so and shows the current amount.
        <TripAdminForm action={updateRegistrationAmountAction}>
          <input type="hidden" name="registrationId" value={reg.id} />
          <input type="hidden" name="eventId" value={eventId} />
          <input type="hidden" name="version" value={registrationEditVersion(reg)} />
          <div style={{ display: "flex", gap: 12, alignItems: "flex-end", flexWrap: "wrap" }}>
            <div className="form-field" style={{ marginBottom: 0, flex: "1 1 140px" }}>
              <label htmlFor="amountOwed">Amount Owed ($)</label>
              <input
                id="amountOwed"
                name="amountOwed"
                type="number"
                inputMode="decimal"
                min="0"
                step="0.01"
                required
                defaultValue={(reg.amountOwedCents / 100).toFixed(2)}
              />
            </div>
            <SaveButton className="btn btn-quiet btn-small">Update Amount Owed</SaveButton>
          </div>
        </TripAdminForm>
        )}
      </div>

      {canEdit && (
      <div className="info-card card-narrow" style={{ marginBottom: 24 }}>
        <h3>Record a Payment</h3>
        <ActionForm action={addEventPaymentAction}>
          <input type="hidden" name="registrationId" value={reg.id} />
          <input type="hidden" name="eventId" value={eventId} />
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-end" }}>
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
              <input id="note" name="note" type="text" maxLength={MAX_NOTE_LENGTH} placeholder="Cash, check #, Venmo…" />
            </div>
            <SubmitButton className="btn btn-primary" pendingLabel="Adding…">Add Payment</SubmitButton>
          </div>
        </ActionForm>
      </div>
      )}

      <h3 style={{ marginBottom: 10 }}>Payment History</h3>
      {reg.payments.length === 0 ? (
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
            {reg.payments.map((payment) => (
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
                  <form action={deleteEventPaymentAction}>
                    <input type="hidden" name="paymentId" value={payment.id} />
                    <input type="hidden" name="registrationId" value={reg.id} />
                    <input type="hidden" name="eventId" value={eventId} />
                    <ConfirmSubmitButton
                      className="btn btn-danger btn-small"
                      pendingLabel="Deleting…"
                      message={`Delete the ${formatCents(payment.amountCents)} payment from ${payment.paidOn.toLocaleDateString("en-US", { timeZone: "UTC" })}?${KEPT_PAYMENT_NOTE} This can't be undone.`}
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
