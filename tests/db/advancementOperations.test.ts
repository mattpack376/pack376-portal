/*
 * Advancement operations against the real database: Den Quick Entry (den and
 * rank checks, inactive scouts, never overwriting, requirement mode finishing
 * an adventure, audit, overlapping batches), Scoutbook Plus marks with Undo,
 * Purchased / In Hand and the shopping list, and special awards (add, edit,
 * remove, who may, and through Pending Awards' award + Undo).
 */
import assert from "node:assert/strict";
import { before, beforeEach, describe, it } from "node:test";
import { withTestDatabase } from "../support/db";
import { form, resetTestState, runAs, settle, type SessionUser } from "../support/context";
import { packFixtures } from "./fixtures/pack";

const db = withTestDatabase("advancement_operations");
let quick: typeof import("@/lib/actions/quickEntry");
let scoutbook: typeof import("@/lib/actions/scoutbook");
let advancement: typeof import("@/lib/actions/advancement");
let specials: typeof import("@/lib/actions/specialAwards");
let sync: typeof import("@/lib/scoutbookData");
let fx: ReturnType<typeof packFixtures>;
let admin: SessionUser;

const d = (ymd: string) => new Date(`${ymd}T00:00:00Z`);
const ymd = (date: Date | null | undefined) => date?.toISOString().slice(0, 10) ?? null;
let seq = 0;

before(async () => {
  await db.ready;
  quick = await import("@/lib/actions/quickEntry");
  scoutbook = await import("@/lib/actions/scoutbook");
  advancement = await import("@/lib/actions/advancement");
  specials = await import("@/lib/actions/specialAwards");
  sync = await import("@/lib/scoutbookData");
  fx = packFixtures(db.prisma);
  admin = await fx.user("ADMIN");
});

beforeEach(() => resetTestState());

async function requirement(adventureId: string) {
  seq += 1;
  return db.prisma.adventureRequirement.create({
    data: { adventureId, code: `${seq}`, text: `Requirement ${seq}`, isGroup: false, sortOrder: seq },
  });
}

/** A Wolf den: three scouts, a leader, an adventure with two requirements. */
async function wolfDen() {
  const den = await fx.den("WOLF");
  const scouts = [await fx.scout(den.id, { firstName: "Avery" }), await fx.scout(den.id, { firstName: "Blake" }), await fx.scout(den.id, { firstName: "Casey" })];
  const adventure = await fx.adventure("WOLF");
  const [r1, r2] = [await requirement(adventure.id), await requirement(adventure.id)];
  const leader = await fx.user("DEN", { denIds: [den.id] });
  return { den, scouts, adventure, r1, r2, leader };
}

const entry = (user: SessionUser, input: Record<string, unknown>) =>
  runAs(user, () => quick.quickEntryAction(input as Parameters<typeof quick.quickEntryAction>[0]));
const entryFor = (den: { id: string }, adventureId: string, scoutIds: string[], extra: Record<string, unknown> = {}) => ({
  denId: den.id,
  adventureId,
  requirementIds: null,
  date: "2026-11-20",
  note: null,
  scoutIds,
  completeAdventure: false,
  ...extra,
});
const recordOf = (scoutId: string, adventureId: string) =>
  db.prisma.advancementRecord.findUnique({ where: { scoutId_adventureId: { scoutId, adventureId } } });

describe("quick entry", () => {
  it("completes the adventure for every scout ticked, skipping one already complete and keeping their date", async () => {
    const { den, scouts, adventure, leader } = await wolfDen();
    await db.prisma.advancementRecord.create({
      data: { scoutId: scouts[2].id, adventureId: adventure.id, completed: true, completedDate: d("2026-10-02"), note: "Earlier note" },
    });
    const result = await entry(leader, entryFor(den, adventure.id, scouts.map((s) => s.id), { note: "Pack meeting" }));
    assert.ok(result.ok, JSON.stringify(result));
    assert.equal(result.adventuresCompleted, 2);
    assert.deepEqual(result.skipped.map((s) => [s.scoutId, s.reason]), [[scouts[2].id, "already_complete"]]);

    const a = await recordOf(scouts[0].id, adventure.id);
    assert.equal(a?.completed, true);
    assert.equal(ymd(a?.completedDate), "2026-11-20");
    assert.equal(a?.note, "Pack meeting");
    assert.equal(a?.completedByUserId, leader.id);
    const c = await recordOf(scouts[2].id, adventure.id);
    assert.equal(ymd(c?.completedDate), "2026-10-02", "an earlier completion date is never overwritten");
    assert.equal(c?.note, "Earlier note");

    const audits = await db.prisma.auditLog.findMany({ where: { action: "advancement.update", entityId: { in: scouts.map((s) => s.id) } } });
    assert.equal(audits.length, 2, "one entry per scout saved, none for the skipped one");
    assert.ok(audits.every((log) => /Quick Entry/.test(log.summary)));
    assert.match(JSON.stringify(audits[0].details), new RegExp(adventure.name));
  });

  it("logs requirements without overwriting earlier ones, and completes the adventure for a scout it finishes", async () => {
    const { den, scouts, adventure, r1, r2, leader } = await wolfDen();
    // Avery already has r1 (later than the entry); Blake has nothing.
    await db.prisma.requirementRecord.create({ data: { scoutId: scouts[0].id, requirementId: r1.id, completed: true, completedDate: d("2026-11-25") } });
    const result = await entry(
      leader,
      entryFor(den, adventure.id, [scouts[0].id, scouts[1].id], { requirementIds: [r1.id, r2.id], completeAdventure: true }),
    );
    assert.ok(result.ok, JSON.stringify(result));
    assert.equal(result.requirementsLogged, 3, "r2 for Avery, r1 + r2 for Blake");
    assert.equal(result.adventuresCompleted, 2);
    const kept = await db.prisma.requirementRecord.findUnique({ where: { scoutId_requirementId: { scoutId: scouts[0].id, requirementId: r1.id } } });
    assert.equal(ymd(kept?.completedDate), "2026-11-25");
    assert.equal(ymd((await recordOf(scouts[0].id, adventure.id))?.completedDate), "2026-11-25", "dated by the last requirement");
    assert.equal(ymd((await recordOf(scouts[1].id, adventure.id))?.completedDate), "2026-11-20");

    const again = await entry(leader, entryFor(den, adventure.id, [scouts[1].id], { requirementIds: [r1.id] }));
    assert.ok(again.ok);
    assert.deepEqual(again.skipped.map((s) => s.reason), ["requirements_already_done"]);
  });

  it("leaves the adventure open in requirements mode without the complete box", async () => {
    const { den, scouts, adventure, r1, r2, leader } = await wolfDen();
    const result = await entry(leader, entryFor(den, adventure.id, [scouts[0].id], { requirementIds: [r1.id, r2.id] }));
    assert.ok(result.ok);
    assert.equal(result.adventuresCompleted, 0);
    assert.equal(await recordOf(scouts[0].id, adventure.id), null);
  });

  it("refuses a scout from another den, an inactive scout, another rank's adventure, or a requirement of another adventure — saving nothing", async () => {
    const { den, scouts, adventure, leader } = await wolfDen();
    const other = await wolfDen();
    const inactive = await fx.scout(den.id, { active: false });
    const bear = await fx.adventure("BEAR");
    const before = await db.prisma.advancementRecord.count();
    const auditsBefore = await db.prisma.auditLog.count();

    const foreign = await entry(leader, entryFor(den, adventure.id, [scouts[0].id, other.scouts[0].id]));
    assert.equal(foreign.ok, false);
    assert.match(foreign.ok ? "" : foreign.error, /Not authorized/);
    const moved = await entry(admin, entryFor(den, adventure.id, [scouts[0].id, other.scouts[0].id]));
    assert.match(moved.ok ? "" : moved.error, /isn't in this den/);
    const lazy = await entry(leader, entryFor(den, adventure.id, [scouts[0].id, inactive.id]));
    assert.match(lazy.ok ? "" : lazy.error, /inactive .* Nothing was saved/);
    const wrongRank = await entry(leader, entryFor(den, bear.id, [scouts[0].id]));
    assert.match(wrongRank.ok ? "" : wrongRank.error, /isn't part of this den's rank/);
    const wrongReq = await entry(leader, entryFor(den, adventure.id, [scouts[0].id], { requirementIds: [other.r1.id] }));
    assert.match(wrongReq.ok ? "" : wrongReq.error, /isn't part of this adventure/);
    const parent = await fx.user("PARENT", { scoutIds: [scouts[0].id] });
    assert.equal((await entry(parent, entryFor(den, adventure.id, [scouts[0].id]))).ok, false);

    assert.equal(await db.prisma.advancementRecord.count(), before);
    assert.equal(await db.prisma.auditLog.count(), auditsBefore);
  });

  it("runs two overlapping entries at once without deadlocking or double-completing", async () => {
    const { den, scouts, adventure, leader } = await wolfDen();
    const [a, b] = await Promise.all([
      entry(leader, entryFor(den, adventure.id, [scouts[0].id, scouts[1].id])),
      entry(admin, entryFor(den, adventure.id, [scouts[1].id, scouts[0].id, scouts[2].id], { date: "2026-11-19" })),
    ]);
    assert.ok(a.ok && b.ok, JSON.stringify([a, b]));
    assert.equal(a.adventuresCompleted + b.adventuresCompleted, 3, "each scout completed once");
    assert.equal(a.skipped.length + b.skipped.length, 2);
  });
});

describe("scoutbook plus sync", () => {
  async function setup() {
    const w = await wolfDen();
    const rec = await db.prisma.advancementRecord.create({
      data: { scoutId: w.scouts[0].id, adventureId: w.adventure.id, completed: true, completedDate: d("2026-11-01"), awardedDate: d("2026-11-10") },
    });
    const badge = await db.prisma.scoutRankAward.create({ data: { scoutId: w.scouts[1].id, rank: "WOLF", awardedDate: d("2026-11-15") } });
    const special = await db.prisma.scoutSpecialAward.create({
      data: { scoutId: w.scouts[2].id, name: "Recruiter", category: "RECRUITER", earnedDate: d("2026-10-01") },
    });
    return { ...w, rec, badge, special };
  }
  const mark = (user: SessionUser, items: { scoutId: string; key: string }[], mode: "mark" | "clear" = "mark", date: string | null = "2026-11-27") =>
    runAs(user, () => scoutbook.markScoutbookAction(items, mode, date));
  const loadAs = (user: SessionUser, status: "todo" | "all" = "all") =>
    runAs(user, async () => {
      const { getSession } = await import("@/lib/auth");
      return sync.loadScoutbookSync((await getSession())!, { denId: null, type: "all", status, missingId: false });
    });

  it("marks items entered without moving updatedAt, audits per scout, and Undo puts them back", async () => {
    const { scouts, rec, badge, special } = await setup();
    const committee = await fx.user("COMMITTEE");
    const updatedBefore = (await db.prisma.advancementRecord.findUnique({ where: { id: rec.id } }))!.updatedAt;
    const items = [
      { scoutId: scouts[0].id, key: `a:${rec.id}` },
      { scoutId: scouts[1].id, key: `r:${badge.id}` },
      { scoutId: scouts[2].id, key: `s:${special.id}` },
    ];
    const result = await mark(committee, items);
    assert.ok(result.ok, JSON.stringify(result));
    assert.equal(result.changed, 3);
    const after = (await db.prisma.advancementRecord.findUnique({ where: { id: rec.id } }))!;
    assert.equal(ymd(after.scoutbookRecordedAt), "2026-11-27");
    assert.equal(after.scoutbookRecordedByUserId, committee.id);
    assert.equal(after.scoutbookAwardRecorded, true, "its award date went in with it");
    assert.equal(after.updatedAt.toISOString(), updatedBefore.toISOString(), "a Scoutbook mark isn't an advancement change");
    const s = (await db.prisma.scoutSpecialAward.findUnique({ where: { id: special.id } }))!;
    assert.equal(s.scoutbookAwardRecorded, false, "no award date yet, so the award still has to be added later");
    assert.equal((await db.prisma.auditLog.findMany({ where: { action: "advancement.scoutbook" } })).length >= 3, true);

    const again = await mark(committee, items);
    assert.ok(again.ok);
    assert.equal(again.changed, 0, "marking twice changes nothing");

    const undo = await runAs(committee, () => scoutbook.undoScoutbookAction(result.undo!));
    assert.ok(undo.ok, JSON.stringify(undo));
    assert.equal(undo.restored, 3);
    assert.equal((await db.prisma.advancementRecord.findUnique({ where: { id: rec.id } }))!.scoutbookRecordedAt, null);
  });

  it("moves a special award to 'Award date to add' once awarded after entry", async () => {
    const { scouts, special } = await setup();
    assert.ok((await mark(admin, [{ scoutId: scouts[2].id, key: `s:${special.id}` }])).ok);
    await db.prisma.scoutSpecialAward.update({ where: { id: special.id }, data: { awardedDate: d("2026-11-20") } });
    const data = await loadAs(admin, "todo");
    const row = data.items.find((i) => i.key === `s:${special.id}`);
    assert.equal(row?.status, "AWARD_TO_ADD");
  });

  it("leaves alone in Undo what someone changed since", async () => {
    const { scouts, rec } = await setup();
    const jr = await fx.user("JUNIOR_ADMIN");
    const result = await mark(jr, [{ scoutId: scouts[0].id, key: `a:${rec.id}` }]);
    assert.ok(result.ok);
    await mark(admin, [{ scoutId: scouts[0].id, key: `a:${rec.id}` }], "clear", null);
    await mark(admin, [{ scoutId: scouts[0].id, key: `a:${rec.id}` }], "mark", "2026-11-26");
    const undo = await runAs(jr, () => scoutbook.undoScoutbookAction(result.undo!));
    assert.ok(undo.ok);
    assert.equal(undo.restored, 0);
    assert.equal(undo.changedSince, 1);
    assert.equal(ymd((await db.prisma.advancementRecord.findUnique({ where: { id: rec.id } }))!.scoutbookRecordedAt), "2026-11-26");
  });

  it("lets a Den Leader see their own den's list but not mark; parents get nothing", async () => {
    const { scouts, rec, leader } = await setup();
    const other = await setup();
    const view = await loadAs(leader);
    assert.ok(view.items.length >= 3);
    assert.ok(view.items.every((i) => i.denId === scouts[0].denId || i.denId === undefined || view.dens.some((d) => d.id === i.denId)));
    assert.ok(!view.items.some((i) => i.scoutId === other.scouts[0].id), "another den's scouts aren't listed");
    const refused = await mark(leader, [{ scoutId: scouts[0].id, key: `a:${rec.id}` }]);
    assert.deepEqual(refused, { ok: false, error: "Not authorized." });
    const parent = await fx.user("PARENT", { scoutIds: [scouts[0].id] });
    assert.equal((await settle(loadAs(parent))).ok, false);
  });

  it("refuses an item that belongs to another scout", async () => {
    const { scouts, rec } = await setup();
    const result = await mark(admin, [{ scoutId: scouts[1].id, key: `a:${rec.id}` }]);
    assert.equal(result.ok, false);
    assert.equal((await db.prisma.advancementRecord.findUnique({ where: { id: rec.id } }))!.scoutbookRecordedAt, null);
  });

  it("sends the CSV with the private no-store header, and flags a scout with no Scouter ID#", async () => {
    const { scouts, leader } = await setup();
    await db.prisma.scout.update({ where: { id: scouts[0].id }, data: { scouterId: "=1+1" } });
    const route = await import("@/app/api/awards/scoutbook/route");
    const { NextRequest } = await import("next/server");
    const res = await runAs(leader, () => route.GET(new NextRequest("https://portal.pack376nyc.org/api/awards/scoutbook?status=all")));
    assert.equal(res.status, 200);
    assert.match(res.headers.get("Cache-Control") ?? "", /private, no-store/);
    const csv = await res.text();
    assert.match(csv, /BSA Member ID/);
    assert.match(csv, /MISSING/);
    assert.ok(!/(^|,)=1\+1/m.test(csv), "a formula-looking ID is neutralized");
    const parent = await fx.user("PARENT", { scoutIds: [scouts[0].id] });
    const denied = await runAs(parent, () => route.GET(new NextRequest("https://portal.pack376nyc.org/api/awards/scoutbook")));
    assert.equal(denied.status, 403);
  });
});

describe("purchased / in hand", () => {
  it("marks pending items purchased without moving updatedAt, and the shopping list leaves them out unless asked", async () => {
    const { den, scouts, adventure, leader } = await wolfDen();
    const recs = await Promise.all(
      scouts.slice(0, 2).map((s) =>
        db.prisma.advancementRecord.create({ data: { scoutId: s.id, adventureId: adventure.id, completed: true, completedDate: d("2026-11-01") } }),
      ),
    );
    const updatedBefore = recs[0].updatedAt.toISOString();
    const result = await runAs(leader, () => advancement.setPurchasedAction([{ scoutId: scouts[0].id, adventureId: adventure.id }], true));
    assert.ok(result.ok, JSON.stringify(result));
    assert.equal(result.changed, 1);
    const after = (await db.prisma.advancementRecord.findUnique({ where: { id: recs[0].id } }))!;
    assert.ok(after.purchasedAt);
    assert.equal(after.updatedAt.toISOString(), updatedBefore);
    assert.equal(await db.prisma.auditLog.count({ where: { action: "advancement.purchase", entityId: scouts[0].id } }), 1);

    const route = await import("@/app/api/awards/export/route");
    const { NextRequest } = await import("next/server");
    const total = async (query: string) => {
      const res = await runAs(leader, () => route.GET(new NextRequest(`https://portal.pack376nyc.org/api/awards/export?denId=${den.id}${query}`)));
      return Number((await res.text()).trim().split("\n").at(-1)!.split(",")[3]);
    };
    assert.equal(await total(""), 1, "the purchased patch isn't counted");
    assert.equal(await total("&purchased=include"), 2);

    const cleared = await runAs(leader, () => advancement.setPurchasedAction([{ scoutId: scouts[0].id, adventureId: adventure.id }], false));
    assert.ok(cleared.ok);
    assert.equal((await db.prisma.advancementRecord.findUnique({ where: { id: recs[0].id } }))!.purchasedAt, null);
  });

  it("tracks a pending rank badge as purchased before any award row exists", async () => {
    const { scouts, leader } = await wolfDen();
    const result = await runAs(leader, () => advancement.setPurchasedAction([{ scoutId: scouts[0].id, adventureId: "rank:WOLF" }], true));
    assert.ok(result.ok, JSON.stringify(result));
    const row = await db.prisma.rankBadgeTracking.findUnique({ where: { scoutId_rank: { scoutId: scouts[0].id, rank: "WOLF" } } });
    assert.ok(row?.purchasedAt);
  });

  it("refuses another den's scout", async () => {
    const { leader } = await wolfDen();
    const other = await wolfDen();
    const result = await runAs(leader, () => advancement.setPurchasedAction([{ scoutId: other.scouts[0].id, adventureId: other.adventure.id }], true));
    assert.equal(result.ok, false);
  });
});

describe("special awards", () => {
  const add = (user: SessionUser, scoutId: string, values: Record<string, string> = {}) =>
    runAs(user, () =>
      specials.addSpecialAwardAction(
        {},
        form({ scoutId, name: "Light of Christ", category: "RELIGIOUS_EMBLEM", earnedDate: "2026-10-04", awardedDate: "", note: "", ...values }),
      ),
    );

  it("lets the den's leader add, edit and remove one, each audited", async () => {
    const { scouts, leader } = await wolfDen();
    assert.deepEqual(await add(leader, scouts[0].id, { note: "Parish program" }), { saved: true });
    const award = (await db.prisma.scoutSpecialAward.findFirst({ where: { scoutId: scouts[0].id } }))!;
    assert.equal(award.note, "Parish program");
    assert.equal(ymd(award.earnedDate), "2026-10-04");

    const edited = await runAs(leader, () =>
      specials.updateSpecialAwardAction(
        {},
        form({ awardId: award.id, name: "Light of Christ", category: "RELIGIOUS_EMBLEM", earnedDate: "2026-10-04", awardedDate: "2026-11-20", note: "" }),
      ),
    );
    assert.deepEqual(edited, { saved: true });
    const after = (await db.prisma.scoutSpecialAward.findUnique({ where: { id: award.id } }))!;
    assert.equal(ymd(after.awardedDate), "2026-11-20");
    assert.equal(after.note, null);

    await runAs(leader, () => specials.removeSpecialAwardAction(form({ awardId: award.id })));
    assert.equal(await db.prisma.scoutSpecialAward.count({ where: { scoutId: scouts[0].id } }), 0);
    const actions = (await db.prisma.auditLog.findMany({ where: { entityId: scouts[0].id }, orderBy: { createdAt: "asc" } })).map((l) => l.action);
    assert.deepEqual(actions, ["advancement.specialAward.add", "advancement.specialAward.update", "advancement.specialAward.remove"]);
  });

  it("refuses another den's leader, a parent, an inactive or graduated scout, and a bad form", async () => {
    const { scouts } = await wolfDen();
    const other = await wolfDen();
    const parent = await fx.user("PARENT", { scoutIds: [scouts[0].id] });
    assert.match((await add(other.leader, scouts[0].id)).error ?? "", /Not authorized/);
    assert.ok((await add(parent, scouts[0].id)).error);
    const inactive = await fx.scout(other.den.id, { active: false });
    assert.match((await add(admin, inactive.id)).error ?? "", /inactive/);
    await db.prisma.scout.update({ where: { id: scouts[1].id }, data: { graduatedOn: d("2026-11-01"), active: false } });
    assert.match((await add(admin, scouts[1].id)).error ?? "", /graduated/);
    assert.match((await add(admin, scouts[2].id, { earnedDate: "2099-01-01" })).error ?? "", /future/);
    assert.equal(await db.prisma.scoutSpecialAward.count({ where: { scoutId: { in: [...scouts.map((s) => s.id), inactive.id] } } }), 0);

    const award = await db.prisma.scoutSpecialAward.create({
      data: { scoutId: scouts[2].id, name: "Pack award", category: "PACK_AWARD", earnedDate: d("2026-10-01") },
    });
    const outcome = await settle(runAs(other.leader, () => specials.removeSpecialAwardAction(form({ awardId: award.id }))));
    assert.equal(outcome.ok, false);
    assert.equal(await db.prisma.scoutSpecialAward.count({ where: { id: award.id } }), 1);
  });

  it("goes through Pending Awards: listed, awarded in bulk, and put back by Undo", async () => {
    const { den, scouts, leader } = await wolfDen();
    const award = await db.prisma.scoutSpecialAward.create({
      data: { scoutId: scouts[0].id, name: "Recruiter", category: "RECRUITER", earnedDate: d("2026-10-01") },
    });
    const pending = await import("@/lib/pendingAwardsData");
    const list = await runAs(leader, async () => {
      const { getSession } = await import("@/lib/auth");
      return pending.loadPendingAwards((await getSession())!, { denId: den.id, type: "special", adventure: null, before: null }, new Date("2026-11-25T15:00:00Z"));
    });
    assert.deepEqual(list.items.map((i) => i.adventureId), [`special:${award.id}`]);

    const result = await runAs(leader, () => advancement.awardPendingAction([{ scoutId: scouts[0].id, adventureId: `special:${award.id}` }], "2026-11-20"));
    assert.ok(result.ok, JSON.stringify(result));
    assert.equal(ymd((await db.prisma.scoutSpecialAward.findUnique({ where: { id: award.id } }))!.awardedDate), "2026-11-20");
    const undo = await runAs(leader, () => advancement.undoAwardBatchAction(result.undo!));
    assert.ok(undo.ok, JSON.stringify(undo));
    assert.equal((await db.prisma.scoutSpecialAward.findUnique({ where: { id: award.id } }))!.awardedDate, null);
  });
});
