/*
 * The Year-End Report's loader and downloads (/api/reports/year-end/export and
 * .../pdf) against the real database: the facts it gathers for a scouting year
 * (new vs returning scouts through past enrollments, graduates, advancement by
 * date, events with guests and slips, trips with expenses, raffles, receipts,
 * dues and attendance from the Attendance & Dues report), only dates inside
 * September 1 – August 31 counting, the Treasurer Ledger only for the ledger
 * accounts, and who gets the files.
 */
import assert from "node:assert/strict";
import { before, beforeEach, describe, it } from "node:test";
import { withTestDatabase } from "../support/db";
import { asAnonymous, resetTestState, runAs, type SessionUser } from "../support/context";
import { packFixtures } from "./fixtures/pack";
import type { YearEndReport, YearEndStats, YearEndTable } from "@/lib/yearEndReport";

const db = withTestDatabase("year_end_report");
let fx: ReturnType<typeof packFixtures>;
let admin: SessionUser;
let junior: SessionUser;
let ledgerAdmin: SessionUser;

const NOW = new Date("2026-12-11T15:00:00Z");
const d = (ymd: string) => new Date(`${ymd}T00:00:00Z`);

const CSV = "/api/reports/year-end/export";
const PDF = "/api/reports/year-end/export/pdf";

async function get(user: SessionUser | null, path: string, query = "") {
  const route = path.endsWith("/pdf")
    ? await import("@/app/api/reports/year-end/export/pdf/route")
    : await import("@/app/api/reports/year-end/export/route");
  const { NextRequest } = await import("next/server");
  const request = new NextRequest(`https://portal.pack376nyc.org${path}${query}`);
  return user ? runAs(user, () => route.GET(request)) : (await asAnonymous(() => route.GET(request))).result;
}

async function report(user: SessionUser, includeLedger: boolean): Promise<YearEndReport> {
  const { getYearEndReport } = await import("@/lib/yearEndReportData");
  return runAs(user, () => getYearEndReport("2026-2027", { includeLedger }));
}

const section = (r: YearEndReport, key: string) => r.sections.find((s) => s.key === key)!;
const stat = (r: YearEndReport, key: string, label: string, title?: string) =>
  (section(r, key).blocks.find((b) => b.kind === "stats" && b.title === title) as YearEndStats).stats.find((s) => s.label === label)!;
const tableOf = (r: YearEndReport, key: string, title: string) =>
  section(r, key).blocks.find((b) => b.kind === "table" && b.title === title) as YearEndTable;

before(async () => {
  await db.ready;
  fx = packFixtures(db.prisma);
  admin = await fx.user("ADMIN");
  junior = await fx.user("JUNIOR_ADMIN");
  const ledgerUser = await db.prisma.user.create({
    data: { username: "mattrosen", passwordHash: "x", role: "ADMIN", displayName: "Ledger Admin" },
  });
  ledgerAdmin = { id: ledgerUser.id, role: "ADMIN", sessionVersion: 0, displayName: "Ledger Admin", scoutIds: [], denIds: [] };

  // Last year's Tiger den: Ann was in it, so she's returning in this year's Wolf den.
  const oldDen = await db.prisma.den.create({ data: { rank: "TIGER", scoutingYear: "2025-2026", label: "Old" } });
  const wolf = await fx.den("WOLF");
  const aol = await fx.den("AOL");
  const ann = await fx.scout(wolf.id, { firstName: "Ann" });
  await db.prisma.scoutDenEnrollment.create({ data: { scoutId: ann.id, denId: oldDen.id } });
  const ben = await fx.scout(wolf.id, { firstName: "Ben" });
  const cal = await fx.scout(aol.id, { firstName: "Cal" });
  await db.prisma.scout.update({
    where: { id: cal.id },
    data: { active: false, graduatedOn: d("2027-02-20"), crossedOverTo: "Troop 376" },
  });
  // Graduated in an earlier year: not counted.
  const oldGrad = await fx.scout(oldDen.id, { firstName: "Old" });
  await db.prisma.scout.update({ where: { id: oldGrad.id }, data: { active: false, graduatedOn: d("2026-03-01") } });

  await db.prisma.photoConsent.create({
    data: { scoutId: ann.id, token: "tok-ann", facebook: "CONSENT", website: "CONSENT", fliers: "CONSENT" },
  });

  await db.prisma.duesSettings.create({ data: { scoutingYear: "2026-2027", amountCents: 10000 } });
  await db.prisma.duesPayment.create({ data: { scoutId: ann.id, scoutingYear: "2026-2027", amountCents: 10000, paidOn: d("2026-09-12") } });

  const sep11 = await db.prisma.meetingDate.create({ data: { date: d("2026-09-11") } });
  await db.prisma.attendance.createMany({
    data: [
      { scoutId: ann.id, meetingDateId: sep11.id, present: true },
      { scoutId: ben.id, meetingDateId: sep11.id, present: false },
    ],
  });
  // The migrations seed the pack's real list; set it aside so only these count.
  await db.prisma.adultLeader.updateMany({ data: { active: false } });
  const chair = await db.prisma.adultLeader.create({
    data: { name: "Pat Chair", positions: ["Committee Chair"], section: "COMMITTEE", yptCompletedOn: d("2025-06-01") },
  });
  await db.prisma.adultLeaderAttendance.create({ data: { adultLeaderId: chair.id, meetingDateId: sep11.id, present: true } });
  await db.prisma.adultLeader.create({ data: { name: "Gone Leader", positions: [], section: "LEADERS", active: false } });

  // Advancement: one completed and awarded this year, one completed last year but awarded this year,
  // one completed this year still waiting, one entirely last year.
  const wolfAdv = await Promise.all([1, 2, 3, 4].map(() => fx.adventure("WOLF")));
  await db.prisma.advancementRecord.createMany({
    data: [
      { scoutId: ann.id, adventureId: wolfAdv[0].id, completed: true, completedDate: d("2026-10-01"), awardedDate: d("2026-11-01") },
      { scoutId: ann.id, adventureId: wolfAdv[1].id, completed: true, completedDate: d("2026-05-01"), awardedDate: d("2026-09-20") },
      { scoutId: ben.id, adventureId: wolfAdv[2].id, completed: true, completedDate: d("2026-12-01") },
      { scoutId: ben.id, adventureId: wolfAdv[3].id, completed: true, completedDate: d("2026-04-01"), awardedDate: d("2026-05-01") },
    ],
  });
  await db.prisma.scoutRankAward.create({ data: { scoutId: cal.id, rank: "AOL", awardedDate: d("2027-02-20") } });
  await db.prisma.scoutRankAward.create({ data: { scoutId: ann.id, rank: "TIGER", awardedDate: d("2026-06-01") } });
  await db.prisma.scoutSpecialAward.create({
    data: { scoutId: ann.id, name: "Emblem", category: "RELIGIOUS_EMBLEM", earnedDate: d("2026-10-10") },
  });

  // An event this year with a guest group, payments and a permission slip; one last year.
  const zoo = await fx.event({ title: "Bronx Zoo", eventDate: d("2026-10-17") });
  await db.prisma.event.update({ where: { id: zoo.id }, data: { permissionSlipRequired: true } });
  const regAnn = await db.prisma.eventRegistration.create({ data: { eventId: zoo.id, scoutId: ann.id, amountOwedCents: 2500 } });
  await db.prisma.eventRegistration.create({ data: { eventId: zoo.id, scoutId: ben.id, amountOwedCents: 2500 } });
  await db.prisma.eventPayment.create({ data: { eventRegistrationId: regAnn.id, amountCents: 2500, paidOn: d("2026-10-01") } });
  await db.prisma.permissionSlip.create({ data: { registrationId: regAnn.id, token: "slip-ann", signedAt: new Date("2026-10-02T12:00:00Z") } });
  const guests = await db.prisma.eventGuestGroup.create({
    data: { eventId: zoo.id, familyName: "Smiths", adultCount: 2, childCount: 1, amountOwedCents: 2500 },
  });
  await db.prisma.eventGuestGroupPayment.create({ data: { eventGuestGroupId: guests.id, amountCents: 1000, paidOn: d("2026-10-01") } });
  await fx.event({ title: "Last Year Picnic", eventDate: d("2026-06-01") });

  // A trip with a registration, payment, expense and credit.
  const trip = await db.prisma.tripPage.create({
    data: { slug: "camp-conron", title: "Camp Conron", startDate: d("2026-10-09"), endDate: d("2026-10-12") },
  });
  const fam = await db.prisma.tripRegistration.create({
    data: { tripPageId: trip.id, familyName: "Ann's", contactEmail: "a@example.test", affiliation: "PACK", payingCount: 3, freeCount: 1, amountOwedCents: 15000 },
  });
  await db.prisma.tripPayment.create({ data: { tripRegistrationId: fam.id, amountCents: 15000, paidOn: d("2026-09-30") } });
  await db.prisma.tripExpense.createMany({
    data: [
      { tripPageId: trip.id, description: "Campsite", amountCents: 9000, spentOn: d("2026-09-01") },
      { tripPageId: trip.id, description: "Refund", amountCents: 1000, isCredit: true, spentOn: d("2026-10-20") },
    ],
  });

  // A raffle: 3 boxes sold at $5, one buyer paid, a voided payment ignored, prize recorded.
  const raffle = await db.prisma.raffle.create({
    data: { name: "October 50/50", drawingDate: d("2026-10-11"), boxCount: 100, priceCents: 500, prizeCents: 750, winningBox: 2, winnerName: "Grandma" },
  });
  const buyer = await db.prisma.raffleEntry.create({ data: { raffleId: raffle.id, name: "Grandma" } });
  await db.prisma.raffleBox.createMany({ data: [1, 2, 3].map((number) => ({ raffleId: raffle.id, entryId: buyer.id, number })) });
  await db.prisma.rafflePayment.createMany({
    data: [
      { raffleId: raffle.id, entryId: buyer.id, method: "CASH", amountCents: 1500 },
      { raffleId: raffle.id, entryId: buyer.id, method: "CASH", amountCents: 1500, voidedAt: new Date() },
    ],
  });

  await db.prisma.receipt.createMany({
    data: [
      { kind: "DONATION", receivedFrom: "Donor", purpose: "Gift", amountCents: 20000, receiptDate: d("2026-11-01"), issuedByName: "T" },
      { kind: "DONATION", receivedFrom: "Old", purpose: "Gift", amountCents: 99900, receiptDate: d("2026-08-31"), issuedByName: "T" },
    ],
  });

  const fund = await db.prisma.ledgerCategory.upsert({
    where: { nameKey: "general fund" },
    create: { name: "General Fund", nameKey: "general fund" },
    update: {},
  });
  const trips = await db.prisma.ledgerCategory.create({ data: { name: "Trips", nameKey: "trips", kind: "EVENT" } });
  await db.prisma.ledgerEntry.createMany({
    data: [
      { entryDate: d("2026-08-15"), description: "Opening", categoryId: fund.id, direction: "IN", amountCents: 50000 },
      { entryDate: d("2026-10-01"), description: "Dues", categoryId: fund.id, direction: "IN", amountCents: 10000 },
      { entryDate: d("2026-10-05"), description: "Campsite", categoryId: trips.id, direction: "OUT", amountCents: 9000 },
      { entryDate: d("2026-10-06"), description: "Move", categoryId: fund.id, direction: "OUT", amountCents: 500, transferId: "t1" },
      { entryDate: d("2026-10-06"), description: "Move", categoryId: trips.id, direction: "IN", amountCents: 500, transferId: "t1" },
      { entryDate: d("2026-10-07"), description: "Deleted", categoryId: fund.id, direction: "IN", amountCents: 77700, deletedAt: new Date() },
    ],
  });
});

beforeEach(() => resetTestState());

describe("year-end report from the database", () => {
  it("gathers the year's facts, counting only dates inside it", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: NOW });
    const r = await report(admin, false);

    assert.equal(r.inProgress, true);
    assert.equal(stat(r, "membership", "Scouts enrolled").value, "3");
    assert.equal(stat(r, "membership", "New this year").value, "2");
    assert.equal(stat(r, "membership", "Returning").value, "1");
    assert.equal(stat(r, "membership", "Graduated (Arrow of Light)").value, "1");
    assert.deepEqual(tableOf(r, "membership", "Crossed over").rows, [["Troop 376", "1"]]);
    const wolfRow = tableOf(r, "membership", "Dens").rows.find((row) => row[0].startsWith("Wolf"))!;
    assert.deepEqual(wolfRow.slice(1), ["2", "1", "1", "2", "50%", "1 of 2"]);
    // A den whose only scout has graduated still counts (the attendance report leaves it out).
    const aolRow = tableOf(r, "membership", "Dens").rows.find((row) => row[0].startsWith("Arrow of Light"))!;
    assert.deepEqual(aolRow.slice(1), ["1", "1", "0", "0", "—", "—"]);

    assert.equal(stat(r, "leaders", "Adult volunteers").value, "1");
    assert.equal(stat(r, "leaders", "Youth Protection current").detail, "1 of 1");

    assert.equal(stat(r, "advancement", "Adventures completed").value, "2");
    assert.equal(stat(r, "advancement", "Adventure badges awarded").value, "2");
    assert.equal(stat(r, "advancement", "Completed, not yet awarded").value, "1");
    assert.equal(stat(r, "advancement", "Rank badges awarded").value, "1");
    assert.equal(stat(r, "advancement", "Special awards earned").value, "1");

    assert.equal(stat(r, "attendance", "Meetings with attendance").value, "1");
    assert.equal(stat(r, "attendance", "Scout attendance rate").value, "50%");
    assert.equal(stat(r, "attendance", "Average leaders per meeting").value, "1.0");

    assert.deepEqual(tableOf(r, "events", "Events").rows, [["Oct 17, 2026", "Bronx Zoo", "2", "3", "1 of 2"]]);
    assert.deepEqual(tableOf(r, "events", "Trips").rows, [["Oct 9, 2026 – Oct 12, 2026", "Camp Conron", "1", "4"]]);
    assert.equal(stat(r, "events", "Photo consent on file").detail, "1 consented, 0 declined, 1 not answered");

    assert.equal(stat(r, "finances", "Dues collected").value, "$100.00");
    assert.deepEqual(tableOf(r, "finances", "Events").rows, [["Bronx Zoo", "$75.00", "$35.00", "$40.00"]]);
    assert.deepEqual(tableOf(r, "finances", "Trips").rows, [["Camp Conron", "$150.00", "$80.00", "$70.00"]]);
    assert.deepEqual(tableOf(r, "finances", "50/50 raffles").rows, [["October 50/50 (Oct 11, 2026)", "3", "$15.00", "$7.50", "$7.50"]]);
    assert.deepEqual(tableOf(r, "finances", "Receipts issued").rows, [["Donations", "1", "$200.00"]]);
    assert.equal(tableOf(r, "finances", "Ledger by category"), undefined);
  });

  it("adds the Treasurer Ledger for the ledger accounts: this year's lines, transfers and deletions left out", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: NOW });
    const r = await report(ledgerAdmin, true);
    assert.equal(stat(r, "finances", "Money in", "Treasurer Ledger").value, "$100.00");
    assert.equal(stat(r, "finances", "Money out", "Treasurer Ledger").value, "$90.00");
    assert.equal(stat(r, "finances", "Bank balance today", "Treasurer Ledger").value, "$510.00");
    assert.deepEqual(tableOf(r, "finances", "Ledger by category").rows, [
      ["General Fund", "$100.00", "$0.00", "$100.00"],
      ["Trips", "$0.00", "$90.00", "-$90.00"],
    ]);
  });
});

describe("year-end report downloads", () => {
  it("gives Admin and Junior Admin the CSV, privately, without the ledger", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: NOW });
    for (const user of [admin, junior]) {
      const res = await get(user, CSV, "?year=2026-2027");
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("Cache-Control"), "private, no-store");
      assert.match(res.headers.get("Content-Disposition") ?? "", /filename="pack376-year-end-report-2026-2027\.csv"/);
      const text = await res.text();
      assert.ok(text.includes("2026-2027,Events & Trips,Events,Row,\"Oct 17, 2026\",Bronx Zoo,2,3,1 of 2"));
      assert.doesNotMatch(text, /Treasurer Ledger/);
    }
  });

  it("puts the ledger in the ledger account's files", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: NOW });
    const res = await get(ledgerAdmin, CSV);
    assert.equal(res.status, 200);
    assert.match(await res.text(), /Treasurer Ledger,Figure,Bank balance today,\$510\.00/);
  });

  it("gives the PDF for the newest year when none is asked for", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: NOW });
    const res = await get(admin, PDF);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Content-Type"), "application/pdf");
    assert.equal(res.headers.get("Cache-Control"), "private, no-store");
    assert.match(res.headers.get("Content-Disposition") ?? "", /filename="pack376-year-end-report-2026-2027\.pdf"/);
    assert.equal(Buffer.from(await res.arrayBuffer()).subarray(0, 5).toString(), "%PDF-");
  });

  it("turns away every other role with 403, no session with 401 and an unknown year with 404", async () => {
    for (const role of ["COMMITTEE", "DEN", "ATTENDANCE_ADMIN", "PHOTOGRAPHER", "PARENT", "TRIP_VIEWER"] as const) {
      const user = await fx.user(role);
      for (const path of [CSV, PDF]) {
        const res = await get(user, path);
        assert.equal(res.status, 403, `${role} ${path}`);
        assert.equal(res.headers.get("Cache-Control"), "private, no-store");
      }
    }
    assert.equal((await get(null, CSV)).status, 401);
    assert.equal((await get(admin, PDF, "?year=1999-2000")).status, 404);
    assert.equal((await get(admin, CSV, "?year=junk")).status, 404);
  });
});
