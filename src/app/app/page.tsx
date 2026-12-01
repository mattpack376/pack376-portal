import type { Metadata } from "next";
import Link from "next/link";
import Header from "@/components/Header";
import SiteBanner from "@/components/SiteBanner";
import Footer from "@/components/Footer";
import RecentAlertList from "@/components/RecentAlertList";
import { getRecentPackAlerts } from "@/lib/alertsData";
import { getPublicCalendar } from "@/lib/calendarEventsData";
import { dateRangeLabel, isUpcoming } from "@/lib/calendarData";
import { todayDateOnlyString } from "@/lib/dateOnly";
import { isPushConfigured } from "@/lib/webPush";
import { requirePublicHost } from "@/lib/publicHost";

// The installed app's home. Everything on it is on the public pages it links to.
export const metadata: Metadata = {
  title: "Pack 376 App",
  robots: { index: false, follow: false },
};

export default async function AppHomePage() {
  await requirePublicHost("/app");
  const today = todayDateOnlyString();
  const [{ events }, alerts] = await Promise.all([getPublicCalendar(today), getRecentPackAlerts()]);
  // Setup and planning nights are for leaders and volunteers; the full calendar lists them.
  const next = events.filter((e) => isUpcoming(e, today) && !e.volunteer).slice(0, 4);

  const tiles = [
    { href: "/calendar", icon: "📅", label: "Calendar" },
    { href: "/rank-requirements", icon: "🏅", label: "Rank Requirements" },
    ...(isPushConfigured() ? [{ href: "/alerts", icon: "🔔", label: "Pack Alerts" }] : []),
    { href: "/gallery", icon: "📷", label: "Photo Albums" },
    { href: "/parent-resources", icon: "🎒", label: "Parent Resources" },
    { href: "/portal", icon: "🔑", label: "Sign In" },
  ];

  return (
    <>
      <Header />
      <SiteBanner />
      <section style={{ paddingTop: 24 }}>
        <div className="container alerts-page">
          <h1 className="app-title">Pack 376</h1>
          <nav className="app-tiles" aria-label="Pack 376 app">
            {tiles.map((tile) => (
              <Link key={tile.href} href={tile.href} className="app-tile">
                <span aria-hidden="true">{tile.icon}</span>
                {tile.label}
              </Link>
            ))}
          </nav>

          <div className="info-card">
            <h2>Coming Up</h2>
            {next.length === 0 ? (
              <p>Nothing on the calendar yet.</p>
            ) : (
              <ul className="app-list">
                {next.map((e) => (
                  <li key={`${e.date}-${e.title}`}>
                    <strong>{e.title}</strong>
                    <span className="form-note">{dateRangeLabel(e.date, e.endDate, e.eitherDay)}</span>
                  </li>
                ))}
              </ul>
            )}
            <Link href="/calendar" className="btn btn-quiet btn-small">Full Calendar</Link>
          </div>

          {alerts.length > 0 && (
            <div className="info-card">
              <h2>Recent Alerts</h2>
              <RecentAlertList alerts={alerts} />
            </div>
          )}
        </div>
      </section>
      <Footer />
    </>
  );
}
