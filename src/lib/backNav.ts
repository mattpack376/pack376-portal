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
  "/portal/admin/albums",
  "/portal/admin/albums/new",
  "/portal/admin/albums/[albumId]",
  "/portal/admin/attendance",
  "/portal/admin/attendance/[meetingDateId]",
  "/portal/admin/attendance/leaders",
  "/portal/admin/attendance/leaders/manage",
  "/portal/admin/attendance/leaders/[meetingDateId]",
  "/portal/admin/audit",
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
  "/portal/admin/parent-portal",
  "/portal/admin/payment-records",
  "/portal/admin/raffles",
  "/portal/admin/raffles/[raffleId]",
  "/portal/admin/receipts",
  "/portal/admin/reset",
  "/portal/admin/users",
  "/portal/admin/users/[userId]",
  "/portal/admin/users/households",
  "/portal/admin/users/households/[householdId]",
  "/portal/admin/users/parents",
  "/portal/admin/users/parents/[userId]",
  "/portal/admin/users/scouts",
  "/portal/admin/users/scouts/[scoutId]",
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
  "/portal/admin/albums",
  "/portal/admin/attendance",
  "/portal/admin/attendance/leaders/manage",
  "/portal/admin/audit",
  "/portal/admin/calendar",
  "/portal/admin/camp-conron",
  "/portal/admin/cyclones",
  "/portal/admin/dues",
  "/portal/admin/events",
  "/portal/admin/homepage-events",
  "/portal/admin/ledger",
  "/portal/admin/parent-portal",
  "/portal/admin/payment-records",
  "/portal/admin/raffles",
  "/portal/admin/receipts",
  "/portal/admin/users",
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
    return value.filter((entry): entry is string => typeof entry === "string" && entry.startsWith("/portal")).slice(-BACK_STACK_LIMIT);
  } catch {
    return [];
  }
}

/*
 * Where the person has dragged the button. Kept as fractions of the space it
 * can move in (0 = left/top edge, 1 = right/bottom edge) rather than pixels,
 * so a spot picked in portrait is still the same corner or edge after the
 * phone turns sideways or the window is resized.
 */
export type BackPosition = { fx: number; fy: number };

/** The rectangle the button's top-left corner may sit in. */
export type BackArea = { minLeft: number; maxLeft: number; minTop: number; maxTop: number };

/** Gap kept between the button and the screen edges / pinned header. */
export const BACK_EDGE_GAP = 8;

export function backArea(viewport: { width: number; height: number }, button: { width: number; height: number }, headerHeight: number): BackArea {
  const minLeft = BACK_EDGE_GAP;
  const minTop = Math.max(0, headerHeight) + BACK_EDGE_GAP;
  return {
    minLeft,
    maxLeft: Math.max(minLeft, viewport.width - button.width - BACK_EDGE_GAP),
    minTop,
    maxTop: Math.max(minTop, viewport.height - button.height - BACK_EDGE_GAP),
  };
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

/** Keeps a dragged spot on screen and below the header. */
export function clampBackPixels(left: number, top: number, area: BackArea): { left: number; top: number } {
  return { left: clamp(left, area.minLeft, area.maxLeft), top: clamp(top, area.minTop, area.maxTop) };
}

export function backPixelsToPosition(left: number, top: number, area: BackArea): BackPosition {
  const spanX = area.maxLeft - area.minLeft;
  const spanY = area.maxTop - area.minTop;
  return {
    fx: spanX > 0 ? clamp((left - area.minLeft) / spanX, 0, 1) : 0,
    fy: spanY > 0 ? clamp((top - area.minTop) / spanY, 0, 1) : 1,
  };
}

export function backPositionToPixels(position: BackPosition, area: BackArea): { left: number; top: number } {
  return {
    left: area.minLeft + position.fx * (area.maxLeft - area.minLeft),
    top: area.minTop + position.fy * (area.maxTop - area.minTop),
  };
}

/** Reads a stored spot, or null for the default bottom-left corner. */
export function parseBackPosition(raw: string | null): BackPosition | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object") return null;
    const { fx, fy } = value as Record<string, unknown>;
    if (typeof fx !== "number" || typeof fy !== "number" || !Number.isFinite(fx) || !Number.isFinite(fy)) return null;
    return { fx: clamp(fx, 0, 1), fy: clamp(fy, 0, 1) };
  } catch {
    return null;
  }
}
