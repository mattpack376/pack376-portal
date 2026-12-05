"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { markScoutbookAction, undoScoutbookAction, type ScoutbookSkipReason } from "@/lib/actions/scoutbook";
import { formatDateOnly, todayDateOnlyString } from "@/lib/dateOnly";
import {
  MAX_SCOUTBOOK_BATCH,
  SCOUTBOOK_STATUS_HELP,
  SCOUTBOOK_STATUS_LABELS,
  type ScoutbookItem,
  type ScoutbookStatus,
  type ScoutbookUndoToken,
} from "@/lib/scoutbookRules";
import FileExportButton from "@/components/FileExportButton";
import GroupCheckbox from "@/components/GroupCheckbox";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const STATUS_CLASS: Record<ScoutbookStatus, string> = {
  NOT_ENTERED: "sb-status sb-status-todo",
  AWARD_TO_ADD: "sb-status sb-status-award",
  UNCHECKED: "sb-status sb-status-warn",
  ENTERED: "sb-status sb-status-done",
};

const SKIP_TEXT: Record<ScoutbookSkipReason, string> = {
  not_earned: "unchecked in the portal since this page loaded",
  already_entered: "already marked entered",
  not_marked: "wasn't marked",
};

type Notice =
  | { kind: "success"; text: string; skipped: { key: string; name: string; scoutName: string; reason: ScoutbookSkipReason }[]; undo: ScoutbookUndoToken | null }
  | { kind: "error"; text: string };

type ScoutGroup = { scoutId: string; name: string; scouterId: string | null; scoutState: string | null; items: ScoutbookItem[] };
type DenGroup = { denId: string; denName: string; scouts: ScoutGroup[]; count: number };

function groupItems(items: readonly ScoutbookItem[]): DenGroup[] {
  const dens: DenGroup[] = [];
  for (const item of items) {
    let den = dens.at(-1);
    if (!den || den.denId !== item.denId) dens.push((den = { denId: item.denId, denName: item.denName, scouts: [], count: 0 }));
    let scout = den.scouts.at(-1);
    if (!scout || scout.scoutId !== item.scoutId) {
      den.scouts.push(
        (scout = { scoutId: item.scoutId, name: `${item.firstName} ${item.lastName}`, scouterId: item.scouterId, scoutState: item.scoutState, items: [] }),
      );
    }
    scout.items.push(item);
    den.count++;
  }
  return dens;
}

/**
 * Scoutbook Plus Sync: tick what has been typed into Scoutbook Plus and mark
 * it entered, with Undo. `canMark` is false for a Den Leader, who gets the
 * list and the CSV but no checkboxes.
 */
export default function ScoutbookSyncView({
  items,
  canMark,
  exportQuery,
  hasFilters,
}: {
  items: ScoutbookItem[];
  canMark: boolean;
  exportQuery: string;
  hasFilters: boolean;
}) {
  const router = useRouter();
  const today = todayDateOnlyString();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [enteredOn, setEnteredOn] = useState(today);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [isPending, startTransition] = useTransition();

  const groups = useMemo(() => groupItems(items), [items]);
  const byKey = useMemo(() => new Map(items.map((i) => [i.key, i])), [items]);
  const chosen = [...selected].map((k) => byKey.get(k)).filter((i): i is ScoutbookItem => !!i);
  const toMark = chosen.filter((i) => i.status !== "ENTERED" && i.status !== "UNCHECKED");
  const toClear = chosen.filter((i) => i.recordedAt);
  const dateProblem = !enteredOn ? "Enter the date you entered them in Scoutbook Plus." : enteredOn > today ? "The date can't be in the future." : null;

  const setKeys = (keys: string[], on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      for (const k of keys) {
        if (on) next.add(k);
        else next.delete(k);
      }
      return next;
    });

  function run(mode: "mark" | "clear", list: ScoutbookItem[]) {
    if (list.length > MAX_SCOUTBOOK_BATCH) {
      setNotice({ kind: "error", text: `That's too many at once — ${MAX_SCOUTBOOK_BATCH} at most. Do them a den at a time.` });
      return;
    }
    if (mode === "clear" && !window.confirm(`Clear the Scoutbook Plus mark on ${plural(list.length, "item")}? They go back on the to-enter list.`)) return;
    setNotice(null);
    startTransition(async () => {
      try {
        const result = await markScoutbookAction(
          list.map((i) => ({ scoutId: i.scoutId, key: i.key })),
          mode,
          mode === "mark" ? enteredOn : null,
        );
        if (!result.ok) {
          setNotice({ kind: "error", text: result.error });
          return;
        }
        const done = new Set(result.changedKeys);
        setSelected((prev) => new Set([...prev].filter((k) => !done.has(k))));
        setNotice({
          kind: "success",
          text:
            mode === "mark"
              ? `Marked ${plural(result.changed, "item")} entered in Scoutbook Plus for ${plural(result.scouts, "scout")}.`
              : `Cleared the mark on ${plural(result.changed, "item")}.`,
          skipped: result.skipped,
          undo: result.undo,
        });
        router.refresh();
      } catch {
        setNotice({ kind: "error", text: "That didn't save — check your connection and try again." });
      }
    });
  }

  function handleUndo(token: ScoutbookUndoToken) {
    setNotice(null);
    startTransition(async () => {
      try {
        const result = await undoScoutbookAction(token);
        if (!result.ok) {
          setNotice({ kind: "error", text: result.error });
          return;
        }
        setNotice({
          kind: "success",
          text:
            `Undone — ${plural(result.restored, "item")} put back.` +
            (result.changedSince > 0 ? ` ${plural(result.changedSince, "item was", "items were")} changed since and left alone.` : ""),
          skipped: [],
          undo: null,
        });
        router.refresh();
      } catch {
        setNotice({ kind: "error", text: "Undo failed — check your connection and try again." });
      }
    });
  }

  return (
    <>
      {notice && (
        <div className={`${notice.kind === "error" ? "form-error" : "form-success"} pa-notice`} role={notice.kind === "error" ? "alert" : "status"}>
          <span>{notice.text}</span>
          {notice.kind === "success" && notice.undo && (
            <button type="button" className="btn btn-quiet btn-small" disabled={isPending} onClick={() => handleUndo(notice.undo!)}>
              {isPending ? "Undoing…" : "Undo"}
            </button>
          )}
          {notice.kind === "success" && notice.skipped.length > 0 && (
            <ul className="pa-skip-list">
              {notice.skipped.map((s) => (
                <li key={s.key}>
                  Skipped {s.scoutName} — {s.name}: {SKIP_TEXT[s.reason]}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {canMark && items.length > 0 && (
        <div className="info-card no-print pa-bar">
          <div className="form-row" style={{ marginBottom: 0, alignItems: "flex-end" }}>
            <div className="form-field">
              <label htmlFor="sb-date">Entered in Scoutbook Plus on</label>
              <input id="sb-date" type="date" required max={today} value={enteredOn} disabled={isPending} onChange={(e) => setEnteredOn(e.target.value)} />
            </div>
            <div className="form-field" style={{ flexGrow: 0 }}>
              <button
                type="button"
                className="btn btn-primary btn-small"
                disabled={isPending || toMark.length === 0 || !!dateProblem}
                onClick={() => run("mark", toMark)}
              >
                {isPending ? "Saving…" : `Mark ${plural(toMark.length, "item")} Entered`}
              </button>
            </div>
            {toClear.length > 0 && (
              <div className="form-field" style={{ flexGrow: 0 }}>
                <button type="button" className="btn btn-quiet btn-small" disabled={isPending} onClick={() => run("clear", toClear)}>
                  Clear Mark ({toClear.length})
                </button>
              </div>
            )}
          </div>
          {dateProblem && <p className="form-error" style={{ marginBottom: 0 }}>{dateProblem}</p>}
          <div className="segmented pa-bar-tools" style={{ marginBottom: 0, alignItems: "center" }}>
            <GroupCheckbox
              keys={items.map((i) => i.key)}
              selected={selected}
              onChange={setKeys}
              disabled={isPending}
              label={`Select all shown (${items.length})`}
            />
            {chosen.length > 0 && (
              <button type="button" className="btn-link" disabled={isPending} onClick={() => setSelected(new Set())}>
                Clear selection ({chosen.length})
              </button>
            )}
          </div>
        </div>
      )}

      <div className="segmented no-print pa-view-switch">
        <FileExportButton className="btn btn-quiet btn-small" href={`/api/awards/scoutbook${exportQuery ? `?${exportQuery}` : ""}`} label="Scoutbook CSV" />
      </div>

      {items.length === 0 && (
        <div className="info-card">
          {hasFilters ? "Nothing matches these filters." : "All caught up — everything earned here is marked as entered in Scoutbook Plus."}
        </div>
      )}

      {groups.map((den) => (
        <section key={den.denId} className="pa-den">
          <div className="pa-den-head">
            <h3>
              {den.denName} <span className="badge-pill badge-den badge-count">{den.count}</span>
            </h3>
            {canMark && (
              <GroupCheckbox
                keys={den.scouts.flatMap((s) => s.items.map((i) => i.key))}
                selected={selected}
                onChange={setKeys}
                disabled={isPending}
                label="Select all in this den"
              />
            )}
          </div>
          <div className="pa-scout-grid">
            {den.scouts.map((scout) => (
              <div key={scout.scoutId} className="scout-card pa-scout sb-scout">
                <div className="sb-scout-head">
                  {canMark ? (
                    <GroupCheckbox
                      keys={scout.items.map((i) => i.key)}
                      selected={selected}
                      onChange={setKeys}
                      disabled={isPending}
                      label={`${scout.name} (${scout.items.length})`}
                    />
                  ) : (
                    <strong>
                      {scout.name} ({scout.items.length})
                    </strong>
                  )}
                  <span className="sb-id">
                    {scout.scouterId ? (
                      `BSA ID ${scout.scouterId}`
                    ) : (
                      <>
                        <span className="aa-tag sb-missing-id">No Scouter ID#</span>
                        <span className="sb-status-help">Add it on the scout&apos;s admin page so Scoutbook Plus can be matched.</span>
                      </>
                    )}
                    {scout.scoutState && <span className="aa-tag">{scout.scoutState}</span>}
                  </span>
                </div>
                <ul className="pa-items">
                  {scout.items.map((item) => {
                    const body = (
                      <span>
                        <span className="pa-item-name">{item.itemName}</span>
                        <span className="form-note">
                          {item.typeLabel} · earned {item.earnedDate ? formatDateOnly(item.earnedDate) : "—"}
                          {item.awardedDate && ` · awarded ${formatDateOnly(item.awardedDate)}`}
                        </span>
                        <span className={STATUS_CLASS[item.status]}>
                          {SCOUTBOOK_STATUS_LABELS[item.status]}
                          {item.recordedAt && ` · ${formatDateOnly(item.recordedAt)}${item.recordedBy ? ` by ${item.recordedBy}` : ""}`}
                        </span>
                        {/* Spelled out for the two that need a fix: touch screens never show a title tooltip. */}
                        {(item.status === "AWARD_TO_ADD" || item.status === "UNCHECKED") && (
                          <span className="sb-status-help">{SCOUTBOOK_STATUS_HELP[item.status]}</span>
                        )}
                        {item.note && <span className="record-note">{item.note}</span>}
                      </span>
                    );
                    return (
                      <li key={item.key}>
                        {canMark ? (
                          <label>
                            <input
                              type="checkbox"
                              checked={selected.has(item.key)}
                              disabled={isPending}
                              aria-label={`${item.itemName} for ${scout.name}`}
                              onChange={(e) => setKeys([item.key], e.currentTarget.checked)}
                            />
                            {body}
                          </label>
                        ) : (
                          <div className="sb-readonly-item">{body}</div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        </section>
      ))}
    </>
  );
}
