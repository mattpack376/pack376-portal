import type { NextRequest } from "next/server";
import { safeDownloadFilename } from "@/lib/csv";
import { parentsPdfResponse } from "@/lib/parentsPdf";
import { yearEndExportFilename } from "@/lib/yearEndReport";
import { buildYearEndPdf } from "@/lib/yearEndReportPdf";
import { loadYearEndExport, yearEndExportError } from "@/lib/yearEndReportExport";

/** The Year-End Report for one scouting year as a printable PDF. Admin and Junior Admin (see loadYearEndExport). */
export async function GET(request: NextRequest) {
  const result = await loadYearEndExport(request.nextUrl.searchParams.get("year"));
  if ("status" in result) return yearEndExportError(result.status);
  const pdf = await buildYearEndPdf(result.report);
  return parentsPdfResponse(pdf, safeDownloadFilename(yearEndExportFilename(result.report.scoutingYear, "pdf")));
}
