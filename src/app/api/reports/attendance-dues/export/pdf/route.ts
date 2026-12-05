import type { NextRequest } from "next/server";
import { safeDownloadFilename } from "@/lib/csv";
import { attendanceDuesExportFilename } from "@/lib/attendanceDuesCsv";
import { attendanceDuesExportError, loadAttendanceDuesExport } from "@/lib/attendanceDuesExport";
import { buildAttendanceDuesPdf } from "@/lib/attendanceDuesPdf";
import { parentsPdfResponse } from "@/lib/parentsPdf";

/** The Attendance & Dues report for one scouting year as a printable PDF. Admin only (see loadAttendanceDuesExport). */
export async function GET(request: NextRequest) {
  const result = await loadAttendanceDuesExport(request.nextUrl.searchParams.get("year"));
  if ("status" in result) return attendanceDuesExportError(result.status);
  const pdf = await buildAttendanceDuesPdf(result.data);
  return parentsPdfResponse(pdf, safeDownloadFilename(attendanceDuesExportFilename(result.data.scoutingYear, "pdf")));
}
