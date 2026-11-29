import Link from "next/link";
import { LEADER_CONTACT_ROLES, canViewParentContacts, canViewScoutTranscript, requireRosterSession } from "@/lib/authorize";
import { prisma } from "@/lib/prisma";
import { RANK_ORDER, denDisplayName } from "@/lib/rankConfig";
import type { Rank } from "@/generated/prisma/enums";
import { loadRankStatuses, type ScoutRankStatus } from "@/lib/rankStatus";
import { formatDateOnly } from "@/lib/dateOnly";

export default async function RosterPage() {
  const session = await requireRosterSession();
  const canSeeParentContacts = canViewParentContacts(session);
  const canSeePhotoConsent =
    canSeeParentContacts || session.role === "COMMITTEE" || session.role === "PHOTOGRAPHER";

  const dens = await prisma.den.findMany({
    include: {
      scouts: { where: { active: true }, orderBy: [{ lastName: "asc" }, { firstName: "asc" }] },
      // An inactive leader's assignments are kept, just not listed.
      denAssignments: { where: { user: { active: true } }, include: { user: { select: { displayName: true } } } },
    },
  });
  dens.sort((a, b) => {
    if (a.scoutingYear !== b.scoutingYear) return b.scoutingYear.localeCompare(a.scoutingYear);
    return RANK_ORDER.indexOf(a.rank as Rank) - RANK_ORDER.indexOf(b.rank as Rank);
  });

  const years = Array.from(new Set(dens.map((d) => d.scoutingYear)));
  // Each scout's rank badge (read-only): awarded with its date or earned (nothing while in progress) — plus earlier seasons' ranks.
  const rankStatuses = await loadRankStatuses(dens.flatMap((d) => d.scouts.map((s) => s.id)));

  return (
    <>
      <div className="section-head">
        <div className="eyebrow">Roster</div>
        <h2>Pack Roster</h2>
        <p style={{ fontSize: 17 }}>
          Every den, its leader(s), and its scouts — a clean master list, no advancement or attendance detail.
        </p>
        {LEADER_CONTACT_ROLES.includes(session.role) && (
          <p style={{ fontSize: 17 }}>
            <Link href="/portal/roster/leaders" className="roster-link" style={{ fontWeight: 700, color: "var(--carnival-red)" }}>
              → Committee &amp; Leaders
            </Link>
          </p>
        )}
        {canSeeParentContacts && (
          <p style={{ fontSize: 17 }}>
            <Link href="/portal/roster/parents" className="roster-link" style={{ fontWeight: 700, color: "var(--carnival-red)" }}>
              → Cub&apos;s Parents&apos; Contact Information
            </Link>
          </p>
        )}
        {canSeePhotoConsent && (
          <p style={{ fontSize: 17 }}>
            <Link href="/portal/roster/photo-consent" className="roster-link" style={{ fontWeight: 700, color: "var(--carnival-red)" }}>
              → Photo Consent
            </Link>
          </p>
        )}
        {session.role === "ADMIN" && (
          <p style={{ fontSize: 17 }}>
            <Link href="/portal/roster/family-view" className="roster-link" style={{ fontWeight: 700, color: "var(--carnival-red)" }}>
              → Family View (What Parents See)
            </Link>
          </p>
        )}
      </div>

      {dens.length === 0 && <div className="info-card" style={{ fontSize: 16 }}>No dens yet.</div>}

      {years.map((year) => {
        const yearDens = dens.filter((d) => d.scoutingYear === year);
        const yearScoutCount = yearDens.reduce((sum, d) => sum + d.scouts.length, 0);
        return (
        <div key={year} style={{ marginBottom: 32 }}>
          <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginBottom: 14 }}>
            <h3 style={{ fontSize: 19, margin: 0 }}>{year}</h3>
            <span className="badge-pill badge-den badge-count" style={{ whiteSpace: "nowrap" }}>
              {yearScoutCount} scout{yearScoutCount === 1 ? "" : "s"} total
            </span>
          </div>
          <div className="den-card-grid">
            {yearDens
              .map((den) => (
                <div className="info-card" key={den.id}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
                    <h3 style={{ fontSize: 18 }}>{denDisplayName(den.rank, den.scoutingYear, den.label)}</h3>
                    <span className="badge-pill badge-den badge-count" style={{ whiteSpace: "nowrap" }}>
                      {den.scouts.length} scout{den.scouts.length === 1 ? "" : "s"}
                    </span>
                  </div>
                  <p style={{ fontSize: 15, color: "var(--ink-soft)", marginBottom: 12 }}>
                    Den Leader(s):{" "}
                    {den.denAssignments.length > 0 ? (
                      <strong>{den.denAssignments.map((a) => a.user.displayName).join(", ")}</strong>
                    ) : (
                      "No leader assigned yet"
                    )}
                  </p>
                  {den.scouts.length === 0 ? (
                    <p style={{ marginBottom: 0, fontSize: 16 }}>No scouts yet.</p>
                  ) : (
                    <ul style={{ margin: 0, paddingLeft: 18 }}>
                      {den.scouts.map((scout) => (
                        <li key={scout.id} className="roster-scout">
                          <span>
                            {/* The name opens their advancement record for the roles that may see it (a Den Leader: their dens). */}
                            {canViewScoutTranscript(session, { id: scout.id, denIds: [den.id] }) ? (
                              <Link href={`/portal/scouts/${scout.id}/transcript`}>
                                {scout.firstName} {scout.lastName}
                              </Link>
                            ) : (
                              `${scout.firstName} ${scout.lastName}`
                            )}
                          </span>
                          <RankChips status={rankStatuses.get(scout.id)} />
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
          </div>
        </div>
        );
      })}
    </>
  );
}

function RankChips({ status }: { status: ScoutRankStatus | undefined }) {
  if (!status) return null;
  // A rank still in progress shows nothing on the roster.
  if (!status.award && !status.progress.earned && status.previous.length === 0) return null;
  return (
    <span className="roster-rank-chips">
      {status.previous.map((p) => (
        <span key={`${p.rank}-${p.awardedDate}`} className="rank-badge-chip is-awarded" title={`${p.rankLabel} awarded ${formatDateOnly(p.awardedDate)}`}>
          {p.rankLabel} ✓ {formatDateOnly(p.awardedDate)}
        </span>
      ))}
      {status.award ? (
        <span className="rank-badge-chip is-awarded" title={`${status.rankLabel} rank badge awarded`}>
          {status.rankLabel} ✓ {formatDateOnly(status.award.awardedDate)}
        </span>
      ) : status.progress.earned ? (
        <span className="rank-badge-chip" title={`${status.rankLabel} rank badge earned, not yet awarded`}>
          {status.rankLabel} earned
        </span>
      ) : null}
    </span>
  );
}
