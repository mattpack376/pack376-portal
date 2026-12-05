/*
 * The Attendance & Dues report (Admin only): which nights become columns,
 * how a missing mark reads, who is listed, and that the dues summary matches
 * the Dues Tracking page's totals.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildAttendanceDuesReport,
  reportMeetings,
  type AttendanceDuesReportInput,
  type ReportScoutInput,
} from "@/lib/attendanceDuesReport";

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`); // how Prisma hands back a @db.Date

const MEETINGS = [
  { id: "sep25", date: d("2026-09-25"), label: null },
  { id: "oct02", date: d("2026-10-02"), label: null },
  { id: "oct04", date: d("2026-10-04"), label: "Scout Sunday" },
  { id: "oct09", date: d("2026-10-09"), label: "Camp Conron" },
  { id: "oct16", date: d("2026-10-16"), label: null },
];

function scout(
  id: string,
  marks: Record<string, boolean>,
  dues: { due?: number | null; paid?: [string, number][]; active?: boolean; custom?: boolean } = {}
): ReportScoutInput {
  const dueCents = dues.due === undefined ? 10000 : dues.due;
  const payments = dues.paid ?? [];
  const paidCents = payments.reduce((sum, [, cents]) => sum + cents, 0);
  return {
    id,
    firstName: id,
    lastName: "Test",
    active: dues.active ?? true,
    dueCents,
    isOverridden: dues.custom ?? false,
    paidCents,
    remainingCents: dueCents === null ? null : dueCents - paidCents,
    payments: payments.map(([iso]) => ({ paidOn: d(iso) })),
    marks: Object.entries(marks).map(([meetingDateId, present]) => ({ meetingDateId, present })),
  };
}

function input(overrides: Partial<AttendanceDuesReportInput> = {}): AttendanceDuesReportInput {
  return {
    today: d("2026-10-09"),
    amountCents: 10000,
    meetings: MEETINGS,
    dens: [
      {
        id: "lion",
        name: "Lion",
        scouts: [
          scout("Ann", { sep25: true, oct02: false }, { paid: [["2026-09-19", 6000], ["2026-10-02", 4000]] }),
          scout("Ben", { sep25: true }, { due: 8000, custom: true }),
          scout("Gone", { sep25: true }, { due: 0, custom: true, active: false }),
          scout("Never", {}, { due: 0, custom: true, active: false }),
        ],
      },
      { id: "tiger", name: "Tiger", scouts: [] },
    ],
    leaderSections: [
      { key: "COMMITTEE", label: "Committee", leaders: [{ id: "c1", name: "Chair", positions: ["Committee Chair"], marks: [{ meetingDateId: "oct02", present: true }] }] },
      { key: "LEADERS", label: "Pack & Den Leaders", leaders: [] },
    ],
    ...overrides,
  };
}

describe("Attendance & Dues report", () => {
  it("lists only Fridays up to today, oldest first", () => {
    const ids = reportMeetings([...MEETINGS].reverse(), d("2026-10-09")).map((m) => m.id);
    assert.deepEqual(ids, ["sep25", "oct02", "oct09"]);
  });

  it("reads a missing mark as not present on a night that was taken, and a dash on one that wasn't", () => {
    const { scouts } = buildAttendanceDuesReport(input());
    assert.deepEqual(scouts.columns.map((c) => c.taken), [true, true, false]);
    const [ann, ben, gone] = scouts.dens[0].rows;
    assert.deepEqual(ann.cells, [true, false, null]);
    assert.deepEqual(ben.cells, [true, false, null]);
    assert.deepEqual([ben.presentCount, ben.takenCount], [1, 2]);
    assert.deepEqual(gone.cells, [true, false, null]);
    assert.deepEqual(scouts.columns.map((c) => [c.presentCount, c.listedCount]), [[3, 3], [0, 3], [0, 0]]);
  });

  it("lists active scouts and inactive ones marked on a report night; drops empty dens", () => {
    const { scouts } = buildAttendanceDuesReport(input());
    assert.deepEqual(scouts.dens.map((den) => den.name), ["Lion"]);
    assert.deepEqual(scouts.dens[0].rows.map((r) => r.id), ["Ann", "Ben", "Gone"]);
    assert.equal(scouts.rowCount, 3);
  });

  it("carries each scout's dues and latest payment date", () => {
    const [ann, ben] = buildAttendanceDuesReport(input()).scouts.dens[0].rows;
    assert.deepEqual([ann.dueCents, ann.paidCents, ann.remainingCents], [10000, 10000, 0]);
    assert.equal(ann.lastPaidOn?.toISOString().slice(0, 10), "2026-10-02");
    assert.deepEqual([ben.dueCents, ben.isOverridden, ben.remainingCents, ben.lastPaidOn], [8000, true, 8000, null]);
  });

  it("totals dues over everyone enrolled, like the Dues page, and counts paid among active scouts", () => {
    const { dues } = buildAttendanceDuesReport(input());
    assert.deepEqual(dues, {
      totalDueCents: 18000,
      collectedCents: 10000,
      remainingCents: 8000,
      activeScoutCount: 2,
      paidScoutCount: 1,
    });
    const unset = buildAttendanceDuesReport(input({ amountCents: null })).dues;
    assert.deepEqual([unset.totalDueCents, unset.remainingCents], [null, null]);
  });

  it("grids the leaders separately, with their own taken nights", () => {
    const { leaders } = buildAttendanceDuesReport(input());
    assert.deepEqual(leaders.sections.map((s) => s.label), ["Committee"]);
    assert.deepEqual(leaders.columns.map((c) => c.taken), [false, true, false]);
    assert.deepEqual(leaders.sections[0].rows[0].cells, [null, true, null]);
    assert.deepEqual([leaders.sections[0].rows[0].presentCount, leaders.sections[0].rows[0].takenCount], [1, 1]);
  });
});
