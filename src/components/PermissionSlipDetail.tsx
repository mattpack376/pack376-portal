import ConfirmSubmitButton from "@/components/ConfirmSubmitButton";
import { prisma } from "@/lib/prisma";
import { formatPackDateTime } from "@/lib/dateOnly";
import { SLIP_RELATIONSHIP_LABELS } from "@/lib/permissionSlipRules";
import { clearPermissionSlipAction } from "@/lib/actions/permissionSlips";

/**
 * One scout's permission slip on their registration page. Admin and Junior
 * Admin see who signed, when, and the emergency contact; the medical notes are
 * Admin-only (user decision, 2026-12-11), as is clearing a slip.
 */
export default async function PermissionSlipDetail({
  registrationId,
  isAdmin,
}: {
  registrationId: string;
  isAdmin: boolean;
}) {
  const registration = await prisma.eventRegistration.findUnique({
    where: { id: registrationId },
    select: {
      event: { select: { permissionSlipRequired: true } },
      permissionSlip: {
        select: {
          signedAt: true,
          signedByName: true,
          signedRelationship: true,
          signatureImage: true,
          emergencyContactName: true,
          emergencyContactPhone: true,
          medicalNotes: isAdmin,
          permissionTextSigned: true,
        },
      },
    },
  });
  if (!registration) return null;
  const slip = registration.permissionSlip;
  if (!registration.event.permissionSlipRequired && !slip?.signedAt) return null;

  return (
    <div className="info-card card-narrow" style={{ marginBottom: 24 }}>
      <h3>📝 Permission Slip</h3>
      {!slip?.signedAt ? (
        <p style={{ marginBottom: 0 }}>
          <span className="badge-pill badge-pending" style={{ marginRight: 8 }}>Not Signed</span>
          Send the link from the event page&apos;s Permission Slips card, or the parent can sign from their dashboard.
        </p>
      ) : (
        <>
          <p>
            <span className="badge-pill badge-attendance" style={{ marginRight: 8 }}>Signed</span>
            by <strong>{slip.signedByName}</strong>
            {slip.signedRelationship && ` (${SLIP_RELATIONSHIP_LABELS[slip.signedRelationship]})`} on{" "}
            {formatPackDateTime(slip.signedAt)}
          </p>
          <p className="form-note" style={{ marginBottom: 4 }}>EMERGENCY CONTACT</p>
          <p>
            {slip.emergencyContactName} ·{" "}
            {slip.emergencyContactPhone && <a href={`tel:${slip.emergencyContactPhone}`}>{slip.emergencyContactPhone}</a>}
          </p>
          <p className="form-note" style={{ marginBottom: 4 }}>ALLERGIES / MEDICATIONS</p>
          {isAdmin ? (
            <p style={{ whiteSpace: "pre-wrap" }}>{slip.medicalNotes || "None given."}</p>
          ) : (
            <p className="form-note">Shown to Admins only.</p>
          )}
          <p className="form-note" style={{ marginBottom: 4 }}>SIGNATURE</p>
          {slip.signatureImage?.startsWith("data:image/png;base64,") && (
            // A data URL checked at signing (isSignatureDataUrl); next/image adds nothing for one.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={slip.signatureImage} alt={`Signature of ${slip.signedByName ?? "the parent"}`} className="slip-signature-image" />
          )}
          {slip.permissionTextSigned && (
            <details style={{ marginTop: 12 }}>
              <summary style={{ cursor: "pointer" }}>What they agreed to</summary>
              <div className="permission-text" style={{ marginTop: 8 }}>{slip.permissionTextSigned}</div>
            </details>
          )}
          {isAdmin && (
            <form action={clearPermissionSlipAction} style={{ marginTop: 14 }}>
              <input type="hidden" name="registrationId" value={registrationId} />
              <ConfirmSubmitButton
                className="btn btn-danger btn-small"
                pendingLabel="Clearing…"
                message="Clear this signed permission slip? Everything the parent entered is deleted, and they'll need to sign again with a new link."
              >
                Clear Signature
              </ConfirmSubmitButton>
            </form>
          )}
        </>
      )}
    </div>
  );
}
