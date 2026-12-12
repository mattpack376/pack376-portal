"use client";

import { useActionState, useRef } from "react";
import { sendBalanceTestAction, type BalanceTestState } from "@/lib/actions/balances";

/**
 * Master-admin only: emails the Admin balance summary and one sample family
 * reminder, as they stand now, to the signed-in account's own address. A
 * fresh key per press, so a double tap sends once.
 */
export default function BalanceTestButton() {
  const [state, formAction, pending] = useActionState(sendBalanceTestAction, {} as BalanceTestState);
  const keyInput = useRef<HTMLInputElement>(null);
  return (
    <form
      action={formAction}
      onSubmit={() => {
        if (keyInput.current) keyInput.current.value = crypto.randomUUID().replace(/-/g, "");
      }}
      style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginTop: 8 }}
    >
      <input ref={keyInput} type="hidden" name="requestKey" defaultValue="" />
      <button type="submit" disabled={pending} className="btn btn-quiet btn-small">
        {pending ? "Sending…" : "Email Me a Test Copy"}
      </button>
      {state.message && (
        <span
          role={state.tone === "alert" ? "alert" : "status"}
          style={{ fontSize: 14, color: state.tone === "alert" ? "var(--carnival-red)" : "var(--teal)", fontWeight: 600 }}
        >
          {state.message}
        </span>
      )}
    </form>
  );
}
