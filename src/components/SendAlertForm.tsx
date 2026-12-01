"use client";

import { useActionState, useState } from "react";
import { sendAlertAction, type SendAlertState } from "@/lib/actions/alerts";
import { ALERT_BODY_MAX, ALERT_LINKS, ALERT_TITLE_MAX, deviceWord, type AlertLink } from "@/lib/alertRules";
import { SIGNED_OUT_HINT, keyForPress, orUnreachable, type Press } from "@/lib/requestKey";

type Counts = { all: number; leaders: number; test: number; dens: Record<string, number> };

/**
 * The Admin's "send an alert" form: write it, see how it will look, choose
 * who gets it, and confirm. Each press carries its own key, and a press that
 * got no answer is repeated under the same key, so it can't go out twice.
 */
export default function SendAlertForm({ dens, counts }: { dens: { id: string; name: string }[]; counts: Counts }) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [link, setLink] = useState<AlertLink>("app");
  const [audience, setAudience] = useState("test");
  const [press, setPress] = useState<(Press & { asked: string }) | null>(null);
  const [state, action, pending] = useActionState<SendAlertState, FormData>(
    async (previous, formData) => {
      const result = await orUnreachable<SendAlertState>(sendAlertAction)(previous, formData);
      // Sent for real: start the next alert from a blank form. A test keeps its words, ready to send on.
      if (result.sent && formData.get("audience") !== "test") {
        setTitle("");
        setBody("");
        setAudience("test");
      }
      return result;
    },
    {},
  );

  const choices = [
    { value: "test", name: "Test: only my own devices", count: counts.test },
    { value: "all", name: "Everyone", count: counts.all },
    ...dens.map((den) => ({ value: `den:${den.id}`, name: den.name, count: counts.dens[den.id] ?? 0 })),
    { value: "leaders", name: "Leaders", count: counts.leaders },
  ];
  const chosen = choices.find((c) => c.value === audience) ?? choices[0];

  function send(formData: FormData) {
    // A repeat may only resend what it first asked for: changed words are a new alert.
    const asked = JSON.stringify([title, body, link, audience]);
    const next = keyForPress(press, state.unreachable === true && press?.asked === asked);
    formData.set("requestKey", next.key);
    setPress({ key: next.key, at: next.at, asked });
    action(formData);
  }

  return (
    <form
      action={send}
      className="info-card card-wide"
      onSubmit={(event) => {
        if (audience === "test") return;
        const ok = window.confirm(
          `Send “${title.trim()}” to ${chosen.name} (${deviceWord(chosen.count)})? It can't be called back once it's sent.`,
        );
        if (!ok) event.preventDefault();
      }}
    >
      <h3>Send an Alert</h3>
      {state.error && <div className="form-error" role="alert">{state.error}</div>}
      {state.unreachable && (
        <div className="form-error" role="alert">
          No answer came back, so it may or may not have been sent. Press Send again without changing anything: if it did go out, it won&apos;t be sent twice. {SIGNED_OUT_HINT}
        </div>
      )}
      {state.sent && <div className="form-success" role="status">{state.sent}</div>}

      <fieldset disabled={pending} className="alert-fields">
        <div className="form-field">
          <label htmlFor="alert-title">Title</label>
          <input id="alert-title" name="title" required maxLength={ALERT_TITLE_MAX} value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div className="form-field">
          <label htmlFor="alert-body">Message</label>
          <textarea id="alert-body" name="body" rows={3} required maxLength={ALERT_BODY_MAX} value={body} onChange={(e) => setBody(e.target.value)} />
          <p className="form-note">
            {ALERT_BODY_MAX - body.length} characters left. Alerts show on locked phones, so leave out scouts&apos; names and anything private.
          </p>
        </div>
        <div className="form-field">
          <label htmlFor="alert-link">Tapping it opens</label>
          <select id="alert-link" name="link" value={link} onChange={(e) => setLink(e.target.value as AlertLink)}>
            {Object.entries(ALERT_LINKS).map(([key, { label }]) => (
              <option key={key} value={key}>{label}</option>
            ))}
          </select>
        </div>
        <div className="form-field">
          <label htmlFor="alert-audience">Send to</label>
          <select id="alert-audience" name="audience" value={audience} onChange={(e) => setAudience(e.target.value)}>
            {choices.map((c) => (
              <option key={c.value} value={c.value}>{`${c.name} (${deviceWord(c.count)})`}</option>
            ))}
          </select>
          {audience === "all" && <p className="form-note">Also listed on the app&apos;s home page for 30 days, where anyone can read it.</p>}
          {audience === "test" && (
            <p className="form-note">
              Goes to devices where you signed in and turned on leader alerts.
            </p>
          )}
        </div>

        <div className="alert-preview" aria-label="Preview">
          <strong>{title.trim() || "Title"}</strong>
          <span>{body.trim() || "Message"}</span>
        </div>

        <button type="submit" className="btn btn-primary" disabled={pending || chosen.count === 0}>
          {pending ? "Sending…" : audience === "test" ? "Send Test" : `Send to ${chosen.name}`}
        </button>
        {chosen.count === 0 && <p className="form-note">No devices have signed up for this yet.</p>}
      </fieldset>
    </form>
  );
}
