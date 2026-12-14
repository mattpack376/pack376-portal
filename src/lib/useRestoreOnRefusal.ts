"use client";

import { useEffect, type RefObject } from "react";
import { restoreFormEntries } from "@/lib/restoreFormEntries";

/** An action's result, plus what was submitted when it was turned down. */
export type WithEntries<S> = S & { entries?: FormData };

/**
 * Wraps a useActionState action so a refusal ({ error }) carries the
 * submitted FormData along, for useRestoreOnRefusal to put back.
 */
export function keepEntriesOnError<S extends { error?: string }>(
  action: (previous: S, formData: FormData) => Promise<S>,
): (previous: WithEntries<S>, formData: FormData) => Promise<WithEntries<S>> {
  return async (previous, formData) => {
    const result = await action(previous, formData);
    return result?.error ? { ...result, entries: formData } : result;
  };
}

/**
 * React 19 empties a `<form action={…}>` after every submit, a refusal too,
 * so a "pick a later date" message would come back over a blank form. This
 * puts what was entered back once the refusal has rendered. It waits a tick
 * so it lands after React's reset and after the remounted fields' own
 * effects (see TripAdminForm). `state` is a new object for every result, so
 * the same message twice in a row is handled both times.
 */
export function useRestoreOnRefusal(formRef: RefObject<HTMLFormElement | null>, state: { error?: string; entries?: FormData }) {
  useEffect(() => {
    const entries = state.entries;
    if (!state.error || !entries) return;
    const timer = setTimeout(() => {
      if (formRef.current) restoreFormEntries(formRef.current, entries);
    }, 0);
    return () => clearTimeout(timer);
  }, [formRef, state]);
}
