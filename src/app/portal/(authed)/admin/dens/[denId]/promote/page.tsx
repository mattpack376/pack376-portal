import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requireAdminSession } from "@/lib/authorize";
import { denDisplayName, nextRank, RANK_INFO } from "@/lib/rankConfig";
import PromoteDenForm from "@/components/PromoteDenForm";
import GraduateDenForm from "@/components/GraduateDenForm";
import { todayDateOnlyString } from "@/lib/dateOnly";

function suggestNextYear(scoutingYear: string) {
  const match = scoutingYear.match(/(\d{4})\D+(\d{4})/);
  if (!match) return scoutingYear;
  const start = parseInt(match[1], 10) + 1;
  const end = parseInt(match[2], 10) + 1;
  return `${start}-${end}`;
}

export default async function PromoteDenPage({
  params,
}: {
  params: Promise<{ denId: string }>;
}) {
  // Checked here as well as in the layout: a layout isn't re-run on every
  // navigation and doesn't stop this page rendering, so the page guards its own data.
  await requireAdminSession();
  const { denId } = await params;
  const den = await prisma.den.findUnique({ where: { id: denId } });
  if (!den) notFound();

  // The den's current active members: who can move up (or, from Arrow of Light, graduate).
  const members = await prisma.scout.findMany({
    where: { denId, active: true },
    select: { id: true, firstName: true, lastName: true },
  });
  const scouts = members
    .map((s) => ({ id: s.id, name: `${s.firstName} ${s.lastName}` }))
    .sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
  const denName = denDisplayName(den.rank, den.scoutingYear, den.label);

  const next = nextRank(den.rank);
  if (!next) {
    return (
      <>
        <div className="section-head">
          <div className="eyebrow">Graduate / Cross Over</div>
          <h2>Graduate {denName}</h2>
          <p>
            Arrow of Light is the last Cub Scout rank. Tick the scouts crossing over, enter the date and (if you like) their
            troop. They leave every active roster, attendance list and Email Everyone; their whole record — every rank,
            adventure, requirement, attendance mark and dues payment — stays, read-only, on their transcript.
          </p>
        </div>
        <div className="info-card" style={{ maxWidth: 520 }}>
          <GraduateDenForm denId={den.id} denName={denName} scouts={scouts} today={todayDateOnlyString()} />
        </div>
      </>
    );
  }

  const suggestedYear = suggestNextYear(den.scoutingYear);
  const suggestedUsername = `${next.toLowerCase()}${suggestedYear.slice(0, 4)}`;

  return (
    <>
      <div className="section-head">
        <div className="eyebrow">Promote Den</div>
        <h2>Move This Den Up a Rank</h2>
      </div>
      <PromoteDenForm
        denId={den.id}
        scouts={scouts}
        fromLabel={denName}
        toLabel={`${RANK_INFO[next].label} — ${suggestedYear}`}
        suggestedYear={suggestedYear}
        suggestedUsername={suggestedUsername}
      />
    </>
  );
}
