import type { ReactNode } from "react";
import type { ChecklistAdventure } from "@/lib/denData";
import { formatAuditTooltip } from "@/lib/auditTooltip";
import { formatDateOnly } from "@/lib/dateOnly";

export default function AdventureCheckbox({
  adventure,
  checked,
  completedDate,
  awardedDate,
  recordNote = null,
  dirty,
  editable,
  disabled,
  onToggle,
  onEditDates,
  children,
}: {
  adventure: ChecklistAdventure;
  checked: boolean;
  /** Draft values — what the row will hold once Apply Changes is pressed. */
  completedDate: string | null;
  awardedDate: string | null;
  /** The leader's note on this record (draft). */
  recordNote?: string | null;
  dirty: boolean;
  editable: boolean;
  disabled: boolean;
  onToggle: () => void;
  onEditDates: () => void;
  /** The requirements expander, under the dates. */
  children?: ReactNode;
}) {
  const saved = adventure.updatedAt
    ? formatAuditTooltip(
        adventure.completed ? "Checked" : "Unchecked",
        adventure.updatedAt,
        adventure.updatedByUsername
      )
    : null;
  // Completion and award are credited separately (a bulk award doesn't change who completed it).
  const tooltip = saved
    ? [
        saved,
        adventure.completedByName ? `Completed by ${adventure.completedByName}` : null,
        adventure.awardedByName ? `Awarded by ${adventure.awardedByName}` : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : null;

  return (
    /*
     * The label wraps only the checkbox and name: the dates button sits
     * outside it so clicking it opens the dialog instead of toggling the box.
     */
    <div
      className={`adventure-check-item audit-hover${checked ? " completed" : ""}${
        dirty ? " pending-change" : ""
      }`}
      data-audit={tooltip ?? undefined}
    >
      <label className="adventure-check-main">
        <input
          type="checkbox"
          checked={checked}
          disabled={!editable || disabled}
          onChange={onToggle}
        />
        <span>
          {adventure.name}
          {adventure.note && <span className="adventure-note">{adventure.note}</span>}
        </span>
      </label>

      {checked && (
        <div className="adventure-dates">
          <span className="adventure-date-line">
            Completed {completedDate ? formatDateOnly(completedDate) : "— date not recorded"}
          </span>
          <span className={`adventure-date-line${awardedDate ? "" : " pending-award"}`}>
            {awardedDate ? `Awarded ${formatDateOnly(awardedDate)}` : "Not yet awarded"}
          </span>
          {recordNote && <span className="adventure-date-line record-note">{recordNote}</span>}
          {editable && (
            /*
             * Always "Edit dates", never "Add award date": both dates are
             * editable here, and an award-only label hid the fact that a
             * completion date typed in wrong could be corrected at all.
             */
            <button type="button" className="btn-link" disabled={disabled} onClick={onEditDates}>
              Edit dates
            </button>
          )}
        </div>
      )}

      {children}
    </div>
  );
}
