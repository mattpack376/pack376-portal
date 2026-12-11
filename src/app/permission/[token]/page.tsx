import type { Metadata } from "next";
import Image from "next/image";
import SiteCopyright from "@/components/SiteCopyright";
import PermissionSlipForm from "@/components/PermissionSlipForm";
import { prisma } from "@/lib/prisma";
import { formatLongDate } from "@/lib/dateOnly";
import { isPhotoConsentTokenShape } from "@/lib/photoConsentTokens";

// A one-time link to one family's slip: never for search results.
export const metadata: Metadata = { robots: { index: false, follow: false } };

/**
 * A parent signs one scout's permission slip for one event here, from an
 * emailed link or the Parent Dashboard's Sign button. Signing rotates the
 * token, so a used or cleared link lands on "Link Invalid" and nothing that
 * was entered can be read back from it.
 */
export default async function PermissionSlipPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const slip = isPhotoConsentTokenShape(token)
    ? await prisma.permissionSlip.findUnique({
        where: { token },
        select: {
          signedAt: true,
          registration: {
            select: {
              scout: { select: { firstName: true, active: true } },
              event: {
                select: { title: true, eventDate: true, permissionSlipRequired: true, permissionSlipText: true },
              },
            },
          },
        },
      })
    : null;
  const usable =
    slip &&
    !slip.signedAt &&
    slip.registration.scout.active &&
    slip.registration.event.permissionSlipRequired &&
    !!slip.registration.event.permissionSlipText;

  return (
    <div className="login-wrap">
      <div className="login-card" style={{ maxWidth: 560 }}>
        <div className="brand">
          <Image src="/cub-scout-emblem.png" alt="Pack 376 Cub Scouts emblem" width={48} height={48} />
          <span className="brand-text">
            <span className="pack-name">Pack 376</span>
          </span>
        </div>
        {usable ? (
          <>
            <h1>Permission Slip</h1>
            <p className="slip-event">
              <strong>{slip.registration.event.title}</strong>
              <br />
              {formatLongDate(slip.registration.event.eventDate)} · for {slip.registration.scout.firstName}
            </p>
            <PermissionSlipForm
              token={token}
              scoutFirstName={slip.registration.scout.firstName}
              permissionText={slip.registration.event.permissionSlipText!}
            />
          </>
        ) : (
          <>
            <h1>Link Invalid</h1>
            <div className="form-error">
              This link isn&apos;t valid or has already been used. If you still need to sign, ask your den leader for a
              new one.
            </div>
          </>
        )}
      </div>
      <footer className="login-footer">
        <SiteCopyright />
      </footer>
    </div>
  );
}
