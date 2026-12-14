"use client";

import { useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";

/**
 * A form's submit button that asks before it submits — for the Delete/Remove
 * buttons, so one stray tap can't delete anything. Drop it into an existing
 * <form action={...}> in place of its <button type="submit">: cancelling stops
 * the submit, so the Server Action and its hidden inputs stay exactly as they
 * were. `message` should name what goes ("Delete the announcement “Popcorn
 * Sale”? …"), same as the other delete prompts.
 *
 * The question is the site's own <dialog>, not window.confirm(): in the portal
 * saved to an iPhone Home Screen, Safari's confirm() can come back without
 * showing anything, so a Delete there either did nothing or never asked.
 * Confirming submits the form with this button as the one pressed.
 */
export default function ConfirmSubmitButton({
  message,
  className,
  pendingLabel,
  children,
}: {
  message: string;
  className?: string;
  /** Shown while the action runs, e.g. "Deleting…". */
  pendingLabel: string;
  children: React.ReactNode;
}) {
  const { pending } = useFormStatus();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  // Set for the one click that confirming sends where requestSubmit is missing (Safari < 16).
  const confirmedRef = useRef(false);
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (asking && dialog && !dialog.open) dialog.showModal();
  }, [asking]);

  function confirm() {
    dialogRef.current?.close();
    setAsking(false);
    const button = buttonRef.current;
    const form = button?.form;
    if (!button || !form) return;
    if (typeof form.requestSubmit === "function") {
      form.requestSubmit(button);
    } else {
      confirmedRef.current = true;
      button.click();
    }
  }

  return (
    <>
      <button
        ref={buttonRef}
        type="submit"
        className={className}
        disabled={pending}
        onClick={(event) => {
          if (confirmedRef.current) {
            confirmedRef.current = false;
            return;
          }
          event.preventDefault();
          setAsking(true);
        }}
      >
        {pending ? pendingLabel : children}
      </button>
      {asking && (
        <dialog
          ref={dialogRef}
          className="confirm-dialog confirm-submit-dialog"
          aria-label="Please confirm"
          onClose={() => setAsking(false)}
          onClick={(event) => {
            if (event.target === dialogRef.current) dialogRef.current?.close();
          }}
        >
          <div className="confirm-submit-body">
            <p className="confirm-submit-message">{message}</p>
            <div className="confirm-submit-actions">
              {/* Cancel first and focused: Enter or a quick tap never deletes by default. */}
              <button type="button" className="btn btn-quiet" autoFocus onClick={() => dialogRef.current?.close()}>
                Cancel
              </button>
              <button type="button" className="btn btn-primary" onClick={confirm}>
                OK
              </button>
            </div>
          </div>
        </dialog>
      )}
    </>
  );
}
