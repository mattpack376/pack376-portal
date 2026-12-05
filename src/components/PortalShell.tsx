import Image from "next/image";
import Link from "next/link";
import { Suspense } from "react";
import { homeForRole, isLedgerSession, isMasterAdminSession, raffleAccessFor } from "@/lib/authorize";
import type { SessionPayload } from "@/lib/session";
import { getActiveSiteBanner } from "@/lib/siteBannerData";
import PortalHeaderNav from "@/components/PortalHeaderNav";
import FloatingBackButton from "@/components/FloatingBackButton";
import SiteCopyright from "@/components/SiteCopyright";

/**
 * The signed-in portal's page frame: header with the role's menu, the user's
 * badge/name/Log Out, the site banner, the floating Back button and footer.
 * Shared by the (authed) layout and /portal/alerts (which sits outside it so
 * a signed-out visitor can still read alerts) so the two can't drift apart.
 * The caller has already checked the session.
 */
export default async function PortalShell({
  session,
  children,
}: Readonly<{ session: SessionPayload; children: React.ReactNode }>) {
  const siteBanner = await getActiveSiteBanner();
  // Only shows the master-admin links in the nav; each of those pages still
  // checks for itself. Returns early without a query for anyone but an ADMIN.
  const isMasterAdmin = await isMasterAdminSession(session);
  // Same for the Ledger link (named Admin accounts); shares the username
  // lookup above.
  const isLedgerUser = await isLedgerSession(session);
  // Same idea for the per-person Raffle Helper permission: it only decides
  // whether the 50/50 Raffles link shows. Admin and Junior Admin have the link
  // regardless, so they skip the lookup.
  const isRaffleHelper =
    session.role !== "ADMIN" && session.role !== "JUNIOR_ADMIN" && (await raffleAccessFor(session)) === "helper";
  const home = homeForRole(session.role);

  return (
    <div className="portal-shell">
      <header className="portal-header">
        <div className="portal-header-row">
          <Link className="brand" href={home}>
            <Image
              className="brand-badge"
              src="/cub-scout-emblem.png"
              alt="Pack 376 Cub Scouts emblem"
              width={40}
              height={40}
            />
            <span className="brand-text">
              <span className="pack-name">Pack 376 Portal</span>
            </span>
          </Link>
          <Suspense fallback={null}>
            <PortalHeaderNav
              role={session.role}
              displayName={session.displayName}
              hasLinkedScouts={session.scoutIds.length > 0}
              isMasterAdmin={isMasterAdmin}
              isLedgerUser={isLedgerUser}
              isRaffleHelper={isRaffleHelper}
            />
          </Suspense>
        </div>
      </header>
      {siteBanner && <div className="site-banner">{siteBanner.message}</div>}
      <main className="portal-main">
        <div className="portal-container">{children}</div>
      </main>
      <footer className="portal-footer">
        <SiteCopyright />
      </footer>
      <Suspense fallback={null}>
        <FloatingBackButton home={home} />
      </Suspense>
    </div>
  );
}
