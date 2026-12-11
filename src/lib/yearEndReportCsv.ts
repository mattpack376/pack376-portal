import "server-only";
import { toCsv } from "@/lib/csv";
import type { YearEndReport } from "@/lib/yearEndReport";

/*
 * The Year-End Report as a CSV: every figure and table row the page shows,
 * one line each, so it can be filtered or pasted into the committee's own
 * spreadsheet. Each line starts with the scouting year, the section, the
 * table ("Summary" for the figures) and what the line is:
 *   Figure   label, value, detail
 *   Columns  the table's column headings
 *   Row      one table row, in the same columns
 *   Total    the table's total row
 * Money stays as printed ($1,234.00), which spreadsheets read as a number.
 */
export function buildYearEndCsv(report: YearEndReport): string {
  const year = report.scoutingYear;
  const rows: string[][] = [
    ["Scouting Year", "Section", "Table", "Line", "Values"],
    [year, "Report", "Period", "Figure", report.periodLabel, report.inProgress ? `In progress, through ${report.throughLabel}` : "Complete"],
  ];
  for (const stat of report.highlights) rows.push([year, "Highlights", "Summary", "Figure", stat.label, stat.value, stat.detail ?? ""]);

  for (const section of report.sections) {
    for (const block of section.blocks) {
      if (block.kind === "stats") {
        for (const stat of block.stats) {
          rows.push([year, section.title, block.title ?? "Summary", "Figure", stat.label, stat.value, stat.detail ?? ""]);
        }
        continue;
      }
      rows.push([year, section.title, block.title, "Columns", ...block.columns]);
      if (block.rows.length === 0) rows.push([year, section.title, block.title, "Row", block.empty]);
      for (const row of block.rows) rows.push([year, section.title, block.title, "Row", ...row]);
      if (block.total) {
        const [first, ...rest] = block.total;
        rows.push([year, section.title, block.title, "Total", first || "Total", ...rest]);
      }
    }
  }
  return toCsv(rows);
}
