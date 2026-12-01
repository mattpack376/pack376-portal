import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import AlertSettings from "@/components/AlertSettings";
import RecentAlertList from "@/components/RecentAlertList";
import SiteCopyright from "@/components/SiteCopyright";
import { getRecentPackAlerts } from "@/lib/alertsData";
import { getPublicBaseUrl } from "@/lib/appUrl";
import { requirePublicHost } from "@/lib/publicHost";
import { readVapidKeys } from "@/lib/webPush";

export const metadata: Metadata = {
  title: "Pack Alerts — Pack 376 Portal",
  robots: { index: false, follow: false },
};

/**
 * Pack Alerts for the portal added to a Home Screen, which Apple treats as
 * separate from the Pack 376 site: turning them on, and where tapping one
 * lands. Outside (authed) on purpose (see the proxy): the same anonymous
 * sign-up and the same alerts as the public /alerts and /app pages, and an
 * alert must still be readable after the portal has signed the person out.
 */
export default async function PortalAlertsPage() {
  await requirePublicHost("/portal/alerts");
  const keys = readVapidKeys();
  // The newest few, so the on/off switch under them stays in reach.
  const alerts = (await getRecentPackAlerts()).slice(0, 3);

  return (
    <div className="portal-shell">
      <header className="portal-header">
        <div className="portal-header-row">
          <Link className="brand" href="/portal" prefetch={false}>
            <Image className="brand-badge" src="/cub-scout-emblem.png" alt="Pack 376 Cub Scouts emblem" width={40} height={40} />
            <span className="brand-text">
              <span className="pack-name">Pack 376 Portal</span>
            </span>
          </Link>
        </div>
      </header>
      <main className="portal-main">
        <div className="portal-container alerts-page">
          <div className="section-head" style={{ marginBottom: 0 }}>
            <h2>Pack Alerts</h2>
            <p>Schedule changes, reminders and pack news, sent to this device.</p>
          </div>

          <div className="info-card">
            <h2>Recent Alerts</h2>
            {alerts.length > 0 ? (
              <RecentAlertList alerts={alerts} base={getPublicBaseUrl()} />
            ) : (
              <p>No alerts in the last month.</p>
            )}
          </div>

          {keys ? (
            <AlertSettings publicKey={keys.publicKey} site="portal" />
          ) : (
            <div className="info-card">
              <h2>Coming soon</h2>
              <p>Alerts aren&apos;t switched on yet. Check back shortly.</p>
            </div>
          )}

          <p className="form-note">
            If you also have alerts on in the Pack 376 app or website, you&apos;ll get each one twice. Turn off the one you
            don&apos;t want.
          </p>

          <div>
            <Link className="btn btn-quiet" href="/portal" prefetch={false}>← Back to Portal</Link>
          </div>
        </div>
      </main>
      <footer className="portal-footer">
        <SiteCopyright />
      </footer>
    </div>
  );
}
