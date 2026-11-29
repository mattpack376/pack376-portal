import Link from "next/link";
import { redirect } from "next/navigation";
import { requireSession, homeForRole } from "@/lib/authorize";
import { getDenChecklist } from "@/lib/denData";
import { denDisplayName } from "@/lib/rankConfig";
import ScoutChecklist from "@/components/ScoutChecklist";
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

  return (
    <>
      <div className="page-head" style={{ alignItems: "flex-start" }}>
        <div>
          <div className="eyebrow">My Den</div>
          <h2>{denDisplayName(den.rank, den.scoutingYear, den.label)}</h2>
          <p>
            Tap an adventure to mark it complete. Handed out a batch of badges?{" "}
            <Link href={`/portal/awards?denId=${den.id}`}>Pending Awards</Link> marks them all awarded at once.
          </p>
        </div>
        <span className="badge-pill badge-den badge-count" style={{ whiteSpace: "nowrap" }}>
          {scouts.length} scout{scouts.length === 1 ? "" : "s"}
        </span>
      </div>
      <DenSwitcher denIds={session.denIds} currentDenId={denId} basePath="/portal/den" />
      <DenRankSummary scouts={scouts} denId={den.id} />
      <ScoutChecklist scouts={scouts} editable />
      <MovedOnScouts scouts={movedOn} />
    </>
  );
}
