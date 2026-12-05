import "server-only";
import { LineCapStyle, PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage, type RGB } from "pdf-lib";
import { RECEIPT_EMBLEM_PNG_BASE64 } from "@/lib/receiptEmblem";
import { RECEIPT_ORG_NAME } from "@/lib/receipts";
import { formatCents } from "@/lib/duesData";
import { formatPositions } from "@/lib/adultLeaderSections";
import { paymentStatus } from "@/lib/paymentStatus";
import { longDate, makeSafe, wrap } from "@/lib/parentsPdf";
import {
  ATTENDANCE_DUES_PDF_LAYOUT as L,
  CONTENT_WIDTH,
  LEADER_DATES_PER_BAND,
  SCOUT_DATES_PER_BAND,
  bandHeading,
  shortMeetingDate,
  splitDateBands,
} from "@/lib/attendanceDuesBands";
import type { AttendanceDuesExport } from "@/lib/attendanceDuesCsv";
import type { AttendanceDuesReport, ReportCell, ReportColumn } from "@/lib/attendanceDuesReport";

/*
 * The Attendance & Dues report as a printable PDF: US Letter landscape, made
 * to print at 100% on plain 8.5 x 11 paper. Layout rules (sizes in
 * attendanceDuesBands.ts):
 *
 * - Nothing shrinks to fit. Every Friday column is the same fixed width and
 *   every font stays at its set size; a season with more Fridays than fit
 *   across the page is split into stacked bands ("Scouts — Part 1 of 3
 *   (Sep 12 – Nov 14)"), each repeating the name column, the totals and (for
 *   scouts) dues and status, and ending in that band's "Present" row.
 * - Marks are drawn as lines, not characters (Helvetica can't encode ✓ or ✕):
 *   a green check for present, a red X for not present, a gray dash for a
 *   night attendance wasn't taken. Check and X stay distinct in black & white.
 * - Page breaks repeat the band heading, column headings and den/section bar
 *   marked "(continued)"; a bar never sits alone at the foot of a page and a
 *   "Present" row never starts a page by itself.
 * - Same figures as the page: both come from getAttendanceDuesReport.
 */

const W = L.pageWidth;
const H = L.pageHeight;
const LEFT = L.marginX;
const RIGHT_EDGE = W - L.marginX;
const TOP = H - L.marginTop;
const BOTTOM = L.marginBottom;

const BLUE = rgb(0, 0x3f / 255, 0x87 / 255);
const GOLD = rgb(0xf7 / 255, 0xa8 / 255, 0x1b / 255);
const DARK = rgb(0x1a / 255, 0x1a / 255, 0x1a / 255);
const GRAY = rgb(0x55 / 255, 0x55 / 255, 0x55 / 255);
const MUTED = rgb(0x8a / 255, 0x8a / 255, 0x8a / 255);
const GREEN = rgb(0x1b / 255, 0x7a / 255, 0x3a / 255);
const AMBER = rgb(0x9a / 255, 0x67 / 255, 0x00);
const RED = rgb(0xb3 / 255, 0x26 / 255, 0x1e / 255);
const LINE = rgb(0xd6 / 255, 0xd6 / 255, 0xd6 / 255);
const HAIRLINE = rgb(0xe6 / 255, 0xe6 / 255, 0xe6 / 255);
const HEAD_FILL = rgb(0xf4 / 255, 0xf7 / 255, 0xfb / 255);
const STRIPE = rgb(0xf8 / 255, 0xf9 / 255, 0xfb / 255);
const TOTAL_FILL = rgb(0xff / 255, 0xf4 / 255, 0xd6 / 255);
const WHITE = rgb(1, 1, 1);

const PAD_X = 5;
const NAME_LEAD = 11.5; // line height for a wrapped name
const NOTE_LEAD = 9.5; // line height for positions / event labels
const HEADING_H = 24; // a band's heading line
const COL_HEAD_H = 20; // column headings without event labels
const BAR_H = 18; // a den or section bar
const PRESENT_H = L.rowHeight;
const SECTION_GAP = 18;
const MAX_LABEL_LINES = 2;

type Fonts = { regular: PDFFont; bold: PDFFont; italic: PDFFont };
type Align = "left" | "right" | "center";
type Text = { text: string; font: PDFFont; size: number; color: RGB };

/** One trailing column after the dates: Total, Dues, Status. */
type TrailingCol = { header: string; width: number; align: Align };

/** A person's row, laid out before drawing so page breaks know its height. */
type GridRow = { height: number; name: (Text & { lead: number })[]; cells: ReportCell[]; trailing: Text[][] };
type GridGroup = { label: string; count: string; rows: GridRow[] };
type GridSpec = {
  title: string;
  /** Right of the heading: "24 scouts". */
  count: string;
  nameHeader: string;
  nameWidth: number;
  trailing: TrailingCol[];
  columns: ReportColumn[];
  perBand: number;
  groups: GridGroup[];
  emptyText: string;
};

/** The page's dues line as four cards: same figures, same "fee not set" wording. */
export function duesSummaryCards(dues: AttendanceDuesReport["dues"]): { label: string; value: string; note: string }[] {
  const feeSet = dues.totalDueCents !== null;
  return [
    { label: "COLLECTED", value: formatCents(dues.collectedCents), note: "" },
    { label: "TOTAL DUE", value: feeSet ? formatCents(dues.totalDueCents!) : "—", note: feeSet ? "" : "Season fee not set" },
    { label: "STILL OWED", value: feeSet ? formatCents(dues.remainingCents ?? 0) : "—", note: feeSet ? "" : "Season fee not set" },
    {
      label: "ACTIVE SCOUTS PAID",
      value: feeSet ? `${dues.paidScoutCount} of ${dues.activeScoutCount}` : "—",
      note: feeSet ? "paid in full" : "Season fee not set",
    },
  ];
}

function statusColor(label: string) {
  if (label === "Paid in Full" || label === "Overpaid") return GREEN;
  if (label === "Partial") return AMBER;
  if (label === "Unpaid") return RED;
  return GRAY;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export async function buildAttendanceDuesPdf(
  { scoutingYear, report }: AttendanceDuesExport,
  opts: { now?: Date } = {}
): Promise<Uint8Array> {
  const now = opts.now ?? new Date();
  const { scouts, leaders, dues } = report;

  const pdf = await PDFDocument.create();
  pdf.setTitle(`${RECEIPT_ORG_NAME} Attendance & Dues ${scoutingYear}`);
  pdf.setAuthor(RECEIPT_ORG_NAME);
  pdf.setCreator(RECEIPT_ORG_NAME);

  const fonts: Fonts = {
    regular: await pdf.embedFont(StandardFonts.Helvetica),
    bold: await pdf.embedFont(StandardFonts.HelveticaBold),
    italic: await pdf.embedFont(StandardFonts.HelveticaOblique),
  };
  // Invisible emoji joiners and variation selectors go first, so "🏕️" prints as one "?" rather than two.
  const helveticaSafe = makeSafe(fonts.regular);
  const safe = (text: string) => helveticaSafe(text.replace(/[\u200D\uFE00-\uFE0F]/g, ""));
  const emblem = await pdf.embedPng(Buffer.from(RECEIPT_EMBLEM_PNG_BASE64, "base64"));

  let page: PDFPage = pdf.addPage([W, H]);
  let y = TOP;
  const newPage = () => {
    page = pdf.addPage([W, H]);
    y = TOP;
  };

  const width = (t: string, font: PDFFont, size: number) => font.widthOfTextAtSize(t, size);
  const draw = (value: string, x: number, baseline: number, font: PDFFont, size: number, color = DARK, align: Align = "left") => {
    const s = safe(value);
    const w = width(s, font, size);
    const left = align === "right" ? x - w : align === "center" ? x - w / 2 : x;
    page.drawText(s, { x: left, y: baseline, font, size, color });
  };
  /** Shortens one line with "…" until it fits (sanitized first: measuring throws on a character Helvetica lacks). */
  const clip = (value: string, font: PDFFont, size: number, maxWidth: number) => {
    let s = safe(value);
    if (width(s, font, size) <= maxWidth) return s;
    while (s.length > 1 && width(`${s}…`, font, size) > maxWidth) s = s.slice(0, -1);
    return `${s.trimEnd()}…`;
  };
  /** Wraps to at most `maxLines`, the last one clipped. */
  const fitLines = (value: string, font: PDFFont, size: number, maxWidth: number, maxLines: number) => {
    const lines = wrap(safe(value), font, size, maxWidth);
    if (lines.length <= maxLines) return lines;
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = clip(`${lines[maxLines - 1]} ${lines.slice(maxLines).join(" ")}`, font, size, maxWidth);
    return kept;
  };

  // ---- Marks: drawn as lines so they print crisp and stay distinct in black & white ----
  const drawMark = (cell: ReportCell, cx: number, cy: number) => {
    if (cell === true) {
      const opts = { thickness: 1.7, color: GREEN, lineCap: LineCapStyle.Round };
      page.drawLine({ start: { x: cx - 4, y: cy + 0.3 }, end: { x: cx - 1.2, y: cy - 2.9 }, ...opts });
      page.drawLine({ start: { x: cx - 1.2, y: cy - 2.9 }, end: { x: cx + 4.3, y: cy + 3.6 }, ...opts });
    } else if (cell === false) {
      const opts = { thickness: 1.5, color: RED, lineCap: LineCapStyle.Round };
      page.drawLine({ start: { x: cx - 3.2, y: cy - 3.2 }, end: { x: cx + 3.2, y: cy + 3.2 }, ...opts });
      page.drawLine({ start: { x: cx - 3.2, y: cy + 3.2 }, end: { x: cx + 3.2, y: cy - 3.2 }, ...opts });
    } else {
      draw("–", cx, cy - L.bodySize * 0.35, fonts.regular, L.bodySize, MUTED, "center");
    }
  };

  // ---- Heading, first page only ----
  const logo = 40;
  page.drawImage(emblem, { x: LEFT, y: y - logo, width: logo, height: logo });
  draw(`Attendance & Dues — ${scoutingYear}`, LEFT + logo + 12, y - 17, fonts.bold, 17, BLUE);
  draw(
    `${plural(scouts.rowCount, "scout")}  •  ${plural(leaders.rowCount, "leader")}  •  ` +
      `${plural(scouts.columns.length, "Friday meeting")} so far  •  Generated ${longDate(now)}`,
    LEFT + logo + 12,
    y - 33,
    fonts.regular,
    9.5,
    GRAY
  );
  y -= logo + 8;
  page.drawLine({ start: { x: LEFT, y }, end: { x: RIGHT_EDGE, y }, thickness: 2, color: GOLD });
  y -= 12;

  // ---- Dues summary strip ----
  const cards = duesSummaryCards(dues);
  const cardGap = 10;
  const cardW = (CONTENT_WIDTH - (cards.length - 1) * cardGap) / cards.length;
  const cardH = 44;
  cards.forEach((card, i) => {
    const x = LEFT + i * (cardW + cardGap);
    page.drawRectangle({ x, y: y - cardH, width: cardW, height: cardH, color: HEAD_FILL, borderColor: LINE, borderWidth: 0.5 });
    draw(card.label, x + 10, y - 13, fonts.bold, L.noteSize, GRAY);
    draw(card.value, x + 10, y - 31, fonts.bold, 15, BLUE);
    if (card.note) draw(card.note, x + cardW - 10, y - 31, fonts.regular, 8, GRAY, "right");
  });
  y -= cardH + 10;

  // ---- Key ----
  {
    const baseline = y - 10;
    const cy = baseline + L.bodySize * 0.35;
    let x = LEFT + 5;
    const item = (cell: ReportCell, label: string) => {
      drawMark(cell, x, cy);
      draw(label, x + 9, baseline, fonts.regular, 9, DARK);
      x += 9 + width(label, fonts.regular, 9) + 22;
    };
    item(true, "Present");
    item(false, "Not present");
    item(null, "Attendance not taken");
    draw("* custom rate (sibling discount, etc.)", x - 4, baseline, fonts.italic, 9, GRAY);
    y -= 12;
  }

  // ---- One section (Scouts, or Leaders & Committee), band by band ----
  const drawGrid = (spec: GridSpec) => {
    const bands = splitDateBands(spec.columns, spec.perBand);
    const trailingWidth = spec.trailing.reduce((sum, c) => sum + c.width, 0);
    const rows = spec.groups.flatMap((g) => g.rows);

    if (rows.length === 0) {
      y -= SECTION_GAP;
      if (y - (HEADING_H + 20) < BOTTOM) newPage();
      draw(spec.title, LEFT, y - 16, fonts.bold, 13, BLUE);
      y -= HEADING_H;
      draw(spec.emptyText, LEFT, y - 12, fonts.italic, L.bodySize, GRAY);
      y -= 20;
      return;
    }

    for (const band of bands) {
      const tableW = spec.nameWidth + band.columns.length * L.dateColWidth + trailingWidth;
      const dateX = (i: number) => LEFT + spec.nameWidth + i * L.dateColWidth;
      const trailX = LEFT + spec.nameWidth + band.columns.length * L.dateColWidth;
      const labels = band.columns.map((c) =>
        c.label ? fitLines(c.label, fonts.italic, L.noteSize, L.dateColWidth - 4, MAX_LABEL_LINES) : []
      );
      const colHeadH = COL_HEAD_H + Math.max(0, ...labels.map((l) => l.length)) * NOTE_LEAD;
      const heading = bandHeading(spec.title, band);
      const hasPresentRow = band.columns.length > 0;

      const drawHeading = (continued: boolean) => {
        draw(continued ? `${heading} (continued)` : heading, LEFT, y - 16, fonts.bold, 13, BLUE);
        draw(spec.count, LEFT + tableW, y - 16, fonts.regular, 9, GRAY, "right");
        y -= HEADING_H;
        // Column headings.
        page.drawRectangle({ x: LEFT, y: y - colHeadH, width: tableW, height: colHeadH, color: HEAD_FILL });
        const labelBase = y - colHeadH + 7;
        draw(spec.nameHeader, LEFT + PAD_X, labelBase, fonts.bold, L.noteSize, GRAY);
        band.columns.forEach((c, i) => {
          const cx = dateX(i) + L.dateColWidth / 2;
          draw(shortMeetingDate(c.date), cx, y - 13, fonts.bold, L.dateHeaderSize, DARK, "center");
          labels[i].forEach((text, n) =>
            draw(text, cx, y - 13 - (n + 1) * NOTE_LEAD, fonts.italic, L.noteSize, AMBER, "center")
          );
        });
        let x = trailX;
        for (const col of spec.trailing) {
          const at = col.align === "right" ? x + col.width - PAD_X : col.align === "center" ? x + col.width / 2 : x + PAD_X;
          draw(col.header, at, labelBase, fonts.bold, L.noteSize, GRAY, col.align);
          x += col.width;
        }
        y -= colHeadH;
        page.drawLine({ start: { x: LEFT, y }, end: { x: LEFT + tableW, y }, thickness: 1, color: LINE });
      };

      const drawBar = (group: GridGroup, continued: boolean) => {
        page.drawRectangle({ x: LEFT, y: y - BAR_H, width: tableW, height: BAR_H, color: BLUE });
        draw(continued ? `${group.label} (continued)` : group.label, LEFT + PAD_X + 1, y - 12.5, fonts.bold, 10, WHITE);
        draw(group.count, LEFT + tableW - PAD_X - 1, y - 12.5, fonts.regular, 8.5, WHITE, "right");
        y -= BAR_H;
      };

      const gridLines = (top: number, height: number) => {
        // Faint column rules so the eye can follow a row across the sheet.
        for (let i = 0; i <= band.columns.length; i++) {
          const x = dateX(i);
          page.drawLine({ start: { x, y: top }, end: { x, y: top - height }, thickness: 0.4, color: HAIRLINE });
        }
        let x = trailX;
        for (const col of spec.trailing.slice(0, -1)) {
          x += col.width;
          page.drawLine({ start: { x, y: top }, end: { x, y: top - height }, thickness: 0.4, color: HAIRLINE });
        }
        page.drawLine({ start: { x: LEFT, y: top - height }, end: { x: LEFT + tableW, y: top - height }, thickness: 0.4, color: LINE });
      };

      const drawRow = (row: GridRow, striped: boolean) => {
        if (striped) page.drawRectangle({ x: LEFT, y: y - row.height, width: tableW, height: row.height, color: STRIPE });
        const cy = y - row.height / 2;
        // Name block, centered on the row.
        const blockH = row.name.reduce((sum, l) => sum + l.lead, 0);
        let top = cy + blockH / 2;
        for (const l of row.name) {
          draw(l.text, LEFT + PAD_X, top - l.lead / 2 - l.size * 0.35, l.font, l.size, l.color);
          top -= l.lead;
        }
        band.columns.forEach((_, i) => drawMark(row.cells[band.first + i], dateX(i) + L.dateColWidth / 2, cy));
        let x = trailX;
        spec.trailing.forEach((col, i) => {
          const parts = row.trailing[i];
          const total = parts.reduce((sum, p) => sum + width(p.text, p.font, p.size), 0);
          let px = col.align === "right" ? x + col.width - PAD_X - total : col.align === "center" ? x + (col.width - total) / 2 : x + PAD_X;
          for (const p of parts) {
            draw(p.text, px, cy - p.size * 0.35, p.font, p.size, p.color);
            px += width(p.text, p.font, p.size);
          }
          x += col.width;
        });
        gridLines(y, row.height);
        y -= row.height;
      };

      const drawPresent = () => {
        page.drawRectangle({ x: LEFT, y: y - PRESENT_H, width: tableW, height: PRESENT_H, color: TOTAL_FILL });
        const baseline = y - PRESENT_H / 2 - L.bodySize * 0.35;
        draw("Present", LEFT + PAD_X, baseline, fonts.bold, L.bodySize, DARK);
        band.columns.forEach((c, i) => {
          const cx = dateX(i) + L.dateColWidth / 2;
          if (!c.taken) {
            draw("–", cx, baseline, fonts.regular, L.bodySize, MUTED, "center");
            return;
          }
          const a = String(c.presentCount);
          const b = `/${c.listedCount}`;
          const start = cx - (width(a, fonts.bold, L.bodySize) + width(b, fonts.regular, L.bodySize)) / 2;
          draw(a, start, baseline, fonts.bold, L.bodySize, DARK);
          draw(b, start + width(a, fonts.bold, L.bodySize), baseline, fonts.regular, L.bodySize, GRAY);
        });
        gridLines(y, PRESENT_H);
        y -= PRESENT_H;
      };

      // A band starts on a fresh page unless its heading, column headings,
      // first bar and first row (and the Present row, if that's the only row) fit.
      y -= SECTION_GAP;
      const firstNeed = HEADING_H + colHeadH + BAR_H + rows[0].height + (rows.length === 1 && hasPresentRow ? PRESENT_H : 0);
      if (y - firstNeed < BOTTOM) newPage();
      drawHeading(false);

      let rowIndex = 0;
      for (const group of spec.groups) {
        if (group.rows.length === 0) continue;
        const tail = (n: number) => (rowIndex + n === rows.length - 1 && hasPresentRow ? PRESENT_H : 0);
        // A bar never sits at the foot of a page without its first row.
        if (y - (BAR_H + group.rows[0].height + tail(0)) < BOTTOM) {
          newPage();
          drawHeading(true);
        }
        drawBar(group, false);
        group.rows.forEach((row, n) => {
          if (y - row.height - tail(n) < BOTTOM) {
            newPage();
            drawHeading(true);
            drawBar(group, true);
          }
          drawRow(row, n % 2 === 1);
        });
        rowIndex += group.rows.length;
      }
      if (hasPresentRow) drawPresent();
    }
  };

  // ---- Row layout ----
  const nameLines = (text: string, font: PDFFont, color: RGB, colWidth: number, maxLines = 2) =>
    fitLines(text, font, L.bodySize, colWidth - 2 * PAD_X, maxLines).map((t) => ({
      text: t,
      font,
      size: L.bodySize,
      color,
      lead: NAME_LEAD,
    }));
  const rowHeight = (name: { lead: number }[]) => Math.max(L.rowHeight, name.reduce((s, l) => s + l.lead, 0) + 8);
  const totalCell = (present: number, taken: number): Text[] => [
    { text: String(present), font: fonts.bold, size: L.bodySize, color: DARK },
    { text: `/${taken}`, font: fonts.regular, size: L.bodySize, color: GRAY },
  ];

  const sc = L.scoutColumns;
  drawGrid({
    title: "Scouts",
    count: plural(scouts.rowCount, "scout"),
    nameHeader: "SCOUT",
    nameWidth: sc.name,
    trailing: [
      { header: "TOTAL", width: sc.total, align: "center" },
      { header: "DUES", width: sc.dues, align: "right" },
      { header: "STATUS", width: sc.status, align: "left" },
    ],
    columns: scouts.columns,
    perBand: SCOUT_DATES_PER_BAND,
    emptyText: "No scouts in this scouting year yet.",
    groups: scouts.dens.map((den) => ({
      label: den.name,
      count: plural(den.rows.length, "scout"),
      rows: den.rows.map((s): GridRow => {
        const full = `${s.firstName} ${s.lastName}`.trim();
        const name = s.active
          ? nameLines(full, fonts.bold, DARK, sc.name)
          : nameLines(`${full} (inactive)`, fonts.regular, MUTED, sc.name);
        const status = paymentStatus(s.remainingCents, s.paidCents);
        const statusCell: Text[] = !s.active
          ? [{ text: "Inactive", font: fonts.bold, size: L.bodySize, color: GRAY }]
          : [{ text: status.label, font: fonts.bold, size: L.bodySize, color: statusColor(status.label) }];
        if (s.active && s.remainingCents !== null && s.remainingCents > 0) {
          statusCell.push({ text: `  owes ${formatCents(s.remainingCents)}`, font: fonts.regular, size: 8.5, color: DARK });
        } else if (s.active && s.lastPaidOn) {
          statusCell.push({ text: `  ${shortMeetingDate(s.lastPaidOn)}`, font: fonts.regular, size: 8.5, color: GRAY });
        }
        return {
          height: rowHeight(name),
          name,
          cells: s.cells,
          trailing: [
            totalCell(s.presentCount, s.takenCount),
            [
              {
                text: `${s.dueCents === null ? "—" : formatCents(s.dueCents)}${s.isOverridden ? "*" : ""}`,
                font: fonts.regular,
                size: L.bodySize,
                color: DARK,
              },
            ],
            statusCell,
          ],
        };
      }),
    })),
  });

  const lc = L.leaderColumns;
  drawGrid({
    title: "Leaders & Committee",
    count: leaders.rowCount === 1 ? "1 person" : `${leaders.rowCount} people`,
    nameHeader: "LEADER",
    nameWidth: lc.name,
    trailing: [{ header: "TOTAL", width: lc.total, align: "center" }],
    columns: leaders.columns,
    perBand: LEADER_DATES_PER_BAND,
    emptyText: "Nobody is on the Committee & Leaders list yet.",
    groups: leaders.sections.map((section) => ({
      label: section.label,
      count: String(section.rows.length),
      rows: section.rows.map((l): GridRow => {
        const name = [
          ...nameLines(l.name, fonts.bold, DARK, lc.name),
          ...(l.positions.length
            ? fitLines(formatPositions(l.positions), fonts.regular, L.noteSize, lc.name - 2 * PAD_X, 2).map((t) => ({
                text: t,
                font: fonts.regular,
                size: L.noteSize,
                color: GRAY,
                lead: NOTE_LEAD,
              }))
            : []),
        ];
        return { height: rowHeight(name), name, cells: l.cells, trailing: [totalCell(l.presentCount, l.takenCount)] };
      }),
    })),
  });

  // ---- How to read it ----
  {
    const note =
      "Fridays so far this scouting year; Scout Sundays and No Meeting days are left out. On a night attendance was " +
      "taken, anyone without a mark counts as not present. Totals are nights present out of nights taken. Dues match " +
      "the Dues Tracking page. Leaders are the people on the Committee & Leaders list now.";
    const lines = wrap(safe(note), fonts.italic, 8, CONTENT_WIDTH);
    y -= 14;
    if (y - lines.length * 10 < BOTTOM) newPage();
    lines.forEach((text, i) => draw(text, LEFT, y - 8 - i * 10, fonts.italic, 8, GRAY));
  }

  // ---- Footer, on every page (the total is only known now) ----
  const pages = pdf.getPages();
  const footerLine = 0.5 * 72;
  const footerBase = 0.34 * 72;
  pages.forEach((p, i) => {
    p.drawLine({ start: { x: LEFT, y: footerLine }, end: { x: RIGHT_EDGE, y: footerLine }, thickness: 0.5, color: LINE });
    const left = safe(
      `Pack 376  ·  Attendance & Dues ${scoutingYear}  ·  ${longDate(now)}  ·  Confidential — for pack leadership`
    );
    p.drawText(left, { x: LEFT, y: footerBase, font: fonts.regular, size: L.footerSize, color: GRAY });
    const right = safe(`Page ${i + 1} of ${pages.length}`);
    p.drawText(right, {
      x: RIGHT_EDGE - fonts.regular.widthOfTextAtSize(right, L.footerSize),
      y: footerBase,
      font: fonts.regular,
      size: L.footerSize,
      color: GRAY,
    });
  });

  return pdf.save();
}

