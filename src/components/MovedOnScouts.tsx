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
        Scouts who were in this den and have since moved on. Their advancement for this rank stays here, on the same record
        that follows them from Lion to Arrow of Light.
      </p>
      <ScoutChecklist scouts={scouts} editable collapsible />
    </details>
  );
}
