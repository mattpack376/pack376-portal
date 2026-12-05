"use client";

import { useMemo, useState, useTransition } from "react";
import { quickEntryAction } from "@/lib/actions/quickEntry";
import type { ChecklistScout, QuickEntryMeeting } from "@/lib/denData";
import { formatDateOnly, todayDateOnlyString } from "@/lib/dateOnly";
import { buildRequirementTree, checkableRequirements, requirementProgress } from "@/lib/requirementProgress";
import { MAX_QUICK_ENTRY_NOTE, QUICK_ENTRY_SKIP_TEXT, type QuickEntrySkipReason } from "@/lib/quickEntryRules";

type Notice =
  | { kind: "error"; text: string }
  | { kind: "success"; text: string; skipped: { scoutName: string; reason: QuickEntrySkipReason }[] };

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Den Quick Entry: one adventure (or some of its requirements), one date and
 * an optional note, ticked for many scouts at once — after a den meeting or a
 * campout, instead of opening every card. Shows each scout's current state so
 * nobody's earlier date gets typed over (the server skips those anyway), and
 * can pre-tick the scouts marked present at a recent meeting. Saving calls
 * quickEntryAction; `onSaved` lets the den page reload its cards.
 */
export default function DenQuickEntry({
  denId,
  scouts,
  meetings,
  onSaved,
}: {
  denId: string;
  /** The den's current, editable scouts — their cards' own data. */
  scouts: ChecklistScout[];
  meetings: QuickEntryMeeting[];
  onSaved: () => void;
}) {
  const today = todayDateOnlyString();
  const adventures = scouts[0]?.adventures ?? [];
  const [adventureId, setAdventureId] = useState("");
  const [mode, setMode] = useState<"whole" | "requirements">("whole");
  const [requirementIds, setRequirementIds] = useState<Set<string>>(() => new Set());
  const [date, setDate] = useState(today);
  const [note, setNote] = useState("");
  const [completeAdventure, setCompleteAdventure] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [meetingDate, setMeetingDate] = useState("");
  const [notice, setNotice] = useState<Notice | null>(null);
  const [isPending, startTransition] = useTransition();

  const adventure = adventures.find((a) => a.id === adventureId) ?? null;
  const tree = useMemo(() => (adventure ? buildRequirementTree(adventure.requirements) : []), [adventure]);
  const checkable = useMemo(() => checkableRequirements(tree), [tree]);
  const textOf = useMemo(() => new Map(adventure?.requirements.map((r) => [r.id, r.text]) ?? []), [adventure]);
  const requirementsMode = mode === "requirements" && checkable.length > 0;

  /** What saving would do for one scout: null = it will be skipped (and why). */
  function plan(scout: ChecklistScout): { status: string; skip: boolean; finishes: boolean } {
    const record = scout.adventures.find((a) => a.id === adventureId);
    if (!record) return { status: "", skip: true, finishes: false };
    if (!requirementsMode) {
      return record.completed
        ? { status: `Already complete${record.completedDate ? ` (${formatDateOnly(record.completedDate)})` : ""}`, skip: true, finishes: false }
        : { status: "Not yet complete", skip: false, finishes: false };
    }
    const done = new Set(record.requirements.filter((r) => r.completed).map((r) => r.id));
    const ticked = [...requirementIds];
    const already = ticked.filter((id) => done.has(id)).length;
    const after = new Set([...done, ...ticked]);
    const finishes =
      completeAdventure && !record.completed && requirementProgress(tree, record.requirementsPick, after).allMet;
    const skip = ticked.length > 0 && already === ticked.length && !finishes;
    const status = record.completed
      ? `Adventure already complete${ticked.length ? ` · ${already} of ${ticked.length} already logged` : ""}`
      : ticked.length
        ? `${already} of ${ticked.length} already logged`
        : `${done.size} of ${checkable.length} requirements logged`;
    return { status, skip, finishes };
  }

  const plans = new Map(scouts.map((s) => [s.id, plan(s)]));
  const chosen = scouts.filter((s) => selected.has(s.id) && !plans.get(s.id)!.skip);
  // iPhone's date picker ignores max and its Clear empties the field, so say why Save is off rather than just greying it.
  const dateProblem = !date ? "Pick the date they completed it." : date > today ? "The date can't be in the future." : null;
  const ready = !!adventure && (!requirementsMode || requirementIds.size > 0) && chosen.length > 0 && !dateProblem;

  function reset() {
    setSelected(new Set());
    setRequirementIds(new Set());
    setMeetingDate("");
    setNote("");
  }

  function pickAdventure(id: string) {
    setAdventureId(id);
    setRequirementIds(new Set());
    setMode("whole");
    setNotice(null);
  }

  function toggle(set: Set<string>, id: string, on: boolean) {
    const next = new Set(set);
    if (on) next.add(id);
    else next.delete(id);
    return next;
  }

  function prefill(dateIso: string) {
    setMeetingDate(dateIso);
    const meeting = meetings.find((m) => m.date === dateIso);
    if (!meeting) return;
    const present = new Set(meeting.presentScoutIds);
    setSelected(new Set(scouts.filter((s) => present.has(s.id)).map((s) => s.id)));
  }

  function handleSave() {
    if (!ready || isPending || !adventure) return;
    if (note.trim().length > MAX_QUICK_ENTRY_NOTE) {
      setNotice({ kind: "error", text: `Keep the note to ${MAX_QUICK_ENTRY_NOTE} characters or fewer.` });
      return;
    }
    const what = requirementsMode
      ? `${plural(requirementIds.size, "requirement")} of “${adventure.name}”`
      : `“${adventure.name}” complete`;
    if (!window.confirm(`Log ${what} for ${plural(chosen.length, "scout")} on ${formatDateOnly(date)}?`)) return;

    startTransition(async () => {
      try {
        const result = await quickEntryAction({
          denId,
          adventureId: adventure.id,
          requirementIds: requirementsMode ? [...requirementIds] : null,
          date,
          note: note.trim() || null,
          scoutIds: chosen.map((s) => s.id),
          completeAdventure: requirementsMode && completeAdventure,
        });
        if (!result.ok) {
          setNotice({ kind: "error", text: result.error });
          return;
        }
        const parts = [
          result.adventuresCompleted > 0 ? `${plural(result.adventuresCompleted, "adventure")} completed` : null,
          result.requirementsLogged > 0 ? `${plural(result.requirementsLogged, "requirement")} logged` : null,
        ].filter(Boolean);
        setNotice({
          kind: "success",
          text:
            result.scouts === 0
              ? "Nothing new to save — every scout ticked already had it."
              : `Saved for ${plural(result.scouts, "scout")}: ${parts.join(", ") || "note added"}.` +
                (result.finished.length > 0 ? ` Finished the adventure: ${result.finished.join(", ")}.` : ""),
          skipped: result.skipped,
        });
        reset();
        onSaved();
      } catch {
        setNotice({ kind: "error", text: "Save failed — check your connection and try again. Nothing was saved." });
      }
    });
  }

  if (scouts.length === 0 || adventures.length === 0) return null;
  const required = adventures.filter((a) => a.type === "REQUIRED");
  const electives = adventures.filter((a) => a.type === "ELECTIVE");

  return (
    <details className="info-card quick-entry no-print">
      <summary className="quick-entry-summary">
        <h3>⚡ Quick Entry</h3>
        <span className="form-note">Log one adventure or requirement for several scouts at once</span>
      </summary>

      <div className="quick-entry-body">
        <div className="form-field">
          <label htmlFor="qe-adventure">1. Adventure</label>
          <select id="qe-adventure" value={adventureId} disabled={isPending} onChange={(e) => pickAdventure(e.target.value)}>
            <option value="">Choose an adventure…</option>
            <optgroup label="Required">
              {required.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </optgroup>
            <optgroup label="Electives">
              {electives.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </optgroup>
          </select>
        </div>

        {adventure && (
          <>
            <fieldset className="quick-entry-step">
              <legend>2. What was done</legend>
              <label className="quick-entry-choice">
                <input type="radio" name="qe-mode" checked={!requirementsMode} disabled={isPending} onChange={() => setMode("whole")} />
                <span>Whole adventure</span>
              </label>
              {checkable.length > 0 && (
                <label className="quick-entry-choice">
                  <input
                    type="radio"
                    name="qe-mode"
                    checked={requirementsMode}
                    disabled={isPending}
                    onChange={() => setMode("requirements")}
                  />
                  <span>Specific requirements</span>
                </label>
              )}
              {requirementsMode && (
                <>
                  <ul className="quick-entry-list">
                    {checkable.map((r) => (
                      <li key={r.id}>
                        <label>
                          <input
                            type="checkbox"
                            checked={requirementIds.has(r.id)}
                            disabled={isPending}
                            onChange={(e) => setRequirementIds((prev) => toggle(prev, r.id, e.currentTarget.checked))}
                          />
                          <span>
                            <strong>{r.code}.</strong> {textOf.get(r.id)}
                          </span>
                        </label>
                      </li>
                    ))}
                  </ul>
                  <label className="quick-entry-choice">
                    <input
                      type="checkbox"
                      checked={completeAdventure}
                      disabled={isPending}
                      onChange={(e) => setCompleteAdventure(e.currentTarget.checked)}
                    />
                    <span>Also mark the adventure complete for scouts this finishes</span>
                  </label>
                </>
              )}
            </fieldset>

            <div className="form-row quick-entry-step">
              <div className="form-field">
                <label htmlFor="qe-date">3. Date completed</label>
                <input
                  id="qe-date"
                  type="date"
                  required
                  max={today}
                  value={date}
                  disabled={isPending}
                  aria-invalid={!!dateProblem}
                  aria-describedby={dateProblem ? "qe-date-problem" : undefined}
                  onChange={(e) => setDate(e.target.value)}
                />
                {dateProblem && (
                  <p id="qe-date-problem" className="form-error" style={{ marginBottom: 0 }}>
                    {dateProblem}
                  </p>
                )}
              </div>
              <div className="form-field" style={{ flexGrow: 2 }}>
                <label htmlFor="qe-note">Note (optional)</label>
                <input
                  id="qe-note"
                  type="text"
                  maxLength={MAX_QUICK_ENTRY_NOTE}
                  placeholder="e.g. Completed at Camp Conron"
                  value={note}
                  disabled={isPending}
                  onChange={(e) => setNote(e.target.value)}
                />
              </div>
            </div>

            <fieldset className="quick-entry-step">
              <legend>4. Scouts who did it</legend>
              <div className="quick-entry-tools">
                <button
                  type="button"
                  className="btn btn-quiet btn-small"
                  disabled={isPending}
                  onClick={() => setSelected(new Set(scouts.filter((s) => !plans.get(s.id)!.skip).map((s) => s.id)))}
                >
                  Select all
                </button>
                {selected.size > 0 && (
                  <button type="button" className="btn-link" disabled={isPending} onClick={() => setSelected(new Set())}>
                    Clear
                  </button>
                )}
                {meetings.length > 0 && (
                  <div className="form-field quick-entry-meeting">
                    <label htmlFor="qe-meeting">Pre-fill from a meeting</label>
                    <select id="qe-meeting" value={meetingDate} disabled={isPending} onChange={(e) => prefill(e.target.value)}>
                      <option value="">Choose a meeting…</option>
                      {meetings.map((m) => (
                        <option key={m.date} value={m.date}>
                          {formatDateOnly(m.date)}
                          {m.label ? ` · ${m.label}` : ""} · {m.presentScoutIds.filter((id) => scouts.some((s) => s.id === id)).length} present
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
              <ul className="quick-entry-list quick-entry-scouts">
                {scouts.map((scout) => {
                  const p = plans.get(scout.id)!;
                  return (
                    <li key={scout.id} className={p.skip ? "is-skipped" : undefined}>
                      <label>
                        <input
                          type="checkbox"
                          checked={selected.has(scout.id) && !p.skip}
                          disabled={isPending || p.skip}
                          onChange={(e) => setSelected((prev) => toggle(prev, scout.id, e.currentTarget.checked))}
                        />
                        <span>
                          <span className="quick-entry-name">
                            {scout.firstName} {scout.lastName}
                          </span>
                          <span className="form-note">
                            {p.status}
                            {p.finishes && selected.has(scout.id) && <strong> · finishes the adventure</strong>}
                          </span>
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </fieldset>

            <div className="quick-entry-actions">
              <button type="button" className="btn btn-primary" disabled={!ready || isPending} onClick={handleSave}>
                {isPending ? "Saving…" : `Save for ${plural(chosen.length, "scout")}`}
              </button>
              <span className="form-note">Saves right away. Earlier dates are never overwritten.</span>
            </div>
          </>
        )}

        {notice && (
          <div className={notice.kind === "error" ? "form-error" : "form-success"} role={notice.kind === "error" ? "alert" : "status"}>
            <span>{notice.text}</span>
            {notice.kind === "success" && notice.skipped.length > 0 && (
              <ul className="pa-skip-list">
                {notice.skipped.map((s, i) => (
                  <li key={`${s.scoutName}-${i}`}>
                    Skipped {s.scoutName}: {QUICK_ENTRY_SKIP_TEXT[s.reason]}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </details>
  );
}
