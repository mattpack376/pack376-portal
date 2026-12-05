"use client";

import { useEffect, type RefObject } from "react";

/** What a form's fields should show, by field name: text for inputs, true/false for a lone checkbox, a set of ticked values for a checkbox group. */
export type KeptFormValues = Record<string, string | boolean | ReadonlySet<string>>;

/**
 * React 19 resets a `<form action={…}>` on every submit, success or failure
 * (see the project's React 19 form-reset note): ticked boxes go back to how
 * the page drew them and typed text to its default. For a form whose fields
 * are held in state, that means a failed submit shows one thing while the
 * state (and the next submit's confirm prompt) says another.
 *
 * Call this with the state's values; after every render it puts them back
 * into the form's fields wherever a reset changed them. Run without a
 * dependency list on purpose: the reset lands in the same commit as the
 * pending render, so this effect runs right after it.
 */
export function useKeepFormValues(formRef: RefObject<HTMLFormElement | null>, values: KeptFormValues) {
  useEffect(() => {
    const form = formRef.current;
    if (!form) return;
    for (const [name, want] of Object.entries(values)) {
      const fields = form.querySelectorAll<HTMLInputElement>(`[name="${CSS.escape(name)}"]`);
      fields.forEach((field) => {
        if (typeof want === "string") {
          if (field.value !== want) field.value = want;
        } else if (typeof want === "boolean") {
          if (field.checked !== want) field.checked = want;
        } else {
          const on = want.has(field.value);
          if (field.checked !== on) field.checked = on;
        }
      });
    }
  });
}
