/*
 * Page layout for the Attendance & Dues PDF (attendanceDuesPdf.ts), kept pure
 * so the legibility rules can be tested on their own.
 *
 * The PDF is US Letter landscape at full size. Every Friday column is the same
 * fixed width and every font stays at its set size: when a season has more
 * Fridays than fit beside the name and total columns, the dates are split into
 * stacked "bands" (Part 1 of 3, Part 2 of 3, ...) instead of being squeezed.
 * Each band repeats the name column and the totals, so any printed sheet
 * stands on its own.
 */

const INCH = 72;

export const ATTENDANCE_DUES_PDF_LAYOUT = {
  pageWidth: 11 * INCH, // 792 pt, landscape
  pageHeight: 8.5 * INCH, // 612 pt
  marginX: 0.45 * INCH,
  marginTop: 0.45 * INCH,
  /** Content stops this far above the bottom edge; the footer lives below it. */
  marginBottom: 0.7 * INCH,

  /** Every Friday column, in every band, in both sections. */
  dateColWidth: 40,
  /** The shortest a person's row gets (a name on one line). */
  rowHeight: 20,

  bodySize: 9.5, // names, totals, dues, status
  dateHeaderSize: 8, // "Sep 12"
  noteSize: 7.5, // event labels under a date, column labels, positions under a leader's name
  footerSize: 8,

  scoutColumns: { name: 146, total: 42, dues: 60, status: 110 },
  leaderColumns: { name: 200, total: 42 },
} as const;

const L = ATTENDANCE_DUES_PDF_LAYOUT;

export const CONTENT_WIDTH = L.pageWidth - 2 * L.marginX;

/** How many Friday columns fit beside fixed columns this wide, at full size. */
export function datesPerBand(fixedWidth: number): number {
  return Math.max(1, Math.floor((CONTENT_WIDTH - fixedWidth) / L.dateColWidth));
}

export const SCOUT_FIXED_WIDTH =
  L.scoutColumns.name + L.scoutColumns.total + L.scoutColumns.dues + L.scoutColumns.status;
export const LEADER_FIXED_WIDTH = L.leaderColumns.name + L.leaderColumns.total;

export const SCOUT_DATES_PER_BAND = datesPerBand(SCOUT_FIXED_WIDTH);
export const LEADER_DATES_PER_BAND = datesPerBand(LEADER_FIXED_WIDTH);

export type DateBand<T> = {
  /** 1-based. */
  part: number;
  of: number;
  /** Index of the band's first column in the full list. */
  first: number;
  columns: T[];
};

/**
 * Splits the season's columns, oldest first, into as few bands as fit
 * `perBand` each, sized as evenly as possible (earlier bands take the extra
 * column) so the last sheet isn't a lone date or two. No columns yet → one
 * empty band, so the names, totals and dues still print.
 */
export function splitDateBands<T>(columns: readonly T[], perBand: number): DateBand<T>[] {
  if (!Number.isInteger(perBand) || perBand < 1) throw new Error("perBand must be a positive whole number");
  if (columns.length === 0) return [{ part: 1, of: 1, first: 0, columns: [] }];
  const of = Math.ceil(columns.length / perBand);
  const base = Math.floor(columns.length / of);
  const extra = columns.length % of;
  const bands: DateBand<T>[] = [];
  let first = 0;
  for (let part = 1; part <= of; part++) {
    const size = base + (part <= extra ? 1 : 0);
    bands.push({ part, of, first, columns: columns.slice(first, first + size) });
    first += size;
  }
  return bands;
}

const shortDate = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" });

/** "Sep 12" — a date-only value (UTC midnight) read as that same calendar day. */
export function shortMeetingDate(date: Date): string {
  return shortDate.format(date);
}

/**
 * A band's heading: "Scouts — Part 1 of 3 (Sep 12 – Nov 14)", or just
 * "Scouts" when every date fits in one band.
 */
export function bandHeading(title: string, band: DateBand<{ date: Date }>): string {
  if (band.of === 1) return title;
  const first = band.columns[0];
  const last = band.columns[band.columns.length - 1];
  const range =
    first === last ? shortMeetingDate(first.date) : `${shortMeetingDate(first.date)} – ${shortMeetingDate(last.date)}`;
  return `${title} — Part ${band.part} of ${band.of} (${range})`;
}
