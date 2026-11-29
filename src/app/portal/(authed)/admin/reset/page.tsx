import { requireMasterAdminSession } from "@/lib/authorize";
import { prisma } from "@/lib/prisma";
import ResetPackDataForm, { type SeasonPlan } from "@/components/ResetPackDataForm";
import { freshYearPlan } from "@/lib/freshYear";
import { paymentSummariesByScout } from "@/lib/scoutDeletion";
import { paymentDeletionWarning } from "@/lib/paymentRecords";
import { formatCents } from "@/lib/duesData";

export default async function AdminResetPage() {
  await requireMasterAdminSession();

  const dens = await prisma.den.findMany({ select: { scoutingYear: true }, distinct: ["scoutingYear"] });
  const scoutingYears = dens.map((d) => d.scoutingYear).sort().reverse();

  // Per season: who would be removed and kept (freshYearPlan), and the dues
  // and event payments of the scouts that would go — the reset keeps those in
  // Payment Records, but the admin should see how much money is attached
  // before typing the phrase.
  const planByYear: Record<string, SeasonPlan> = {};
  const paymentsByYear: Record<string, { count: number; totalCents: number; total: string; warning: string }> = {};
  for (const year of scoutingYears) {
    const plan = await freshYearPlan(prisma, year);
    planByYear[year] = {
      removable: plan.removableIds.length,
      keptForAdvancement: plan.keptForAdvancement,
      keptForOtherYears: plan.keptForOtherYears,
    };
    const byScout = await paymentSummariesByScout(plan.removableIds);
    let count = 0;
    let totalCents = 0;
    for (const summary of byScout.values()) {
      count += summary.count;
      totalCents += summary.totalCents;
    }
    paymentsByYear[year] = {
      count,
      totalCents,
      total: formatCents(totalCents),
      warning: paymentDeletionWarning({ count, totalCents }).trim(),
    };
  }

  return (
    <>
      <div className="section-head">
        <div className="eyebrow">Danger Zone</div>
        <h2>Start a Fresh Year</h2>
        <p>
          Clears one scouting year&apos;s empty sign-ups: scouts who were only in a den that year and have no
          adventures, requirements or rank badges on record. Each scout keeps one record from Lion through Arrow of
          Light, so anyone with advancement is always kept — moving scouts up is done with Promote Den, and leaving
          the pack with Graduate / Cross Over or Mark Inactive. Dens, the meeting calendar, the leader &amp; committee
          list, the adventure list, dues settings and every login stay exactly as they are. Any payments the removed
          scouts had are kept under Admin → Payment Records.
        </p>
      </div>

      <div className="info-card" style={{ maxWidth: 480, borderTop: "6px solid var(--carnival-red)" }}>
        {scoutingYears.length > 0 && (
          <ul style={{ margin: "0 0 16px", paddingLeft: 20 }}>
            {scoutingYears.map((year) => (
              <li key={year}>
                <strong>{year}</strong>: {planByYear[year].removable} empty sign-up
                {planByYear[year].removable === 1 ? "" : "s"}, {planByYear[year].keptForAdvancement} kept with advancement
                {paymentsByYear[year].count > 0 &&
                  `, ${paymentsByYear[year].count} payment${paymentsByYear[year].count === 1 ? "" : "s"} (${paymentsByYear[year].total})`}
              </li>
            ))}
          </ul>
        )}
        <ResetPackDataForm scoutingYears={scoutingYears} paymentsByYear={paymentsByYear} planByYear={planByYear} />
      </div>
    </>
  );
}
