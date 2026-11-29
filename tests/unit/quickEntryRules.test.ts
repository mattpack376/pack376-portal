/*
 * Den Quick Entry's request check: everything is validated before the action
 * reads the database — ids, the date (real, not in the future), the note's
 * length, requirement mode, and the scout list (sorted and deduped, capped).
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MAX_QUICK_ENTRY_SCOUTS, QUICK_ENTRY_SKIP_TEXT, readQuickEntryRequest } from "@/lib/quickEntryRules";

const TODAY = "2026-11-28";
const base = {
  denId: "den1",
  adventureId: "adv1",
  requirementIds: null,
  date: "2026-11-27",
  note: null,
  scoutIds: ["s2", "s1"],
  completeAdventure: false,
};
const read = (overrides: Record<string, unknown> = {}) => readQuickEntryRequest({ ...base, ...overrides }, TODAY);

describe("quick entry: request", () => {
  it("accepts a whole-adventure entry and sorts and dedupes the scouts", () => {
    const r = read({ scoutIds: ["s2", "s1", "s2"] });
    assert.ok(r.ok);
    assert.deepEqual(r.request.scoutIds, ["s1", "s2"]);
    assert.equal(r.request.requirementIds, null);
  });

  it("accepts requirements mode with complete-the-adventure, deduping requirement ids", () => {
    const r = read({ requirementIds: ["r1", "r1", "r2"], completeAdventure: true });
    assert.ok(r.ok);
    assert.deepEqual([...r.request.requirementIds!].sort(), ["r1", "r2"]);
    assert.equal(r.request.completeAdventure, true);
  });

  it("refuses an empty requirement list, a future or unreal date, and no scouts", () => {
    assert.match((read({ requirementIds: [] }) as { error: string }).error, /at least one requirement/);
    assert.match((read({ date: "2026-11-29" }) as { error: string }).error, /future/);
    assert.match((read({ date: "2026-02-30" }) as { error: string }).error, /real date/);
    assert.match((read({ date: "" }) as { error: string }).error, /Enter the date/);
    assert.match((read({ scoutIds: [] }) as { error: string }).error, /at least one scout/);
  });

  it("trims the note, turns blank into none, and refuses one over 300 characters", () => {
    const r = read({ note: "  Camp Conron  " });
    assert.ok(r.ok);
    assert.equal(r.request.note, "Camp Conron");
    const blank = read({ note: "   " });
    assert.ok(blank.ok);
    assert.equal(blank.request.note, null);
    assert.match((read({ note: "x".repeat(301) }) as { error: string }).error, /300 characters/);
  });

  it("refuses malformed input without saying more than it must", () => {
    for (const bad of [null, [], "x", { ...base, denId: "" }, { ...base, adventureId: 5 }, { ...base, completeAdventure: "yes" }, { ...base, scoutIds: "s1" }, { ...base, scoutIds: ["x".repeat(65)] }]) {
      const r = readQuickEntryRequest(bad, TODAY);
      assert.equal(r.ok, false, JSON.stringify(bad)?.slice(0, 60));
    }
    const many = Array.from({ length: MAX_QUICK_ENTRY_SCOUTS + 1 }, (_, i) => `s${i}`);
    assert.equal(read({ scoutIds: many }).ok, false);
  });

  it("explains every skip reason", () => {
    assert.match(QUICK_ENTRY_SKIP_TEXT.already_complete, /earlier date kept/);
    assert.ok(QUICK_ENTRY_SKIP_TEXT.requirements_already_done);
  });
});
