import { NextResponse } from "next/server";
import { getRecentPackAlerts } from "@/lib/alertsData";
import { currentAlertDens } from "@/lib/alertDevices";
import { getPublicBaseUrl } from "@/lib/appUrl";
import { getPublicCalendar } from "@/lib/calendarEventsData";
import { todayDateOnlyString } from "@/lib/dateOnly";
import { getActiveSiteBanner } from "@/lib/siteBannerData";

// Public, and the same for everyone, so it's built at most once per 5 minutes
// like the pages it mirrors.
export const revalidate = 300;

/** The iPhone app's calendar, banner, dens and recent pack-wide alerts: only what the public pages already show. */
export async function GET() {
  const [calendar, dens, alerts, banner] = await Promise.all([
    getPublicCalendar(todayDateOnlyString()),
    currentAlertDens(),
    getRecentPackAlerts(),
    getActiveSiteBanner(),
  ]);
  const base = getPublicBaseUrl();
  return NextResponse.json({
    yearLabel: calendar.yearLabel,
    banner: banner?.message ?? null,
    dens,
    alerts: alerts.map((a) => ({ id: a.id, title: a.title, body: a.body, link: a.link, sentAt: a.createdAt.toISOString() })),
    events: calendar.events.map((e) => ({
      date: e.date,
      endDate: e.endDate ?? null,
      eitherDay: e.eitherDay ?? false,
      title: e.title,
      detail: e.detail ?? null,
      category: e.category,
      volunteer: e.volunteer ?? null,
      noMeeting: e.noMeeting ?? false,
      tbd: e.tbd ?? false,
      important: e.important ?? false,
      link: e.link ? { url: absolute(e.link.href, base), label: e.link.label } : null,
    })),
  });
}

/** Links may be written as site paths; the app needs the whole address. */
function absolute(href: string, base: string): string | null {
  try {
    const url = new URL(href, base);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}
