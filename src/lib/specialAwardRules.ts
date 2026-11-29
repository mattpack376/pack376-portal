import type { SpecialAwardCategory } from "@/generated/prisma/enums";
import { isDateOnlyString } from "@/lib/dateOnly";

/*
 * Special awards (model ScoutSpecialAward): religious emblems, the Recruiter
 * strip, pack awards. Pure rules — the labels and the checks on the add/edit
 * form — so they can be unit tested; the writes are in
 * src/lib/actions/specialAwards.ts.
 */

export const SPECIAL_AWARD_CATEGORIES = ["RELIGIOUS_EMBLEM", "RECRUITER", "PACK_AWARD", "OTHER"] as const satisfies readonly SpecialAwardCategory[];

export const SPECIAL_AWARD_CATEGORY_LABELS: Record<SpecialAwardCategory, string> = {
  RELIGIOUS_EMBLEM: "Religious emblem",
  RECRUITER: "Recruiter strip",
  PACK_AWARD: "Pack award",
  OTHER: "Other recognition",
};

export const MAX_SPECIAL_AWARD_NAME = 120;
export const MAX_SPECIAL_AWARD_NOTE = 300;

export type SpecialAwardInput = {
  name: string;
  category: SpecialAwardCategory;
  /** YYYY-MM-DD. */
  earnedDate: string;
  awardedDate: string | null;
  note: string | null;
};

/** The add/edit form's fields, checked. `today` is YYYY-MM-DD in the pack's time zone. */
export function readSpecialAwardForm(
  get: (name: string) => unknown,
  today: string,
): { ok: true; value: SpecialAwardInput } | { ok: false; error: string } {
  const text = (name: string) => {
    const v = get(name);
    return typeof v === "string" ? v.trim() : "";
  };
  const name = text("name");
  const category = text("category");
  const earnedDate = text("earnedDate");
  const awardedDate = text("awardedDate");
  const note = text("note");
  if (!name) return { ok: false, error: "Enter the award's name." };
  if (name.length > MAX_SPECIAL_AWARD_NAME) return { ok: false, error: `Keep the name to ${MAX_SPECIAL_AWARD_NAME} characters or fewer.` };
  if (!(SPECIAL_AWARD_CATEGORIES as readonly string[]).includes(category)) return { ok: false, error: "Choose what kind of award it is." };
  if (!earnedDate) return { ok: false, error: "Enter the date it was earned." };
  if (!isDateOnlyString(earnedDate)) return { ok: false, error: "That earned date isn't a real date." };
  if (earnedDate > today) return { ok: false, error: "The earned date can't be in the future." };
  if (awardedDate) {
    if (!isDateOnlyString(awardedDate)) return { ok: false, error: "That award date isn't a real date." };
    if (awardedDate > today) return { ok: false, error: "The award date can't be in the future." };
    if (awardedDate < earnedDate) return { ok: false, error: "The award date can't be before it was earned." };
  }
  if (note.length > MAX_SPECIAL_AWARD_NOTE) return { ok: false, error: `Keep the note to ${MAX_SPECIAL_AWARD_NOTE} characters or fewer.` };
  return {
    ok: true,
    value: { name, category: category as SpecialAwardCategory, earnedDate, awardedDate: awardedDate || null, note: note || null },
  };
}

/** One special award as the den card, Parent Dashboard and transcript show it. */
export type SpecialAwardView = {
  id: string;
  name: string;
  category: SpecialAwardCategory;
  categoryLabel: string;
  earnedDate: string;
  awardedDate: string | null;
  note: string | null;
};
