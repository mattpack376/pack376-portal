/*
 * The Attendance & Dues exports (report page → Export PDF / Export CSV): who
 * may download them, how a long season's Fridays split into full-size bands
 * on the PDF, and that the CSV and PDF carry the page's figures — custom
 * rates, partial, overpaid, no fee set, inactive scouts with marks, an empty
 * leaders list, typed-in text that looks like a formula or that Helvetica
 * can't draw, and date-only days with no UTC shift.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { PDFDocument, PDFPage } from "pdf-lib";
import { canExportAttendanceDuesReport } from "@/lib/authorize";
import {
  ATTENDANCE_DUES_PDF_LAYOUT as L,
  CONTENT_WIDTH,
  LEADER_DATES_PER_BAND,
  LEADER_FIXED_WIDTH,
  SCOUT_DATES_PER_BAND,
  SCOUT_FIXED_WIDTH,
  bandHeading,
  splitDateBands,
} from "@/lib/attendanceDuesBands";
import { attendanceDuesExportFilename, buildAttendanceDuesCsv } from "@/lib/attendanceDuesCsv";
import { buildAttendanceDuesPdf, duesSummaryCards } from "@/lib/attendanceDuesPdf";
import {
  buildAttendanceDuesReport,
  type AttendanceDuesReport,
  type AttendanceDuesReportInput,
  type ReportScoutInput,
} from "@/lib/attendanceDuesReport";

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`); // how Prisma hands back a @db.Date
const YEAR = "2026-2027";
const NOW = new Date("2026-12-05T15:00:00Z");

/** `n` Fridays from Sep 11, 2026, one a week. */
function fridays(n: number) {
  return Array.from({ length: n }, (_, i) => ({
    id: `f${i}`,
    date: new Date(d("2026-09-11").getTime() + i * 7 * 86_400_000),
    label: i === 4 ? "Camp Conron" : null,
  }));
}

function scout(
  id: string,
  marks: Record<string, boolean>,
  dues: { due?: number | null; paid?: [string, number][]; active?: boolean; custom?: boolean; first?: string; last?: string } = {}
): ReportScoutInput {
  const dueCents = dues.due === undefined ? 10000 : dues.due;
  const payments = dues.paid ?? [];
  const paidCents = payments.reduce((sum, [, cents]) => sum + cents, 0);
  return {
    id,
    firstName: dues.first ?? id,
    lastName: dues.last ?? "Test",
    active: dues.active ?? true,
    dueCents,
    isOverridden: dues.custom ?? false,
    paidCents,
    remainingCents: dueCents === null ? null : dueCents - paidCents,
    payments: payments.map(([iso]) => ({ paidOn: d(iso) })),
    marks: Object.entries(marks).map(([meetingDateId, present]) => ({ meetingDateId, present })),
  };
}

/** Five Fridays, attendance taken on the first three; one scout of each dues state. */
function input(overrides: Partial<AttendanceDuesReportInput> = {}): AttendanceDuesReportInput {
  return {
    today: d("2026-10-09"),
    amountCents: 10000,
    meetings: fridays(5),
    dens: [
      {
        id: "lion",
        name: "Lion",
        scouts: [
          scout("Ann", { f0: true, f1: false, f2: true }, { paid: [["2026-09-12", 10000]] }),
          scout("Ben", { f0: true, f1: true }, { due: 8000, custom: true, paid: [["2026-10-01", 3000]] }),
          scout("Cy", { f0: false }, { paid: [["2026-09-30", 12000]] }), // overpaid
        ],
      },
      {
        id: "tiger",
        name: "Tiger B",
        scouts: [
          scout("Dee", {}, { first: "=SUM(A1)", last: "@Evil" }), // unpaid, never marked
          scout("Gone", { f1: true }, { active: false }), // inactive but marked: listed
          scout("Never", {}, { active: false }), // inactive, unmarked: not listed, still in dues totals
        ],
      },
    ],
    leaderSections: [
      {
        key: "COMMITTEE",
        label: "Committee",
        leaders: [{ id: "c1", name: "+Chair", positions: ["Committee Chair", "-Treasurer"], marks: [{ meetingDateId: "f0", present: true }] }],
      },
      { key: "LEADERS", label: "Pack & Den Leaders", leaders: [] },
    ],
    ...overrides,
  };
}

/** Every text the PDF draws, with its size, recorded while it builds. */
const drawn: { text: string; size: number }[] = [];
const realDrawText = PDFPage.prototype.drawText;
before(() => {
  PDFPage.prototype.drawText = function (this: PDFPage, text: string, options = {}) {
    drawn.push({ text, size: options.size ?? 24 });
    return realDrawText.call(this, text, options);
  };
});
after(() => {
  PDFPage.prototype.drawText = realDrawText;
});

async function pdfOf(report: AttendanceDuesReport) {
  drawn.length = 0;
  const doc = await PDFDocument.load(await buildAttendanceDuesPdf({ scoutingYear: YEAR, report }, { now: NOW }));
  return { doc, texts: drawn.map((t) => t.text), sizes: drawn.map((t) => t.size) };
}

const csvOf = (report: AttendanceDuesReport) => buildAttendanceDuesCsv({ scoutingYear: YEAR, report }).split("\n");

describe("attendance & dues export access", () => {
  it("lets only Admin download", () => {
    assert.equal(canExportAttendanceDuesReport({ role: "ADMIN" }), true);
    for (const role of ["JUNIOR_ADMIN", "COMMITTEE", "DEN", "ATTENDANCE_ADMIN", "PHOTOGRAPHER", "PARENT", "TRIP_VIEWER"] as const) {
      assert.equal(canExportAttendanceDuesReport({ role }), false, role);
    }
  });

  it("names the files from the year", () => {
    assert.equal(attendanceDuesExportFilename(YEAR, "pdf"), "pack376-attendance-dues-2026-2027.pdf");
    assert.equal(attendanceDuesExportFilename(YEAR, "csv"), "pack376-attendance-dues-2026-2027.csv");
  });
});

describe("attendance & dues PDF bands", () => {
  it("keeps the page landscape Letter with printable margins and full-size type", () => {
    assert.deepEqual([L.pageWidth, L.pageHeight], [792, 612]);
    assert.ok(L.marginX >= 0.45 * 72 && L.marginTop >= 0.45 * 72 && L.marginBottom >= 0.7 * 72);
    assert.ok(L.dateColWidth >= 36);
    assert.ok(L.rowHeight >= 18);
    assert.ok(L.bodySize >= 9 && L.dateHeaderSize >= 8 && L.noteSize >= 7.5 && L.footerSize >= 7.5);
  });

  it("fits 9 Fridays beside the scout columns and 12 beside the leader columns", () => {
    assert.equal(SCOUT_DATES_PER_BAND, 9);
    assert.equal(LEADER_DATES_PER_BAND, 12);
    assert.ok(SCOUT_FIXED_WIDTH + SCOUT_DATES_PER_BAND * L.dateColWidth <= CONTENT_WIDTH);
    assert.ok(LEADER_FIXED_WIDTH + LEADER_DATES_PER_BAND * L.dateColWidth <= CONTENT_WIDTH);
  });

  it("splits a season chronologically into even bands, never more per band than fit", () => {
    for (const n of [0, 1, 5, 9, 10, 25, 30, 35]) {
      const cols = fridays(n);
      const bands = splitDateBands(cols, SCOUT_DATES_PER_BAND);
      assert.equal(bands.length, Math.max(1, Math.ceil(n / SCOUT_DATES_PER_BAND)), `n=${n}`);
      assert.deepEqual(bands.flatMap((b) => b.columns), cols, `n=${n} keeps every date in order`);
      const sizes = bands.map((b) => b.columns.length);
      assert.ok(Math.max(...sizes) <= SCOUT_DATES_PER_BAND);
      assert.ok(Math.max(...sizes) - Math.min(...sizes) <= 1, `n=${n} sizes ${sizes}`);
      bands.forEach((b, i) => {
        assert.equal(b.part, i + 1);
        assert.equal(b.of, bands.length);
        assert.equal(b.first, sizes.slice(0, i).reduce((s, x) => s + x, 0));
      });
    }
    assert.deepEqual(splitDateBands(fridays(30), 9).map((b) => b.columns.length), [8, 8, 7, 7]);
    assert.throws(() => splitDateBands(fridays(3), 0));
  });

  it("labels a band with its part and date range, and leaves it off when one band holds every date", () => {
    const bands = splitDateBands(fridays(30), SCOUT_DATES_PER_BAND);
    assert.equal(bandHeading("Scouts", bands[0]), "Scouts — Part 1 of 4 (Sep 11 – Oct 30)");
    assert.equal(bandHeading("Scouts", bands[3]), "Scouts — Part 4 of 4 (Feb 19 – Apr 2)");
    assert.equal(bandHeading("Scouts", splitDateBands(fridays(4), 9)[0]), "Scouts");
    assert.equal(bandHeading("Scouts", splitDateBands([], 9)[0]), "Scouts");
  });
});

describe("attendance & dues CSV", () => {
  const report = buildAttendanceDuesReport(input());
  const lines = csvOf(report);

  it("starts each table with its title row and every Friday as a date-only column", () => {
    assert.equal(lines[0], "Scouts");
    assert.equal(
      lines[1],
      "Scouting Year,Den,Last Name,First Name,Active,2026-09-11,2026-09-18,2026-09-25,2026-10-02,2026-10-09 Camp Conron," +
        "Present,Nights Taken,Due,Custom Rate,Paid,Remaining,Status,Last Payment"
    );
  });

  it("writes one row per listed scout: Present / Absent / Not Taken, totals, then dues", () => {
    assert.equal(lines[2], "2026-2027,Lion,Test,Ann,Yes,Present,Absent,Present,Not Taken,Not Taken,2,3,100.00,,100.00,0.00,Paid in Full,2026-09-12");
    assert.equal(lines[3], "2026-2027,Lion,Test,Ben,Yes,Present,Present,Absent,Not Taken,Not Taken,2,3,80.00,Yes,30.00,50.00,Partial,2026-10-01");
    assert.equal(lines[4], "2026-2027,Lion,Test,Cy,Yes,Absent,Absent,Absent,Not Taken,Not Taken,0,3,100.00,,120.00,-20.00,Overpaid,2026-09-30");
    // Formula-looking names are neutralized.
    assert.equal(lines[5], "2026-2027,Tiger B,'@Evil,'=SUM(A1),Yes,Absent,Absent,Absent,Not Taken,Not Taken,0,3,100.00,,0.00,100.00,Unpaid,");
    // Inactive but marked: listed and marked No; never-marked inactive scout isn't a row.
    assert.equal(lines[6], "2026-2027,Tiger B,Test,Gone,No,Absent,Present,Absent,Not Taken,Not Taken,1,3,100.00,,0.00,100.00,Unpaid,");
    assert.ok(!lines.some((l) => l.includes(",Never,")));
  });

  it("totals each night as 'X of Y' (not a date-looking X/Y) and repeats the page's dues figures", () => {
    assert.equal(lines[7], "2026-2027,All dens,Present,,,2 of 5,2 of 5,1 of 5,,,,3,,,,,,");
    assert.deepEqual(report.dues, {
      totalDueCents: 58000, // 100 + 80 + 100 + 100 + 100 + 100: every enrolled scout, as on the Dues page
      collectedCents: 25000,
      remainingCents: 33000,
      activeScoutCount: 4,
      paidScoutCount: 2,
    });
    assert.equal(lines[8], "2026-2027,All dens,Dues Total,2 of 4 active scouts paid,,,,,,,,,580.00,,250.00,330.00,,");
  });

  it("follows with the leaders table, positions semicolon-separated and escaped", () => {
    assert.equal(lines[9], "");
    assert.equal(lines[10], "Leaders & Committee");
    assert.equal(lines[11], "Scouting Year,Section,Name,Positions,2026-09-11,2026-09-18,2026-09-25,2026-10-02,2026-10-09 Camp Conron,Present,Nights Taken");
    assert.equal(lines[12], "2026-2027,Committee,'+Chair,Committee Chair; -Treasurer,Present,Not Taken,Not Taken,Not Taken,Not Taken,1,1");
    assert.equal(lines[13], "2026-2027,All sections,Present,,1 of 1,,,,,,1");
    assert.equal(lines.length, 14);
  });

  it("keeps a formula-looking event label inert and escapes a position that starts with '-'", () => {
    const meetings = fridays(2).map((m, i) => (i === 1 ? { ...m, label: "@cmd" } : m));
    const evil = buildAttendanceDuesReport(
      input({
        meetings,
        leaderSections: [{ key: "LEADERS", label: "Pack & Den Leaders", leaders: [{ id: "x", name: "Lee", positions: ["-1+1"], marks: [] }] }],
      })
    );
    const out = csvOf(evil);
    // A label always follows its date, so it can never start a cell.
    assert.ok(out[1].includes(",2026-09-18 @cmd,"));
    assert.ok(out.some((l) => l.includes(",Lee,'-1+1,")));
  });

  it("leaves money blank, never 0.00, when the season fee isn't set", () => {
    const unset = buildAttendanceDuesReport(
      input({
        amountCents: null,
        dens: [{ id: "bear", name: "Bear", scouts: [scout("Dee", {}, { due: null, paid: [["2027-07-04", 2500]] })] }],
      })
    );
    const out = csvOf(unset);
    assert.equal(out[2], "2026-2027,Bear,Test,Dee,Yes,Not Taken,Not Taken,Not Taken,Not Taken,Not Taken,0,0,,,25.00,,Fee Not Set,2027-07-04");
    assert.equal(out[4], "2026-2027,All dens,Dues Total,Season fee not set,,,,,,,,,,,25.00,,Fee Not Set,");
  });

  it("writes a payment date as its own date-only day, with no UTC shift", () => {
    // A @db.Date is UTC midnight; a local-time format in New York would read it as the day before.
    const one = buildAttendanceDuesReport(input({ dens: [{ id: "l", name: "Lion", scouts: [scout("Ann", {}, { paid: [["2026-09-01", 100]] })] }] }));
    assert.match(csvOf(one)[2], /,2026-09-01$/);
  });

  it("still writes both tables with no Fridays yet and nobody on the leaders list", () => {
    const empty = buildAttendanceDuesReport(input({ meetings: [], leaderSections: [] }));
    const out = csvOf(empty);
    assert.equal(out[1], "Scouting Year,Den,Last Name,First Name,Active,Present,Nights Taken,Due,Custom Rate,Paid,Remaining,Status,Last Payment");
    assert.equal(out.at(-2), "Scouting Year,Section,Name,Positions,Present,Nights Taken");
    assert.equal(out.at(-1), "2026-2027,All sections,Present,,,0");
  });
});

describe("attendance & dues PDF", () => {
  it("shows the page's dues figures in its summary strip", () => {
    const report = buildAttendanceDuesReport(input());
    assert.deepEqual(
      duesSummaryCards(report.dues).map((c) => [c.label, c.value]),
      [
        ["COLLECTED", "$250.00"],
        ["TOTAL DUE", "$580.00"],
        ["STILL OWED", "$330.00"],
        ["ACTIVE SCOUTS PAID", "2 of 4"],
      ]
    );
    const unset = buildAttendanceDuesReport(input({ amountCents: null }));
    assert.deepEqual(
      duesSummaryCards(unset.dues).map((c) => [c.value, c.note]),
      [
        [duesSummaryCards(unset.dues)[0].value, ""],
        ["—", "Season fee not set"],
        ["—", "Season fee not set"],
        ["—", "Season fee not set"],
      ]
    );
  });

  it("builds a few-Friday season on landscape Letter with the page's rows, marks and statuses", async () => {
    const { doc, texts } = await pdfOf(buildAttendanceDuesReport(input()));
    assert.match(doc.getTitle() ?? "", /Attendance & Dues 2026-2027$/);
    for (const page of doc.getPages()) assert.deepEqual([page.getWidth(), page.getHeight()], [792, 612]);
    for (const expected of [
      "Attendance & Dues — 2026-2027",
      "$250.00",
      "$580.00",
      "$330.00",
      "2 of 4",
      "Scouts", // one band: no "Part 1 of 1"
      "Ann Test",
      "$80.00*",
      "Partial",
      "  owes $50.00",
      "Overpaid",
      "Unpaid",
      "Gone Test (inactive)",
      "Inactive",
      "Leaders & Committee",
      "+Chair",
      "Committee Chair · -Treasurer",
      "Present",
      "Camp",
      "Conron",
    ]) {
      assert.ok(texts.includes(expected), `missing ${JSON.stringify(expected)}`);
    }
    assert.ok(!texts.some((t) => t.includes("Part 1")));
    assert.ok(!texts.some((t) => t.startsWith("Never")));
    // Marks are lines, never ✓ / ✕ (Helvetica would print "?").
    assert.ok(!texts.some((t) => /[✓✕?]/.test(t)));
    assert.ok(texts.some((t) => /^Pack 376 {2}· {2}Attendance & Dues 2026-2027 {2}· {2}December 5, 2026 {2}· {2}Confidential — for pack leadership$/.test(t)));
    assert.ok(texts.includes(`Page 1 of ${doc.getPageCount()}`));
  });

  it("splits a 33-Friday season into bands across several pages without shrinking anything", async () => {
    const meetings = fridays(33);
    const marks = Object.fromEntries(meetings.map((m, i) => [m.id, i % 3 !== 0]));
    const many = buildAttendanceDuesReport(
      input({
        today: meetings[32].date,
        meetings,
        dens: ["Lion", "Tiger", "Wolf", "Bear", "Webelos", "Arrow of Light"].map((name, r) => ({
          id: name,
          name,
          scouts: Array.from({ length: 6 }, (_, i) => scout(`${name}${i}`, marks, { first: `Scout${r}${i}` })),
        })),
      })
    );
    const { doc, texts, sizes } = await pdfOf(many);
    assert.ok(doc.getPageCount() >= 6, `${doc.getPageCount()} pages`);
    // 33 Fridays: 4 scout bands (9 fit), 3 leader bands (12 fit).
    assert.ok(texts.includes("Scouts — Part 1 of 4 (Sep 11 – Nov 6)"));
    assert.ok(texts.includes("Scouts — Part 4 of 4 (Mar 5 – Apr 23)"));
    assert.ok(texts.includes("Leaders & Committee — Part 3 of 3 (Feb 12 – Apr 23)"));
    assert.ok(texts.some((t) => t.endsWith("(continued)")));
    // The name repeats in every band; each band has its own Present row.
    assert.equal(texts.filter((t) => t === "Scout00 Test").length, 4);
    assert.equal(texts.filter((t) => t === "Present").length, 4 + 3 + 1 /* the key */);
    // Nothing below the set minimum, whatever the season's length.
    assert.ok(Math.min(...sizes) >= 7.5, `smallest text ${Math.min(...sizes)}pt`);
    const nameSizes = drawn.filter((t) => t.text === "Scout00 Test").map((t) => t.size);
    assert.ok(nameSizes.every((s) => s === L.bodySize));
  });

  it("draws names, totals and dues with no Fridays yet, and an empty leaders list", async () => {
    const { doc, texts } = await pdfOf(buildAttendanceDuesReport(input({ meetings: [], leaderSections: [] })));
    assert.equal(doc.getPageCount(), 1);
    assert.ok(texts.includes("Ann Test") && texts.includes("$100.00"));
    assert.ok(texts.includes("Nobody is on the Committee & Leaders list yet."));
    assert.equal(texts.filter((t) => t === "Present").length, 1); // the key only: no Fridays, no Present rows
  });

  it("doesn't fail on emoji, smart quotes or other characters Helvetica can't draw", async () => {
    const odd = buildAttendanceDuesReport(
      input({
        meetings: fridays(3).map((m, i) => (i === 0 ? { ...m, label: "Pack 🎃 Night “Spooky”" } : m)),
        dens: [{ id: "l", name: "Lion ★", scouts: [scout("x", { f0: true }, { first: "Zoë 🏕️ 李", last: "O’Brien" })] }],
        leaderSections: [{ key: "LEADERS", label: "Pack & Den Leaders", leaders: [{ id: "y", name: "Ana 👩‍👧", positions: ["Den Leader ✨"], marks: [] }] }],
      })
    );
    const { doc, texts } = await pdfOf(odd);
    assert.ok(doc.getPageCount() >= 1);
    assert.ok(texts.includes("Zoë ? ? O’Brien"));
  });
});
