/*
 * The Attendance & Dues report (Admin only, /portal/admin/reports/attendance-dues):
 * one row per scout with a present/not-present mark for every Friday so far
 * and what the family has paid toward dues, then the same grid for the
 * committee and leaders. No I/O here: attendanceDuesReportData.ts loads and
 * the page guards; this only shapes, so the rules below can be tested alone.
 *
 * The rules:
 * - Columns are the scheduled Friday meetings up to today. Scout Sundays and
 *   No Meeting days are left out.
 * - A night counts as "taken" for a grid once anyone on that grid was marked.
 *   On a taken night, a person with no mark reads as not present. A night
 *   nobody was marked on (attendance not entered yet) shows a dash and counts
 *   toward no one's total.
 * - Scouts: everyone active, plus an inactive scout who was marked on one of
 *   these nights. Leaders: only the people on the list now.
 * - Dues figures are the Dues Tracking page's (getDuesOverview), so the two
 *   pages can't disagree.
 */

export type ReportMeeting = { id: string; date: Date; label: string | null };
export type ReportMark = { meetingDateId: string; present: boolean };

export type ReportScoutInput = {
  id: string;
  firstName: string;
  lastName: string;
  active: boolean;
  dueCents: number | null;
  isOverridden: boolean;
  paidCents: number;
  remainingCents: number | null;
  payments: { paidOn: Date }[];
  marks: ReportMark[];
};

export type ReportLeaderInput = { id: string; name: string; positions: string[]; marks: ReportMark[] };

export type AttendanceDuesReportInput = {
  /** Today in the pack's time zone, as a UTC-midnight date-only value (todayDateOnly()). */
  today: Date;
  /** The season fee, null when it isn't set yet. */
  amountCents: number | null;
  meetings: ReportMeeting[];
  dens: { id: string; name: string; scouts: ReportScoutInput[] }[];
  leaderSections: { key: string; label: string; leaders: ReportLeaderInput[] }[];
};

/** true = present, false = not present, null = attendance wasn't taken that night. */
export type ReportCell = boolean | null;

export type ReportColumn = ReportMeeting & {
  taken: boolean;
  presentCount: number;
  /** How many people the night's count is out of; 0 when it wasn't taken. */
  listedCount: number;
};

type ReportRowTotals = { cells: ReportCell[]; presentCount: number; takenCount: number };

export type ReportScoutRow = ReportRowTotals & {
  id: string;
  firstName: string;
  lastName: string;
  active: boolean;
  dueCents: number | null;
  isOverridden: boolean;
  paidCents: number;
  remainingCents: number | null;
  lastPaidOn: Date | null;
};

export type ReportLeaderRow = ReportRowTotals & { id: string; name: string; positions: string[] };

export type AttendanceDuesReport = {
  scouts: {
    columns: ReportColumn[];
    dens: { id: string; name: string; rows: ReportScoutRow[] }[];
    rowCount: number;
  };
  leaders: {
    columns: ReportColumn[];
    sections: { key: string; label: string; rows: ReportLeaderRow[] }[];
    rowCount: number;
  };
  dues: {
    /** Null when the season fee isn't set, like the Dues page's "—". */
    totalDueCents: number | null;
    collectedCents: number;
    /** Never below zero. */
    remainingCents: number | null;
    activeScoutCount: number;
    paidScoutCount: number;
  };
};

/** The scheduled Fridays up to today, oldest first. */
export function reportMeetings(meetings: ReportMeeting[], today: Date): ReportMeeting[] {
  return meetings
    .filter((m) => m.date.getUTCDay() === 5 && m.date.getTime() <= today.getTime())
    .sort((a, b) => a.date.getTime() - b.date.getTime());
}

function buildGrid<P extends { marks: ReportMark[] }>(meetings: ReportMeeting[], people: P[]) {
  const marksOf = people.map((p) => new Map(p.marks.map((m) => [m.meetingDateId, m.present])));
  const taken = meetings.map((m) => marksOf.some((marks) => marks.has(m.id)));
  const rows = people.map((person, i) => {
    const cells: ReportCell[] = meetings.map((m, col) => (taken[col] ? marksOf[i].get(m.id) === true : null));
    return {
      person,
      cells,
      presentCount: cells.filter((c) => c === true).length,
      takenCount: cells.filter((c) => c !== null).length,
    };
  });
  const columns: ReportColumn[] = meetings.map((m, col) => ({
    ...m,
    taken: taken[col],
    presentCount: rows.filter((r) => r.cells[col] === true).length,
    listedCount: taken[col] ? rows.length : 0,
  }));
  return { columns, rows };
}

export function buildAttendanceDuesReport(input: AttendanceDuesReportInput): AttendanceDuesReport {
  const meetings = reportMeetings(input.meetings, input.today);
  const meetingIds = new Set(meetings.map((m) => m.id));

  const enrolled = input.dens.flatMap((den) => den.scouts);
  const listed = (s: ReportScoutInput) => s.active || s.marks.some((m) => meetingIds.has(m.meetingDateId));
  const scoutGrid = buildGrid(meetings, enrolled.filter(listed));
  const scoutRowById = new Map(scoutGrid.rows.map((r) => [r.person.id, r]));

  const dens = input.dens
    .map((den) => ({
      id: den.id,
      name: den.name,
      rows: den.scouts.filter(listed).map((s): ReportScoutRow => {
        const row = scoutRowById.get(s.id)!;
        const lastPaidOn = s.payments.reduce<Date | null>(
          (latest, p) => (latest && latest.getTime() >= p.paidOn.getTime() ? latest : p.paidOn),
          null
        );
        return {
          id: s.id,
          firstName: s.firstName,
          lastName: s.lastName,
          active: s.active,
          dueCents: s.dueCents,
          isOverridden: s.isOverridden,
          paidCents: s.paidCents,
          remainingCents: s.remainingCents,
          lastPaidOn,
          cells: row.cells,
          presentCount: row.presentCount,
          takenCount: row.takenCount,
        };
      }),
    }))
    .filter((den) => den.rows.length > 0);

  const leaderGrid = buildGrid(meetings, input.leaderSections.flatMap((s) => s.leaders));
  const leaderRowById = new Map(leaderGrid.rows.map((r) => [r.person.id, r]));
  const sections = input.leaderSections
    .map((section) => ({
      key: section.key,
      label: section.label,
      rows: section.leaders.map((l): ReportLeaderRow => {
        const row = leaderRowById.get(l.id)!;
        return {
          id: l.id,
          name: l.name,
          positions: l.positions,
          cells: row.cells,
          presentCount: row.presentCount,
          takenCount: row.takenCount,
        };
      }),
    }))
    .filter((section) => section.rows.length > 0);

  // The Dues page's totals: every scout enrolled this year, with the season fee where no custom rate is set.
  const { amountCents } = input;
  const totalDueCents = amountCents === null ? null : enrolled.reduce((sum, s) => sum + (s.dueCents ?? amountCents), 0);
  const collectedCents = enrolled.reduce((sum, s) => sum + s.paidCents, 0);
  const active = enrolled.filter((s) => s.active);

  return {
    scouts: { columns: scoutGrid.columns, dens, rowCount: scoutGrid.rows.length },
    leaders: { columns: leaderGrid.columns, sections, rowCount: leaderGrid.rows.length },
    dues: {
      totalDueCents,
      collectedCents,
      remainingCents: totalDueCents === null ? null : Math.max(totalDueCents - collectedCents, 0),
      activeScoutCount: active.length,
      paidScoutCount: active.filter((s) => s.remainingCents !== null && s.remainingCents <= 0).length,
    },
  };
}
