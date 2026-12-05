import { centsToDollarsString, escapeCsvField } from "@/lib/csv";
import { toDateOnlyString } from "@/lib/dateOnly";
import { paymentStatusLabel } from "@/lib/paymentStatus";
import type { AttendanceDuesReport, ReportCell, ReportColumn } from "@/lib/attendanceDuesReport";

/*
 * The Attendance & Dues report as one CSV, built from the same report model
 * as the page and the PDF so the three can't disagree. Two tables, each under
 * a one-cell title row, separated by a blank row:
 *
 *   Scouts — one row per scout the page lists, every Friday so far as its own
 *   column (oldest first), then their dues. Then a "Present" row (how many
 *   were there each night) and an "All dens" row with the page's dues totals.
 *
 *   Leaders & Committee — one row per person on the list now, the same
 *   Fridays, then a "Present" row.
 *
 * Attendance cells read "Present", "Absent", or "Not Taken" (nobody on that
 * table was marked that night, so it counts toward no one's total) — plain
 * words a spreadsheet filter can pick. Night counts are written "5 of 7",
 * not "5/7", which Excel and Sheets would turn into a date.
 *
 * Money is bare dollars ("100.00", "-20.00" when overpaid) so a spreadsheet
 * adds it up; a season fee that isn't set is an empty cell, never 0.00. Every
 * cell goes through escapeCsvField: names, positions and event labels are typed in.
 */

export type AttendanceDuesExport = { scoutingYear: string; report: AttendanceDuesReport };

export const ATTENDANCE_CSV_LABELS = { present: "Present", absent: "Absent", notTaken: "Not Taken" } as const;

const line = (cells: string[]) => cells.map(escapeCsvField).join(",");
const money = (cents: number | null) => (cents === null ? "" : centsToDollarsString(cents));

function cellText(cell: ReportCell) {
  return cell === null ? ATTENDANCE_CSV_LABELS.notTaken : cell ? ATTENDANCE_CSV_LABELS.present : ATTENDANCE_CSV_LABELS.absent;
}

/** "2026-10-09 Camp Conron": the date-only day, then the night's label if it has one. */
function dateHeader(column: ReportColumn) {
  const day = toDateOnlyString(column.date);
  return column.label ? `${day} ${column.label}` : day;
}

function nightCount(column: ReportColumn) {
  return column.taken ? `${column.presentCount} of ${column.listedCount}` : "";
}

export function attendanceDuesExportFilename(scoutingYear: string, ext: "csv" | "pdf") {
  return `pack376-attendance-dues-${scoutingYear}.${ext}`;
}

export function buildAttendanceDuesCsv({ scoutingYear, report }: AttendanceDuesExport): string {
  const { scouts, leaders, dues } = report;
  const scoutDates = scouts.columns.map(dateHeader);
  const leaderDates = leaders.columns.map(dateHeader);

  const lines = [
    line(["Scouts"]),
    line([
      "Scouting Year",
      "Den",
      "Last Name",
      "First Name",
      "Active",
      ...scoutDates,
      "Present",
      "Nights Taken",
      "Due",
      "Custom Rate",
      "Paid",
      "Remaining",
      "Status",
      "Last Payment",
    ]),
  ];
  for (const den of scouts.dens) {
    for (const s of den.rows) {
      lines.push(
        line([
          scoutingYear,
          den.name,
          s.lastName,
          s.firstName,
          s.active ? "Yes" : "No",
          ...s.cells.map(cellText),
          String(s.presentCount),
          String(s.takenCount),
          money(s.dueCents),
          s.isOverridden ? "Yes" : "",
          money(s.paidCents),
          money(s.remainingCents),
          paymentStatusLabel(s.remainingCents, s.paidCents),
          s.lastPaidOn ? toDateOnlyString(s.lastPaidOn) : "",
        ])
      );
    }
  }
  const scoutNightsTaken = scouts.columns.filter((c) => c.taken).length;
  lines.push(
    line([scoutingYear, "All dens", "Present", "", "", ...scouts.columns.map(nightCount), "", String(scoutNightsTaken), "", "", "", "", "", ""])
  );
  // The page's dues line (and the Dues Tracking page's cards): every scout enrolled this year.
  lines.push(
    line([
      scoutingYear,
      "All dens",
      "Dues Total",
      dues.totalDueCents === null
        ? "Season fee not set"
        : `${dues.paidScoutCount} of ${dues.activeScoutCount} active scouts paid`,
      "",
      ...scouts.columns.map(() => ""),
      "",
      "",
      money(dues.totalDueCents),
      "",
      money(dues.collectedCents),
      money(dues.remainingCents),
      dues.totalDueCents === null ? "Fee Not Set" : "",
      "",
    ])
  );

  lines.push("");
  lines.push(line(["Leaders & Committee"]));
  lines.push(line(["Scouting Year", "Section", "Name", "Positions", ...leaderDates, "Present", "Nights Taken"]));
  for (const section of leaders.sections) {
    for (const l of section.rows) {
      lines.push(
        line([
          scoutingYear,
          section.label,
          l.name,
          // Semicolons, not the "·" the portal shows, as in the leader attendance CSV.
          l.positions.join("; "),
          ...l.cells.map(cellText),
          String(l.presentCount),
          String(l.takenCount),
        ])
      );
    }
  }
  const leaderNightsTaken = leaders.columns.filter((c) => c.taken).length;
  lines.push(
    line([scoutingYear, "All sections", "Present", "", ...leaders.columns.map(nightCount), "", String(leaderNightsTaken)])
  );

  return lines.join("\n");
}
