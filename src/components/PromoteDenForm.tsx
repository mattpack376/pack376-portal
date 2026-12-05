"use client";

import { useActionState, useRef, useState } from "react";
import Link from "next/link";
import { promoteDenAction, type DenActionState } from "@/lib/actions/dens";
import CredentialReveal from "@/components/CredentialReveal";
import { useKeepFormValues } from "@/lib/useKeepFormValues";

const initialState: DenActionState = {};

export type PromoteScoutOption = { id: string; name: string };

export default function PromoteDenForm({
  denId,
  fromLabel,
  toLabel,
  suggestedYear,
  suggestedUsername,
  scouts,
}: {
  denId: string;
  fromLabel: string;
  toLabel: string;
  suggestedYear: string;
  suggestedUsername: string;
  /** The den's active scouts, all ticked to start with. */
  scouts: PromoteScoutOption[];
}) {
  const [state, formAction, pending] = useActionState(promoteDenAction, initialState);
  // Held in state so a failed submit keeps exactly what was ticked and typed;
  // React would otherwise reset every box to ticked, and a resubmit would then
  // move scouts the leader had deliberately left behind.
  const formRef = useRef<HTMLFormElement>(null);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set(scouts.map((s) => s.id)));
  const [scoutingYear, setScoutingYear] = useState(suggestedYear);
  const [createLogin, setCreateLogin] = useState(true);
  const [username, setUsername] = useState(suggestedUsername);
  useKeepFormValues(formRef, { scoutIds: ticked, scoutingYear, createLogin, username });
  const toggle = (id: string, on: boolean) =>
    setTicked((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  if (state?.invite) {
    return (
      <div className="info-card card-narrow">
        <p>
          {fromLabel} promoted to {toLabel}!
        </p>
        <CredentialReveal invite={state.invite} />
        <Link className="btn btn-primary" href="/portal/admin" style={{ marginTop: 16 }}>
          Back to Dashboard
        </Link>
      </div>
    );
  }

  return (
    <div className="info-card card-narrow">
      <p>
        <strong>{fromLabel}</strong> → <strong>{toLabel}</strong>
      </p>
      <p className="form-note" style={{ marginBottom: 16 }}>
        Moves the scouts you tick into a brand-new {toLabel} den. Nothing is copied or reset: each scout keeps every
        adventure, requirement and rank badge they&apos;ve earned, their parent contacts and parent logins,
        Scouter ID# and registration expiry. The current den keeps its history, so it still lists them for this year.
        Untick anyone leaving the pack or repeating the rank — they stay in this den.
      </p>
      <form ref={formRef} action={formAction}>
        <input type="hidden" name="denId" value={denId} />
        <fieldset className="form-field promote-scouts">
          <legend>Scouts Moving Up ({scouts.length})</legend>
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
        <div className="form-field">
          <label htmlFor="scoutingYear">New Scouting Year</label>
          <input
            id="scoutingYear"
            name="scoutingYear"
            type="text"
            value={scoutingYear}
            onChange={(event) => setScoutingYear(event.target.value)}
            required
          />
        </div>
        <div className="form-field">
          <label className="check-row" style={{ fontWeight: 600 }}>
            <input type="checkbox" name="createLogin" checked={createLogin} onChange={(event) => setCreateLogin(event.target.checked)} />
            Also create the new den&apos;s shared login now
          </label>
        </div>
        <div className="form-field">
          <label htmlFor="username">Username (if creating login)</label>
          <input
            id="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            name="username"
            type="text"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
          />
        </div>
        {state?.error && <p className="form-error">{state.error}</p>}
        <button
          type="submit"
          className="btn btn-red"
          disabled={pending || scouts.length === 0}
          onClick={(event) => {
            const count = ticked.size;
            if (count === 0) return; // the server explains that someone has to be ticked
            const staying = scouts.length - count;
            const message =
              `Promote ${count} scout${count === 1 ? "" : "s"} from ${fromLabel} into a new ${toLabel} den for ${scoutingYear.trim() || "the new year"}?` +
              (staying > 0 ? ` ${staying} unticked scout${staying === 1 ? " stays" : "s stay"} in ${fromLabel}.` : "") +
              (createLogin ? ` A shared login "${username.trim()}" will be created for the new den.` : "");
            if (!window.confirm(message)) event.preventDefault();
          }}
        >
          {pending ? "Promoting…" : `Promote to ${toLabel}`}
        </button>
      </form>
    </div>
  );
}
