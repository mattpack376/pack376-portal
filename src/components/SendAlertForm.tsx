"use client";

import { useActionState, useState } from "react";
import { sendAlertAction, type SendAlertState } from "@/lib/actions/alerts";
import { ALERT_BODY_MAX, ALERT_LINKS, ALERT_TITLE_MAX, deviceWord, type AlertLink } from "@/lib/alertRules";
import { SIGNED_OUT_HINT, keyForPress, orUnreachable, type Press } from "@/lib/requestKey";

/**
 * The Admin's "send an alert" form: write it, see how it will look, and
 * confirm. It goes to everyone. Each press carries its own key, and a press that
 * got no answer is repeated under the same key, so it can't go out twice.
 */
export default function SendAlertForm({ count }: { count: number }) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [link, setLink] = useState<AlertLink>("app");
  const [press, setPress] = useState<(Press & { asked: string }) | null>(null);
  const [state, action, pending] = useActionState<SendAlertState, FormData>(
    async (previous, formData) => {
      const result = await orUnreachable<SendAlertState>(sendAlertAction)(previous, formData);
      // Sent: start the next alert from a blank form.
      if (result.sent) {
        setTitle("");
        setBody("");
      }
      return result;
    },
    {},
  );

  function send(formData: FormData) {
    // A repeat may only resend what it first asked for: changed words are a new alert.
    const asked = JSON.stringify([title, body, link]);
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
        const ok = window.confirm(
          `Send “${title.trim()}” to everyone (${deviceWord(count)})? It can't be called back once it's sent.`,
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
          <input
            id="alert-title"
            name="title"
            required
            maxLength={ALERT_TITLE_MAX}
            autoComplete="off"
            enterKeyHint="next"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              // Enter (a phone keyboard's Next/Go) moves on to the message instead of submitting the form.
              if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
              e.preventDefault();
              document.getElementById("alert-body")?.focus();
            }}
          />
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
        <p className="form-note">Goes to every device with alerts on. Also listed on the app&apos;s home page for 30 days, where anyone can read it.</p>

        <div className="alert-preview" aria-label="Preview">
          <strong>{title.trim() || "Title"}</strong>
          <span>{body.trim() || "Message"}</span>
        </div>

        <button type="submit" className="btn btn-primary" disabled={pending || count === 0}>
          {pending ? "Sending…" : `Send to Everyone (${deviceWord(count)})`}
        </button>
        {count === 0 && <p className="form-note">No devices have signed up yet.</p>}
      </fieldset>
    </form>
  );
}
