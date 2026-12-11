import { NextResponse } from "next/server";
import { runLedgerSync } from "@/lib/ledgerSync";
import { isCronRequest } from "@/lib/cronAuth";

// Google gets up to 40 s of this (SHEETS_DEADLINE_MS).
export const maxDuration = 60;
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * The daily refresh of the Ledger's Google Sheet copy (vercel.json "crons"),
 * so the Sheet catches up even if a sync after a change failed. Sends back
 * only the outcome — never ledger data.
 */
export async function GET(request: Request) {
  if (!isCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  }
  const result = await runLedgerSync({ reason: "cron" });
  return NextResponse.json({ status: result.status }, { headers: NO_STORE });
}
