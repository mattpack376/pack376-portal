/*
 * The portal's floating Back button: which pages show it, where it goes when
 * there's no portal page behind this one, and the in-tab history that tells
 * the two apart. Also keeps backNav.ts's page list in step with the real
 * pages under src/app/portal/(authed).
 */
import assert from "node:assert/strict";
import { readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, it } from "node:test";
import {
  BACK_STACK_LIMIT,
  PORTAL_PAGE_PATTERNS,
  TOP_LEVEL_PORTAL_PATHS,
  canGoBackInPortal,
  fallbackBackHref,
  nextBackStack,
  parseBackStack,
  referrerIsPortalPage,
  showsBackButton,
  toPortalPath,
} from "@/lib/backNav";
import { TRIP_SITES } from "@/lib/tripSites";

const AUTHED = join(process.cwd(), "src", "app", "portal", "(authed)");

function pageRoutes(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return pageRoutes(path);
    if (name !== "page.tsx") return [];
    const rel = relative(AUTHED, dir).split(sep).filter(Boolean).join("/");
    return [rel ? `/portal/${rel}` : "/portal"];
  });
}

describe("page list", () => {
  it("matches the pages under src/app/portal/(authed)", () => {
    assert.deepEqual([...PORTAL_PAGE_PATTERNS].sort(), pageRoutes(AUTHED).sort());
  });

  it("only names real pages (or /portal itself) as top-level", () => {
    const known = new Set<string>([...PORTAL_PAGE_PATTERNS, "/portal"]);
    for (const path of TOP_LEVEL_PORTAL_PATHS) assert.ok(known.has(path), path);
  });

  it("treats every trip's admin page as top-level", () => {
    for (const site of TRIP_SITES) assert.ok(TOP_LEVEL_PORTAL_PATHS.has(site.adminPath), site.adminPath);
  });
});

describe("showsBackButton", () => {
  it("hides on menu destinations and role homes", () => {
    for (const path of ["/portal", "/portal/admin", "/portal/den", "/portal/parent", "/portal/roster", "/portal/awards", "/portal/admin/users", "/portal/audits/advancement", "/portal/admin/"]) {
      assert.equal(showsBackButton(path), false, path);
    }
  });

  it("shows on sub-pages", () => {
    for (const path of [
      "/portal/scouts/abc/transcript",
      "/portal/admin/dens/d1",
      "/portal/admin/users/scouts/s1",
      "/portal/admin/events/e1/r1",
      "/portal/awards/scoutbook",
      "/portal/den/attendance/m1",
      "/portal/admin/dues/s1",
      "/portal/admin/users/scouts",
    ]) {
      assert.equal(showsBackButton(path), true, path);
    }
  });

  it("never shows outside the signed-in portal", () => {
    assert.equal(showsBackButton("/calendar"), false);
    assert.equal(showsBackButton("/portalx/thing"), false);
  });
});

describe("fallbackBackHref", () => {
  it("goes to the nearest page up the URL", () => {
    assert.equal(fallbackBackHref("/portal/admin/events/e1/r1", "/portal/admin"), "/portal/admin/events/e1");
    assert.equal(fallbackBackHref("/portal/admin/events/e1/guests/g1", "/portal/admin"), "/portal/admin/events/e1");
    assert.equal(fallbackBackHref("/portal/admin/events/e1", "/portal/admin"), "/portal/admin/events");
    assert.equal(fallbackBackHref("/portal/admin/users/scouts/s1", "/portal/admin"), "/portal/admin/users/scouts");
    assert.equal(fallbackBackHref("/portal/admin/dens/d1/promote", "/portal/admin"), "/portal/admin/dens/d1");
    assert.equal(fallbackBackHref("/portal/den/attendance/m1", "/portal/den"), "/portal/den/attendance");
    assert.equal(fallbackBackHref("/portal/awards/scoutbook", "/portal/den"), "/portal/awards");
  });

  it("skips URL levels that aren't pages", () => {
    // /portal/admin/dens on its own isn't a page.
    assert.equal(fallbackBackHref("/portal/admin/dens/d1", "/portal/admin"), "/portal/admin");
  });

  it("falls back to the person's home when nothing above is a page", () => {
    assert.equal(fallbackBackHref("/portal/scouts/s1/transcript", "/portal/den"), "/portal/den");
    assert.equal(fallbackBackHref("/portal/scouts/s1/transcript", "/portal/parent"), "/portal/parent");
  });
});

describe("nextBackStack", () => {
  it("pushes forward steps and pops a step back", () => {
    let stack = nextBackStack([], "/portal/roster");
    stack = nextBackStack(stack, "/portal/scouts/s1/transcript");
    assert.deepEqual(stack, ["/portal/roster", "/portal/scouts/s1/transcript"]);
    assert.equal(canGoBackInPortal(stack), true);
    stack = nextBackStack(stack, "/portal/roster");
    assert.deepEqual(stack, ["/portal/roster"]);
    assert.equal(canGoBackInPortal(stack), false);
  });

  it("leaves the stack alone on a refresh of the same URL", () => {
    assert.deepEqual(nextBackStack(["/portal/a", "/portal/b"], "/portal/b"), ["/portal/a", "/portal/b"]);
  });

  it("counts a changed query as a step", () => {
    assert.deepEqual(nextBackStack(["/portal/awards/scoutbook"], "/portal/awards/scoutbook?missingId=1"), [
      "/portal/awards/scoutbook",
      "/portal/awards/scoutbook?missingId=1",
    ]);
  });

  it("keeps only the most recent entries", () => {
    let stack: string[] = [];
    for (let i = 0; i < BACK_STACK_LIMIT + 10; i += 1) stack = nextBackStack(stack, `/portal/p${i}`);
    assert.equal(stack.length, BACK_STACK_LIMIT);
    assert.equal(stack.at(-1), `/portal/p${BACK_STACK_LIMIT + 9}`);
  });
});

describe("parseBackStack", () => {
  it("reads a stored stack", () => {
    assert.deepEqual(parseBackStack(JSON.stringify(["/portal/a", "/portal/b"])), ["/portal/a", "/portal/b"]);
  });

  it("drops anything malformed or outside the portal", () => {
    assert.deepEqual(parseBackStack(null), []);
    assert.deepEqual(parseBackStack("not json"), []);
    assert.deepEqual(parseBackStack(JSON.stringify({ a: 1 })), []);
    assert.deepEqual(parseBackStack(JSON.stringify(["/portal/a", 3, "https://evil.example/", "/calendar"])), ["/portal/a"]);
  });
});

// portal.pack376nyc.org serves /portal/x at /x, so the browser's paths there
// have no /portal prefix. The button normalizes them before using any rule.
describe("portal host (prefix-free paths)", () => {
  it("adds the /portal prefix only when it's missing", () => {
    assert.equal(toPortalPath("/admin/dues/123"), "/portal/admin/dues/123");
    assert.equal(toPortalPath("/"), "/portal");
    assert.equal(toPortalPath(""), "/portal");
    assert.equal(toPortalPath("/admin/"), "/portal/admin");
    assert.equal(toPortalPath("/portal/admin/dues/123"), "/portal/admin/dues/123");
    assert.equal(toPortalPath("/portal"), "/portal");
    assert.equal(toPortalPath("/portalish"), "/portal/portalish");
  });

  it("shows the button on the same sub-pages on both hosts", () => {
    for (const path of ["/admin/dues/123", "/scouts/abc/transcript", "/admin/events/e1/r1"]) {
      assert.equal(showsBackButton(toPortalPath(path)), true, path);
      assert.equal(showsBackButton(toPortalPath(`/portal${path}`)), true, path);
    }
    for (const path of ["/", "/admin", "/den", "/parent", "/admin/users"]) {
      assert.equal(showsBackButton(toPortalPath(path)), false, path);
    }
  });

  it("falls back to the same parent page on both hosts", () => {
    assert.equal(fallbackBackHref(toPortalPath("/admin/events/e1/r1"), "/portal/admin"), "/portal/admin/events/e1");
    assert.equal(fallbackBackHref(toPortalPath("/portal/admin/events/e1/r1"), "/portal/admin"), "/portal/admin/events/e1");
    assert.equal(fallbackBackHref(toPortalPath("/scouts/abc/transcript"), "/portal/parent"), "/portal/parent");
  });

  it("keeps a stack built from normalized paths", () => {
    let stack: string[] = [];
    for (const path of ["/admin/dues", "/admin/dues/123"]) stack = nextBackStack(stack, toPortalPath(path));
    assert.deepEqual(parseBackStack(JSON.stringify(stack)), ["/portal/admin/dues", "/portal/admin/dues/123"]);
    assert.equal(canGoBackInPortal(stack), true);
  });
});

describe("referrerIsPortalPage", () => {
  const portal = "https://portal.pack376nyc.org";
  const main = "https://www.pack376nyc.org";

  it("treats any same-origin page on the portal host as the portal", () => {
    assert.equal(referrerIsPortalPage(`${portal}/admin/dues`, portal, true), true);
    assert.equal(referrerIsPortalPage(`${portal}/`, portal, true), true);
  });

  it("only treats /portal paths as the portal on the main host", () => {
    assert.equal(referrerIsPortalPage(`${main}/portal/admin`, main, false), true);
    assert.equal(referrerIsPortalPage(`${main}/portal`, main, false), true);
    assert.equal(referrerIsPortalPage(`${main}/calendar`, main, false), false);
    assert.equal(referrerIsPortalPage(`${main}/portalish`, main, false), false);
  });

  it("starts fresh from other sites, empty or broken referrers", () => {
    assert.equal(referrerIsPortalPage("https://mail.google.com/", portal, true), false);
    assert.equal(referrerIsPortalPage(`${main}/portal/admin`, portal, true), false);
    assert.equal(referrerIsPortalPage("", portal, true), false);
    assert.equal(referrerIsPortalPage("not a url", portal, true), false);
  });
});
