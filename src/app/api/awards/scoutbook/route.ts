import type { NextRequest } from "next/server";
import { getSession } from "@/lib/auth";
import { canViewPendingAwards } from "@/lib/authorize";
import { csvResponse, toCsv } from "@/lib/csv";
import { todayDateOnlyString } from "@/lib/dateOnly";
import { loadScoutbookSync } from "@/lib/scoutbookData";
import { parseScoutbookFilters, scoutbookCsvRows, scoutbookFilename } from "@/lib/scoutbookRules";

/**
 * Scoutbook Plus Sync as a CSV — the list a leader types into Scoutbook from,
 * with the same filters as the page. Who: anyone who can open Pending Awards,
 * for the dens they can see there (a Den Leader their own).
 */
export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session || !canViewPendingAwards(session)) {
    return new Response("Not authorized.", { status: session ? 403 : 401, headers: { "Cache-Control": "private, no-store" } });
  }
  const params = request.nextUrl.searchParams;
  const filters = parseScoutbookFilters({
    denId: params.get("denId") ?? undefined,
    type: params.get("type") ?? undefined,
    status: params.get("status") ?? undefined,
    missingId: params.get("missingId") ?? undefined,
  });
  const data = await loadScoutbookSync(session, filters);
  return csvResponse(toCsv(scoutbookCsvRows(data.items)), scoutbookFilename(filters, todayDateOnlyString()));
}
