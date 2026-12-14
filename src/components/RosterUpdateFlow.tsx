"use client";

import { useActionState } from "react";
import {
  applyRosterUpdateAction,
  previewRosterUpdateAction,
  type RosterApplyResult,
  type RosterPreviewResult,
} from "@/lib/actions/trainingRoster";
import type { RosterMatch } from "@/lib/rosterImport";
import { formatDateOnly } from "@/lib/dateOnly";

type PreviewState = RosterPreviewResult & {
  /** The previewed file, sent again with Apply so the server reads (and checks) it again. */
  file?: File;
  run: number;
};

const FIELD_LABEL = { registration: "Registration expires", ypt: "Youth Protection completed" } as const;
const HOW_LABEL = { id: "ID number", email: "email", name: "name", lastName: "last name only — check" } as const;

function show(iso: string | null) {
  return iso ? formatDateOnly(iso) : "—";
}

/**
 * "Update from Roster File" on the Training & Registration page: upload the
 * roster CSV, see who matched and which dates would change, then Apply.
 * Nothing is saved until Apply.
 */
export default function RosterUpdateFlow() {
  const [state, previewAction, pending] = useActionState(
    async (previous: PreviewState, formData: FormData): Promise<PreviewState> => {
      const file = formData.get("file");
      const result = await previewRosterUpdateAction(formData);
      return { ...result, file: file instanceof File && file.size > 0 ? file : undefined, run: previous.run + 1 };
    },
    { run: 0 },
  );

  return (
    <>
      {state.error && (
        <div className="form-error" role="alert">
          {state.error}
        </div>
      )}
      <form action={previewAction} className="form-row" style={{ alignItems: "flex-end" }}>
        <div className="form-field">
          <label htmlFor="roster-file">Roster CSV file</label>
          <input id="roster-file" type="file" name="file" accept=".csv,text/csv" required />
        </div>
        <div className="form-field" style={{ flex: "0 0 auto", minWidth: 0 }}>
          <button type="submit" className="btn btn-quiet" disabled={pending}>
            {pending ? "Reading the file…" : "Preview"}
          </button>
        </div>
      </form>
      {state.plan && <RosterPreview key={state.run} state={state} />}
    </>
  );
}

function RosterPreview({ state }: { state: PreviewState }) {
  const plan = state.plan!;
  const [result, applyAction, applying] = useActionState(
    async (_previous: RosterApplyResult | null, formData: FormData): Promise<RosterApplyResult | null> => {
      if (!state.file) return { error: "Choose the file and preview it again." };
      formData.set("file", state.file);
      return applyRosterUpdateAction(formData);
    },
    null,
  );

  const changing = plan.matches.filter((m) => m.match && m.changes.length > 0);
  const unchanged = plan.matches.filter((m) => m.match && m.changes.length === 0);
  const unmatched = plan.matches.filter((m) => !m.match);
  const dateCount = changing.reduce((n, m) => n + m.changes.length, 0);

  if (result?.applied !== undefined) {
    return (
      <div className="form-success" role="status" style={{ marginTop: 12 }}>
        {result.applied === 0
          ? "Nothing needed changing — every matched date was already up to date."
          : `Saved ${result.applied} date${result.applied === 1 ? "" : "s"} for ${result.people} ${
              result.people === 1 ? "person" : "people"
            }. The lists below are updated.`}
      </div>
    );
  }

  return (
    <div style={{ marginTop: 16 }}>
      <p>
        <strong>{state.fileName}</strong>: {plan.matches.length} people read, {plan.matches.length - unmatched.length}{" "}
        matched. {dateCount === 0 ? "No dates would change." : `${dateCount} date${dateCount === 1 ? "" : "s"} would change for ${changing.length} ${changing.length === 1 ? "person" : "people"}.`}
      </p>
      <p className="form-note">
        The roster gives Youth Protection&apos;s expiration; the portal keeps the completion date, worked out as two
        years earlier. A blank date in the file never clears one here.
      </p>

      {state.problems && state.problems.length > 0 && (
        <div className="form-error">
          <ul style={{ margin: 0, paddingLeft: 20 }}>
            {state.problems.map((p, i) => (
              <li key={i}>{p}</li>
            ))}
          </ul>
        </div>
      )}

      {changing.length > 0 && <MatchTable title="Will change" rows={changing} showChanges />}

      {unmatched.length > 0 && (
        <>
          <h4>Not matched — enter these by hand if they belong here ({unmatched.length})</h4>
          <ul style={{ paddingLeft: 20 }}>
            {unmatched.map((m) => (
              <li key={m.row.line}>
                {m.row.firstName} {m.row.lastName} ({m.row.kind === "scout" ? "scout" : "adult"}, line {m.row.line})
                {m.reason ? ` — ${m.reason}` : ""}
              </li>
            ))}
          </ul>
        </>
      )}

      {(plan.missingScouts.length > 0 || plan.missingLeaders.length > 0) && (
        <>
          <h4>Active in the portal but not on the roster</h4>
          {plan.missingLeaders.length > 0 && <p>Committee &amp; Leaders: {plan.missingLeaders.join(", ")}</p>}
          {plan.missingScouts.length > 0 && <p>Scouts: {plan.missingScouts.join(", ")}</p>}
        </>
      )}

      {unchanged.length > 0 && (
        <details className="den-group">
          <summary className="den-toggle">Already up to date ({unchanged.length})</summary>
          <MatchTable rows={unchanged} />
        </details>
      )}

      {result?.error && (
        <div className="form-error" role="alert">
          {result.error}
        </div>
      )}
      {changing.length > 0 && (
        <form action={applyAction} style={{ marginTop: 12 }}>
          <button type="submit" className="btn btn-primary" disabled={applying}>
            {applying ? "Saving…" : `Apply ${dateCount} Date${dateCount === 1 ? "" : "s"}`}
          </button>
        </form>
      )}
    </div>
  );
}

function MatchTable({ title, rows, showChanges }: { title?: string; rows: RosterMatch[]; showChanges?: boolean }) {
  return (
    <>
      {title && (
        <h4>
          {title} ({rows.length})
        </h4>
      )}
      <div className="table-scroll" style={{ marginBottom: 12 }}>
        <table className="data-table">
          <thead>
            <tr>
              <th>On the roster</th>
              <th>In the portal</th>
              {showChanges && <th>Changes</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((m) => (
              <tr key={m.row.line}>
                <td>
                  {m.row.firstName} {m.row.lastName}
                  <span className="attendance-detail">{m.row.kind === "scout" ? "Scout" : "Adult"}</span>
                </td>
                <td data-label="In the portal">
                  {/* One block: on phones the cell is a label/value row, and loose children sit side by side. */}
                  <div>
                    {m.match!.name}
                    <span className="attendance-detail">Matched by {HOW_LABEL[m.match!.how]}</span>
                  </div>
                </td>
                {showChanges && (
                  <td data-label="Changes">
                    <div>
                      {m.changes.map((c) => (
                        <span key={c.field} className="attendance-detail">
                          {FIELD_LABEL[c.field]}: {show(c.from)} → <strong>{show(c.to)}</strong>
                        </span>
                      ))}
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
