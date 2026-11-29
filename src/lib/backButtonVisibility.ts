"use client";

/*
 * Whether the person has hidden the floating Back button (FloatingBackButton's
 * ×). Per device, kept across visits. The header menu offers "Show Back
 * button" while it's hidden, so both read the same flag here and hear about
 * changes made by the other — or by another tab, through the storage event.
 */
import { useSyncExternalStore } from "react";

const HIDDEN_KEY = "pack376-portal-back-hidden";
const CHANGE_EVENT = "pack376-portal-back-visibility";

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

function isHidden(): boolean {
  try {
    return window.localStorage.getItem(HIDDEN_KEY) === "1";
  } catch {
    return false; // storage blocked: the button just shows
  }
}

export function setBackButtonHidden(hidden: boolean) {
  try {
    if (hidden) window.localStorage.setItem(HIDDEN_KEY, "1");
    else window.localStorage.removeItem(HIDDEN_KEY);
  } catch {
    // storage blocked: the change can't stick, and the button stays as it was
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** True while hidden. The server render (and first client render) assume shown. */
export function useBackButtonHidden(): boolean {
  return useSyncExternalStore(subscribe, isHidden, () => false);
}
