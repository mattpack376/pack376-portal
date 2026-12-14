/*
 * Rules for the portal's floating Back button (components/FloatingBackButton):
 * which pages show it, where it goes when there's no portal page behind this
 * one in the tab's history (a bookmark, a link from an email, a reload after
 * signing in), and the small in-tab history it keeps to tell the two apart.
 *
 * Pure functions, no React or browser globals, so they unit-test directly.
 */

/**
 * Every page under src/app/portal/(authed), as a route pattern ([x] = any one
 * segment). A unit test reads the folder and fails when a page is added or
 * removed without updating this list, so the fallback never points at a page
 * that doesn't exist.
 */
export const PORTAL_PAGE_PATTERNS = [
  "/portal/admin",
  "/portal/admin/alerts",
  "/portal/admin/alerts/devices",
  "/portal/admin/alerts/email-everyone",
  "/portal/admin/albums",
  "/portal/admin/albums/new",
  "/portal/admin/albums/[albumId]",
  "/portal/admin/attendance",
  "/portal/admin/attendance/[meetingDateId]",
  "/portal/admin/attendance/leaders",
  "/portal/admin/attendance/leaders/manage",
  "/portal/admin/attendance/leaders/[meetingDateId]",
  "/portal/admin/audit",
  "/portal/admin/balances",
  "/portal/admin/calendar",
  "/portal/admin/calendar/new",
  "/portal/admin/calendar/[eventId]",
  "/portal/admin/camp-conron",
  "/portal/admin/cyclones",
  "/portal/admin/dens/new",
  "/portal/admin/dens/[denId]",
  "/portal/admin/dens/[denId]/promote",
  "/portal/admin/dues",
  "/portal/admin/dues/[scoutId]",
  "/portal/admin/events",
  "/portal/admin/events/guests",
  "/portal/admin/events/[eventId]",
  "/portal/admin/events/[eventId]/[registrationId]",
  "/portal/admin/events/[eventId]/guests/[guestGroupId]",
  "/portal/admin/homepage-events",
  "/portal/admin/ledger",
  "/portal/admin/ledger/categories",
  "/portal/admin/ledger/import",
  "/portal/admin/family-updates",
  "/portal/admin/payment-records",
  "/portal/admin/raffles",
  "/portal/admin/raffles/[raffleId]",
  "/portal/admin/receipts",
  "/portal/admin/reports/attendance-dues",
  "/portal/admin/reset",
  "/portal/admin/training",
  "/portal/admin/users",
  "/portal/admin/users/[userId]",
  "/portal/admin/users/households",
  "/portal/admin/users/households/[householdId]",
  "/portal/admin/users/parents",
  "/portal/admin/users/parents/[userId]",
  "/portal/admin/users/scouts",
  "/portal/admin/users/scouts/[scoutId]",
  "/portal/admin/year-end",
  "/portal/audits",
  "/portal/audits/advancement",
  "/portal/awards",
  "/portal/awards/scoutbook",
  "/portal/den",
  "/portal/den/attendance",
  "/portal/den/attendance/[meetingDateId]",
  "/portal/my-family",
  "/portal/parent",
  "/portal/roster",
  "/portal/roster/family-view",
  "/portal/roster/leaders",
  "/portal/roster/parents",
  "/portal/roster/photo-consent",
  "/portal/scouts/[scoutId]/transcript",
] as const;

/**
 * Pages reached straight from the menu or a role's home: the places people
 * start a task from. No Back button on these — the menu is the way out, and a
 * button that walks back through unrelated sections would be a surprise.
 * Every other portal page (a scout, a den, an event, a transcript, a tab under
 * one of these) is a sub-page and gets the button.
 */
export const TOP_LEVEL_PORTAL_PATHS: ReadonlySet<string> = new Set([
  "/portal",
  "/portal/admin",
  "/portal/admin/alerts",
  "/portal/admin/alerts/email-everyone",
  "/portal/admin/albums",
  "/portal/admin/attendance",
  "/portal/admin/attendance/leaders/manage",
  "/portal/admin/audit",
  "/portal/admin/balances",
  "/portal/admin/calendar",
  "/portal/admin/camp-conron",
  "/portal/admin/cyclones",
  "/portal/admin/dues",
  "/portal/admin/events",
  "/portal/admin/homepage-events",
  "/portal/admin/ledger",
  "/portal/admin/family-updates",
  "/portal/admin/payment-records",
  "/portal/admin/raffles",
  "/portal/admin/receipts",
  "/portal/admin/reports/attendance-dues",
  "/portal/admin/training",
  "/portal/admin/users",
  "/portal/admin/year-end",
  "/portal/audits/advancement",
  "/portal/awards",
  "/portal/den",
  "/portal/den/attendance",
  "/portal/my-family",
  "/portal/parent",
  "/portal/roster",
  "/portal/roster/family-view",
  "/portal/roster/leaders",
  "/portal/roster/photo-consent",
]);

function trimPath(pathname: string): string {
  const trimmed = pathname.replace(/\/+$/, "");
  return trimmed === "" ? "/" : trimmed;
}

type RouteNode = { page: boolean; children: Map<string, RouteNode>; dynamic: RouteNode | null };

function newNode(): RouteNode {
  return { page: false, children: new Map(), dynamic: null };
}

const ROUTE_TREE: RouteNode = (() => {
  const root = newNode();
  for (const pattern of PORTAL_PAGE_PATTERNS) {
    let node = root;
    for (const seg of pattern.split("/").filter(Boolean)) {
      if (seg.startsWith("[") && seg.endsWith("]")) {
        node.dynamic ??= newNode();
        node = node.dynamic;
      } else {
        let child = node.children.get(seg);
        if (!child) node.children.set(seg, (child = newNode()));
        node = child;
      }
    }
    node.page = true;
  }
  return root;
})();

/**
 * True when the path is one of the pages above. Resolves like Next's router:
 * a folder with the segment's exact name wins over a [param] folder, so
 * /portal/admin/events/E/guests is the guests folder (not a page on its own),
 * not a registration called "guests".
 */
function isPortalPage(pathname: string): boolean {
  let node: RouteNode | null | undefined = ROUTE_TREE;
  for (const seg of pathname.split("/").filter(Boolean)) {
    node = node.children.get(seg) ?? node.dynamic;
    if (!node) return false;
  }
  return node.page;
}

/**
 * The /portal/... form of a portal page's path. On portal.pack376nyc.org the
 * proxy serves /portal/x at /x, so the browser's path (usePathname,
 * document.referrer) has no /portal prefix there; everything in this file
 * works on the prefixed form, the same one the menu's links use (and which
 * the portal host serves too). Only call this for pages known to be portal
 * pages — the Back button only renders inside the portal's layout.
 */
export function toPortalPath(pathname: string): string {
  const path = trimPath(pathname);
  if (path === "/portal" || path.startsWith("/portal/")) return path;
  return path === "/" ? "/portal" : `/portal${path}`;
}

/**
 * True when the page that linked here (document.referrer) was a portal page
 * in this same site. On the portal's own host every same-origin page is the
 * portal (its paths have no /portal prefix); on the main host only /portal
 * paths are.
 */
export function referrerIsPortalPage(referrer: string, currentOrigin: string, onPortalHost: boolean): boolean {
  if (!referrer) return false;
  let from: URL;
  try {
    from = new URL(referrer);
  } catch {
    return false;
  }
  if (from.origin !== currentOrigin) return false;
  if (onPortalHost) return true;
  return from.pathname === "/portal" || from.pathname.startsWith("/portal/");
}

/** True on portal sub-pages, where the floating Back button shows. */
export function showsBackButton(pathname: string): boolean {
  const path = trimPath(pathname);
  if (!path.startsWith("/portal/")) return false;
  return !TOP_LEVEL_PORTAL_PATHS.has(path);
}

/**
 * Where Back goes when there's no portal page behind this one in the tab: the
 * nearest page up the URL (an event's registration → the event; a den → the
 * dashboard), or the person's home page when nothing in between is a page
 * (a scout's transcript).
 */
export function fallbackBackHref(pathname: string, home: string): string {
  const segments = trimPath(pathname).split("/");
  for (let end = segments.length - 1; end > 2; end -= 1) {
    const parent = segments.slice(0, end).join("/");
    if (isPortalPage(parent)) return parent;
  }
  return home;
}

/** Longest in-tab history kept; Back only ever needs the entry before this one. */
export const BACK_STACK_LIMIT = 30;

/**
 * The tab's portal history after arriving at `url` (path + query). Coming
 * back to the entry just before the top means the person went back (the
 * button or the browser's own), so the top comes off; arriving at the same
 * URL again (a refresh, a filter that changed nothing) leaves it alone; any
 * other arrival is a step forward.
 */
export function nextBackStack(stack: readonly string[], url: string): string[] {
  if (stack.length > 0 && stack[stack.length - 1] === url) return [...stack];
  if (stack.length > 1 && stack[stack.length - 2] === url) return stack.slice(0, -1);
  return [...stack, url].slice(-BACK_STACK_LIMIT);
}

/** True when there's a portal page behind this one to go back to. */
export function canGoBackInPortal(stack: readonly string[]): boolean {
  return stack.length > 1;
}

/** Reads a stored stack, tolerating anything malformed (another version, a hand edit). */
export function parseBackStack(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    // The button stores the /portal/... form on both hosts (see toPortalPath).
    return value.filter((entry): entry is string => typeof entry === "string" && entry.startsWith("/portal")).slice(-BACK_STACK_LIMIT);
  } catch {
    return [];
  }
}
