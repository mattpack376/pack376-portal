"use client";

import { useActionState, useRef, useState } from "react";
import { graduateDenAction, type GraduateDenState } from "@/lib/actions/dens";
import { useKeepFormValues } from "@/lib/useKeepFormValues";

const initialState: GraduateDenState = {};

/**
 * Graduate / Cross Over for an Arrow of Light den: tick the scouts leaving,
 * the crossover date and (optionally) their troop. They become read-only
 * graduates — off every active list, with their whole record kept.
 */
export default function GraduateDenForm({
  denId,
  denName,
  scouts,
  today,
}: {
  denId: string;
  denName: string;
  scouts: { id: string; name: string }[];
  /** YYYY-MM-DD in America/New_York, the latest crossover date allowed. */
  today: string;
}) {
  const [state, formAction, pending] = useActionState(graduateDenAction, initialState);
  // Held in state so a failed submit keeps exactly what was ticked and typed
  // (React would otherwise reset the form to "everyone ticked, today").
  const formRef = useRef<HTMLFormElement>(null);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set(scouts.map((s) => s.id)));
  const [graduatedOn, setGraduatedOn] = useState(today);
  const [crossedOverTo, setCrossedOverTo] = useState("");
  useKeepFormValues(formRef, { scoutIds: ticked, graduatedOn, crossedOverTo });
  const toggle = (id: string, on: boolean) =>
    setTicked((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  if (state?.graduated !== undefined) {
    return (
      <p style={{ color: "var(--teal)", fontWeight: 700, marginBottom: 0 }}>
        Done — {state.graduated} scout{state.graduated === 1 ? "" : "s"} graduated from {denName}. Their full record is
        kept on their transcript.
      </p>
    );
  }

  return (
    <form ref={formRef} action={formAction}>
      <input type="hidden" name="denId" value={denId} />
      <fieldset className="form-field promote-scouts">
        <legend>Scouts Graduating ({scouts.length})</legend>
        {scouts.length === 0 && <p className="form-note">This den has no active scouts.</p>}
        {scouts.map((scout) => (
          <label key={scout.id} className="check-row">
            <input
              type="checkbox"
              name="scoutIds"
              value={scout.id}
              checked={ticked.has(scout.id)}
              onChange={(event) => toggle(scout.id, event.target.checked)}
            />
            {scout.name}
          </label>
        ))}
      </fieldset>
      <div className="form-row">
        <div className="form-field">
          <label htmlFor="graduatedOn">Crossover Date</label>
          <input
            id="graduatedOn"
            name="graduatedOn"
            type="date"
            max={today}
            value={graduatedOn}
            onChange={(event) => setGraduatedOn(event.target.value)}
            required
          />
        </div>
        <div className="form-field">
          <label htmlFor="crossedOverTo">Troop (optional)</label>
          <input
            id="crossedOverTo"
            name="crossedOverTo"
            type="text"
            maxLength={80}
            placeholder="Troop 376"
            value={crossedOverTo}
            onChange={(event) => setCrossedOverTo(event.target.value)}
          />
        </div>
      </div>
      {state?.error && <p className="form-error">{state.error}</p>}
      <button
        type="submit"
        className="btn btn-red"
        disabled={pending || scouts.length === 0}
        onClick={(event) => {
          const count = ticked.size;
          if (count > 0 && !window.confirm(`Graduate ${count} scout${count === 1 ? "" : "s"}? They'll leave every active roster, attendance list and Email Everyone. Their record stays, read-only.`)) {
            event.preventDefault();
          }
        }}
      >
        {pending ? "Graduating…" : "Graduate / Cross Over"}
      </button>
    </form>
  );
}
