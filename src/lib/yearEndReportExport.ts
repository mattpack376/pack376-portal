import "server-only";
import { getSession } from "@/lib/auth";
import { canViewYearEndReport, isLedgerSession } from "@/lib/authorize";
import { getYearEndReport, getYearEndScoutingYears } from "@/lib/yearEndReportData";
import type { YearEndReport } from "@/lib/yearEndReport";

/*
 * Loader for the Year-End Report's downloads (/api/reports/year-end/export
 * and .../pdf). Admin and Junior Admin, like the page: every other role gets
 * 403. The year must be one the page's picker offers; with none given it's
 * the newest, as on the page. The Treasurer Ledger block is in the files only
 * for the ledger accounts, exactly as on the page.
 */
export async function loadYearEndExport(
  rawYear: string | null
): Promise<{ status: 401 | 403 | 404 } | { report: YearEndReport }> {
  const session = await getSession();
  if (!session) return { status: 401 };
  if (!canViewYearEndReport(session)) return { status: 403 };

  const years = await getYearEndScoutingYears();
  const scoutingYear = rawYear ? (years.includes(rawYear) ? rawYear : null) : years[0];
  if (!scoutingYear) return { status: 404 };

  return { report: await getYearEndReport(scoutingYear, { includeLedger: await isLedgerSession(session) }) };
}

const STATUS_TEXT = { 401: "Not signed in.", 403: "Not authorized.", 404: "Not found." } as const;

export function yearEndExportError(status: 401 | 403 | 404): Response {
  return new Response(STATUS_TEXT[status], { status, headers: { "Cache-Control": "private, no-store" } });
}
