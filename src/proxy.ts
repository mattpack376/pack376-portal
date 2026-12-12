import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import type { Role } from "@/generated/prisma/enums";
import {
  SESSION_COOKIE,
  homeForRole,
  renewSessionToken,
  sessionCookieOptions,
  verifySessionToken,
} from "@/lib/session";
import { isPortalHost } from "@/lib/portalHost";
import { TRIP_SITES, tripSiteByHost } from "@/lib/tripSites";

// The event micro-sites (Camp Conron, Cyclones Overnight) have their own
// hosts — no login involved, each masked onto its public route the same way
// the portal's host masks /portal below. See TRIP_SITES in src/lib/tripSites.ts.

/** Signature and expiry only — revocation needs the database, which the pages check. */
async function readSession(request: NextRequest) {
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  return token ? verifySessionToken(token) : null;
}

/**
 * Coarse route -> allowed-roles rules, checked in order (most specific
 * first). Mirrors the requireXSession() guards in src/lib/authorize.ts —
 * kept in sync by hand, since those guards also check the database and this
 * layer only reads the cookie.
 */
const ROUTE_RULES: { test: (pathname: string) => boolean; roles: Role[] }[] = [
  // Family View: Admin and Junior Admin only (Den Leaders removed
  // 2026-12-05) — checked before the broader roster rule below. Mirrors
  // requireFamilyViewSession() in authorize.ts.
  { test: (p) => p.startsWith("/portal/roster/family-view"), roles: ["ADMIN", "JUNIOR_ADMIN"] },
  // Pack-wide roster (every den, leader, and scout name) — every staff role
  // but never a PARENT account. Mirrors requireRosterSession() in authorize.ts.
  // Parent contacts under it are narrowed further by
  // requireParentContactsSession() on the page (a Committee Member only with
  // a den assigned), which this cookie-only layer can't see.
  {
    test: (p) => p.startsWith("/portal/roster"),
    roles: ["ADMIN", "JUNIOR_ADMIN", "COMMITTEE", "DEN", "ATTENDANCE_ADMIN", "PHOTOGRAPHER"],
  },
  // Audits -> Advancement: Admin and Junior Admin, every den (Den Leaders
  // removed 2026-12-05). Mirrors requireAdvancementAuditSession() in authorize.ts.
  { test: (p) => p.startsWith("/portal/audits"), roles: ["ADMIN", "JUNIOR_ADMIN"] },
  // Pending Awards: every role that edits advancement — Admin, Junior Admin
  // and Committee Member for every den, a Den Leader for their own den(s)
  // (narrowed on the page; Den Leaders keep this though they lost the audit
  // page). Mirrors requirePendingAwardsSession().
  { test: (p) => p.startsWith("/portal/awards"), roles: ["ADMIN", "JUNIOR_ADMIN", "COMMITTEE", "DEN"] },
  // One scout's advancement transcript and its CSV/PDF: the pack-wide
  // advancement roles, a Den Leader for their dens' scouts, a parent for their
  // own child (narrowed on the page and routes). Mirrors canViewScoutTranscript().
  { test: (p) => p.startsWith("/portal/scouts"), roles: ["ADMIN", "JUNIOR_ADMIN", "COMMITTEE", "DEN", "PARENT"] },
  // Editing who's on the leader & committee attendance list — checked before
  // the attendance rule below, which would otherwise let every attendance
  // role in. Mirrors requireAdminSession() on the Manage List page.
  { test: (p) => p.startsWith("/portal/admin/attendance/leaders/manage"), roles: ["ADMIN"] },
  // Leader & committee attendance leaves out Committee Members, who the
  // broader attendance rule below lets in. Mirrors requireLeaderAttendanceSession().
  { test: (p) => p.startsWith("/portal/admin/attendance/leaders"), roles: ["ADMIN", "JUNIOR_ADMIN", "ATTENDANCE_ADMIN"] },
  { test: (p) => p.startsWith("/portal/admin/attendance"), roles: ["ADMIN", "JUNIOR_ADMIN", "COMMITTEE", "ATTENDANCE_ADMIN"] },
  { test: (p) => p.startsWith("/portal/admin/albums"), roles: ["ADMIN", "JUNIOR_ADMIN", "PHOTOGRAPHER"] },
  { test: (p) => p.startsWith("/portal/admin/users"), roles: ["ADMIN"] },
  // Sending a push alert to families' phones: Admin-only, no Junior Admin.
  // Mirrors requireAdminSession() on the page.
  { test: (p) => p.startsWith("/portal/admin/alerts"), roles: ["ADMIN"] },
  { test: (p) => p.startsWith("/portal/admin/family-updates"), roles: ["ADMIN"] },
  // Receipts (donation and payment PDFs, with the pack's EIN) are Admin-only, no Junior Admin.
  // Mirrors requireAdminSession() on the page.
  { test: (p) => p.startsWith("/portal/admin/receipts"), roles: ["ADMIN"] },
  // Balances & Reminders (every family's balance, and emailing families):
  // Admin-only, no Junior Admin. Mirrors requireAdminSession() on the page.
  { test: (p) => p.startsWith("/portal/admin/balances"), roles: ["ADMIN"] },
  // Payment records kept from deletes (families' payments and contact details,
  // refund decisions) and their CSV export: Admin-only, no Junior Admin.
  // Mirrors requireAdminSession() on the page and the export route.
  { test: (p) => p.startsWith("/portal/admin/payment-records"), roles: ["ADMIN"] },
  // Reports (Attendance & Dues: every scout's attendance beside what the
  // family has paid): Admin-only, no Junior Admin. Mirrors
  // requireAdminSession() on the page.
  { test: (p) => p.startsWith("/portal/admin/reports"), roles: ["ADMIN"] },
  // The audit log is master-admin-only, which this layer can't check — master
  // admin is a username list (src/lib/masterAdmins.ts) and proxy has no DB
  // access. ADMIN is the tightest coarse rule available; the real gate is
  // requireMasterAdminSession() on the page, which bounces everyone else.
  { test: (p) => p.startsWith("/portal/admin/audit"), roles: ["ADMIN"] },
  { test: (p) => p.startsWith("/portal/admin/reset"), roles: ["ADMIN"] },
  // The Ledger is for named accounts (LEDGER_USERNAMES), which this
  // cookie-only layer can't check — the audit rule's twin. ADMIN is the
  // tightest coarse rule; requireLedgerSession() on every page and the export
  // route is the real gate. Checked before the generic /portal/admin rule,
  // which would also let Junior Admin through.
  { test: (p) => p.startsWith("/portal/admin/ledger"), roles: ["ADMIN"] },
  // Dues: Admin edits, Junior Admin and Committee Member read. Mirrors
  // requireDuesViewSession().
  { test: (p) => p.startsWith("/portal/admin/dues"), roles: ["ADMIN", "JUNIOR_ADMIN", "COMMITTEE"] },
  // CSV exports (per-event and pack-wide) are an admin-only bookkeeping
  // tool — checked before the events rule below, which would otherwise
  // let Junior Admin through.
  { test: (p) => /^\/portal\/admin\/events(\/[^/]+)?\/guests\/export$/.test(p), roles: ["ADMIN"] },
  // Events, registrations and guest groups: Admin edits, Junior Admin reads.
  // Den leaders see no money. Mirrors requireEventsViewSession().
  { test: (p) => p.startsWith("/portal/admin/events"), roles: ["ADMIN", "JUNIOR_ADMIN"] },
  // Raffle CSV exports (buyer names and payments) are Admin-only, like the
  // other exports. Mirrors requireAdminSession() in the export route.
  { test: (p) => /^\/portal\/admin\/raffles\/[^/]+\/export$/.test(p), roles: ["ADMIN"] },
  // The raffle pages: Admin, plus every level that can hold the per-person
  // Raffle Helper permission. Whether a given login actually has it is in the
  // database, which this cookie-only layer can't read — so this lets those
  // levels through and requireRaffleAccess() on the page turns away anyone
  // without it (a Junior Admin without it still reads). Checked before the
  // generic /portal/admin rule below, which would stop all but two levels.
  // Mirrors RAFFLE_HELPER_ROLES in authorize.ts.
  {
    test: (p) => p.startsWith("/portal/admin/raffles"),
    roles: ["ADMIN", "JUNIOR_ADMIN", "COMMITTEE", "DEN", "ATTENDANCE_ADMIN", "PHOTOGRAPHER", "PARENT"],
  },
  { test: (p) => p.endsWith("/promote"), roles: ["ADMIN"] },
  { test: (p) => p.startsWith("/portal/admin/dens/new"), roles: ["ADMIN"] },
  { test: (p) => p.startsWith("/portal/admin/dens"), roles: ["ADMIN", "JUNIOR_ADMIN", "COMMITTEE"] },
  // Each event page (Camp Conron, Cyclones Overnight — TRIP_SITES): TRIP_VIEWER
  // (e.g. a shared Troop376 login) only reaches the exact page, read-only —
  // checked before the generic "/portal/admin" rule below, which would
  // otherwise also match these paths but for ADMIN/JUNIOR_ADMIN only.
  // Deliberately an exact match, not a prefix: the CSV/PDF export routes
  // (/portal/admin/camp-conron/export, …) stay admin-only via the second rule.
  // Junior Admin is left out on purpose (2026-10-14); mirrors requireTripPageSession().
  ...TRIP_SITES.flatMap((site) => [
    { test: (p: string) => p === site.adminPath, roles: ["ADMIN", "TRIP_VIEWER"] as Role[] },
    { test: (p: string) => p.startsWith(site.adminPath), roles: ["ADMIN"] as Role[] },
  ]),
  // The calendar list is readable by every staff level, view-only; adding or
  // editing an event (the pages under it) is Admin-only. Checked before the
  // generic /portal/admin rule below, which would otherwise let in only Admin
  // and Junior Admin. Mirrors CALENDAR_VIEW_ROLES in authorize.ts.
  {
    test: (p) => p === "/portal/admin/calendar",
    roles: ["ADMIN", "JUNIOR_ADMIN", "COMMITTEE", "DEN", "ATTENDANCE_ADMIN", "PHOTOGRAPHER"],
  },
  { test: (p) => p.startsWith("/portal/admin/calendar/"), roles: ["ADMIN"] },
  // The dashboard (den tiles, which lead to advancement) — every role that
  // edits advancement pack-wide. Exact match: everything else under
  // /portal/admin falls to the rule after it.
  { test: (p) => p === "/portal/admin", roles: ["ADMIN", "JUNIOR_ADMIN", "COMMITTEE"] },
  { test: (p) => p.startsWith("/portal/admin"), roles: ["ADMIN", "JUNIOR_ADMIN"] },
];

/**
 * portal.pack376nyc.org and each event's subdomain (conron.pack376nyc.org, …)
 * are all served by this same deployment, each masked onto an internal prefix
 * (/portal, /camp-conron, …) via rewrite so visitors never see that prefix in the URL bar. `internalPath`
 * is what the rest of this function (and the app's router) sees; `toPublic`
 * translates an internal path back to what the visitor should see in a
 * redirect — prefix-free on that subdomain.
 */
function resolvePaths(request: NextRequest) {
  const host = request.headers.get("host") || "";
  const isPortalSubdomain = isPortalHost(host);
  const tripSite = tripSiteByHost(host);
  const publicPath = request.nextUrl.pathname;
  const isAsset = publicPath.startsWith("/api") || publicPath.startsWith("/_next") || publicPath.includes(".");

  if (isPortalSubdomain && !isAsset && !publicPath.startsWith("/portal")) {
    const internalPath = publicPath === "/" ? "/portal" : `/portal${publicPath}`;
    return { publicPath, internalPath, toPublic: (path: string) => path.replace(/^\/portal/, "") || "/" };
  }

  // An event's subdomain (conron.pack376nyc.org, …) serves exactly one page —
  // its micro-site — at its root. Unlike the portal subdomain above, which
  // hosts many nested routes, this only rewrites "/" itself. Every other path
  // here (nav links like /activities, /contact, /gallery, etc., all of which
  // the shared site Header renders as root-relative links) falls through to
  // the final return below and resolves normally against the same route tree
  // every other host uses — rewriting them under the event's route would 404
  // since no such nested routes exist.
  if (tripSite && !isAsset && publicPath === "/") {
    return {
      publicPath,
      internalPath: tripSite.publicPath,
      toPublic: (path: string) => (path === tripSite.publicPath ? "/" : path),
    };
  }

  return { publicPath, internalPath: publicPath, toPublic: (path: string) => path };
}

function rewriteTo(request: NextRequest, pathname: string) {
  const url = request.nextUrl.clone();
  url.pathname = pathname;
  return NextResponse.rewrite(url);
}

/**
 * Optimistic route gating only — reads the session cookie, no DB access.
 * Every Server Action independently re-verifies via requireSession()/assertAdmin()/
 * assertAttendanceDenAccess() in src/lib/authorize.ts; this is just a fast redirect
 * layer so unauthenticated users never see portal HTML at all.
 */
export async function proxy(request: NextRequest) {
  const { publicPath, internalPath, toPublic } = resolvePaths(request);

  if (internalPath === "/portal/login") {
    const session = await readSession(request);
    if (session) {
      return NextResponse.redirect(new URL(toPublic("/portal"), request.url));
    }
    return internalPath === publicPath ? NextResponse.next() : rewriteTo(request, internalPath);
  }

  // Password-reset/invite links must work for a visitor with no session at
  // all (a brand-new account, or someone whose old session was just
  // revoked) — the token itself is what authorizes the request, not a
  // cookie. Skip the generic "/portal requires a session" gate below.
  if (internalPath.startsWith("/portal/reset/")) {
    return internalPath === publicPath ? NextResponse.next() : rewriteTo(request, internalPath);
  }

  if (internalPath.startsWith("/portal")) {
    const session = await readSession(request);
    // Pack Alerts need no sign-in, on the portal as on the public site: an
    // alert tapped after the session ran out must still show what it said.
    // With a session, it carries on below so the visit still counts as activity.
    if (!session && internalPath === "/portal/alerts") {
      return internalPath === publicPath ? NextResponse.next() : rewriteTo(request, internalPath);
    }
    if (!session) {
      return NextResponse.redirect(new URL(toPublic("/portal/login"), request.url));
    }

    const rule = ROUTE_RULES.find((r) => r.test(internalPath));
    const response =
      rule && !rule.roles.includes(session.role)
        ? NextResponse.redirect(new URL(toPublic(homeForRole(session.role)), request.url))
        : internalPath === publicPath
          ? NextResponse.next()
          : rewriteTo(request, internalPath);

    // This request is activity, so push the 2-day idle timeout back out (see
    // SESSION_IDLE_TIMEOUT_SECONDS). GETs only — page loads, navigations and
    // the refresh after every Server Action — and never on logout. Both the
    // logout Server Action (a POST) and the /portal/logout route delete the
    // cookie, and a renewed one set here would race that delete.
    if (request.method === "GET" && internalPath !== "/portal/logout") {
      const renewed = await renewSessionToken(session);
      if (renewed) response.cookies.set(SESSION_COOKIE, renewed.token, sessionCookieOptions(renewed.maxAge));
    }
    return response;
  }

  return internalPath === publicPath ? NextResponse.next() : rewriteTo(request, internalPath);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
