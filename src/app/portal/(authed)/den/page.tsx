import Link from "next/link";
import { redirect } from "next/navigation";
import { requireSession, homeForRole } from "@/lib/authorize";
import { getDenChecklist, loadQuickEntryMeetings } from "@/lib/denData";
import { loadDenCorrectionNotes } from "@/lib/advancementAuditData";
import { denDisplayName } from "@/lib/rankConfig";
import DenAdvancementSection from "@/components/DenAdvancementSection";
import DenCorrectionNotes from "@/components/DenCorrectionNotes";
import DenSwitcher from "@/components/DenSwitcher";
import DenRankSummary from "@/components/DenRankSummary";
import MovedOnScouts from "@/components/MovedOnScouts";

export default async function DenPortalPage({
  searchParams,
}: {
  searchParams: Promise<{ denId?: string }>;
}) {
  const session = await requireSession();
  if (session.role !== "DEN") {
    redirect(homeForRole(session.role));
  }
  if (session.denIds.length === 0) {
    return (
      <div className="info-card">
        Your account isn&apos;t linked to a den yet. Contact an admin to get assigned.
      </div>
    );
  }

  const { denId: requestedDenId } = await searchParams;
  const denId = requestedDenId && session.denIds.includes(requestedDenId) ? requestedDenId : session.denIds[0];

  const data = await getDenChecklist(denId);
  if (!data) {
    return <div className="info-card">Your den could not be found. Contact an admin.</div>;
  }

  const { den, scouts, movedOn } = data;
  const [meetings, correctionNotes] = await Promise.all([
    loadQuickEntryMeetings(scouts.map((s) => s.id)),
    loadDenCorrectionNotes(session, den.id),
  ]);

  return (
    <>
      <div className="page-head" style={{ alignItems: "flex-start" }}>
        <div>
          <div className="eyebrow">My Den</div>
          <h2>{denDisplayName(den.rank, den.scoutingYear, den.label)}</h2>
          <p>
            Tap an adventure to mark it complete, or use <strong>Quick Entry</strong> to log one for several scouts at once.
            Handed out a batch of badges?{" "}
            <Link href={`/portal/awards?denId=${den.id}`}>Pending Awards</Link> marks them all awarded at once.
          </p>
        </div>
        <span className="badge-pill badge-den badge-count" style={{ whiteSpace: "nowrap" }}>
          {scouts.length} scout{scouts.length === 1 ? "" : "s"}
        </span>
      </div>
      <DenSwitcher denIds={session.denIds} currentDenId={denId} basePath="/portal/den" />
      <DenRankSummary scouts={scouts} denId={den.id} />
      <DenCorrectionNotes notes={correctionNotes} denRank={den.rank} />
      <DenAdvancementSection denId={den.id} scouts={scouts} meetings={meetings} />
      <MovedOnScouts scouts={movedOn} />
    </>
  );
}
