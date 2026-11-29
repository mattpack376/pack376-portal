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
  BACK_EDGE_GAP,
  BACK_STACK_LIMIT,
  backArea,
  backPixelsToPosition,
  backPositionToPixels,
  clampBackPixels,
  parseBackPosition,
  PORTAL_PAGE_PATTERNS,
  TOP_LEVEL_PORTAL_PATHS,
  canGoBackInPortal,
  fallbackBackHref,
  nextBackStack,
  parseBackStack,
  showsBackButton,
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

describe("dragged position", () => {
  const phone = backArea({ width: 375, height: 812 }, { width: 96, height: 48 }, 70);

  it("keeps the button on screen and below the header", () => {
    assert.deepEqual(phone, { minLeft: BACK_EDGE_GAP, maxLeft: 375 - 96 - BACK_EDGE_GAP, minTop: 70 + BACK_EDGE_GAP, maxTop: 812 - 48 - BACK_EDGE_GAP });
    assert.deepEqual(clampBackPixels(-50, 0, phone), { left: phone.minLeft, top: phone.minTop });
    assert.deepEqual(clampBackPixels(9999, 9999, phone), { left: phone.maxLeft, top: phone.maxTop });
    assert.deepEqual(clampBackPixels(100, 300, phone), { left: 100, top: 300 });
  });

  it("round-trips a spot through fractions", () => {
    const pos = backPixelsToPosition(100, 300, phone);
    const back = backPositionToPixels(pos, phone);
    assert.ok(Math.abs(back.left - 100) < 1e-9 && Math.abs(back.top - 300) < 1e-9);
  });

  it("keeps an edge an edge when the screen changes shape", () => {
    // Dragged to the right edge, halfway down, in portrait…
    const pos = backPixelsToPosition(phone.maxLeft, (phone.minTop + phone.maxTop) / 2, phone);
    assert.equal(pos.fx, 1);
    // …is still on the right edge, halfway down, sideways.
    const landscape = backArea({ width: 812, height: 375 }, { width: 96, height: 48 }, 60);
    const { left, top } = backPositionToPixels(pos, landscape);
    assert.equal(left, landscape.maxLeft);
    assert.equal(top, (landscape.minTop + landscape.maxTop) / 2);
  });

  it("copes with a screen smaller than the button", () => {
    const tiny = backArea({ width: 50, height: 40 }, { width: 96, height: 48 }, 0);
    assert.equal(tiny.maxLeft, tiny.minLeft);
    assert.equal(tiny.maxTop, tiny.minTop);
    assert.deepEqual(backPixelsToPosition(20, 20, tiny), { fx: 0, fy: 1 });
  });

  it("reads a stored spot, ignoring anything malformed", () => {
    assert.deepEqual(parseBackPosition(JSON.stringify({ fx: 0.25, fy: 0.5 })), { fx: 0.25, fy: 0.5 });
    assert.deepEqual(parseBackPosition(JSON.stringify({ fx: -3, fy: 7 })), { fx: 0, fy: 1 });
    assert.equal(parseBackPosition(null), null);
    assert.equal(parseBackPosition("nope"), null);
    assert.equal(parseBackPosition(JSON.stringify({ fx: "1", fy: 0 })), null);
    assert.equal(parseBackPosition(JSON.stringify([0.1, 0.2])), null);
  });
});
