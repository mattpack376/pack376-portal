import ScoutChecklist from "@/components/ScoutChecklist";
import type { ChecklistScout } from "@/lib/denData";

/**
 * A den's past members — promoted, moved or graduated — with their record for
 * this den's rank. Folded away below the current roster, so a past season's
 * den page still shows who was in it and what they earned. Cards stay
 * editable for scouts still active in the pack (a late adventure can be
 * logged); a graduate's card is read-only.
 */
export default function MovedOnScouts({ scouts }: { scouts: ChecklistScout[] }) {
  if (scouts.length === 0) return null;
  return (
    <details className="info-card" style={{ marginTop: 24 }}>
      <summary className="roster-summary">
        <h3>Moved Up &amp; Graduated</h3>
        <span className="badge-pill badge-den badge-count" style={{ whiteSpace: "nowrap" }}>
          {scouts.length} scout{scouts.length === 1 ? "" : "s"}
        </span>
      </summary>
      <p className="form-note" style={{ margin: "8px 0 16px" }}>
        Past members&apos; advancement for this rank.
      </p>
      <ScoutChecklist scouts={scouts} editable collapsible />
    </details>
  );
}
