/* The special award add/edit form's checks. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readSpecialAwardForm, SPECIAL_AWARD_CATEGORIES, SPECIAL_AWARD_CATEGORY_LABELS } from "@/lib/specialAwardRules";

const TODAY = "2026-11-28";
const form = (values: Record<string, string>) => (name: string) => values[name] ?? null;
const ok = { name: " Light of Christ ", category: "RELIGIOUS_EMBLEM", earnedDate: "2026-10-01", awardedDate: "", note: "" };
const error = (values: Record<string, string>) => {
  const r = readSpecialAwardForm(form({ ...ok, ...values }), TODAY);
  assert.equal(r.ok, false);
  return (r as { error: string }).error;
};

describe("special awards: form", () => {
  it("reads a valid award, trimming and blanking optional fields", () => {
    const r = readSpecialAwardForm(form(ok), TODAY);
    assert.deepEqual(r, {
      ok: true,
      value: { name: "Light of Christ", category: "RELIGIOUS_EMBLEM", earnedDate: "2026-10-01", awardedDate: null, note: null },
    });
  });

  it("labels every category", () => {
    for (const c of SPECIAL_AWARD_CATEGORIES) assert.ok(SPECIAL_AWARD_CATEGORY_LABELS[c]);
  });

  it("refuses a missing or too-long name, an unknown kind, and bad dates", () => {
    assert.match(error({ name: "  " }), /name/);
    assert.match(error({ name: "x".repeat(121) }), /120/);
    assert.match(error({ category: "BOGUS" }), /kind/);
    assert.match(error({ earnedDate: "" }), /earned/);
    assert.match(error({ earnedDate: "2026-13-01" }), /real date/);
    assert.match(error({ earnedDate: "2026-11-29" }), /future/);
    assert.match(error({ awardedDate: "2026-09-30" }), /before it was earned/);
    assert.match(error({ awardedDate: "2026-11-29" }), /future/);
    assert.match(error({ note: "x".repeat(301) }), /300/);
  });

  it("keeps an award date on or after the earned date", () => {
    const r = readSpecialAwardForm(form({ ...ok, awardedDate: "2026-10-01", note: "Presented at Blue & Gold" }), TODAY);
    assert.ok(r.ok);
    assert.equal(r.value.awardedDate, "2026-10-01");
    assert.equal(r.value.note, "Presented at Blue & Gold");
  });
});
