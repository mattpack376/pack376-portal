"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Role } from "@/generated/prisma/enums";
import { TRIP_SITES } from "@/lib/tripSites";


/** Public site host (no "portal." prefix) — matches getPublicBaseUrl() in src/lib/appUrl.ts,
 * duplicated here since that helper is server-only and this component is a client component. */
const WEBSITE_URL = "https://pack376nyc.org";

type NavLink = { href: string; label: string };
type NavGroup = { label: string; children: NavLink[] };
type NavItem = NavLink | NavGroup;

const isGroup = (item: NavItem): item is NavGroup => "children" in item;

export default function PortalNav({
  role,
  hasLinkedScouts = false,
  isMasterAdmin = false,
  isLedgerUser = false,
  isRaffleHelper = false,
  onNavigate,
}: {
  role: Role;
  /** Staff account with a scout linked via Parent.userId — see /portal/my-family. */
  hasLinkedScouts?: boolean;
  /** Master admin (src/lib/masterAdmins.ts) — adds the Audit Log link. */
  isMasterAdmin?: boolean;
  /** One of the ledger accounts (LEDGER_USERNAMES in src/lib/masterAdmins.ts) — adds the Ledger link under Money. */
  isLedgerUser?: boolean;
  /** Has the per-person Raffle Helper permission — adds the 50/50 Raffles link for levels that don't already have it. */
  isRaffleHelper?: boolean;
  onNavigate?: () => void;
}) {
  // On portal.pack376nyc.org the proxy serves /portal/x at /x, and the
  // browser's path (what usePathname gives) has no /portal prefix. Put it
  // back so it matches the menu's /portal/... links.
  const browserPath = usePathname();
  const pathname = browserPath.startsWith("/portal") ? browserPath : `/portal${browserPath === "/" ? "" : browserPath}`;
  const searchParams = useSearchParams();
  const denId = searchParams.get("denId");
  const withDenId = (href: string) => (denId ? `${href}?denId=${denId}` : href);

  /*
   * One menu for every level, in one order. Each person sees only the links
   * their level (and per-person permissions) can open; a group shows when it
   * has at least one, and is always a dropdown, even with a single link, so
   * the menu looks and behaves the same for everyone. The access rules each
   * link follows live in src/proxy.ts and the pages' own guards; this only
   * decides what to show.
   *
   * Grouping follows what the pages do rather than where they sit in the
   * routes — Dues and Events both track what families owe, Roster and Users
   * are both views of who is in the pack. The event pages (Camp Conron,
   * Cyclones Overnight) share one Trips menu, so the next event is a new
   * entry in it, not a new tab.
   */
  const is = (...roles: Role[]) => roles.includes(role);
  const staff = !is("PARENT", "TRIP_VIEWER");
  const link = (show: boolean, href: string, label: string): NavLink[] => (show ? [{ href, label }] : []);
  const group = (label: string, children: NavLink[]): NavItem[] => (children.length > 0 ? [{ label, children }] : []);

  const items: NavItem[] = [
    // Each level's own home page. Attendance Admin, Photographer and Trip
    // Viewer land on a page already in their menu (Attendance, Photo Albums,
    // their trip), so they don't get a second button for it.
    ...link(is("ADMIN", "JUNIOR_ADMIN", "COMMITTEE"), "/portal/admin", "Dashboard"),
    // Den links keep the selected den (for leaders of more than one) when
    // switching between Dashboard and Attendance.
    ...link(is("DEN"), withDenId("/portal/den"), "Dashboard"),
    ...link(is("PARENT"), "/portal/parent", "Dashboard"),
    ...link(is("ADMIN", "JUNIOR_ADMIN", "COMMITTEE", "ATTENDANCE_ADMIN"), "/portal/admin/attendance", "Attendance"),
    ...link(is("DEN"), withDenId("/portal/den/attendance"), "Attendance"),
    ...link(is("ADMIN", "JUNIOR_ADMIN"), "/portal/roster/family-view", "Family View"),
    // Junior Admin is left out of the event pages on purpose (requireTripPageSession).
    ...group(
      "Trips",
      is("ADMIN", "TRIP_VIEWER") ? TRIP_SITES.map((site) => ({ href: site.adminPath, label: site.navLabel })) : [],
    ),
    ...group("People", [
      ...link(staff, "/portal/roster", "Roster"),
      ...link(is("ADMIN"), "/portal/admin/users", "Users"),
      // An Admin edits the list (contact info for people who never get a
      // login); everyone else reads it.
      ...link(is("ADMIN"), "/portal/admin/attendance/leaders/manage", "Committee & Leaders"),
      ...link(staff && !is("ADMIN"), "/portal/roster/leaders", "Committee & Leaders"),
      // Youth Protection and registration dates; mirrors TRAINING_ROLES.
      ...link(is("ADMIN", "JUNIOR_ADMIN"), "/portal/admin/training", "Training & Registration"),
      // Mirrors requirePhotoConsentSession() (a Den Leader sees their own dens).
      ...link(is("ADMIN", "JUNIOR_ADMIN", "COMMITTEE", "DEN", "PHOTOGRAPHER"), "/portal/roster/photo-consent", "Photo Consent"),
      // Staff who are also parents in the pack get their own child's family
      // view. PARENT already has this as their whole dashboard.
      ...link(hasLinkedScouts && !is("PARENT"), "/portal/my-family", "My Family"),
    ]),
    ...group("Money", [
      // Admin edits; Junior Admin and Committee Member read.
      ...link(is("ADMIN", "JUNIOR_ADMIN", "COMMITTEE"), "/portal/admin/dues", "Dues"),
      ...link(is("ADMIN", "JUNIOR_ADMIN"), "/portal/admin/events", "Events"),
      // Who owes, family by family, and the reminder emails. Admin only.
      ...link(is("ADMIN"), "/portal/admin/balances", "Balances & Reminders"),
      // Anyone else only reaches the raffles with the Raffle Helper permission.
      ...link(is("ADMIN", "JUNIOR_ADMIN") || isRaffleHelper, "/portal/admin/raffles", "50/50 Raffles"),
      ...link(is("ADMIN"), "/portal/admin/receipts", "Receipts"),
      // Two named accounts only; the page itself also checks.
      ...link(is("ADMIN") && isLedgerUser, "/portal/admin/ledger", "Ledger"),
    ]),
    // Pages for looking things up, not entering them.
    ...group("Reports", [
      // The scouting year summed up for the chartered organization and the
      // committee; mirrors YEAR_END_REPORT_ROLES.
      ...link(is("ADMIN", "JUNIOR_ADMIN"), "/portal/admin/year-end", "Year-End Report"),
      // Each scout's Friday attendance beside their dues.
      ...link(is("ADMIN"), "/portal/admin/reports/attendance-dues", "Attendance & Dues"),
      // Payments kept when what they were attached to (a scout, an event…) was deleted.
      ...link(is("ADMIN"), "/portal/admin/payment-records", "Payment Records"),
    ]),
    ...group("Content", [
      ...link(is("ADMIN"), "/portal/admin/homepage-events", "Homepage Content"),
      // The same page, which for a Junior Admin is the top banner alone.
      ...link(is("JUNIOR_ADMIN"), "/portal/admin/homepage-events", "Top Banner"),
      // View-only for every level below Admin.
      ...link(staff, "/portal/admin/calendar", "Calendar"),
      ...link(is("ADMIN"), "/portal/admin/family-updates", "Family Updates"),
      ...link(is("ADMIN", "JUNIOR_ADMIN", "PHOTOGRAPHER"), "/portal/admin/albums", "Photo Albums"),
    ]),
    // Reaching families: push alerts to phones, and everyone's email addresses.
    ...group("Alerts & Notifications", [
      ...link(is("ADMIN"), "/portal/admin/alerts", "Pack Alerts"),
      // Turning alerts on for this device: every level but the shared troop logins.
      ...link(!is("TRIP_VIEWER"), "/portal/alerts", "Get Alerts"),
      // The Dashboard's Email Everyone card: email or copy every address on file.
      ...link(is("ADMIN"), "/portal/admin/alerts/email-everyone", "Email Everyone"),
    ]),
    ...group("Audits", [
      ...link(is("ADMIN", "JUNIOR_ADMIN"), "/portal/audits/advancement", "Advancement Audits"),
      // Completed adventures waiting to be handed out, and the bulk "Mark as Awarded".
      ...link(is("ADMIN", "JUNIOR_ADMIN", "COMMITTEE", "DEN"), "/portal/awards", "Pending Awards"),
      // Master admin only; the page itself also checks.
      ...link(isMasterAdmin, "/portal/admin/audit", "Audit Log"),
    ]),
  ];

  // Longest matching href wins, so nested routes (e.g. /portal/den/attendance/xyz)
  // highlight "Attendance" and not the shorter "/portal/den" prefix. Compared
  // on path only, since DEN links may carry a `?denId=` query string.
  const allLinks = items.flatMap((item) => (isGroup(item) ? item.children : [item]));
  const activeHref = allLinks
    .filter((link) => {
      const linkPath = link.href.split("?")[0];
      return pathname === linkPath || pathname.startsWith(`${linkPath}/`);
    })
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;

  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const navRef = useRef<HTMLElement>(null);

  // Close an open menu on outside click or Escape. Only bound while one is
  // open, so the usual case costs no listeners.
  useEffect(() => {
    if (!openGroup) return;
    // pointerdown, not mousedown: a tap on iPad/iPhone or a touch laptop
    // doesn't always fire mousedown on the page behind.
    const onPointerDown = (e: PointerEvent) => {
      if (navRef.current && !navRef.current.contains(e.target as Node)) setOpenGroup(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenGroup(null);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [openGroup]);

  // A menu under one of the right-hand groups (Alerts & Notifications,
  // Audits) can run past the screen's right edge on narrower desktops and
  // iPads in landscape: line it up with its button's right edge instead.
  // Measured after it opens, from its left-aligned position; the class is
  // React's to set, so this only touches inline left/right.
  useLayoutEffect(() => {
    const menu = navRef.current?.querySelector<HTMLElement>(".portal-nav-group.open .portal-nav-menu");
    if (!menu) return;
    menu.style.left = "";
    menu.style.right = "";
    if (getComputedStyle(menu).position !== "absolute") return; // phone menu: plain sections
    const rect = menu.getBoundingClientRect();
    if (rect.right > document.documentElement.clientWidth - 8) {
      menu.style.left = "auto";
      menu.style.right = "0";
    }
  }, [openGroup]);

  const handleNavigate = () => {
    setOpenGroup(null);
    onNavigate?.();
  };

  return (
    <nav className="portal-nav" ref={navRef}>
      {items.map((item) =>
        isGroup(item) ? (
          <div
            key={item.label}
            className={`portal-nav-group${openGroup === item.label ? " open" : ""}`}
          >
            <button
              type="button"
              aria-expanded={openGroup === item.label}
              className={item.children.some((c) => c.href === activeHref) ? "active" : ""}
              onClick={() => setOpenGroup((v) => (v === item.label ? null : item.label))}
            >
              {item.label}
            </button>
            {/*
              Always rendered, shown or hidden by CSS: below 820px the whole
              header is already behind a hamburger, where these become plain
              labelled sections rather than menus nested inside a menu.
            */}
            <div className="portal-nav-menu">
              {item.children.map((child) => (
                <Link
                  key={child.href}
                  href={child.href}
                  className={child.href === activeHref ? "active" : ""}
                  onClick={handleNavigate}
                >
                  {child.label}
                </Link>
              ))}
            </div>
          </div>
        ) : (
          <Link
            key={item.href}
            href={item.href}
            className={item.href === activeHref ? "active" : ""}
            onClick={handleNavigate}
          >
            {item.label}
          </Link>
        ),
      )}
      <a href={WEBSITE_URL} target="_blank" rel="noopener noreferrer" onClick={handleNavigate}>
        Website
      </a>
    </nav>
  );
}
