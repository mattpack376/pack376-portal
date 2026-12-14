"use client";

import { useActionState, useEffect, useRef } from "react";
import { signPermissionSlipAction, type SignSlipState, type SlipField } from "@/lib/actions/permissionSlips";
import SignaturePad from "@/components/SignaturePad";
import {
  MAX_SLIP_MEDICAL_LENGTH,
  MAX_SLIP_NAME_LENGTH,
  MAX_SLIP_PHONE_LENGTH,
  SLIP_RELATIONSHIPS,
  SLIP_RELATIONSHIP_LABELS,
} from "@/lib/permissionSlipRules";

/**
 * The action's answer plus which try this is, so the signature box can start
 * over with the form, and whether the agree box was ticked, so a refusal
 * about another field doesn't untick it.
 */
type FormState = SignSlipState & { round?: number; agreed?: boolean };
const initialState: FormState = {};

/**
 * React empties an action form's fields after every submit, the signature's
 * hidden field included. Counting tries lets the box remount (blank) at the
 * same moment, rather than showing ink that's no longer in the form.
 */
async function signAndCount(prev: FormState, formData: FormData): Promise<FormState> {
  const result = await signPermissionSlipAction(prev, formData);
  return { ...result, round: (prev.round ?? 0) + 1, agreed: formData.get("agree") != null };
}
const ERROR_ID = "permission-slip-error";

/** Where focus goes when the server turns a field down. */
function focusId(field: SlipField) {
  return field === "signature" ? "signature-pad" : field;
}

function errorProps(invalid: boolean) {
  return invalid ? { "aria-invalid": true as const, "aria-describedby": ERROR_ID } : {};
}

/**
 * The permission slip a parent signs from their emailed link or the Parent
 * Dashboard. Once signed the link is spent (the token rotates), so the form
 * gives way to a thank-you rather than staying to be resubmitted.
 */
export default function PermissionSlipForm({
  token,
  scoutFirstName,
  permissionText,
}: {
  token: string;
  scoutFirstName: string;
  permissionText: string;
}) {
  const [state, formAction, pending] = useActionState(signAndCount, initialState);
  const errorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!state.error) return;
    const target = state.field ? document.getElementById(focusId(state.field)) : null;
    (target ?? errorRef.current)?.focus();
  }, [state]);

  if (state.signed) {
    return (
      <div className="form-success" role="status">
        Thank you, {state.signed.name} — {scoutFirstName}&apos;s permission slip is signed. This link has now been
        used; if anything needs changing, let your den leader know.
      </div>
    );
  }

  const v = state.values ?? {};
  const is = (field: SlipField) => state.field === field;

  return (
    <form action={formAction} noValidate>
      <input type="hidden" name="token" value={token} />

      <div className="permission-text">{permissionText}</div>

      {state.error && (
        <div id={ERROR_ID} ref={errorRef} tabIndex={-1} className="form-error" role="alert">
          {state.error}
        </div>
      )}

      <h3 className="slip-section">Emergency Contact</h3>
      <div className="form-field">
        <label htmlFor="emergencyContactName">Name</label>
        <input
          id="emergencyContactName"
          name="emergencyContactName"
          autoComplete="off"
          maxLength={MAX_SLIP_NAME_LENGTH}
          defaultValue={v.emergencyContactName}
          required
          {...errorProps(is("emergencyContactName"))}
        />
      </div>
      <div className="form-field">
        <label htmlFor="emergencyContactPhone">Phone</label>
        <input
          id="emergencyContactPhone"
          name="emergencyContactPhone"
          type="tel"
          inputMode="tel"
          autoComplete="off"
          maxLength={MAX_SLIP_PHONE_LENGTH}
          defaultValue={v.emergencyContactPhone}
          placeholder="(718)555-0123"
          required
          {...errorProps(is("emergencyContactPhone"))}
        />
      </div>

      <h3 className="slip-section">Health</h3>
      <div className="form-field">
        <label htmlFor="medicalNotes">Allergies, medications or anything leaders should know (optional)</label>
        <textarea
          id="medicalNotes"
          name="medicalNotes"
          rows={4}
          maxLength={MAX_SLIP_MEDICAL_LENGTH}
          defaultValue={v.medicalNotes}
          placeholder="e.g. Peanut allergy — EpiPen in backpack"
          {...errorProps(is("medicalNotes"))}
        />
        <p className="form-note">Only the pack&apos;s Admins see this.</p>
      </div>

      <h3 className="slip-section">Signature</h3>
      <div className="form-field">
        <label htmlFor="signedByName">Your full name</label>
        <input
          id="signedByName"
          name="signedByName"
          autoComplete="name"
          maxLength={MAX_SLIP_NAME_LENGTH}
          defaultValue={v.signedByName}
          required
          {...errorProps(is("signedByName"))}
        />
      </div>
      <div className="form-field">
        <label htmlFor="signedRelationship">You are {scoutFirstName}&apos;s</label>
        {/* Keyed by round: React 19 resets the form after every send, and a
            select only takes a new defaultValue when it mounts, so without the
            key a failed try would quietly drop the parent's choice. */}
        <select
          key={state.round ?? 0}
          id="signedRelationship"
          name="signedRelationship"
          defaultValue={v.signedRelationship ?? ""}
          required
          {...errorProps(is("signedRelationship"))}
        >
          {/* Not disabled: iOS Safari shows the first choice as picked over a disabled blank after a reset. */}
          <option value="">
            Choose…
          </option>
          {SLIP_RELATIONSHIPS.map((r) => (
            <option key={r} value={r}>
              {SLIP_RELATIONSHIP_LABELS[r]}
            </option>
          ))}
        </select>
      </div>
      <div className="form-field">
        <label className="slip-agree">
          {/* Keyed by round for the same reason as the select above. */}
          <input
            key={state.round ?? 0}
            id="agree"
            type="checkbox"
            name="agree"
            required
            defaultChecked={!!state.agreed}
            {...errorProps(is("agree"))}
          />
          <span>I have read the above and give permission for {scoutFirstName} to take part.</span>
        </label>
      </div>
      <div className="form-field">
        <label htmlFor="signature-pad">Sign here</label>
        <SignaturePad
          key={state.round ?? 0}
          name="signature"
          invalid={is("signature")}
          describedBy={is("signature") ? ERROR_ID : undefined}
        />
        {(state.round ?? 0) > 0 && !is("signature") && (
          <p className="form-note">Please sign again — the box clears each time the form is sent.</p>
        )}
      </div>

      <button type="submit" className="btn btn-primary btn-block" disabled={pending}>
        {pending ? "Signing…" : "Sign Permission Slip"}
      </button>
    </form>
  );
}
