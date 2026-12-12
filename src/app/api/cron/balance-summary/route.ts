import { NextResponse } from "next/server";
import { isCronRequest } from "@/lib/cronAuth";
import { runBalanceSummary } from "@/lib/balanceReminderSend";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * The every-other-Thursday balance summary to Admins (vercel.json "crons"
 * runs it every Thursday; runBalanceSummary sends on every second one).
 * Sends back only the outcome and counts — never names or amounts.
 */
export async function GET(request: Request) {
  if (!isCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  }
  const outcome = await runBalanceSummary();
  return NextResponse.json(outcome, { headers: NO_STORE });
}
