"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { resetPackDataAction, type ResetState } from "@/lib/actions/reset";
import { resetConfirmationPhrase } from "@/lib/resetConfirmation";

const initialState: ResetState = {};

/** Who the reset would remove and keep for one season, worked out on the server (freshYearPlan). */
export type SeasonPlan = {
  removable: number;
  keptForAdvancement: number;
  keptForOtherYears: number;
};

/** One season's dues and event payments, worked out on the server. */
export type SeasonPayments = {
  count: number;
  totalCents: number;
  /** Formatted total, e.g. "$1,250.00". */
  total: string;
  /** paymentDeletionWarning's sentence for this season, or "" when it has none. */
  warning: string;
};

export default function ResetPackDataForm({
  scoutingYears,
  paymentsByYear = {},
  planByYear = {},
}: {
  scoutingYears: string[];
  paymentsByYear?: Record<string, SeasonPayments>;
  planByYear?: Record<string, SeasonPlan>;
}) {
  const [state, formAction, pending] = useActionState(resetPackDataAction, initialState);
  const [scoutingYear, setScoutingYear] = useState(scoutingYears[0] ?? "");
  const selectRef = useRef<HTMLSelectElement>(null);

  /*
   * Keeps the dropdown showing the year this form is actually about.
   *
   * React resets a form on every submit through an action, and a reset
   * restores each <select> from its options' `selected` attributes. For a
   * *controlled* select React only ever sets the property, so there is no
   * attribute to restore — unless the node came from server-rendered HTML.
   * The admin dashboard links here with <Link>, so it usually doesn't: after
   * a rejected confirmation the box silently dropped back to the first year
   * in the list while the phrase to type and the red button underneath still
   * named the year that was picked. Re-asserting the value after each render
   * keeps the box, the confirmation phrase and the year that actually gets
   * submitted talking about the same season, which on the one irreversible
   * form in the portal is worth an effect.
   */
  useEffect(() => {
    if (selectRef.current && selectRef.current.value !== scoutingYear) {
      selectRef.current.value = scoutingYear;
    }
  });

  if (state?.deletedCount !== undefined) {
    return (
      <p style={{ color: "var(--teal)", fontWeight: 700, marginBottom: 0 }}>
        Done — {state.deletedCount} empty sign-up{state.deletedCount === 1 ? "" : "s"} removed from{" "}
        {state.scoutingYear}.
        {(state.keptForAdvancement ?? 0) > 0 &&
          ` ${state.keptForAdvancement} scout${state.keptForAdvancement === 1 ? "" : "s"} with advancement on record ${
            state.keptForAdvancement === 1 ? "was" : "were"
          } kept, with their whole history.`}
      </p>
    );
  }

  if (scoutingYears.length === 0) {
    return <p style={{ marginBottom: 0 }}>No scouting years exist yet.</p>;
  }

  const payments = paymentsByYear[scoutingYear];
  const plan = planByYear[scoutingYear];

  return (
    <form action={formAction}>
      <div className="form-field">
        <label htmlFor="scoutingYear">Scouting Year to Reset</label>
        <select
          id="scoutingYear"
          name="scoutingYear"
          ref={selectRef}
          value={scoutingYear}
          onChange={(e) => setScoutingYear(e.target.value)}
        >
          {scoutingYears.map((y) => (
            <option key={y} value={y}>{y}</option>
          ))}
        </select>
      </div>
      {plan && (
        <p className="form-note">
          Removes <strong>{plan.removable}</strong> scout sign-up{plan.removable === 1 ? "" : "s"} with no advancement on
          record. Keeps <strong>{plan.keptForAdvancement}</strong> scout{plan.keptForAdvancement === 1 ? "" : "s"} with
          advancement (a scout&apos;s adventures and rank badges stay with them from Lion to Arrow of Light, so they can
          never be deleted here)
          {plan.keptForOtherYears > 0 &&
            ` and ${plan.keptForOtherYears} who ${plan.keptForOtherYears === 1 ? "is" : "are"} in a den in another year`}
          .
        </p>
      )}
      {payments && payments.count > 0 && (
        <p className="form-error" role="alert">
          ⚠ {scoutingYear} has {payments.count} payment{payments.count === 1 ? "" : "s"}
          {payments.totalCents > 0 && ` totaling ${payments.total}`} attached (dues and event payments). They&apos;ll
          be kept under Admin → Payment Records, where you can mark each one refunded or kept by the pack.
        </p>
      )}
      <div className="form-field">
        <label htmlFor="confirmation">
          Type <code>{resetConfirmationPhrase(scoutingYear)}</code> to confirm
        </label>
        <input
          id="confirmation"
          name="confirmation"
          type="text"
          required
          autoComplete="off"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
        />
      </div>
      {state?.error && <p className="form-error">{state.error}</p>}
      <button
        type="submit"
        className="btn btn-red"
        disabled={pending}
        onClick={(event) => {
          // The typed phrase is the main confirmation; this extra prompt only
          // appears when money is attached, so it can't be missed. It comes
          // after the phrase is right: asked first, the money warning would be
          // agreed to before the form was even filled in, then the box would
          // complain, and the second attempt would feel routine.
          if (!payments?.warning) return;
          const form = event.currentTarget.form;
          const typed = form?.elements.namedItem("confirmation");
          const phraseRight =
            typed instanceof HTMLInputElement && typed.value.trim() === resetConfirmationPhrase(scoutingYear);
          if (!phraseRight) return; // Let the browser and the server refuse it as before.
          if (!window.confirm(`Remove ${scoutingYear}'s empty scout sign-ups? ${payments.warning}`)) {
            event.preventDefault();
          }
        }}
      >
        {pending ? "Removing…" : `Remove ${scoutingYear} Empty Sign-ups`}
      </button>
    </form>
  );
}
