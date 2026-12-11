"use client";

import { useActionState, useRef } from "react";
import { emailAllUnsignedSlipsAction, sendPermissionSlipLinkEmailAction } from "@/lib/actions/permissionSlips";
import type { EmailAllConsentLinksState, SendConsentEmailState } from "@/lib/actions/photoConsent";
import { keyForPress, orUnreachable, type Press } from "@/lib/requestKey";
import { consentLinkMessage, consentLinkOutcomeUnknown } from "@/components/EmailConsentLinkButton";
import { emailAllMessage, emailAllOutcomeUnknown } from "@/components/EmailAllConsentLinksButton";

/*
 * The permission-slip twins of the photo-consent Email Link / Email All
 * buttons: same request-key handling (a repeat after an unconfirmed send
 * can't email a family twice) and the same messages afterwards.
 */

const sendOne = orUnreachable(sendPermissionSlipLinkEmailAction);
const sendAll = orUnreachable(emailAllUnsignedSlipsAction);

const NOTE_STYLE = {
  ok: { fontSize: 13, color: "var(--teal)", fontWeight: 600 },
  note: { fontSize: 13, color: "var(--ink-soft)" },
  alert: { fontSize: 13, color: "var(--carnival-red)" },
} as const;

export function EmailSlipLinkButton({ registrationId, parentEmail }: { registrationId: string; parentEmail: string }) {
  const [state, formAction, pending] = useActionState(sendOne, {} as SendConsentEmailState);
  const keyInput = useRef<HTMLInputElement>(null);
  const lastPress = useRef<Press | null>(null);
  const message = consentLinkMessage(state);
  return (
    <form
      action={formAction}
      onSubmit={() => {
        const press = keyForPress(lastPress.current, consentLinkOutcomeUnknown(state));
        lastPress.current = press;
        if (keyInput.current) keyInput.current.value = press.key;
      }}
      style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}
    >
      <input type="hidden" name="registrationId" value={registrationId} />
      <input type="hidden" name="parentEmail" value={parentEmail} />
      <input ref={keyInput} type="hidden" name="requestKey" defaultValue="" />
      <button type="submit" disabled={pending} className="btn btn-quiet btn-small btn-wrap">
        {pending ? "Sending…" : "Email Link"}
      </button>
      {message && (
        <span role={message.tone === "alert" ? "alert" : "status"} style={NOTE_STYLE[message.tone]}>
          {message.text}
        </span>
      )}
    </form>
  );
}

export function EmailAllUnsignedSlipsButton({ eventId, count }: { eventId: string; count: number }) {
  const [state, formAction, pending] = useActionState(sendAll, {} as EmailAllConsentLinksState);
  const keyInput = useRef<HTMLInputElement>(null);
  const lastPress = useRef<Press | null>(null);
  const message = emailAllMessage(state);
  if (count === 0 && !message) return null;
  return (
    <form
      action={formAction}
      onSubmit={(e) => {
        const press = keyForPress(lastPress.current, emailAllOutcomeUnknown(state));
        const repeat = press === lastPress.current;
        const question = repeat
          ? "Try again? Any family the last try already reached won't get a second copy."
          : `Email ${count} ${count === 1 ? "family" : "families"} their scout's permission slip link?`;
        if (!window.confirm(question)) return e.preventDefault();
        lastPress.current = press;
        if (keyInput.current) keyInput.current.value = press.key;
      }}
      style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}
    >
      <input type="hidden" name="eventId" value={eventId} />
      <input ref={keyInput} type="hidden" name="requestKey" defaultValue="" />
      {count > 0 && (
        <button type="submit" disabled={pending} className="btn btn-primary btn-small">
          {pending ? "Sending…" : `Email All Unsigned (${count})`}
        </button>
      )}
      {message && (
        <span role={message.tone === "alert" ? "alert" : "status"} style={{ ...NOTE_STYLE[message.tone], fontSize: 14 }}>
          {message.text}
        </span>
      )}
    </form>
  );
}
