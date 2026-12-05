import type { NextRequest } from "next/server";
import { csvResponse } from "@/lib/csv";
import { attendanceDuesExportFilename, buildAttendanceDuesCsv } from "@/lib/attendanceDuesCsv";
import { attendanceDuesExportError, loadAttendanceDuesExport } from "@/lib/attendanceDuesExport";

/** The Attendance & Dues report for one scouting year as a CSV. Admin only (see loadAttendanceDuesExport). */
export async function GET(request: NextRequest) {
  const result = await loadAttendanceDuesExport(request.nextUrl.searchParams.get("year"));
  if ("status" in result) return attendanceDuesExportError(result.status);
  return csvResponse(
    buildAttendanceDuesCsv(result.data),
    attendanceDuesExportFilename(result.data.scoutingYear, "csv")
  );
}
