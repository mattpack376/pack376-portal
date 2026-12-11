import "server-only";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { RECEIPT_EMBLEM_PNG_BASE64 } from "@/lib/receiptEmblem";
import { RECEIPT_ORG_NAME } from "@/lib/receipts";
import { longDate, makeSafe, wrap } from "@/lib/parentsPdf";
import type { YearEndReport, YearEndStat, YearEndTable } from "@/lib/yearEndReport";

/*
 * The Year-End Report as a PDF: Letter, portrait, in the house style of the
 * other exports (parentsPdf.ts, whose text helpers it shares). Highlights in
 * boxes up top, then each section with a blue title bar, its figures as boxes
 * and its tables. A table that runs past the bottom of a page carries on at
 * the top of the next with its headings repeated; a row is never split.
 * Same figures as the page and the CSV — all three draw one YearEndReport.
 */

const INCH = 72;
const WIDTH = 8.5 * INCH;
const HEIGHT = 11 * INCH;
const MARGIN = 0.6 * INCH;
const BOTTOM = 0.85 * INCH; // content stops here; the footer lives below it
const CONTENT_WIDTH = WIDTH - 2 * MARGIN;

const BLUE = rgb(0, 0x3f / 255, 0x87 / 255);
const GOLD = rgb(0xf7 / 255, 0xa8 / 255, 0x1b / 255);
const DARK = rgb(0x1a / 255, 0x1a / 255, 0x1a / 255);
const GRAY = rgb(0x55 / 255, 0x55 / 255, 0x55 / 255);
const LINE = rgb(0xdd / 255, 0xdd / 255, 0xdd / 255);
const HEAD_FILL = rgb(0xf4 / 255, 0xf7 / 255, 0xfb / 255);
const BOX_FILL = rgb(0xfb / 255, 0xf8 / 255, 0xf1 / 255);
const WHITE = rgb(1, 1, 1);

const TEXT_SIZE = 9;
const LEADING = 11.5;
const PAD_X = 6;
const PAD_Y = 4;
const TITLE_BAR_H = 22;
const HEAD_ROW_H = 17;
const SECTION_GAP = 18;
const BLOCK_GAP = 12;
const BOX_GAP = 8;
const BOXES_PER_ROW = 3;

type Fonts = { regular: PDFFont; bold: PDFFont; italic: PDFFont };

export async function buildYearEndPdf(report: YearEndReport, opts: { now?: Date } = {}): Promise<Uint8Array> {
  const now = opts.now ?? new Date();
  const pdf = await PDFDocument.create();
  pdf.setTitle(`${RECEIPT_ORG_NAME} Year-End Report ${report.scoutingYear}`);
  pdf.setAuthor(RECEIPT_ORG_NAME);
  pdf.setCreator(RECEIPT_ORG_NAME);

  const fonts: Fonts = {
    regular: await pdf.embedFont(StandardFonts.Helvetica),
    bold: await pdf.embedFont(StandardFonts.HelveticaBold),
    italic: await pdf.embedFont(StandardFonts.HelveticaOblique),
  };
  const safe = makeSafe(fonts.regular);
  const emblem = await pdf.embedPng(Buffer.from(RECEIPT_EMBLEM_PNG_BASE64, "base64"));

  let page: PDFPage = pdf.addPage([WIDTH, HEIGHT]);
  let y = HEIGHT - MARGIN;

  const draw = (value: string, x: number, baseline: number, font: PDFFont, size: number, color = DARK, align: "left" | "right" = "left") => {
    const s = safe(value);
    const left = align === "right" ? x - font.widthOfTextAtSize(s, size) : x;
    page.drawText(s, { x: left, y: baseline, font, size, color });
  };
  // Sanitized before it's measured: widthOfTextAtSize throws on a character the font can't encode.
  const fit = (text: string, font: PDFFont, size: number, width: number) => {
    const lines = wrap(safe(text), font, size, width);
    return lines.length > 0 ? lines : [""];
  };
  const newPage = () => {
    page = pdf.addPage([WIDTH, HEIGHT]);
    y = HEIGHT - MARGIN;
  };
  const ensure = (height: number) => {
    if (y - height < BOTTOM) newPage();
  };

  // ---- Heading, first page only ----
  const logo = 44;
  page.drawImage(emblem, { x: MARGIN, y: y - logo, width: logo, height: logo });
  const textX = MARGIN + logo + 12;
  draw(`Year-End Report  ${report.scoutingYear.replace("-", "–")}`, textX, y - 17, fonts.bold, 18, BLUE);
  draw(report.periodLabel, textX, y - 32, fonts.regular, 10, DARK);
  draw("For the chartered organization and the pack committee", textX, y - 45, fonts.regular, 8.5, GRAY);
  draw(
    `${report.inProgress ? `Year in progress: figures through ${report.throughLabel}` : "Full scouting year"}  •  Generated ${longDate(now)}`,
    textX,
    y - 56,
    fonts.regular,
    8.5,
    GRAY,
  );
  y -= 56 + 10;
  page.drawLine({ start: { x: MARGIN, y }, end: { x: WIDTH - MARGIN, y }, thickness: 2, color: GOLD });
  y -= 14;

  // ---- Figures as boxes, three to a row ----
  const boxWidth = (CONTENT_WIDTH - (BOXES_PER_ROW - 1) * BOX_GAP) / BOXES_PER_ROW;
  const drawStats = (stats: YearEndStat[]) => {
    for (let i = 0; i < stats.length; i += BOXES_PER_ROW) {
      const row = stats.slice(i, i + BOXES_PER_ROW).map((stat) => ({
        stat,
        label: fit(stat.label.toUpperCase(), fonts.bold, 7, boxWidth - 2 * PAD_X - 2),
        detail: stat.detail ? fit(stat.detail, fonts.regular, 7.5, boxWidth - 2 * PAD_X - 2) : [],
      }));
      // Baselines from the box's top: labels 9pt apart, the value 19pt under the
      // last label, details 13pt under the value and 9.5pt apart, 8pt to the bottom.
      const valueOffset = (b: (typeof row)[number]) => 14 + (b.label.length - 1) * 9 + 19;
      const boxHeight = (b: (typeof row)[number]) =>
        valueOffset(b) + (b.detail.length > 0 ? 13 + (b.detail.length - 1) * 9.5 : 0) + 8;
      const height = Math.max(...row.map(boxHeight));
      ensure(height);
      row.forEach((b, col) => {
        const x = MARGIN + col * (boxWidth + BOX_GAP);
        page.drawRectangle({ x, y: y - height, width: boxWidth, height, color: BOX_FILL, borderColor: LINE, borderWidth: 0.75 });
        page.drawRectangle({ x, y: y - height, width: 3, height, color: GOLD });
        b.label.forEach((l, n) => draw(l, x + PAD_X + 2, y - 14 - n * 9, fonts.bold, 7, GRAY));
        const valueBaseline = y - valueOffset(b);
        draw(b.stat.value, x + PAD_X + 2, valueBaseline, fonts.bold, 15, BLUE);
        b.detail.forEach((l, n) => draw(l, x + PAD_X + 2, valueBaseline - 13 - n * 9.5, fonts.regular, 7.5, GRAY));
      });
      y -= height + BOX_GAP;
    }
    y += BOX_GAP;
  };

  // ---- Tables ----
  const drawTable = (table: YearEndTable) => {
    const totalWeight = table.widths.reduce((s, w) => s + w, 0);
    const colW = table.widths.map((w) => (w / totalWeight) * CONTENT_WIDTH);
    const colX = colW.map((_, i) => MARGIN + colW.slice(0, i).reduce((s, w) => s + w, 0));

    const layout = (cells: string[], font: PDFFont) => {
      const lines = cells.map((cell, i) => fit(cell, font, TEXT_SIZE, colW[i] - 2 * PAD_X));
      return { lines, height: Math.max(...lines.map((l) => l.length)) * LEADING + 2 * PAD_Y };
    };
    const headLines = table.columns.map((c, i) => fit(c.toUpperCase(), fonts.bold, 7, colW[i] - 2 * PAD_X));
    const headHeight = Math.max(HEAD_ROW_H, Math.max(...headLines.map((l) => l.length)) * 8.5 + 8);

    const drawTitle = (continued: boolean) => {
      draw(continued ? `${table.title} (continued)` : table.title, MARGIN, y - 10, fonts.bold, 10, DARK);
      y -= 16;
    };
    const drawHead = () => {
      page.drawRectangle({ x: MARGIN, y: y - headHeight, width: CONTENT_WIDTH, height: headHeight, color: HEAD_FILL });
      headLines.forEach((lines, i) =>
        lines.forEach((l, n) => {
          const baseline = y - 11 - n * 8.5;
          if (table.numeric[i]) draw(l, colX[i] + colW[i] - PAD_X, baseline, fonts.bold, 7, GRAY, "right");
          else draw(l, colX[i] + PAD_X, baseline, fonts.bold, 7, GRAY);
        }),
      );
      y -= headHeight;
    };
    const drawRow = (row: ReturnType<typeof layout>, font: PDFFont, fill?: boolean) => {
      if (fill) page.drawRectangle({ x: MARGIN, y: y - row.height, width: CONTENT_WIDTH, height: row.height, color: HEAD_FILL });
      row.lines.forEach((lines, i) =>
        lines.forEach((l, n) => {
          const baseline = y - PAD_Y - TEXT_SIZE * 0.82 - n * LEADING;
          if (table.numeric[i]) draw(l, colX[i] + colW[i] - PAD_X, baseline, font, TEXT_SIZE, DARK, "right");
          else draw(l, colX[i] + PAD_X, baseline, i === 0 ? fonts.bold : font, TEXT_SIZE);
        }),
      );
      y -= row.height;
      page.drawLine({ start: { x: MARGIN, y }, end: { x: WIDTH - MARGIN, y }, thickness: 0.5, color: LINE });
    };

    if (table.rows.length === 0) {
      ensure(16 + 16);
      drawTitle(false);
      draw(table.empty, MARGIN, y - 10, fonts.italic, TEXT_SIZE, GRAY);
      y -= 16;
      return;
    }

    const rows = table.rows.map((r) => layout(r, fonts.regular));
    const total = table.total ? layout(table.total.map((c, i) => (i === 0 && !c ? "Total" : c)), fonts.bold) : null;
    // A table never starts where its title, headings and first row won't all fit.
    ensure(16 + headHeight + rows[0].height);
    drawTitle(false);
    drawHead();
    for (const row of rows) {
      if (y - row.height < BOTTOM) {
        newPage();
        drawTitle(true);
        drawHead();
      }
      drawRow(row, fonts.regular);
    }
    if (total) {
      if (y - total.height < BOTTOM) {
        newPage();
        drawTitle(true);
        drawHead();
      }
      drawRow(total, fonts.bold, true);
    }
  };

  drawStats(report.highlights);

  for (const section of report.sections) {
    y -= SECTION_GAP;
    const noteLines = section.note ? fit(section.note, fonts.italic, 8, CONTENT_WIDTH) : [];
    // A section's title bar never sits alone at the bottom of a page.
    ensure(TITLE_BAR_H + noteLines.length * 10.5 + 70);
    page.drawRectangle({ x: MARGIN, y: y - TITLE_BAR_H, width: CONTENT_WIDTH, height: TITLE_BAR_H, color: BLUE });
    draw(section.title, MARGIN + PAD_X + 2, y - 15, fonts.bold, 11.5, WHITE);
    y -= TITLE_BAR_H + 6;
    for (const l of noteLines) {
      draw(l, MARGIN, y - 8, fonts.italic, 8, GRAY);
      y -= 10.5;
    }
    for (const block of section.blocks) {
      y -= BLOCK_GAP - 4;
      if (block.kind === "stats") {
        if (block.title) {
          ensure(16 + 50);
          draw(block.title, MARGIN, y - 10, fonts.bold, 10, DARK);
          y -= 16;
        }
        drawStats(block.stats);
      } else {
        drawTable(block);
      }
    }
  }

  // ---- Footer, on every page (the total is only known now) ----
  const pages = pdf.getPages();
  pages.forEach((p, i) => {
    p.drawLine({ start: { x: MARGIN, y: 0.6 * INCH }, end: { x: WIDTH - MARGIN, y: 0.6 * INCH }, thickness: 0.5, color: LINE });
    const left = safe(`${RECEIPT_ORG_NAME}  •  Year-End Report ${report.scoutingYear}  •  ${longDate(now)}`);
    p.drawText(left, { x: MARGIN, y: 0.42 * INCH, font: fonts.regular, size: 8, color: GRAY });
    const right = safe(`Page ${i + 1} of ${pages.length}`);
    p.drawText(right, { x: WIDTH - MARGIN - fonts.regular.widthOfTextAtSize(right, 8), y: 0.42 * INCH, font: fonts.regular, size: 8, color: GRAY });
  });

  return pdf.save();
}
