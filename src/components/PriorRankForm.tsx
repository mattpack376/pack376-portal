"use client";

import { useActionState, useRef } from "react";
import { logPriorRankAction, type PriorRankState } from "@/lib/actions/advancement";
import { keepEntriesOnError, useRestoreOnRefusal, type WithEntries } from "@/lib/useRestoreOnRefusal";
import { RANK_INFO, RANK_ORDER } from "@/lib/rankConfig";
import type { Rank } from "@/generated/prisma/enums";

const initialState: WithEntries<PriorRankState> = {};
const action = keepEntriesOnError(logPriorRankAction);

/**
 * Admin only: logs a rank badge earned before the portal or in another pack,
 * with its award date and a note. Offered for the ranks before their den's
 * that have no badge on record yet.
 */
export default function PriorRankForm({
  scoutId,
  currentRank,
  ranksOnRecord,
  today,
}: {
  scoutId: string;
  /** Their den's rank: only ranks before it can be logged. */
  currentRank: Rank;
  ranksOnRecord: string[];
  today: string;
}) {
  const [state, formAction, pending] = useActionState(action, initialState);
  const formRef = useRef<HTMLFormElement>(null);
  // React 19 empties the form after a refusal too: put back what was entered.
  useRestoreOnRefusal(formRef, state);

  const open = RANK_ORDER.slice(0, RANK_ORDER.indexOf(currentRank)).filter((r) => !ranksOnRecord.includes(r));
  if (open.length === 0) return null;

  return (
    <details className="info-card no-print" style={{ marginBottom: 24 }}>
      <summary className="den-toggle">Log a Prior or Transfer Rank</summary>
      <p className="form-note" style={{ margin: "8px 0 12px" }}>
        For a rank badge earned before Pack 376 used the portal, or in another pack. It shows in Previous Ranks and on this
        record; there are no adventures behind it to check.
      </p>
      <form ref={formRef} action={formAction}>
        <input type="hidden" name="scoutId" value={scoutId} />
        <div className="form-row">
          <div className="form-field">
            <label htmlFor="prior-rank">Rank</label>
            <select id="prior-rank" name="rank" required defaultValue="">
              {/* Not disabled: after React's post-submit reset, iOS Safari would
                  show the first rank as chosen over a disabled blank. */}
              <option value="">
                Choose…
              </option>
              {open.map((r) => (
                <option key={r} value={r}>
                  {RANK_INFO[r].label}
                </option>
              ))}
            </select>
          </div>
          <div className="form-field">
            <label htmlFor="prior-date">Award Date</label>
            <input id="prior-date" name="awardedDate" type="date" max={today} required />
          </div>
        </div>
        <div className="form-field">
          <label htmlFor="prior-note">Note (optional)</label>
          <input id="prior-note" name="note" type="text" maxLength={200} placeholder="Earned with Pack 12, Queens" />
        </div>
        {state?.error && <p className="form-error">{state.error}</p>}
        {state?.saved && <p style={{ color: "var(--teal)", fontWeight: 700 }}>Saved.</p>}
        <button type="submit" className="btn btn-primary" disabled={pending}>
          {pending ? "Saving…" : "Log Rank"}
        </button>
      </form>
    </details>
  );
}
