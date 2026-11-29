import { isDateOnlyString } from "@/lib/dateOnly";

/*
 * Den Quick Entry: one adventure (or some of its requirements), one date,
 * many scouts. The checks on what the panel sends, before anything is read —
 * pure, so they can be unit tested; the write is quickEntryAction in
 * src/lib/actions/quickEntry.ts.
 */

/** More than any den — the request is turned away before any work. */
export const MAX_QUICK_ENTRY_SCOUTS = 60;
/** The biggest adventure has a few dozen requirements. */
export const MAX_QUICK_ENTRY_REQUIREMENTS = 60;
export const MAX_QUICK_ENTRY_NOTE = 300;

export type QuickEntryInput = {
  denId: string;
  adventureId: string;
  /** Null for "Whole adventure"; otherwise the requirements ticked (at least one). */
  requirementIds: string[] | null;
  /** YYYY-MM-DD. */
  date: string;
  note: string | null;
  scoutIds: string[];
  /** Requirements mode: also complete the adventure for every scout this finishes. */
  completeAdventure: boolean;
};

export type QuickEntryRequest = Omit<QuickEntryInput, "scoutIds"> & {
  /** Sorted and deduped — the order the action locks them in. */
  scoutIds: string[];
};

const UNREADABLE = "That entry couldn't be read. Reload the page and try again.";
const isId = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 64;

export function readQuickEntryRequest(
  raw: unknown,
  today: string,
): { ok: true; request: QuickEntryRequest } | { ok: false; error: string } {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return { ok: false, error: UNREADABLE };
  const { denId, adventureId, requirementIds, date, note, scoutIds, completeAdventure } = raw as Record<string, unknown>;
  if (!isId(denId) || !isId(adventureId)) return { ok: false, error: UNREADABLE };
  if (typeof completeAdventure !== "boolean") return { ok: false, error: UNREADABLE };

  let requirements: string[] | null = null;
  if (requirementIds !== null && requirementIds !== undefined) {
    if (!Array.isArray(requirementIds) || requirementIds.length > MAX_QUICK_ENTRY_REQUIREMENTS) return { ok: false, error: UNREADABLE };
    if (!requirementIds.every(isId)) return { ok: false, error: UNREADABLE };
    requirements = [...new Set(requirementIds as string[])];
    if (requirements.length === 0) return { ok: false, error: "Tick at least one requirement, or choose Whole adventure." };
  }

  if (typeof date !== "string" || !date) return { ok: false, error: "Enter the date it was completed." };
  if (!isDateOnlyString(date)) return { ok: false, error: "That date isn't a real date." };
  if (date > today) return { ok: false, error: "The date can't be in the future." };

  let cleanNote: string | null = null;
  if (note !== null && note !== undefined) {
    if (typeof note !== "string") return { ok: false, error: UNREADABLE };
    const trimmed = note.trim();
    if (trimmed.length > MAX_QUICK_ENTRY_NOTE) return { ok: false, error: `Keep the note to ${MAX_QUICK_ENTRY_NOTE} characters or fewer.` };
    cleanNote = trimmed || null;
  }

  if (!Array.isArray(scoutIds)) return { ok: false, error: UNREADABLE };
  if (scoutIds.length === 0) return { ok: false, error: "Tick at least one scout." };
  if (scoutIds.length > MAX_QUICK_ENTRY_SCOUTS || !scoutIds.every(isId)) return { ok: false, error: UNREADABLE };

  return {
    ok: true,
    request: {
      denId,
      adventureId,
      requirementIds: requirements,
      date,
      note: cleanNote,
      scoutIds: [...new Set(scoutIds as string[])].sort(),
      completeAdventure: requirements !== null && completeAdventure,
    },
  };
}

/** Why a scout was left as they were. */
export type QuickEntrySkipReason =
  /** The adventure was already complete (its earlier date is kept). */
  | "already_complete"
  /** Every requirement ticked was already logged. */
  | "requirements_already_done";

export const QUICK_ENTRY_SKIP_TEXT: Record<QuickEntrySkipReason, string> = {
  already_complete: "already complete — earlier date kept",
  requirements_already_done: "those requirements were already logged",
};
