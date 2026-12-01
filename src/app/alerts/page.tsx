import type { Metadata } from "next";
import Header from "@/components/Header";
import SiteBanner from "@/components/SiteBanner";
import Footer from "@/components/Footer";
import AlertSettings from "@/components/AlertSettings";
import { getSession } from "@/lib/auth";
import { readVapidKeys } from "@/lib/webPush";
import { LEADER_ALERT_ROLES, currentAlertDens } from "@/lib/alertDevices";
import { requirePublicHost } from "@/lib/publicHost";

export const metadata: Metadata = {
  title: "Pack Alerts — Pack 376",
  description: "Get Pack 376 news on your phone: schedule changes, reminders and den alerts.",
  alternates: { canonical: "/alerts" },
};

export default async function AlertsPage() {
  await requirePublicHost("/alerts");
  const keys = readVapidKeys();
  const [session, dens] = await Promise.all([getSession(), currentAlertDens()]);

  return (
    <>
      <Header />
      <SiteBanner />
      <section className="page-hero">
        <h1>Pack Alerts</h1>
        <p>Schedule changes, reminders and den news, sent to your phone. No account needed.</p>
      </section>

      <section style={{ paddingTop: 32 }}>
        <div className="container alerts-page">
          {keys ? (
            <AlertSettings
              publicKey={keys.publicKey}
              dens={dens}
              canGetLeaderAlerts={session !== null && LEADER_ALERT_ROLES.includes(session.role)}
            />
          ) : (
            <div className="info-card">
              <h2>Coming soon</h2>
              <p>Alerts aren&apos;t switched on yet. Check back shortly.</p>
            </div>
          )}

          <div className="info-card">
            <h2>What to expect</h2>
            <ul style={{ margin: 0, paddingLeft: 20 }}>
              <li>Only pack news. No advertising, and your details aren&apos;t shared.</li>
              <li>We don&apos;t ask for your name, email or phone number. We keep only what your phone needs to receive alerts and the dens you pick.</li>
              <li>Change dens or turn alerts off on this page at any time.</li>
              <li>Alerts can arrive late or not at all. For anything urgent, check the calendar or ask your den leader.</li>
            </ul>
          </div>
        </div>
      </section>
      <Footer />
    </>
  );
}
