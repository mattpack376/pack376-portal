import type { NextRequest } from "next/server";
import { csvResponse } from "@/lib/csv";
import { yearEndExportFilename } from "@/lib/yearEndReport";
import { buildYearEndCsv } from "@/lib/yearEndReportCsv";
import { loadYearEndExport, yearEndExportError } from "@/lib/yearEndReportExport";

/** The Year-End Report for one scouting year as a CSV. Admin and Junior Admin (see loadYearEndExport). */
export async function GET(request: NextRequest) {
  const result = await loadYearEndExport(request.nextUrl.searchParams.get("year"));
  if ("status" in result) return yearEndExportError(result.status);
  return csvResponse(buildYearEndCsv(result.report), yearEndExportFilename(result.report.scoutingYear, "csv"));
}
