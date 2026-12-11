/*
 * The Year-End Report (src/lib/yearEndReport.ts and its CSV/PDF): who may
 * see it, the figures it works out from a year's facts (new vs returning,
 * attendance and dues rates, Youth Protection as of today, advancement by
 * date, events, trips, raffles, receipts), that the ledger block appears only
 * when the facts carry it, and that the CSV and PDF carry the same figures —
 * typed-in text that looks like a formula or that Helvetica can't draw
 * included.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PDFDocument } from "pdf-lib";
import { canViewYearEndReport, YEAR_END_REPORT_ROLES } from "@/lib/authorize";
import {
  buildYearEndReport,
  yearEndExportFilename,
  type YearEndFacts,
  type YearEndReport,
  type YearEndScoutFact,
  type YearEndStats,
  type YearEndTable,
} from "@/lib/yearEndReport";
import { buildYearEndCsv } from "@/lib/yearEndReportCsv";
import { buildYearEndPdf } from "@/lib/yearEndReportPdf";

const d = (ymd: string) => new Date(`${ymd}T00:00:00Z`);

const scout = (over: Partial<YearEndScoutFact> = {}): YearEndScoutFact => ({
  active: true,
  isNew: false,
  graduatedInYear: false,
  registrationExpiresOn: "2027-06-30",
  consent: "consented",
  duesPaid: true,
  ...over,
});

function facts(over: Partial<YearEndFacts> = {}): YearEndFacts {
  return {
    scoutingYear: "2026-2027",
    from: d("2026-09-01"),
    to: d("2027-08-31"),
    today: "2026-12-11",
    dens: [
      {
        name: "Lion Den",
        rank: "LION",
        scouts: [scout({ isNew: true }), scout({ isNew: true, duesPaid: false, consent: "unanswered" })],
        presentCount: 9,
        takenCount: 12,
      },
      {
        name: "Arrow of Light Den",
        rank: "AOL",
        scouts: [scout(), scout({ active: false, consent: "declined", registrationExpiresOn: null }), scout({ registrationExpiresOn: "2026-12-20" })],
        presentCount: 15,
        takenCount: 18,
      },
    ],
    crossedOverTo: ["Troop 376", "Troop 376", null],
    leaders: [
      { name: "Pat Chair", positions: ["Committee Chair"], section: "COMMITTEE", yptCompletedOn: "2025-03-01", registrationExpiresOn: "2027-12-31" },
      { name: "=Sam Leader", positions: ["Cubmaster"], section: "LEADERS", yptCompletedOn: "2024-12-01", registrationExpiresOn: null },
      { name: "Zoë Den", positions: [], section: "LEADERS", yptCompletedOn: null, registrationExpiresOn: "2026-12-20" },
    ],
    attendance: { scoutMeetings: 6, scoutPresent: 24, scoutListed: 30, leaderMeetings: 5, leaderPresent: 12 },
    advancement: {
      records: [
        { rank: "LION", completedInYear: true, awardedInYear: true, awaitingAward: false },
        { rank: "LION", completedInYear: true, awardedInYear: false, awaitingAward: true },
        { rank: "AOL", completedInYear: false, awardedInYear: true, awaitingAward: false },
      ],
      rankBadges: ["AOL", "AOL"],
      specialAwards: [{ category: "RELIGIOUS_EMBLEM", awardedInYear: false }],
    },
    events: [
      {
        title: "Pinewood Derby",
        date: d("2027-02-06"),
        scoutsRegistered: 4,
        guestAdults: 2,
        guestChildren: 1,
        owedCents: 6000,
        collectedCents: 4500,
        slipsRequired: false,
        slipsSigned: 0,
      },
      {
        title: "Bronx Zoo",
        date: d("2026-10-17"),
        scoutsRegistered: 3,
        guestAdults: 0,
        guestChildren: 0,
        owedCents: 0,
        collectedCents: 0,
        slipsRequired: true,
        slipsSigned: 2,
      },
    ],
    trips: [
      { title: "Camp Conron", startDate: d("2026-10-09"), endDate: d("2026-10-12"), families: 5, people: 17, owedCents: 50000, collectedCents: 48000, netExpenseCents: 30000 },
    ],
    dues: { totalDueCents: 50000, collectedCents: 40000, remainingCents: 10000, activeScoutCount: 4, paidScoutCount: 3 },
    raffles: [{ name: "October 50/50", drawingDate: d("2026-10-11"), soldBoxes: 80, salesCents: 40000, collectedCents: 40000, prizeCents: 20000, packShareCents: 20000 }],
    receipts: [
      { kind: "DONATION", amountCents: 25000 },
      { kind: "DONATION", amountCents: 5000 },
      { kind: "DUES", amountCents: 10000 },
    ],
    ledger: null,
    ...over,
  };
}

const section = (report: YearEndReport, key: string) => report.sections.find((s) => s.key === key)!;
const stats = (report: YearEndReport, key: string, title?: string) =>
  (section(report, key).blocks.find((b) => b.kind === "stats" && b.title === title) as YearEndStats).stats;
const stat = (report: YearEndReport, key: string, label: string) => stats(report, key).find((s) => s.label === label)!;
const tableOf = (report: YearEndReport, key: string, title: string) =>
  section(report, key).blocks.find((b) => b.kind === "table" && b.title === title) as YearEndTable;

describe("year-end report access", () => {
  it("is for Admin and Junior Admin only", () => {
    assert.deepEqual(YEAR_END_REPORT_ROLES, ["ADMIN", "JUNIOR_ADMIN"]);
    for (const role of ["ADMIN", "JUNIOR_ADMIN"] as const) assert.equal(canViewYearEndReport({ role }), true);
    for (const role of ["COMMITTEE", "DEN", "ATTENDANCE_ADMIN", "PHOTOGRAPHER", "PARENT", "TRIP_VIEWER"] as const) {
      assert.equal(canViewYearEndReport({ role }), false, role);
    }
  });

  it("names its files by scouting year", () => {
    assert.equal(yearEndExportFilename("2026-2027", "pdf"), "pack376-year-end-report-2026-2027.pdf");
    assert.equal(yearEndExportFilename("2026-2027", "csv"), "pack376-year-end-report-2026-2027.csv");
  });
});

describe("buildYearEndReport", () => {
  const report = buildYearEndReport(facts());

  it("says whether the year is still running", () => {
    assert.equal(report.periodLabel, "September 1, 2026 – August 31, 2027");
    assert.equal(report.inProgress, true);
    assert.equal(report.throughLabel, "December 11, 2026");
    const done = buildYearEndReport(facts({ today: "2027-09-15" }));
    assert.equal(done.inProgress, false);
    assert.equal(done.throughLabel, "August 31, 2027");
  });

  it("counts membership: new vs returning, active, graduates and where they went", () => {
    assert.equal(stat(report, "membership", "Scouts enrolled").value, "5");
    assert.equal(stat(report, "membership", "New this year").value, "2");
    assert.equal(stat(report, "membership", "Returning").value, "3");
    assert.equal(stat(report, "membership", "Active today").value, "4");
    assert.equal(stat(report, "membership", "Graduated (Arrow of Light)").value, "3");

    const dens = tableOf(report, "membership", "Dens");
    assert.deepEqual(dens.rows[0], ["Lion Den", "2", "2", "0", "2", "75%", "1 of 2"]);
    // The inactive scout's dues don't count toward "paid".
    assert.deepEqual(dens.rows[1], ["Arrow of Light Den", "3", "0", "3", "2", "83%", "2 of 2"]);
    assert.deepEqual(dens.total, ["All dens", "5", "2", "3", "4", "80%", "3 of 4"]);
    assert.deepEqual(tableOf(report, "membership", "Crossed over").rows, [["Troop 376", "2"], ["Not recorded", "1"]]);
  });

  it("gives Youth Protection and registration as of today, Expires Soon counting as current", () => {
    assert.equal(stat(report, "leaders", "Adult volunteers").value, "3");
    // Pat: good through 2027-03-01. Sam: ran out 2026-12-01. Zoë: never entered.
    assert.equal(stat(report, "leaders", "Youth Protection current").detail, "1 of 3");
    // Pat current; Zoë's runs out within 30 days (still current); Sam not set.
    assert.equal(stat(report, "leaders", "Leader registration current").detail, "2 of 3");
    const leaders = tableOf(report, "leaders", "Committee & Leaders");
    assert.deepEqual(leaders.rows[0], ["Pat Chair", "Committee Chair", "Current (valid through Mar 1, 2027)", "Current (through Dec 31, 2027)"]);
    assert.equal(leaders.rows[1][0], "=Sam Leader");
    assert.equal(leaders.rows[1][2], "Expired (expired Dec 1, 2026)");
    assert.equal(leaders.rows[2][1], "Leader");
    const scouts = tableOf(report, "leaders", "Scout registration (active scouts)");
    assert.deepEqual(scouts.rows.map((r) => r[1]), ["3", "1", "0", "0"]);
    assert.deepEqual(scouts.total, ["Total", "4"]);
  });

  it("counts advancement by the dates entered", () => {
    assert.equal(stat(report, "advancement", "Adventures completed").value, "2");
    assert.equal(stat(report, "advancement", "Adventure badges awarded").value, "2");
    assert.equal(stat(report, "advancement", "Rank badges awarded").value, "2");
    assert.equal(stat(report, "advancement", "Completed, not yet awarded").value, "1");
    const byRank = tableOf(report, "advancement", "By rank");
    assert.deepEqual(byRank.rows, [
      ["Lion", "2", "1", "0"],
      ["Arrow of Light", "0", "1", "2"],
    ]);
    assert.deepEqual(tableOf(report, "advancement", "Special awards").rows, [["Religious emblems", "1"]]);
  });

  it("works out attendance rates and averages", () => {
    assert.equal(stat(report, "attendance", "Scout attendance rate").value, "80%");
    assert.equal(stat(report, "attendance", "Average scouts per meeting").value, "4.0");
    assert.equal(stat(report, "attendance", "Average leaders per meeting").value, "2.4");
    const empty = buildYearEndReport(facts({ attendance: { scoutMeetings: 0, scoutPresent: 0, scoutListed: 0, leaderMeetings: 0, leaderPresent: 0 } }));
    assert.equal(stat(empty, "attendance", "Scout attendance rate").value, "—");
    assert.equal(stat(empty, "attendance", "Average scouts per meeting").value, "—");
  });

  it("lists events, trips, slips and photo consent", () => {
    const events = tableOf(report, "events", "Events");
    assert.deepEqual(events.rows[0], ["Feb 6, 2027 (upcoming)", "Pinewood Derby", "4", "3", "—"]);
    assert.deepEqual(events.rows[1], ["Oct 17, 2026", "Bronx Zoo", "3", "0", "2 of 3"]);
    assert.equal(stat(report, "events", "Permission slips signed").value, "67%");
    assert.equal(stat(report, "events", "Photo consent on file").detail, "3 consented, 0 declined, 1 not answered");
    assert.deepEqual(tableOf(report, "events", "Trips").rows, [["Oct 9, 2026 – Oct 12, 2026", "Camp Conron", "5", "17"]]);
  });

  it("adds up the money, leaving the ledger out unless it's given", () => {
    assert.equal(stat(report, "finances", "Dues collected").value, "$400.00");
    assert.equal(stat(report, "finances", "Dues collected").detail, "of $500.00; 3 of 4 active scouts paid");
    assert.equal(stat(report, "finances", "Event payments").value, "$45.00");
    assert.equal(stat(report, "finances", "50/50 raffles kept").value, "$200.00");
    // An event with no money at all is left off the money table.
    assert.deepEqual(tableOf(report, "finances", "Events").rows, [["Pinewood Derby", "$60.00", "$45.00", "$15.00"]]);
    assert.deepEqual(tableOf(report, "finances", "Trips").total, ["Total", "$480.00", "$300.00", "$180.00"]);
    assert.deepEqual(tableOf(report, "finances", "Receipts issued").rows, [
      ["Donations", "2", "$300.00"],
      ["Dues", "1", "$100.00"],
    ]);
    assert.equal(section(report, "finances").blocks.some((b) => b.title?.includes("Ledger")), false);

    const withLedger = buildYearEndReport(
      facts({ ledger: { inCents: 90000, outCents: 30000, bankBalanceCents: 123456, categories: [{ name: "Fundraising", inCents: 90000, outCents: 30000 }] } }),
    );
    assert.equal(stats(withLedger, "finances", "Treasurer Ledger").find((s) => s.label === "Bank balance today")!.value, "$1,234.56");
    assert.deepEqual(tableOf(withLedger, "finances", "Ledger by category").rows, [["Fundraising", "$900.00", "$300.00", "$600.00"]]);
  });

  it("copes with an empty year", () => {
    const empty = buildYearEndReport(
      facts({
        dens: [],
        crossedOverTo: [],
        leaders: [],
        events: [],
        trips: [],
        raffles: [],
        receipts: [],
        advancement: { records: [], rankBadges: [], specialAwards: [] },
        dues: { totalDueCents: null, collectedCents: 0, remainingCents: null, activeScoutCount: 0, paidScoutCount: 0 },
      }),
    );
    assert.equal(tableOf(empty, "membership", "Dens").rows.length, 0);
    assert.equal(tableOf(empty, "membership", "Dens").total, undefined);
    assert.equal(stat(empty, "finances", "Dues collected").detail, "season fee not set");
    assert.equal(tableOf(empty, "events", "Events").empty, "No events dated in this scouting year.");
  });
});

describe("year-end CSV and PDF", () => {
  const report = buildYearEndReport(facts());

  it("puts every figure and table row in the CSV, formulas defused", () => {
    const lines = buildYearEndCsv(report).split("\r\n");
    assert.equal(lines[0], "Scouting Year,Section,Table,Line,Values");
    assert.ok(lines.includes("2026-2027,Highlights,Summary,Figure,Scouts,5,2 new"));
    assert.ok(lines.includes("2026-2027,Membership,Dens,Columns,Den,Scouts,New,Returning,Active,Attendance,Dues paid"));
    assert.ok(lines.includes("2026-2027,Membership,Dens,Total,All dens,5,2,3,4,80%,3 of 4"));
    assert.ok(lines.some((l) => l.startsWith("2026-2027,Leaders & Youth Protection,Committee & Leaders,Row,'=Sam Leader,")));
    assert.ok(lines.includes('2026-2027,Finances,Summary,Figure,Dues collected,$400.00,of $500.00; 3 of 4 active scouts paid'));
  });

  it("builds a PDF that opens, with Zoë's name not breaking it", async () => {
    const bytes = await buildYearEndPdf(report, { now: new Date("2026-12-11T15:00:00Z") });
    assert.equal(Buffer.from(bytes).subarray(0, 5).toString(), "%PDF-");
    const doc = await PDFDocument.load(bytes);
    assert.ok(doc.getPageCount() >= 2);
    assert.match(doc.getTitle() ?? "", /Year-End Report 2026-2027/);
  });

  it("runs long tables onto more pages", async () => {
    const many = buildYearEndReport(
      facts({
        events: Array.from({ length: 120 }, (_, i) => ({
          title: `Event ${i + 1} with a fairly long name that wraps onto a second line in the PDF column`,
          date: d("2026-11-01"),
          scoutsRegistered: 1,
          guestAdults: 0,
          guestChildren: 0,
          owedCents: 100,
          collectedCents: 100,
          slipsRequired: false,
          slipsSigned: 0,
        })),
      }),
    );
    const doc = await PDFDocument.load(await buildYearEndPdf(many));
    assert.ok(doc.getPageCount() >= 6, `${doc.getPageCount()} pages`);
  });
});
