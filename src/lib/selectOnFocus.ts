import type { FocusEvent } from "react";

/**
 * onFocus handler that selects a field's whole value, so a tap-and-type
 * replaces a pre-filled "1" or "0" instead of appending to it.
 *
 * Deferred one animation frame: iOS Safari (and some Android browsers) place
 * the caret where the finger landed *after* the focus event, which wiped out a
 * selection made inside the handler itself. setSelectionRange is the call iOS
 * honors; type="number" (and a few other types) throw on it, so fall back to
 * select() there.
 */
export function selectAllOnFocus(event: FocusEvent<HTMLInputElement>) {
  const el = event.currentTarget;
  requestAnimationFrame(() => {
    // The field may have lost focus (or unmounted) within the frame.
    if (document.activeElement !== el) return;
    try {
      el.setSelectionRange(0, el.value.length);
    } catch {
      el.select();
    }
  });
}
