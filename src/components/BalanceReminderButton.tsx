"use client";

import { useActionState } from "react";
import { sendFamilyRemindersAction, type FamilyReminderState } from "@/lib/actions/balances";
import { SIGNED_OUT_HINT, orUnreachable } from "@/lib/requestKey";

const send = orUnreachable(sendFamilyRemindersAction);

const families = (n: number) => `${n} ${n === 1 ? "family" : "families"}`;

/** What the button says after a press (nothing before one). */
export function reminderMessage(state: FamilyReminderState): { tone: "ok" | "note" | "alert"; text: string } | null {
  if (state.error) return { tone: "alert", text: state.error };
  if (state.unreachable) {
    return {
      tone: "alert",
      text: `Couldn't get an answer from the server, so we don't know whether the reminders went out. Pressing Send again is safe: a family it already reached won't get a second copy today. ${SIGNED_OUT_HINT}`,
    };
  }
  if (state.configured === false) return { tone: "note", text: "Email isn't configured on this site." };
  if (state.sent === undefined) return null;
  const parts: string[] = [];
  if (state.sent) parts.push(`Sent to ${families(state.sent)}.`);
  if (state.skippedToday) parts.push(`${families(state.skippedToday)} already reminded today — skipped.`);
  if (state.failed) parts.push(`${families(state.failed)} didn't get every email — check the address in Parent Contacts.`);
  if (state.unconfirmed) {
    parts.push(
      `Resend didn't confirm the email to ${families(state.unconfirmed)}, so it may have gone out. Pressing Send again won't send a second copy of the same email today.`,
    );
  }
  if (parts.length === 0) parts.push("Nobody left to remind.");
  return { tone: state.failed || state.unconfirmed ? "alert" : "ok", text: parts.join(" ") };
}

const NOTE_STYLE = {
  ok: { fontSize: 14, fontWeight: 600, color: "var(--teal)" },
  note: { fontSize: 14, color: "var(--ink-soft)" },
  alert: { fontSize: 14, fontWeight: 600, color: "var(--carnival-red)" },
} as const;

/**
 * Sends the balance reminder (with How to Pay) to one family (`family` = its
 * key) or every family that owes ("all"), after a confirm. The server works
 * out who owes and where it goes; a family already reminded today is skipped.
 */
export default function BalanceReminderButton({
  family,
  label,
  confirmMessage,
  primary = false,
}: {
  family: string;
  label: string;
  confirmMessage: string;
  primary?: boolean;
}) {
  const [state, formAction, pending] = useActionState(send, {} as FamilyReminderState);
  const message = reminderMessage(state);
  return (
    <form
      action={formAction}
      onSubmit={(e) => {
        if (!window.confirm(confirmMessage)) e.preventDefault();
      }}
      style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}
    >
      <input type="hidden" name="family" value={family} />
      <button type="submit" disabled={pending} className={`btn ${primary ? "btn-primary" : "btn-quiet"} btn-small`}>
        {pending ? "Sending…" : label}
      </button>
      {message && (
        <span role={message.tone === "alert" ? "alert" : "status"} style={NOTE_STYLE[message.tone]}>
          {message.text}
        </span>
      )}
    </form>
  );
}
