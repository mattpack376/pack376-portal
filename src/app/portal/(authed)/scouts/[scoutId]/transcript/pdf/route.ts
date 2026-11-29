import type { NextRequest } from "next/server";
import { getSession } from "@/lib/auth";
import { loadTranscriptFor } from "@/lib/transcript";
import { parentsPdfResponse } from "@/lib/parentsPdf";
import { buildTranscriptPdf, transcriptFilename } from "@/lib/transcriptExport";

/** One scout's advancement transcript as a PDF. Who may download: see loadTranscriptFor (a parent only their own child). */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ scoutId: string }> }) {
  const session = await getSession();
  if (!session) return new Response("Not authorized.", { status: 401, headers: { "Cache-Control": "private, no-store" } });
  const { scoutId } = await params;
  const result = await loadTranscriptFor(session, scoutId);
  if ("status" in result) {
    return new Response(result.status === 404 ? "Not found." : "Not authorized.", {
      status: result.status,
      headers: { "Cache-Control": "private, no-store" },
    });
  }
  return parentsPdfResponse(await buildTranscriptPdf(result.transcript), transcriptFilename(result.transcript, "pdf"));
}
