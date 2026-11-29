import "server-only";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { toCsv } from "@/lib/csv";
import { formatDateOnly } from "@/lib/dateOnly";
import { RECEIPT_ORG_NAME } from "@/lib/receipts";
import { longDate, makeSafe, wrap } from "@/lib/parentsPdf";
import type { ScoutTranscript } from "@/lib/transcript";

/*
 * "Export Advancement Transcript": one scout's whole record (loadScoutTranscript)
 * as a CSV — one row per rank badge and completed adventure — and as a
 * printable PDF. Both routes check who's asking (loadTranscriptFor) and send
 * private, no-store downloads.
 */

const date = (iso: string | null) => (iso ? formatDateOnly(iso) : "");

const STATUS_TEXT = { ACTIVE: "Active", INACTIVE: "Inactive", GRADUATED: "Graduated" } as const;

function crossoverText(t: ScoutTranscript) {
  if (t.scout.status !== "GRADUATED") return "";
  return [`Graduated ${date(t.scout.graduatedOn)}`, t.scout.crossedOverTo ? `crossed over to ${t.scout.crossedOverTo}` : null]
    .filter(Boolean)
    .join(", ");
}

export function transcriptFilename(t: ScoutTranscript, ext: "csv" | "pdf") {
  const name = `${t.scout.firstName}-${t.scout.lastName}`.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `pack376-advancement-${name || "scout"}.${ext}`;
}

export function buildTranscriptCsv(t: ScoutTranscript): string {
  const rows: (string | number)[][] = [
    ["Scout", `${t.scout.firstName} ${t.scout.lastName}`],
    ["BSA Member ID (Scouter ID#)", t.scout.scouterId ?? ""],
    ["Status", STATUS_TEXT[t.scout.status]],
    ["Current or last den", t.scout.currentDen],
    ...(t.scout.status === "GRADUATED" ? [["Crossover", crossoverText(t)]] : []),
    [],
    ["Rank", "Den", "Item", "Type", "Completed", "Awarded", "Completed by", "Awarded by", "Requirements", "Note", "In Scoutbook Plus"],
  ];
  for (const r of t.ranks) {
    const dens = r.dens.join("; ");
    rows.push([
      r.rankLabel,
      dens,
      `${r.rankLabel} rank badge`,
      r.award?.priorOrTransfer ? "Prior/transfer rank" : "Rank badge",
      r.earned ? date(r.earnedDate) : "",
      r.award ? date(r.award.awardedDate) : "",
      "",
      r.award?.by ?? "",
      "",
      r.award?.note ?? "",
      date(r.award?.scoutbookRecordedAt ?? null),
    ]);
    for (const a of r.adventures) {
      rows.push([
        r.rankLabel,
        dens,
        a.name,
        a.type === "REQUIRED" ? "Required adventure" : "Elective adventure",
        date(a.completedDate),
        date(a.awardedDate),
        a.completedBy ?? "",
        a.awardedBy ?? "",
        a.requirements.map((q) => `${q.code}: ${date(q.completedDate)}`).join("; "),
        a.note ?? "",
        date(a.scoutbookRecordedAt),
      ]);
    }
  }
  for (const s of t.specialAwards) {
    rows.push(["Special award", "", s.name, s.categoryLabel, date(s.earnedDate), date(s.awardedDate), "", "", "", s.note ?? "", date(s.scoutbookRecordedAt)]);
  }
  return toCsv(rows);
}

// ---- PDF: Letter, portrait ----

const INCH = 72;
const WIDTH = 8.5 * INCH;
const HEIGHT = 11 * INCH;
const MARGIN = 0.6 * INCH;
const BOTTOM = 0.8 * INCH;
const CONTENT = WIDTH - 2 * MARGIN;
const BLUE = rgb(0, 0x3f / 255, 0x87 / 255);
const GOLD = rgb(0xf7 / 255, 0xa8 / 255, 0x1b / 255);
const DARK = rgb(0x1a / 255, 0x1a / 255, 0x1a / 255);
const GRAY = rgb(0x55 / 255, 0x55 / 255, 0x55 / 255);
const LINE = rgb(0xdd / 255, 0xdd / 255, 0xdd / 255);

const COLS = [
  { label: "ADVENTURE", width: 170 },
  { label: "COMPLETED", width: 72 },
  { label: "AWARDED", width: 72 },
  { label: "COMPLETED / AWARDED BY", width: CONTENT - 314 },
];
const COL_X = COLS.map((_, i) => MARGIN + COLS.slice(0, i).reduce((sum, c) => sum + c.width, 0));

export async function buildTranscriptPdf(t: ScoutTranscript, now: Date = new Date()): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const name = `${t.scout.firstName} ${t.scout.lastName}`;
  pdf.setTitle(`${RECEIPT_ORG_NAME} Advancement Record — ${name}`);
  pdf.setAuthor(RECEIPT_ORG_NAME);
  pdf.setCreator(RECEIPT_ORG_NAME);
  const fonts = {
    regular: await pdf.embedFont(StandardFonts.Helvetica),
    bold: await pdf.embedFont(StandardFonts.HelveticaBold),
    italic: await pdf.embedFont(StandardFonts.HelveticaOblique),
  };
  const safe = makeSafe(fonts.regular);
  let page: PDFPage = pdf.addPage([WIDTH, HEIGHT]);
  let y = HEIGHT - MARGIN;
  const draw = (text: string, x: number, baseline: number, font: PDFFont, size: number, color = DARK) =>
    page.drawText(safe(text), { x, y: baseline, font, size, color });
  const ensure = (height: number) => {
    if (y - height >= BOTTOM) return;
    page = pdf.addPage([WIDTH, HEIGHT]);
    y = HEIGHT - MARGIN;
  };

  draw("Advancement Record", MARGIN, y - 18, fonts.bold, 18, BLUE);
  y -= 26;
  draw(name, MARGIN, y - 14, fonts.bold, 13);
  y -= 20;
  const facts = [
    t.scout.scouterId ? `BSA Member ID ${t.scout.scouterId}` : "BSA Member ID not on file",
    STATUS_TEXT[t.scout.status],
    t.scout.status === "GRADUATED" ? crossoverText(t) : t.scout.currentDen,
  ];
  for (const line of wrap(safe(facts.join("  •  ")), fonts.regular, 9.5, CONTENT)) {
    draw(line, MARGIN, y - 10, fonts.regular, 9.5, GRAY);
    y -= 13;
  }
  y -= 4;
  page.drawLine({ start: { x: MARGIN, y }, end: { x: WIDTH - MARGIN, y }, thickness: 2, color: GOLD });
  y -= 14;

  if (t.ranks.length === 0 && t.specialAwards.length === 0) {
    draw("No advancement on record yet.", MARGIN, y - 10, fonts.italic, 10, GRAY);
  }

  for (const r of t.ranks) {
    ensure(70);
    draw(r.rankLabel, MARGIN, y - 13, fonts.bold, 13, BLUE);
    const badge = r.award
      ? `Badge awarded ${date(r.award.awardedDate)}${r.award.priorOrTransfer ? " (prior/transfer rank)" : ""}`
      : r.earned
        ? `Earned ${date(r.earnedDate)} — not yet awarded`
        : "In progress";
    const sub = [r.dens.join(", "), badge, r.award?.note].filter(Boolean).join("  •  ");
    y -= 18;
    for (const line of wrap(safe(sub), fonts.regular, 9, CONTENT)) {
      draw(line, MARGIN, y - 9, fonts.regular, 9, GRAY);
      y -= 12;
    }
    y -= 4;
    if (r.adventures.length === 0) {
      draw("No completed adventures recorded.", MARGIN, y - 9, fonts.italic, 9, GRAY);
      y -= 18;
      continue;
    }
    COLS.forEach((c, i) => draw(c.label, COL_X[i] + 3, y - 8, fonts.bold, 7, GRAY));
    y -= 13;
    for (const a of r.adventures) {
      const nameLines = wrap(safe(a.name), fonts.bold, 9, COLS[0].width - 6);
      const reqText = [
        a.requirements.length ? `Requirements: ${a.requirements.map((q) => `${q.code} ${date(q.completedDate)}`).join(", ")}` : null,
        a.note ? `Note: ${a.note}` : null,
      ].filter(Boolean) as string[];
      const reqLines = reqText.flatMap((t) => wrap(safe(t), fonts.regular, 7.5, COLS[0].width + COLS[1].width + COLS[2].width - 6));
      const byLines = wrap(
        safe([a.completedBy ? `Completed: ${a.completedBy}` : null, a.awardedBy ? `Awarded: ${a.awardedBy}` : null].filter(Boolean).join("; ") || "—"),
        fonts.regular,
        8,
        COLS[3].width - 6,
      );
      const height = Math.max(nameLines.length * 11 + reqLines.length * 10, byLines.length * 10) + 6;
      ensure(height);
      nameLines.forEach((line, n) => draw(line, COL_X[0] + 3, y - 9 - n * 11, fonts.bold, 9));
      reqLines.forEach((line, n) => draw(line, COL_X[0] + 3, y - 9 - nameLines.length * 11 - n * 10, fonts.regular, 7.5, GRAY));
      draw(date(a.completedDate) || "—", COL_X[1] + 3, y - 9, fonts.regular, 9);
      draw(date(a.awardedDate) || "—", COL_X[2] + 3, y - 9, fonts.regular, 9);
      byLines.forEach((line, n) => draw(line, COL_X[3] + 3, y - 9 - n * 10, fonts.regular, 8, GRAY));
      y -= height;
      page.drawLine({ start: { x: MARGIN, y }, end: { x: WIDTH - MARGIN, y }, thickness: 0.5, color: LINE });
    }
    y -= 14;
  }

  if (t.specialAwards.length > 0) {
    ensure(50);
    draw("Special Awards", MARGIN, y - 13, fonts.bold, 13, BLUE);
    y -= 22;
    for (const s of t.specialAwards) {
      const head = `${s.name} (${s.categoryLabel})`;
      const sub = [
        `Earned ${date(s.earnedDate)}`,
        s.awardedDate ? `Awarded ${date(s.awardedDate)}` : "Not yet awarded",
        s.note,
      ].filter(Boolean).join("  •  ");
      const headLines = wrap(safe(head), fonts.bold, 9.5, CONTENT);
      const subLines = wrap(safe(sub), fonts.regular, 8.5, CONTENT);
      const height = headLines.length * 12 + subLines.length * 11 + 6;
      ensure(height);
      headLines.forEach((line, n) => draw(line, MARGIN, y - 10 - n * 12, fonts.bold, 9.5));
      subLines.forEach((line, n) => draw(line, MARGIN, y - 10 - headLines.length * 12 - n * 11, fonts.regular, 8.5, GRAY));
      y -= height;
      page.drawLine({ start: { x: MARGIN, y }, end: { x: WIDTH - MARGIN, y }, thickness: 0.5, color: LINE });
      y -= 4;
    }
  }

  const pages = pdf.getPages();
  pages.forEach((p, i) => {
    p.drawText(safe(`${RECEIPT_ORG_NAME}  •  Advancement record for ${name}  •  ${longDate(now)}`), {
      x: MARGIN,
      y: 0.45 * INCH,
      font: fonts.regular,
      size: 8,
      color: GRAY,
    });
    const right = `Page ${i + 1} of ${pages.length}`;
    p.drawText(right, { x: WIDTH - MARGIN - fonts.regular.widthOfTextAtSize(right, 8), y: 0.45 * INCH, font: fonts.regular, size: 8, color: GRAY });
  });
  return pdf.save();
}
