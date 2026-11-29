import FileExportButton from "@/components/FileExportButton";
import ConfirmSubmitButton from "@/components/ConfirmSubmitButton";
import PriorRankForm from "@/components/PriorRankForm";
import SpecialAwardsEditor from "@/components/SpecialAwardsEditor";
import { removePriorRankAction } from "@/lib/actions/advancement";
import { undoGraduationAction } from "@/lib/actions/scouts";
import { formatDateOnly, todayDateOnlyString } from "@/lib/dateOnly";
import type { ScoutTranscript } from "@/lib/transcript";

const STATUS_PILL = {
  ACTIVE: { label: "Active", cls: "badge-paid" },
  INACTIVE: { label: "Inactive", cls: "badge-partial" },
  GRADUATED: { label: "Graduated", cls: "badge-den" },
} as const;

/**
 * A scout's whole Pack 376 advancement record, Lion to Arrow of Light: each
 * rank's den(s) and badge, and every completed adventure with its dates, who
 * completed and awarded it, and its requirement dates. Read-only; `admin`
 * adds logging a prior/transfer rank and undoing a graduation.
 */
export default function ScoutTranscriptView({
  transcript,
  admin = false,
  canEditSpecialAwards = false,
}: {
  transcript: ScoutTranscript;
  admin?: boolean;
  /** May add/change special awards (the scout's den's advancement editors). */
  canEditSpecialAwards?: boolean;
}) {
  const { scout, ranks } = transcript;
  const pill = STATUS_PILL[scout.status];
  const base = `/portal/scouts/${scout.id}/transcript`;
  const today = todayDateOnlyString();
  const date = (iso: string | null) => (iso ? formatDateOnly(iso) : "—");

  return (
    <>
      <div className="info-card" style={{ marginBottom: 24 }}>
        <p style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginTop: 0 }}>
          <span className={`badge-pill ${pill.cls}`}>{pill.label}</span>
          <span>{scout.status === "GRADUATED" ? `Last den: ${scout.currentDen}` : scout.currentDen}</span>
        </p>
        <p className="form-note" style={{ marginTop: 0 }}>
          BSA Member ID (Scouter ID#): {scout.scouterId ?? "not on file"}
          {scout.status === "GRADUATED" &&
            ` · Graduated ${date(scout.graduatedOn)}${scout.crossedOverTo ? `, crossed over to ${scout.crossedOverTo}` : ""}`}
        </p>
        <p className="no-print" style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 0 }}>
          <FileExportButton className="btn btn-quiet btn-small" href={`${base}/pdf`} label="Export Transcript PDF" />
          <FileExportButton className="btn btn-quiet btn-small" href={`${base}/csv`} label="Export Transcript CSV" />
        </p>
        {admin && scout.status === "GRADUATED" && (
          <form action={undoGraduationAction} className="no-print" style={{ marginTop: 12 }}>
            <input type="hidden" name="scoutId" value={scout.id} />
            <ConfirmSubmitButton
              className="btn btn-quiet btn-small"
              pendingLabel="Saving…"
              message={`Undo ${scout.firstName}'s graduation? They go back on their den's active roster, attendance and Email Everyone.`}
            >
              Undo Graduation
            </ConfirmSubmitButton>
          </form>
        )}
      </div>

      {admin && <PriorRankForm scoutId={scout.id} currentRank={scout.currentRank} ranksOnRecord={ranks.filter((r) => r.award).map((r) => r.rank)} today={today} />}

      <SpecialAwardsEditor
        scoutId={scout.id}
        scoutFirstName={scout.firstName}
        awards={transcript.specialAwards}
        canEdit={canEditSpecialAwards && scout.status === "ACTIVE"}
        today={today}
      />

      {ranks.length === 0 && <div className="info-card">No advancement on record yet.</div>}
      {ranks.map((r) => (
        <details key={r.rank} className="info-card transcript-rank" open>
          <summary>
            <h3>{r.rankLabel}</h3>
            <span className="transcript-rank-meta">{r.dens.join(", ") || "Not in a Pack 376 den"}</span>
            <span className="transcript-rank-meta">
              {r.award
                ? `Badge awarded ${date(r.award.awardedDate)}${r.award.priorOrTransfer ? " · prior/transfer rank" : ""}`
                : r.earned
                  ? `Earned ${date(r.earnedDate)} · not yet awarded`
                  : "In progress"}
            </span>
          </summary>
          {r.award?.note && <p className="form-note">{r.award.note}</p>}
          {r.award?.scoutbookRecordedAt && <p className="form-note">Badge entered in Scoutbook Plus {date(r.award.scoutbookRecordedAt)}</p>}
          {admin && r.award?.priorOrTransfer && (
            <form action={removePriorRankAction} className="no-print" style={{ marginBottom: 12 }}>
              <input type="hidden" name="awardId" value={r.award.id} />
              <ConfirmSubmitButton
                className="btn btn-danger btn-small"
                pendingLabel="Removing…"
                message={`Remove the prior/transfer ${r.rankLabel} rank from ${scout.firstName}'s record?`}
              >
                Remove Prior Rank
              </ConfirmSubmitButton>
            </form>
          )}
          {r.adventures.length === 0 ? (
            <p className="form-note">No completed adventures recorded.</p>
          ) : (
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Adventure</th>
                    <th>Completed</th>
                    <th>Awarded</th>
                    <th>Completed by</th>
                    <th>Awarded by</th>
                  </tr>
                </thead>
                <tbody>
                  {r.adventures.map((a) => (
                    <tr key={a.name}>
                      <td>
                        <strong>{a.name}</strong>
                        <span className="form-note" style={{ display: "block", marginTop: 0 }}>
                          {a.type === "REQUIRED" ? "Required" : "Elective"}
                          {a.scoutbookRecordedAt && ` · In Scoutbook Plus ${date(a.scoutbookRecordedAt)}`}
                        </span>
                        {a.note && <span className="record-note">{a.note}</span>}
                        {a.requirements.length > 0 && (
                          <details>
                            <summary className="form-note" style={{ cursor: "pointer" }}>
                              Requirements ({a.requirements.length})
                            </summary>
                            <ul className="transcript-reqs">
                              {a.requirements.map((q) => (
                                <li key={q.code}>
                                  {q.code}. {q.text} — {date(q.completedDate)}
                                </li>
                              ))}
                            </ul>
                          </details>
                        )}
                      </td>
                      <td data-label="Completed">{date(a.completedDate)}</td>
                      <td data-label="Awarded">{date(a.awardedDate)}</td>
                      <td data-label="Completed by">{a.completedBy ?? "—"}</td>
                      <td data-label="Awarded by">{a.awardedBy ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </details>
      ))}
    </>
  );
}
