import { NextResponse } from "next/server";
import { isCronRequest } from "@/lib/cronAuth";
import { runTrainingDigest } from "@/lib/trainingDigestSend";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * The Monday Training & Registration email to Admins (vercel.json "crons").
 * Sends back only the outcome and counts — never names or dates.
 */
export async function GET(request: Request) {
  if (!isCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  }
  const outcome = await runTrainingDigest();
  return NextResponse.json(outcome, { headers: NO_STORE });
}
