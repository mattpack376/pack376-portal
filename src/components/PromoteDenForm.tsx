"use client";

import { useActionState } from "react";
import Link from "next/link";
import { promoteDenAction, type DenActionState } from "@/lib/actions/dens";
import CredentialReveal from "@/components/CredentialReveal";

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

  if (state?.invite) {
    return (
      <div className="info-card" style={{ maxWidth: 520 }}>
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
    <div className="info-card" style={{ maxWidth: 520 }}>
      <p>
        <strong>{fromLabel}</strong> → <strong>{toLabel}</strong>
      </p>
      <p className="form-note" style={{ marginBottom: 16 }}>
        Moves the scouts you tick into a brand-new {toLabel} den. Nothing is copied or reset: each scout keeps every
        adventure, requirement and rank badge they&apos;ve earned, their parent contacts and Parent Portal logins,
        Scouter ID# and registration expiry. The current den keeps its history, so it still lists them for this year.
        Untick anyone leaving the pack or repeating the rank — they stay in this den.
      </p>
      <form action={formAction}>
        <input type="hidden" name="denId" value={denId} />
        <fieldset className="form-field promote-scouts">
          <legend>Scouts Moving Up ({scouts.length})</legend>
          {scouts.length === 0 && <p className="form-note">This den has no active scouts.</p>}
          {scouts.map((scout) => (
            <label key={scout.id} className="check-row">
              <input type="checkbox" name="scoutIds" value={scout.id} defaultChecked />
              {scout.name}
            </label>
          ))}
        </fieldset>
        <div className="form-field">
          <label htmlFor="scoutingYear">New Scouting Year</label>
          <input id="scoutingYear" name="scoutingYear" type="text" defaultValue={suggestedYear} required />
        </div>
        <div className="form-field">
          <label className="check-row" style={{ fontWeight: 600 }}>
            <input type="checkbox" name="createLogin" defaultChecked />
            Also create the new den&apos;s shared login now
          </label>
        </div>
        <div className="form-field">
          <label htmlFor="username">Username (if creating login)</label>
          <input id="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} name="username" type="text" defaultValue={suggestedUsername} />
        </div>
        {state?.error && <p className="form-error">{state.error}</p>}
        <button type="submit" className="btn btn-red" disabled={pending || scouts.length === 0}>
          {pending ? "Promoting…" : `Promote to ${toLabel}`}
        </button>
      </form>
    </div>
  );
}
