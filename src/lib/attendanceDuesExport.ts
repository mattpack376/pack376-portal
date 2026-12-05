import "server-only";
import { getSession } from "@/lib/auth";
import { canExportAttendanceDuesReport } from "@/lib/authorize";
import { getAdminScoutingYears } from "@/lib/attendanceData";
import { getAttendanceDuesReport } from "@/lib/attendanceDuesReportData";
import type { AttendanceDuesExport } from "@/lib/attendanceDuesCsv";

/*
 * Loader for the Attendance & Dues exports (/api/reports/attendance-dues/export
 * and .../pdf). Admin only, like the report page: every other role gets 403.
 * The year must be one the page's picker offers; with none given it's the
 * newest, as on the page. The report comes from getAttendanceDuesReport, the
 * page's own loader, so the files can't disagree with the page.
 */
export async function loadAttendanceDuesExport(
  rawYear: string | null
): Promise<{ status: 401 | 403 | 404 } | { data: AttendanceDuesExport }> {
  const session = await getSession();
  if (!session) return { status: 401 };
  if (!canExportAttendanceDuesReport(session)) return { status: 403 };

  const years = await getAdminScoutingYears();
  const scoutingYear = rawYear ? (years.includes(rawYear) ? rawYear : null) : years[0];
  if (!scoutingYear) return { status: 404 };

  return { data: { scoutingYear, report: await getAttendanceDuesReport(scoutingYear) } };
}

const STATUS_TEXT = { 401: "Not signed in.", 403: "Not authorized.", 404: "Not found." } as const;

export function attendanceDuesExportError(status: 401 | 403 | 404): Response {
  return new Response(STATUS_TEXT[status], { status, headers: { "Cache-Control": "private, no-store" } });
}
