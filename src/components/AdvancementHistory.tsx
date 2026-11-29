import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { loadScoutTranscript } from "@/lib/transcript";
import { formatDateOnly } from "@/lib/dateOnly";

/**
 * Parent Dashboard: "Past Ranks & Advancement History" — for each linked child
 * who is active or graduated, the ranks before their current one (every rank
 * for a graduate), read-only, with a link to the full record. A child marked
 * inactive (not graduated) stays off the dashboard, like everywhere else on it.
 */
export default async function AdvancementHistory({ scoutIds, links }: { scoutIds: string[]; links: boolean }) {
  const ids = [...new Set(scoutIds)];
  if (ids.length === 0) return null;
  const shown = await prisma.scout.findMany({
    where: { id: { in: ids }, OR: [{ active: true }, { graduatedOn: { not: null } }] },
    select: { id: true, firstName: true },
    orderBy: { firstName: "asc" },
  });
  const transcripts = (await Promise.all(shown.map((s) => loadScoutTranscript(s.id)))).filter((t) => t !== null);
  const rows = transcripts
    .map((t) => {
      const graduated = t.scout.status === "GRADUATED";
      // The current rank is already on the Advancement Progress card above.
      const past = graduated ? t.ranks : t.ranks.filter((r) => r.rank !== t.scout.currentRank);
      return { t, graduated, past };
    })
    .filter((r) => r.graduated || r.past.length > 0);
  if (rows.length === 0) return null;

  return (
    <details className="info-card" style={{ marginTop: 24 }}>
      <summary className="den-toggle">Past Ranks &amp; Advancement History</summary>
      {rows.map(({ t, graduated, past }) => (
        <div key={t.scout.id} style={{ marginTop: 16 }}>
          <h3 style={{ marginBottom: 6 }}>
            {t.scout.firstName} {t.scout.lastName}
            {graduated && (
              <span className="badge-pill badge-den" style={{ marginLeft: 8, fontSize: 12 }}>
                Graduated
              </span>
            )}
          </h3>
          {graduated && (
            <p className="form-note" style={{ marginTop: 0 }}>
              Crossed over{t.scout.graduatedOn ? ` on ${formatDateOnly(t.scout.graduatedOn)}` : ""}
              {t.scout.crossedOverTo ? ` to ${t.scout.crossedOverTo}` : ""}. Congratulations!
            </p>
          )}
          <ul style={{ margin: "0 0 8px", paddingLeft: 18 }}>
            {past.map((r) => (
              <li key={r.rank}>
                <strong>{r.rankLabel}</strong>
                {r.dens.length > 0 && ` · ${r.dens.join(", ")}`}
                {" · "}
                {r.award
                  ? `badge awarded ${formatDateOnly(r.award.awardedDate)}${r.award.priorOrTransfer ? " (prior/transfer)" : ""}`
                  : r.earned
                    ? "earned, not yet awarded"
                    : "not completed"}
                {r.adventures.length > 0 &&
                  ` · ${r.adventures.length} adventure${r.adventures.length === 1 ? "" : "s"} completed`}
              </li>
            ))}
          </ul>
          {links && <Link href={`/portal/scouts/${t.scout.id}/transcript`}>Full advancement record →</Link>}
        </div>
      ))}
    </details>
  );
}
