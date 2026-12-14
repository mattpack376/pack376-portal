import Link from "next/link";
import ActionForm from "@/components/ActionForm";
import SaveButton from "@/components/SaveButton";
import SubmitButton from "@/components/SubmitButton";
import { CopyConsentLinkButton } from "@/components/PhotoConsentLinkControls";
import { EmailAllUnsignedSlipsButton, EmailSlipLinkButton } from "@/components/PermissionSlipEmailButtons";
import { prisma } from "@/lib/prisma";
import { getPublicBaseUrl } from "@/lib/appUrl";
import { formatLongDate, formatPackDateTime } from "@/lib/dateOnly";
import { denDisplayName, RANK_ORDER } from "@/lib/rankConfig";
import { consentLinkRecipient } from "@/lib/photoConsentRecipients";
import {
  MAX_SLIP_TEXT_LENGTH,
  SLIP_RELATIONSHIP_LABELS,
  defaultPermissionSlipText,
} from "@/lib/permissionSlipRules";
import { createPermissionSlipLinkAction, updatePermissionSlipSettingsAction } from "@/lib/actions/permissionSlips";

/**
 * The event page's Permission Slips card: the on/off switch and wording
 * (Admin), then each registered scout's slip — signed or not — with the
 * signing link and email buttons for the unsigned ones (Admin). Junior Admins
 * see who has and hasn't signed, without links. Medical notes and the
 * signature itself are on each registration's own page.
 */
export default async function PermissionSlipsPanel({ eventId, canEdit }: { eventId: string; canEdit: boolean }) {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: {
      title: true,
      eventDate: true,
      permissionSlipRequired: true,
      permissionSlipText: true,
      registrations: {
        select: {
          id: true,
          scout: {
            select: {
              firstName: true,
              lastName: true,
              active: true,
              den: { select: { rank: true, scoutingYear: true, label: true } },
              parents: { where: { email: { not: null } }, orderBy: { createdAt: "asc" }, select: { email: true } },
            },
          },
          permissionSlip: { select: { token: true, signedAt: true, signedByName: true, signedRelationship: true } },
        },
      },
    },
  });
  if (!event) return null;
  if (!canEdit && !event.permissionSlipRequired) return null;

  const rows = [...event.registrations].sort(
    (a, b) =>
      RANK_ORDER.indexOf(a.scout.den.rank) - RANK_ORDER.indexOf(b.scout.den.rank) ||
      a.scout.lastName.localeCompare(b.scout.lastName) ||
      a.scout.firstName.localeCompare(b.scout.firstName),
  );
  const signed = rows.filter((r) => r.permissionSlip?.signedAt).length;
  const unsignedEmailable = rows.filter(
    (r) => !r.permissionSlip?.signedAt && r.scout.active && consentLinkRecipient(r.scout.parents),
  ).length;
  const text = event.permissionSlipText ?? defaultPermissionSlipText(event.title, formatLongDate(event.eventDate));
  const base = getPublicBaseUrl();

  return (
    <div className="info-card" style={{ marginBottom: 24 }} id="permission-slips">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <h3 style={{ marginBottom: 0 }}>📝 Permission Slips</h3>
        {event.permissionSlipRequired && (
          <span className={`badge-pill ${signed === rows.length && rows.length > 0 ? "badge-attendance" : "badge-pending"}`}>
            {signed} of {rows.length} signed
          </span>
        )}
      </div>

      {canEdit && (
        <details style={{ marginTop: 12 }} open={!event.permissionSlipRequired}>
          <summary className="den-toggle">
            {event.permissionSlipRequired ? "Slip settings" : "Ask families to sign a permission slip for this event"}
          </summary>
          <ActionForm action={updatePermissionSlipSettingsAction} style={{ marginTop: 12 }}>
            <input type="hidden" name="eventId" value={eventId} />
            <div className="form-field">
              <label className="slip-agree">
                <input type="checkbox" name="permissionSlipRequired" defaultChecked={event.permissionSlipRequired} />
                <span>Every registered scout needs a signed permission slip</span>
              </label>
            </div>
            <div className="form-field">
              <label htmlFor="permissionSlipText">What parents agree to</label>
              <textarea
                id="permissionSlipText"
                name="permissionSlipText"
                rows={8}
                maxLength={MAX_SLIP_TEXT_LENGTH}
                defaultValue={text}
              />
              <p className="form-note">
                Parents also give an emergency contact and any allergies or medications, then type their name, pick
                Father/Mother/Guardian and sign with a finger. Editing this later doesn&apos;t change slips already
                signed — each keeps the words it was signed with.
              </p>
            </div>
            <SaveButton className="btn btn-primary btn-small">Save Slip Settings</SaveButton>
          </ActionForm>
        </details>
      )}

      {event.permissionSlipRequired && (
        <>
          {canEdit && (
            <div style={{ marginTop: 14 }}>
              <EmailAllUnsignedSlipsButton eventId={eventId} count={unsignedEmailable} />
            </div>
          )}
          {rows.length === 0 ? (
            <p style={{ marginTop: 12, marginBottom: 0 }}>No scouts registered yet.</p>
          ) : (
            <div className="table-scroll" style={{ marginTop: 14 }}>
              <table className="data-table" style={{ marginBottom: 0 }}>
                <thead>
                  <tr>
                    <th>Scout</th>
                    <th>Slip</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const slip = r.permissionSlip;
                    const email = consentLinkRecipient(r.scout.parents);
                    return (
                      <tr key={r.id}>
                        <td>
                          <span className="attendance-name">
                            {r.scout.firstName} {r.scout.lastName}
                          </span>
                          <span className="attendance-detail">
                            {denDisplayName(r.scout.den.rank, r.scout.den.scoutingYear, r.scout.den.label)}
                            {!r.scout.active && " · inactive"}
                          </span>
                        </td>
                        <td data-label="Slip">
                          {slip?.signedAt ? (
                            <div className="training-cell">
                              <span className="badge-pill badge-attendance">Signed</span>
                              <span className="attendance-detail">
                                {slip.signedByName}
                                {slip.signedRelationship && ` (${SLIP_RELATIONSHIP_LABELS[slip.signedRelationship]})`} ·{" "}
                                {formatPackDateTime(slip.signedAt)}
                              </span>
                            </div>
                          ) : (
                            <span className="badge-pill badge-pending">Not Signed</span>
                          )}
                        </td>
                        <td className="actions">
                          <div className="slip-actions">
                            <Link href={`/portal/admin/events/${eventId}/${r.id}`} className="btn btn-quiet btn-small">
                              {slip?.signedAt ? "View Slip" : "Open"}
                            </Link>
                            {canEdit && !slip?.signedAt && r.scout.active && (
                              <>
                                {slip ? (
                                  <CopyConsentLinkButton url={`${base}/permission/${slip.token}`} />
                                ) : (
                                  <form action={createPermissionSlipLinkAction}>
                                    <input type="hidden" name="registrationId" value={r.id} />
                                    <SubmitButton className="btn btn-quiet btn-small" pendingLabel="Creating…">
                                      Get Link
                                    </SubmitButton>
                                  </form>
                                )}
                                {email && <EmailSlipLinkButton registrationId={r.id} parentEmail={email} />}
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {canEdit && rows.some((r) => !r.permissionSlip?.signedAt && r.scout.active && !consentLinkRecipient(r.scout.parents)) && (
            <p className="form-note" style={{ marginTop: 10, marginBottom: 0 }}>
              Scouts without an Email Link button have no usable parent email on file — use Get Link / Copy Link and
              send it by text instead.
            </p>
          )}
        </>
      )}
    </div>
  );
}
