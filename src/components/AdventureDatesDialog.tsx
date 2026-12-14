"use client";

import { useEffect, useRef, useState } from "react";
import { todayDateOnlyString } from "@/lib/dateOnly";

export type AdventureDates = { completedDate: string; awardedDate: string | null; note: string | null };

/** Same limit as the server (MAX_ADVANCEMENT_NOTE). */
const MAX_NOTE = 300;

/*
 * Prompts for the two dates that go with a completed adventure. Mounting it
 * opens it (the parent renders it only while a row is being edited), so the
 * close paths all run through onCancel/onSave rather than an `open` prop.
 */
export default function AdventureDatesDialog({
  scoutName,
  adventureName,
  initial,
  initialNote = null,
  onSave,
  onCancel,
}: {
  scoutName: string;
  adventureName: string;
  /** Null when the box was just checked — a fresh completion defaults to today. */
  initial: { completedDate: string | null; awardedDate: string | null } | null;
  /** The record's note ("Completed at Camp Conron"), editable here. */
  initialNote?: string | null;
  onSave: (dates: AdventureDates) => void;
  onCancel: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const savedRef = useRef(false);
  const [completedDate, setCompletedDate] = useState(initial?.completedDate ?? todayDateOnlyString());
  const [awardedDate, setAwardedDate] = useState(initial?.awardedDate ?? "");
  const [note, setNote] = useState(initialNote ?? "");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // React's dev double-run (and a fast remount) can find it already open;
    // showModal() on an open dialog throws.
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!completedDate) {
      setError("Enter the date the scout finished this adventure.");
      return;
    }
    if (awardedDate && awardedDate < completedDate) {
      setError("The award date can't be before the completion date.");
      return;
    }
    const today = todayDateOnlyString();
    if (completedDate > today || (awardedDate && awardedDate > today)) {
      setError("Dates can't be in the future.");
      return;
    }
    if (note.trim().length > MAX_NOTE) {
      setError(`Keep the note to ${MAX_NOTE} characters or fewer.`);
      return;
    }
    savedRef.current = true;
    onSave({ completedDate, awardedDate: awardedDate || null, note: note.trim() || null });
  }

  return (
    <dialog
      ref={dialogRef}
      className="dates-dialog"
      // Fires on Esc and on a backdrop dismiss; a save unmounts us first.
      onClose={() => {
        if (!savedRef.current) onCancel();
      }}
      // A tap on the dimmed backdrop cancels, like Esc. The padding is on the
      // form inside, so a tap in the card's own margin isn't the backdrop.
      onClick={(e) => {
        if (e.target === dialogRef.current) dialogRef.current?.close();
      }}
    >
      <form onSubmit={handleSubmit}>
        <div className="eyebrow">{scoutName}</div>
        <h3>{adventureName}</h3>

        <div className="form-field">
          <label htmlFor="adv-completed-date">Date Completed</label>
          <input
            id="adv-completed-date"
            type="date"
            required
            max={todayDateOnlyString()}
            value={completedDate}
            onChange={(e) => {
              setCompletedDate(e.target.value);
              setError(null);
            }}
          />
        </div>

        <div className="form-field">
          <label htmlFor="adv-awarded-date">Date Awarded (optional)</label>
          <input
            id="adv-awarded-date"
            type="date"
            max={todayDateOnlyString()}
            value={awardedDate}
            onChange={(e) => {
              setAwardedDate(e.target.value);
              setError(null);
            }}
          />
          <p className="form-note">
            Leave blank if the badge hasn&apos;t been presented yet. Both dates stay editable —
            the &ldquo;Edit dates&rdquo; link under this adventure reopens this box any time.
          </p>
        </div>

        <div className="form-field">
          <label htmlFor="adv-note">Note (optional)</label>
          <input
            id="adv-note"
            type="text"
            maxLength={MAX_NOTE}
            placeholder="e.g. Completed at Camp Conron"
            value={note}
            onChange={(e) => {
              setNote(e.target.value);
              setError(null);
            }}
          />
        </div>

        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}

        <div className="dates-dialog-actions">
          <button type="button" className="btn btn-quiet btn-small" onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary btn-small">
            Save Dates
          </button>
        </div>
        <p className="form-note dates-dialog-foot">
          Nothing is written until you press Apply Changes on the scout&apos;s card.
        </p>
      </form>
    </dialog>
  );
}
