"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

/**
 * The .edit-popover "Edit" button and its form, closing itself once the save
 * finishes — a bare <details> would stay open after saving, since nothing
 * tells it the save happened. If the action throws, the box stays open and
 * the error surfaces as usual. Every admin Edit popover goes through this.
 *
 * Only one is open at a time: opening another closes the rest, since each is
 * positioned off its own row and several open together pile up on top of each
 * other. An open box also closes on a click outside it or Escape — it covers
 * the Edit buttons of the rows beneath it, so without that the only way to
 * reach the next person is to find the open one's own Edit button again.
 *
 * An action that can turn down what was entered returns { error } instead of
 * throwing (the raffle pages: a box that's already taken). The box then stays
 * open with the message above its fields. Such a form should use SubmitButton
 * rather than SaveButton, whose "Saved ✓" would follow a refusal too.
 */
export default function EditPopover({
  action,
  children,
  label = "Edit",
}: {
  action: (formData: FormData) => Promise<void | { error?: string }>;
  children: React.ReactNode;
  /** The trigger button's text, for a popover that isn't an edit ("Payment", "Void"). */
  label?: string;
}) {
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function saveAndClose(formData: FormData) {
    const result = await action(formData);
    if (result?.error) {
      setError(result.error);
      return;
    }
    setError(null);
    if (detailsRef.current) detailsRef.current.open = false;
  }

  function handleToggle() {
    const me = detailsRef.current;
    if (!me) return;
    setIsOpen(me.open);
    if (!me.open) return;
    document.querySelectorAll<HTMLDetailsElement>("details.edit-popover[open]").forEach((other) => {
      if (other !== me) other.open = false;
    });
  }

  function close() {
    if (detailsRef.current) detailsRef.current.open = false;
  }

  // On a desktop-width screen the box hangs from the right edge of its Edit
  // button; when that button sits near the left of the screen the box would
  // run off the left edge, so it hangs from the button's left edge instead.
  // (Narrower and touch screens show it as a bottom sheet — see globals.css.)
  useLayoutEffect(() => {
    const form = detailsRef.current?.querySelector<HTMLElement>(":scope > form");
    if (!isOpen || !form) return;
    form.style.left = "";
    form.style.right = "";
    if (getComputedStyle(form).position !== "absolute") return;
    const trigger = detailsRef.current?.querySelector("summary")?.getBoundingClientRect();
    if (trigger && trigger.right < form.offsetWidth + 16) {
      form.style.left = "0";
      form.style.right = "auto";
    }
  }, [isOpen]);

  // Listeners only while open, so the usual case (dozens of closed Edit
  // buttons on a page) costs nothing.
  useEffect(() => {
    if (!isOpen) return;
    // pointerdown, not mousedown: iPhone/iPad Safari doesn't send mousedown
    // for a tap on most of the page, so the box never closed there.
    const onPointerDown = (e: PointerEvent) => {
      if (detailsRef.current && !detailsRef.current.contains(e.target as Node)) close();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [isOpen]);

  return (
    <details className="edit-popover" ref={detailsRef} onToggle={handleToggle}>
      <summary className="btn btn-quiet btn-small" style={{ display: "inline-block", cursor: "pointer" }}>
        {label}
      </summary>
      <form action={saveAndClose}>
        {error && (
          <div className="form-error" role="alert">
            {error}
          </div>
        )}
        {children}
        <div className="edit-popover-cancel">
          <button type="button" className="btn btn-quiet btn-small" onClick={close}>
            Cancel
          </button>
        </div>
      </form>
    </details>
  );
}
