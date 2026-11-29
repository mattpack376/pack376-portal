import { notFound, redirect } from "next/navigation";
import { requireTranscriptSession, homeForRole } from "@/lib/authorize";
import { loadTranscriptFor } from "@/lib/transcript";
import ScoutTranscriptView from "@/components/ScoutTranscriptView";
import { canEditDen } from "@/lib/advancementWrite";

/**
 * One scout's permanent advancement record. Who may open it: see
 * loadTranscriptFor — the pack-wide advancement roles, a Den Leader for their
 * dens' scouts, a parent only for their own child. Admins also get the prior
 * rank and graduation controls (the admin scout page shows the same).
 */
export default async function ScoutTranscriptPage({ params }: { params: Promise<{ scoutId: string }> }) {
  const session = await requireTranscriptSession();
  const { scoutId } = await params;
  const result = await loadTranscriptFor(session, scoutId);
  if ("status" in result) {
    if (result.status === 404) notFound();
    redirect(homeForRole(session.role));
  }
  const { transcript } = result;
  return (
    <>
      <div className="section-head">
        <div className="eyebrow">Advancement Record</div>
        <h2>
          {transcript.scout.firstName} {transcript.scout.lastName}
        </h2>
        <p>Every rank, adventure and requirement on file with Pack 376, Lion through Arrow of Light.</p>
      </div>
      <ScoutTranscriptView
        transcript={transcript}
        admin={session.role === "ADMIN"}
        canEditSpecialAwards={canEditDen(session, transcript.scout.currentDenId)}
      />
    </>
  );
}
