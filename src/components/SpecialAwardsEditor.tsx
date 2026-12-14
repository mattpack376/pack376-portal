"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { keepEntriesOnError, useRestoreOnRefusal, type WithEntries } from "@/lib/useRestoreOnRefusal";
import SubmitButton from "@/components/SubmitButton";
import ConfirmSubmitButton from "@/components/ConfirmSubmitButton";
import {
  addSpecialAwardAction,
  removeSpecialAwardAction,
  updateSpecialAwardAction,
  type SpecialAwardFormState,
} from "@/lib/actions/specialAwards";
import {
  MAX_SPECIAL_AWARD_NAME,
  MAX_SPECIAL_AWARD_NOTE,
  SPECIAL_AWARD_CATEGORIES,
  SPECIAL_AWARD_CATEGORY_LABELS,
  type SpecialAwardView,
} from "@/lib/specialAwardRules";
import { formatDateOnly } from "@/lib/dateOnly";

const initial: WithEntries<SpecialAwardFormState> = {};
// A refusal ("the award date can't be before…") keeps what was entered: see useRestoreOnRefusal.
const addAction = keepEntriesOnError(addSpecialAwardAction);
const updateAction = keepEntriesOnError(updateSpecialAwardAction);

/** The add/edit fields; uncontrolled. React's post-submit reset is undone on a refusal (useRestoreOnRefusal). */
function Fields({ idPrefix, award, today }: { idPrefix: string; award?: SpecialAwardView; today: string }) {
  return (
    <>
      <div className="form-row">
        <div className="form-field">
          <label htmlFor={`${idPrefix}-name`}>Award name</label>
          <input
            id={`${idPrefix}-name`}
            name="name"
            type="text"
            required
            maxLength={MAX_SPECIAL_AWARD_NAME}
            placeholder="e.g. Light of Christ"
            defaultValue={award?.name ?? ""}
          />
        </div>
        <div className="form-field">
          <label htmlFor={`${idPrefix}-category`}>Kind</label>
          <select id={`${idPrefix}-category`} name="category" required defaultValue={award?.category ?? ""}>
            {/* Not disabled: after React's post-submit reset, iOS Safari would show the first kind as chosen. */}
            <option value="">
              Choose…
            </option>
            {SPECIAL_AWARD_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {SPECIAL_AWARD_CATEGORY_LABELS[c]}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="form-row">
        <div className="form-field">
          <label htmlFor={`${idPrefix}-earned`}>Date earned</label>
          <input id={`${idPrefix}-earned`} name="earnedDate" type="date" required max={today} defaultValue={award?.earnedDate ?? ""} />
        </div>
        <div className="form-field">
          <label htmlFor={`${idPrefix}-awarded`}>Date awarded (optional)</label>
          <input id={`${idPrefix}-awarded`} name="awardedDate" type="date" max={today} defaultValue={award?.awardedDate ?? ""} />
        </div>
      </div>
      <div className="form-field">
        <label htmlFor={`${idPrefix}-note`}>Note (optional)</label>
        <input id={`${idPrefix}-note`} name="note" type="text" maxLength={MAX_SPECIAL_AWARD_NOTE} defaultValue={award?.note ?? ""} />
      </div>
    </>
  );
}

function Result({ state }: { state: SpecialAwardFormState }) {
  if (state.error) {
    return (
      <p className="form-error" role="alert">
        {state.error}
      </p>
    );
  }
  return null;
}

function AddForm({ scoutId, today }: { scoutId: string; today: string }) {
  // React resets this (uncontrolled) form after each submit, so a successful add leaves it blank for the next one;
  // a refused one gets its entries back.
  const [state, action] = useActionState(addAction, initial);
  const formRef = useRef<HTMLFormElement>(null);
  useRestoreOnRefusal(formRef, state);
  return (
    <details className="special-award-add no-print">
      <summary className="den-toggle">Add a Special Award</summary>
      <p className="form-note" style={{ margin: "8px 0 12px" }}>
        Religious emblems, the Recruiter strip, pack awards and other recognition. They show here, on the Parent Dashboard, and
        in Pending Awards until an award date is entered.
      </p>
      <form ref={formRef} action={action}>
        <input type="hidden" name="scoutId" value={scoutId} />
        <Fields idPrefix="sa-new" today={today} />
        <Result state={state} />
        <SubmitButton className="btn btn-primary btn-small" pendingLabel="Adding…">
          Add Award
        </SubmitButton>
      </form>
    </details>
  );
}

function EditForm({ award, today, onDone }: { award: SpecialAwardView; today: string; onDone: () => void }) {
  const [state, action] = useActionState(updateAction, initial);
  const formRef = useRef<HTMLFormElement>(null);
  useRestoreOnRefusal(formRef, state);
  useEffect(() => {
    if (state.saved) onDone();
  }, [state, onDone]);
  return (
    <form ref={formRef} action={action} className="special-award-edit">
      <input type="hidden" name="awardId" value={award.id} />
      <Fields idPrefix={`sa-${award.id}`} award={award} today={today} />
      <Result state={state} />
      <div className="sa-actions">
        <SubmitButton className="btn btn-primary btn-small" pendingLabel="Saving…">
          Save
        </SubmitButton>
        <button type="button" className="btn btn-quiet btn-small" onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/**
 * Special awards on a scout's transcript. Everyone who can open the
 * transcript sees the list; `canEdit` (the scout's den's advancement editors,
 * scout active and not graduated) adds the add/edit/remove controls.
 */
export default function SpecialAwardsEditor({
  scoutId,
  scoutFirstName,
  awards,
  canEdit,
  today,
}: {
  scoutId: string;
  scoutFirstName: string;
  awards: (SpecialAwardView & { scoutbookRecordedAt: string | null })[];
  canEdit: boolean;
  today: string;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  if (awards.length === 0 && !canEdit) return null;
  const date = (iso: string | null) => (iso ? formatDateOnly(iso) : "—");

  return (
    <section className="info-card special-awards" style={{ marginBottom: 24 }}>
      <h3 style={{ marginTop: 0 }}>Special Awards</h3>
      {awards.length === 0 ? (
        <p className="form-note">None on record.</p>
      ) : (
        <ul className="special-awards-list">
          {awards.map((a) => (
            <li key={a.id}>
              {editing === a.id ? (
                <EditForm award={a} today={today} onDone={() => setEditing(null)} />
              ) : (
                <>
                  <div className="special-award-head">
                    <strong>{a.name}</strong>
                    <span className="aa-tag">{a.categoryLabel}</span>
                  </div>
                  <div className="form-note" style={{ marginTop: 2 }}>
                    Earned {date(a.earnedDate)} · {a.awardedDate ? `Awarded ${date(a.awardedDate)}` : "Not yet awarded"}
                    {a.scoutbookRecordedAt && ` · In Scoutbook Plus ${date(a.scoutbookRecordedAt)}`}
                  </div>
                  {a.note && <div className="record-note">{a.note}</div>}
                  {canEdit && (
                    <div className="sa-actions no-print">
                      <button type="button" className="btn btn-quiet btn-small" onClick={() => setEditing(a.id)}>
                        Edit
                      </button>
                      <form action={removeSpecialAwardAction}>
                        <input type="hidden" name="awardId" value={a.id} />
                        <ConfirmSubmitButton
                          className="btn btn-danger btn-small"
                          pendingLabel="Removing…"
                          message={`Remove “${a.name}” from ${scoutFirstName}'s record? Use this only for an award entered by mistake.`}
                        >
                          Remove
                        </ConfirmSubmitButton>
                      </form>
                    </div>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && <AddForm scoutId={scoutId} today={today} />}
    </section>
  );
}
