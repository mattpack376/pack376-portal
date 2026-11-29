/*
 * One permanent Scout row per child, Lion to Arrow of Light, against the real
 * database: Promote Den moves the same row (with a per-scout tick list), den
 * moves keep each season's enrollment, Graduate / Cross Over, Start a Fresh
 * Year leaving advancement alone, Pending Awards finding a past rank's
 * unawarded adventures, prior/transfer ranks, who completed and who awarded,
 * future dates refused, and who may open a scout's transcript.
 */
import assert from "node:assert/strict";
import { before, beforeEach, describe, it } from "node:test";
import { withTestDatabase } from "../support/db";
import { form, resetTestState, runAs, settle, type SessionUser } from "../support/context";
import { packFixtures } from "./fixtures/pack";
import type { Rank } from "@/generated/prisma/enums";

const db = withTestDatabase("permanent_scouts");
let advancement: typeof import("@/lib/actions/advancement");
let dens: typeof import("@/lib/actions/dens");
let scouts: typeof import("@/lib/actions/scouts");
let pending: typeof import("@/lib/pendingAwardsData");
let rankStatus: typeof import("@/lib/rankStatus");
let enrollment: typeof import("@/lib/scoutEnrollment");
let freshYear: typeof import("@/lib/freshYear");
let transcript: typeof import("@/lib/transcript");
let fx: ReturnType<typeof packFixtures>;
let admin: SessionUser;

const NO_FILTERS = { denId: null, type: "all" as const, adventure: null, before: null };
const d = (ymd: string) => new Date(`${ymd}T00:00:00Z`);
const ymd = (date: Date | null | undefined) => date?.toISOString().slice(0, 10) ?? null;
let labels = 0;

before(async () => {
  await db.ready;
  advancement = await import("@/lib/actions/advancement");
  dens = await import("@/lib/actions/dens");
  scouts = await import("@/lib/actions/scouts");
  pending = await import("@/lib/pendingAwardsData");
  rankStatus = await import("@/lib/rankStatus");
  enrollment = await import("@/lib/scoutEnrollment");
  freshYear = await import("@/lib/freshYear");
  transcript = await import("@/lib/transcript");
  fx = packFixtures(db.prisma);
  admin = await fx.user("ADMIN");
});

beforeEach(() => resetTestState());

async function denIn(rank: Rank, scoutingYear: string) {
  labels += 1;
  return db.prisma.den.create({ data: { rank, scoutingYear, label: `P${labels}` } });
}

async function session(user: SessionUser) {
  return runAs(user, async () => (await (await import("@/lib/auth")).getSession())!);
}

describe("promote den: the same scout row moves", () => {
  it("moves only the ticked scouts, keeps their ids and records, and enrolls them in the new den", async () => {
    const bear = await denIn("BEAR", "2030-2031");
    const [a, b] = [await fx.scout(bear.id, { firstName: "Avery" }), await fx.scout(bear.id, { firstName: "Blake" })];
    const adv = await fx.adventure("BEAR");
    await db.prisma.advancementRecord.create({ data: { scoutId: a.id, adventureId: adv.id, completed: true, completedDate: d("2031-03-01") } });

    const result = await settle(
      runAs(admin, () => dens.promoteDenAction({}, form({ denId: bear.id, scoutingYear: "2031-2032", scoutIds: [a.id] }))),
    );
    assert.ok(!result.ok && /NEXT_REDIRECT/.test(String(result.error)), "promote redirects to the new den");

    const movedA = await db.prisma.scout.findUniqueOrThrow({ where: { id: a.id }, include: { den: true, enrollments: { include: { den: true } } } });
    assert.equal(movedA.den.rank, "WEBELOS");
    assert.equal(movedA.den.scoutingYear, "2031-2032");
    assert.deepEqual(movedA.enrollments.map((e) => e.den.scoutingYear).sort(), ["2030-2031", "2031-2032"]);
    assert.equal(await db.prisma.advancementRecord.count({ where: { scoutId: a.id } }), 1, "the Bear record stays on the row");
    assert.equal(await db.prisma.scout.count({ where: { firstName: "Avery", lastName: a.lastName } }), 1, "no copy was made");

    const stayed = await db.prisma.scout.findUniqueOrThrow({ where: { id: b.id } });
    assert.equal(stayed.denId, bear.id, "an unticked scout stays in the old den");
  });

  it("refuses a promotion with no scouts ticked, or into the same or an earlier year", async () => {
    const wolf = await denIn("WOLF", "2032-2033");
    const s = await fx.scout(wolf.id);
    const none = await runAs(admin, () => dens.promoteDenAction({}, form({ denId: wolf.id, scoutingYear: "2033-2034" })));
    assert.ok(none.error);
    const same = await runAs(admin, () => dens.promoteDenAction({}, form({ denId: wolf.id, scoutingYear: "2032-2033", scoutIds: [s.id] })));
    assert.ok(same.error);
    assert.equal((await db.prisma.scout.findUniqueOrThrow({ where: { id: s.id } })).denId, wolf.id);
  });

  it("is Admin only", async () => {
    const wolf = await denIn("WOLF", "2034-2035");
    const s = await fx.scout(wolf.id);
    const junior = await fx.user("JUNIOR_ADMIN");
    const result = await runAs(junior, () => dens.promoteDenAction({}, form({ denId: wolf.id, scoutingYear: "2035-2036", scoutIds: [s.id] })));
    assert.ok(result.error);
    assert.equal((await db.prisma.scout.findUniqueOrThrow({ where: { id: s.id } })).denId, wolf.id);
  });
});

describe("moving a scout between dens", () => {
  it("moves the enrollment within a season and adds one across seasons", async () => {
    const [tigerA, tigerB] = [await denIn("TIGER", "2036-2037"), await denIn("TIGER", "2036-2037")];
    const wolfNext = await denIn("WOLF", "2037-2038");
    const s = await fx.scout(tigerA.id);

    await db.prisma.$transaction((tx) => enrollment.moveScoutToDen(tx, s.id, tigerA.id, tigerB.id));
    let rows = await db.prisma.scoutDenEnrollment.findMany({ where: { scoutId: s.id } });
    assert.deepEqual(rows.map((r) => r.denId), [tigerB.id], "same season: the enrollment moves");

    await db.prisma.$transaction((tx) => enrollment.moveScoutToDen(tx, s.id, tigerB.id, wolfNext.id));
    rows = await db.prisma.scoutDenEnrollment.findMany({ where: { scoutId: s.id } });
    assert.deepEqual(rows.map((r) => r.denId).sort(), [tigerB.id, wolfNext.id].sort(), "new season: the old den keeps them");
    assert.equal((await db.prisma.scout.findUniqueOrThrow({ where: { id: s.id } })).denId, wolfNext.id);
  });
});

describe("completed by / awarded by", () => {
  it("records who completed an adventure, and the bulk award keeps it while adding who awarded", async () => {
    const den = await denIn("LION", "2026-2027");
    const s = await fx.scout(den.id);
    const adv = await fx.adventure("LION");
    const leader = await fx.user("DEN", { denIds: [den.id] });

    const applied = await runAs(leader, () =>
      advancement.applyAdventureChangesAction(s.id, [{ adventureId: adv.id, completed: true, completedDate: "2026-10-02", awardedDate: null }]),
    );
    assert.ok(applied.ok, JSON.stringify(applied));
    let record = await db.prisma.advancementRecord.findFirstOrThrow({ where: { scoutId: s.id, adventureId: adv.id } });
    assert.equal(record.completedByUserId, leader.id);
    assert.equal(record.awardedByUserId, null);

    const awarded = await runAs(admin, () => advancement.awardPendingAction([{ scoutId: s.id, adventureId: adv.id }], "2026-10-20"));
    assert.ok(awarded.ok, JSON.stringify(awarded));
    record = await db.prisma.advancementRecord.findFirstOrThrow({ where: { id: record.id } });
    assert.equal(ymd(record.awardedDate), "2026-10-20");
    assert.equal(record.completedByUserId, leader.id, "the award leaves completion attribution alone");
    assert.equal(record.awardedByUserId, admin.id);
  });

  it("refuses dates in the future", async () => {
    const den = await denIn("LION", "2026-2027");
    const s = await fx.scout(den.id);
    const adv = await fx.adventure("LION");
    const result = await runAs(admin, () =>
      advancement.applyAdventureChangesAction(s.id, [{ adventureId: adv.id, completed: true, completedDate: "2199-01-01", awardedDate: null }]),
    );
    assert.equal(result.ok, false);
    assert.equal(await db.prisma.advancementRecord.count({ where: { scoutId: s.id } }), 0);
    const bulk = await runAs(admin, () => advancement.awardPendingAction([{ scoutId: s.id, adventureId: adv.id }], "2199-01-01"));
    assert.equal(bulk.ok, false);
  });
});

describe("graduate / cross over", () => {
  it("graduates ticked Arrow of Light scouts, keeps their record read-only, and can be undone", async () => {
    const aol = await denIn("AOL", "2026-2027");
    const [g, stays] = [await fx.scout(aol.id), await fx.scout(aol.id)];
    const adv = await fx.adventure("AOL");

    const future = await runAs(admin, () =>
      dens.graduateDenAction({}, form({ denId: aol.id, graduatedOn: "2199-02-01", crossedOverTo: "Troop 376", scoutIds: [g.id] })),
    );
    assert.ok(future.error, "a future crossover date is refused");

    const result = await runAs(admin, () =>
      dens.graduateDenAction({}, form({ denId: aol.id, graduatedOn: "2026-02-20", crossedOverTo: "Troop 376", scoutIds: [g.id] })),
    );
    assert.ok(!result.error, result.error);
    const row = await db.prisma.scout.findUniqueOrThrow({ where: { id: g.id } });
    assert.equal(row.active, false);
    assert.equal(ymd(row.graduatedOn), "2026-02-20");
    assert.equal(row.crossedOverTo, "Troop 376");
    assert.equal(row.denId, aol.id, "a graduate keeps their last den");
    assert.equal((await db.prisma.scout.findUniqueOrThrow({ where: { id: stays.id } })).active, true);

    const edit = await runAs(admin, () =>
      advancement.applyAdventureChangesAction(g.id, [{ adventureId: adv.id, completed: true, completedDate: "2026-01-10", awardedDate: null }]),
    );
    assert.equal(edit.ok, false, "a graduate's record is read-only");
    await assert.rejects(runAs(admin, () => scouts.setScoutActiveAction(form({ scoutId: g.id, active: "true" }))));

    await runAs(admin, () => scouts.undoGraduationAction(form({ scoutId: g.id })));
    const undone = await db.prisma.scout.findUniqueOrThrow({ where: { id: g.id } });
    assert.equal(undone.active, true);
    assert.equal(undone.graduatedOn, null);
  });

  it("only graduates an Arrow of Light den, and only for an Admin", async () => {
    const bear = await denIn("BEAR", "2026-2027");
    const s = await fx.scout(bear.id);
    const notAol = await runAs(admin, () =>
      dens.graduateDenAction({}, form({ denId: bear.id, graduatedOn: "2026-02-20", scoutIds: [s.id] })),
    );
    assert.ok(notAol.error);
    const aol = await denIn("AOL", "2026-2027");
    const t = await fx.scout(aol.id);
    const junior = await fx.user("JUNIOR_ADMIN");
    const refused = await runAs(junior, () => dens.graduateDenAction({}, form({ denId: aol.id, graduatedOn: "2026-02-20", scoutIds: [t.id] })));
    assert.ok(refused.error);
    assert.equal((await db.prisma.scout.findUniqueOrThrow({ where: { id: t.id } })).graduatedOn, null);
  });

  it("can't make an active graduate (database check)", async () => {
    const aol = await denIn("AOL", "2026-2027");
    const s = await fx.scout(aol.id);
    await assert.rejects(db.prisma.scout.update({ where: { id: s.id }, data: { graduatedOn: d("2026-02-20"), active: true } }));
  });
});

describe("start a fresh year", () => {
  it("only removes scouts with no advancement and no other season", async () => {
    const year = "2040-2041";
    const den = await denIn("TIGER", year);
    const [empty, earned, returning] = [await fx.scout(den.id), await fx.scout(den.id), await fx.scout(den.id)];
    const adv = await fx.adventure("TIGER");
    await db.prisma.advancementRecord.create({ data: { scoutId: earned.id, adventureId: adv.id, completed: true, completedDate: d("2041-01-05") } });
    const later = await denIn("WOLF", "2041-2042");
    await db.prisma.$transaction((tx) => enrollment.moveScoutToDen(tx, returning.id, den.id, later.id));

    const plan = await freshYear.freshYearPlan(db.prisma, year);
    assert.deepEqual(plan.removableIds, [empty.id]);
    assert.equal(plan.keptForAdvancement, 1);
    assert.equal(plan.keptForOtherYears, 1, "the returning scout is in a later season too, so stays");
    const removable = await db.prisma.scout.findMany({ where: freshYear.removableInYearWhere(year), select: { id: true } });
    assert.deepEqual(removable.map((s) => s.id), [empty.id]);
  });
});

describe("pending awards and prior ranks across seasons", () => {
  it("still lists a past rank's unawarded adventure after the scout is promoted over the summer", async () => {
    const bear = await denIn("BEAR", "2025-2026");
    const s = await fx.scout(bear.id);
    const adv = await fx.adventure("BEAR");
    await db.prisma.advancementRecord.create({ data: { scoutId: s.id, adventureId: adv.id, completed: true, completedDate: d("2026-05-01") } });
    const webelos = await denIn("WEBELOS", "2026-2027");
    await db.prisma.$transaction((tx) => enrollment.moveScoutToDen(tx, s.id, bear.id, webelos.id));

    const data = await runAs(admin, async () => pending.loadPendingAwards(await session(admin), NO_FILTERS, new Date("2026-11-28T12:00:00Z")));
    assert.ok(data.items.some((i) => i.scoutId === s.id && i.adventureId === adv.id), "the Bear adventure is still pending");
  });

  it("logs a prior/transfer rank that shows as a previous rank, refusing a future date and non-admins", async () => {
    const webelos = await denIn("WEBELOS", "2026-2027");
    const s = await fx.scout(webelos.id);
    const junior = await fx.user("JUNIOR_ADMIN");
    assert.ok((await runAs(junior, () => advancement.logPriorRankAction({}, form({ scoutId: s.id, rank: "WOLF", awardedDate: "2025-05-01" })))).error);
    assert.ok((await runAs(admin, () => advancement.logPriorRankAction({}, form({ scoutId: s.id, rank: "WOLF", awardedDate: "2199-05-01" })))).error);
    assert.ok(
      (await runAs(admin, () => advancement.logPriorRankAction({}, form({ scoutId: s.id, rank: "WEBELOS", awardedDate: "2025-05-01" })))).error,
      "their own den's rank isn't a prior rank",
    );

    const saved = await runAs(admin, () =>
      advancement.logPriorRankAction({}, form({ scoutId: s.id, rank: "WOLF", awardedDate: "2025-05-01", note: "Earned with Pack 12" })),
    );
    assert.ok(saved.saved, saved.error);
    const status = (await rankStatus.loadRankStatuses([s.id])).get(s.id)!;
    assert.deepEqual(status.previous, [
      { rank: "WOLF", rankLabel: "Wolf", awardedDate: "2025-05-01", scoutingYear: null, priorOrTransfer: true, note: "Earned with Pack 12" },
    ]);
    const again = await runAs(admin, () => advancement.logPriorRankAction({}, form({ scoutId: s.id, rank: "WOLF", awardedDate: "2025-05-02" })));
    assert.ok(again.error, "a rank already on record can't be logged twice");
  });
});

describe("transcript access", () => {
  it("lets a parent see only their own child, and a Den Leader only their dens' scouts", async () => {
    const [mine, other] = [await denIn("WOLF", "2026-2027"), await denIn("WOLF", "2026-2027")];
    const [child, stranger] = [await fx.scout(mine.id), await fx.scout(other.id)];
    const parent = await fx.user("PARENT", { scoutIds: [child.id] });
    const leader = await fx.user("DEN", { denIds: [mine.id] });
    const committee = await fx.user("COMMITTEE");

    const load = async (user: SessionUser, scoutId: string) =>
      runAs(user, async () => transcript.loadTranscriptFor(await session(user), scoutId));
    assert.ok("transcript" in (await load(parent, child.id)));
    assert.deepEqual(await load(parent, stranger.id), { status: 403 });
    assert.ok("transcript" in (await load(leader, child.id)));
    assert.deepEqual(await load(leader, stranger.id), { status: 403 });
    assert.ok("transcript" in (await load(committee, stranger.id)));
    assert.deepEqual(await load(admin, "nope"), { status: 404 });

    // A parent link removed since sign-in no longer opens the record.
    await db.prisma.parent.deleteMany({ where: { scoutId: child.id, userId: parent.id } });
    assert.deepEqual(await load(parent, child.id), { status: 403 });
  });
});
