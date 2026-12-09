/*
 * The homepage "Camping Trips" tile against the real database: the seeded row,
 * Admin editing and hiding it (audited, both pages revalidated), validation,
 * and every other role turned away.
 */
import assert from "node:assert/strict";
import { before, beforeEach, describe, it } from "node:test";
import { withTestDatabase } from "../support/db";
import { asAnonymous, form, resetTestState, runAs, settle, testState, type SessionUser } from "../support/context";
import { packFixtures } from "./fixtures/pack";
import { DEFAULT_HOMEPAGE_CAMPING_TILE } from "@/lib/homepageCampingTile";

const db = withTestDatabase("homepage_camping_tile");
let actions: typeof import("@/lib/actions/homepageEvents");
let data: typeof import("@/lib/homepageEventsData");
let fx: ReturnType<typeof packFixtures>;
let admin: SessionUser;
/** The table straight after migrating, before any test touches it. */
let seededRows: { id: string; badge: string; title: string; body: string; visible: boolean }[];

const SEEDED_LINES = [
  "Camp Conron — Oct 9–12",
  "Camp Pouch — Mar 19–21",
  "Camp Alpine — May 7–9",
  "Memorial Day Camping — May 28–31",
];
const PATHS = ["/portal/admin/homepage-events", "/"];

before(async () => {
  await db.ready;
  seededRows = (await db.pool.query(`SELECT * FROM "HomepageCampingTile"`)).rows;
  actions = await import("@/lib/actions/homepageEvents");
  data = await import("@/lib/homepageEventsData");
  fx = packFixtures(db.prisma);
  admin = await fx.user("ADMIN");
});

beforeEach(async () => {
  resetTestState();
  await db.prisma.auditLog.deleteMany();
  await db.prisma.homepageCampingTile.upsert({
    where: { id: "main" },
    create: { id: "main", ...DEFAULT_HOMEPAGE_CAMPING_TILE },
    update: { ...DEFAULT_HOMEPAGE_CAMPING_TILE },
  });
});

const tile = () => db.prisma.homepageCampingTile.findUniqueOrThrow({ where: { id: "main" } });
const audits = () => db.prisma.auditLog.findMany({ orderBy: { createdAt: "asc" } });
const edit = (values: Record<string, string>) =>
  form({ badge: "Camping Trips", title: "2026–2027 Campouts", body: DEFAULT_HOMEPAGE_CAMPING_TILE.body, ...values });

describe("the migration", () => {
  it("seeds the main row with the homepage's old text", async () => {
    const rows = seededRows;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, "main");
    assert.equal(rows[0].badge, "Camping Trips");
    assert.equal(rows[0].title, "2026–2027 Campouts");
    assert.deepEqual(rows[0].body.split("\n"), SEEDED_LINES);
    assert.equal(rows[0].visible, true);
  });

  it("the loader falls back to the defaults when the row is missing", async () => {
    await db.prisma.homepageCampingTile.deleteMany();
    assert.deepEqual(await data.getHomepageCampingTile(), { ...DEFAULT_HOMEPAGE_CAMPING_TILE });
  });
});

describe("updateHomepageCampingTileAction", () => {
  it("lets an Admin edit everything, normalizing CRLF, audited and revalidated", async () => {
    await runAs(admin, () =>
      actions.updateHomepageCampingTileAction(
        edit({ badge: "  Campouts ", title: " 2027–2028 Campouts ", body: "  Camp Conron — Oct 8–11\r\n\r\n Camp Pouch — Mar 18–20 \r\n" }),
      ),
    );
    const row = await tile();
    assert.equal(row.badge, "Campouts");
    assert.equal(row.title, "2027–2028 Campouts");
    assert.equal(row.body, "Camp Conron — Oct 8–11\nCamp Pouch — Mar 18–20");
    assert.equal(row.visible, true);

    const [entry, ...rest] = await audits();
    assert.equal(rest.length, 0);
    assert.equal(entry.category, "homepageEvent");
    assert.equal(entry.action, "homepageEvent.campingTile.update");
    assert.equal(entry.entityType, "HomepageCampingTile");
    assert.equal(entry.entityId, "main");
    assert.match(entry.summary, /2027–2028 Campouts/);
    const details = entry.details as { label: string; from: string; to: string }[];
    assert.deepEqual(details.map((d) => d.label), ["Badge", "Heading", "Trips"]);
    assert.deepEqual(details[0], { label: "Badge", from: "Camping Trips", to: "Campouts" });
    assert.equal(details[2].from, DEFAULT_HOMEPAGE_CAMPING_TILE.body);

    for (const path of PATHS) assert.ok(testState.revalidated.includes(path), path);
  });

  it("writes no audit entry when nothing changed (CRLF resubmit included)", async () => {
    await runAs(admin, () =>
      actions.updateHomepageCampingTileAction(edit({ body: DEFAULT_HOMEPAGE_CAMPING_TILE.body.replace(/\n/g, "\r\n") })),
    );
    assert.equal((await audits()).length, 0);
    assert.equal((await tile()).body, DEFAULT_HOMEPAGE_CAMPING_TILE.body);
  });

  it("keeps the tile hidden when a hidden tile is edited", async () => {
    await db.prisma.homepageCampingTile.update({ where: { id: "main" }, data: { visible: false } });
    await runAs(admin, () => actions.updateHomepageCampingTileAction(edit({ title: "New" })));
    assert.equal((await tile()).visible, false);
  });

  it("creates the row if it's missing", async () => {
    await db.prisma.homepageCampingTile.deleteMany();
    await runAs(admin, () => actions.updateHomepageCampingTileAction(edit({ title: "Fresh" })));
    const row = await tile();
    assert.equal(row.title, "Fresh");
    assert.equal(row.visible, true);
  });

  it("rejects blank and over-long values", async () => {
    const bad: Record<string, string>[] = [
      { badge: "" },
      { badge: "   " },
      { title: "" },
      { title: "  " },
      { body: "" },
      { body: " \r\n \n\t" },
      { badge: "x".repeat(41) },
      { title: "x".repeat(81) },
      { body: "x".repeat(1001) },
    ];
    for (const values of bad) {
      const result = await runAs(admin, () => settle(actions.updateHomepageCampingTileAction(edit(values))));
      assert.equal(result.ok, false, JSON.stringify(values));
    }
    assert.deepEqual({ ...(await tile()), updatedAt: undefined }, {
      id: "main",
      ...DEFAULT_HOMEPAGE_CAMPING_TILE,
      updatedAt: undefined,
    });
    assert.equal((await audits()).length, 0);
  });

  it("accepts values right at the limits", async () => {
    await runAs(admin, () =>
      actions.updateHomepageCampingTileAction(edit({ badge: "b".repeat(40), title: "t".repeat(80), body: "x".repeat(1000) })),
    );
    assert.equal((await tile()).body.length, 1000);
  });
});

describe("toggleHomepageCampingTileVisibilityAction", () => {
  it("lets an Admin hide and show the tile, audited and revalidated", async () => {
    await runAs(admin, () => actions.toggleHomepageCampingTileVisibilityAction());
    assert.equal((await tile()).visible, false);
    for (const path of PATHS) assert.ok(testState.revalidated.includes(path), path);

    resetTestState();
    await runAs(admin, () => actions.toggleHomepageCampingTileVisibilityAction());
    assert.equal((await tile()).visible, true);
    for (const path of PATHS) assert.ok(testState.revalidated.includes(path), path);

    const entries = await audits();
    assert.deepEqual(entries.map((e) => e.action), ["homepageEvent.campingTile.toggle", "homepageEvent.campingTile.toggle"]);
    assert.deepEqual(entries.map((e) => e.summary), [
      "Hid the homepage camping trips tile",
      "Showed the homepage camping trips tile",
    ]);
    assert.deepEqual(entries[0].details, [{ label: "Visible", from: "Yes", to: "No" }]);
    assert.ok(entries.every((e) => e.category === "homepageEvent" && e.entityId === "main"));
  });

  it("works when the row is missing", async () => {
    await db.prisma.homepageCampingTile.deleteMany();
    await runAs(admin, () => actions.toggleHomepageCampingTileVisibilityAction());
    const row = await tile();
    assert.equal(row.visible, false);
    assert.equal(row.body, DEFAULT_HOMEPAGE_CAMPING_TILE.body);
  });
});

describe("everyone but Admin is turned away", () => {
  it("Junior Admin, Committee, Den Leader, Parent and signed-out visitors can't edit or toggle", async () => {
    const others = [
      await fx.user("JUNIOR_ADMIN"),
      await fx.user("COMMITTEE"),
      await fx.user("DEN"),
      await fx.user("PARENT"),
    ];
    const calls = [
      () => actions.updateHomepageCampingTileAction(edit({ title: "Hacked" })),
      () => actions.toggleHomepageCampingTileVisibilityAction(),
    ];
    for (const call of calls) {
      for (const who of others) {
        const result = await runAs(who, () => settle(call()));
        assert.equal(result.ok, false, who.role);
      }
      const { result } = await asAnonymous(() => settle(call()));
      assert.equal(result.ok, false, "signed out");
    }
    const row = await tile();
    assert.equal(row.title, "2026–2027 Campouts");
    assert.equal(row.visible, true);
    assert.equal((await audits()).length, 0);
    assert.equal(testState.revalidated.length, 0);
  });
});
