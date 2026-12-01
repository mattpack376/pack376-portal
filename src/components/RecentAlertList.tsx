import { ALERT_LINKS, isAlertLink } from "@/lib/alertRules";
import { PACK_TIME_ZONE } from "@/lib/dateOnly";
import type { getRecentPackAlerts } from "@/lib/alertsData";

const sentOn = (date: Date) =>
  date.toLocaleDateString("en-US", { timeZone: PACK_TIME_ZONE, weekday: "short", month: "short", day: "numeric" });

/**
 * The last month's alerts. `base` goes before each alert's link: the portal's
 * address has none of the public pages, so there they're full addresses.
 */
export default function RecentAlertList({
  alerts,
  base = "",
}: {
  alerts: Awaited<ReturnType<typeof getRecentPackAlerts>>;
  base?: string;
}) {
  return (
    <ul className="app-list">
      {alerts.map((alert) => (
        <li key={alert.id}>
          <strong>{alert.title}</strong>
          <span>{alert.body}</span>
          <span className="form-note">
            {sentOn(alert.createdAt)}
            {isAlertLink(alert.link) && alert.link !== "app" && (
              <>
                {" · "}
                <a href={alert.link === "portal" ? ALERT_LINKS.portal.path : `${base}${ALERT_LINKS[alert.link].path}`}>
                  {ALERT_LINKS[alert.link].label}
                </a>
              </>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}
