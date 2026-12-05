import { DISCREPANCY_LABELS } from "@/lib/advancementAuditRules";
import type { DenCorrectionNote } from "@/lib/advancementAuditData";
import type { Rank } from "@/generated/prisma/enums";
import { RANK_INFO } from "@/lib/rankConfig";

const when = (date: Date) =>
  date.toLocaleDateString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", year: "numeric" });

/**
 * The den page's "Sent back for correction" box: each record an Admin flagged
 * on the audit page, with their note. Nothing renders when there are none.
 * A note clears itself once the record is saved again.
 */
export default function DenCorrectionNotes({ notes, denRank }: { notes: DenCorrectionNote[]; denRank: Rank }) {
  if (notes.length === 0) return null;
  return (
    <section className="info-card den-corrections" aria-labelledby="den-corrections-title">
      <h3 id="den-corrections-title">
        ⚠️ Sent back for correction ({notes.length})
      </h3>
      <p className="form-note">
        An Admin checked these and asked for a fix. Correct the dates below — the note clears itself once the record is
        saved.
      </p>
      <ul className="den-corrections-list">
        {notes.map((n) => (
          <li key={n.recordId}>
            <strong>{n.scoutName}</strong> — {n.itemName}
            {/* An earlier rank's item (still waiting after a promotion) says which rank it was. */}
            {n.rank === denRank || n.itemName.startsWith(RANK_INFO[n.rank].label) ? "" : ` (${RANK_INFO[n.rank].label})`}
            {n.discrepancies.length > 0 && (
              <span className="den-corrections-issue"> · {n.discrepancies.map((d) => DISCREPANCY_LABELS[d]).join(", ")}</span>
            )}
            <span className="den-corrections-note">
              “{n.note}” — {n.by ?? "deleted account"}, {when(n.at)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
