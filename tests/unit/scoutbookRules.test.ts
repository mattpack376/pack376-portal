/*
 * Scoutbook Plus Sync rules: where an item stands, the filters, the CSV a
 * leader types from (formula-safe once through toCsv), and the mark/undo
 * request checks.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { toCsv } from "@/lib/csv";
import {
  MAX_SCOUTBOOK_BATCH,
  filterScoutbookItems,
  parseScoutbookFilters,
  parseScoutbookKey,
  readScoutbookRequest,
  readScoutbookUndo,
  sameScoutbookState,
  scoutbookCsvRows,
  scoutbookDate,
  scoutbookFilename,
  scoutbookQuery,
  scoutbookStatus,
  sortScoutbookItems,
  type ScoutbookItem,
} from "@/lib/scoutbookRules";

const TODAY = "2026-11-28";
let n = 0;
function item(overrides: Partial<ScoutbookItem> = {}): ScoutbookItem {
  n += 1;
  return {
    key: `a:rec${n}`,
    kind: "adventure",
    scoutId: `s${n}`,
    firstName: "Avery",
    lastName: `Lee${n}`,
    scouterId: "12345678",
    denId: "wolf1",
    denName: "Wolf 1 Den",
    scoutState: null,
    rank: "WOLF",
    itemName: "Paws on the Path",
    typeLabel: "Required adventure",
    sortOrder: 2,
    earnedDate: "2026-10-09",
    awardedDate: null,
    note: null,
    recordedAt: null,
    recordedBy: null,
    status: "NOT_ENTERED",
    ...overrides,
  };
}

describe("scoutbook: status", () => {
  it("works out each state", () => {
    assert.equal(scoutbookStatus({ earned: false, awardedDate: null, recordedAt: null, awardRecorded: false }), null);
    assert.equal(scoutbookStatus({ earned: false, awardedDate: null, recordedAt: "2026-10-01", awardRecorded: false }), "UNCHECKED");
    assert.equal(scoutbookStatus({ earned: true, awardedDate: "2026-10-20", recordedAt: null, awardRecorded: false }), "NOT_ENTERED");
    assert.equal(scoutbookStatus({ earned: true, awardedDate: "2026-10-20", recordedAt: "2026-10-10", awardRecorded: false }), "AWARD_TO_ADD");
    assert.equal(scoutbookStatus({ earned: true, awardedDate: null, recordedAt: "2026-10-10", awardRecorded: false }), "ENTERED");
    assert.equal(scoutbookStatus({ earned: true, awardedDate: "2026-10-20", recordedAt: "2026-10-21", awardRecorded: true }), "ENTERED");
  });
});

describe("scoutbook: filters", () => {
  it("defaults to the to-do list and round-trips through the query string", () => {
    const f = parseScoutbookFilters({});
    assert.deepEqual(f, { denId: null, type: "all", status: "todo", missingId: false });
    assert.equal(scoutbookQuery(f).toString(), "");
    const g = parseScoutbookFilters({ denId: "d1", type: "special", status: "entered", missingId: "1" });
    assert.deepEqual(parseScoutbookFilters(Object.fromEntries(scoutbookQuery(g))), g);
    assert.deepEqual(parseScoutbookFilters({ type: "bogus", status: "x", denId: "x".repeat(65) }), f);
  });

  it("filters by den, type, status and missing ID", () => {
    const items = [
      item(),
      item({ kind: "rank", key: "r:x", status: "ENTERED", recordedAt: "2026-11-01" }),
      item({ kind: "special", key: "s:x", denId: "bear1", scouterId: null, status: "AWARD_TO_ADD" }),
    ];
    const f = parseScoutbookFilters({});
    assert.equal(filterScoutbookItems(items, f).length, 2, "entered is left off the to-do list");
    assert.equal(filterScoutbookItems(items, { ...f, status: "entered" }).length, 1);
    assert.equal(filterScoutbookItems(items, { ...f, status: "all", type: "special" })[0].key, "s:x");
    assert.equal(filterScoutbookItems(items, { ...f, missingId: true })[0].key, "s:x");
    assert.equal(filterScoutbookItems(items, { ...f, denId: "wolf1" }).length, 1);
  });

  it("sorts den, then last name, then badge before adventures before special awards", () => {
    const a = item({ lastName: "B", scoutId: "x", kind: "special", key: "s:1", sortOrder: 10_000 });
    const b = item({ lastName: "B", scoutId: "x", kind: "rank", key: "r:1", sortOrder: -1 });
    const c = item({ lastName: "B", scoutId: "x", key: "a:1" });
    const d = item({ lastName: "A", scoutId: "y" });
    const e = item({ lastName: "A", scoutId: "z", denId: "bear1" });
    const sorted = sortScoutbookItems([a, b, c, d, e], new Map([["wolf1", 0], ["bear1", 1]]));
    assert.deepEqual(sorted.map((i) => i.key), [d.key, "r:1", "a:1", "s:1", e.key]);
  });
});

describe("scoutbook: CSV", () => {
  it("lays out the columns Scoutbook Plus needs, with MM/DD/YYYY dates and a missing-ID flag", () => {
    const rows = scoutbookCsvRows([item({ awardedDate: "2026-11-02" }), item({ scouterId: null })]);
    assert.deepEqual(rows[0].slice(0, 8), ["BSA Member ID", "Scout Name", "Den", "Rank", "Adventure / Award", "Type", "Date Earned", "Date Awarded"]);
    assert.equal(rows[1][0], "12345678");
    assert.match(String(rows[1][1]), /^Lee\d+, Avery$/);
    assert.equal(rows[1][6], "10/09/2026");
    assert.equal(rows[1][7], "11/02/2026");
    assert.equal(rows[1].at(-1), "");
    assert.equal(rows[2].at(-1), "MISSING");
    assert.equal(scoutbookDate(null), "");
  });

  it("neutralizes typed-in text that looks like a formula", () => {
    const csv = toCsv(scoutbookCsvRows([item({ firstName: "=HYPERLINK(\"x\")", note: "+1 bonus", itemName: "@sum" })]));
    assert.ok(!/(^|,)"?[=+@]/m.test(csv.split("\n")[1]), csv);
  });

  it("names the file after what's in it", () => {
    assert.equal(scoutbookFilename(parseScoutbookFilters({}), TODAY), "pack376-scoutbook-to-enter-2026-11-28.csv");
    assert.equal(scoutbookFilename(parseScoutbookFilters({ status: "all" }), TODAY), "pack376-scoutbook-all-2026-11-28.csv");
  });
});

describe("scoutbook: requests", () => {
  const ref = (key: string, scoutId = "s1") => ({ scoutId, key });

  it("parses item keys", () => {
    assert.deepEqual(parseScoutbookKey("a:abc"), { kind: "adventure", id: "abc" });
    assert.deepEqual(parseScoutbookKey("r:abc"), { kind: "rank", id: "abc" });
    assert.deepEqual(parseScoutbookKey("s:abc"), { kind: "special", id: "abc" });
    for (const bad of ["x:abc", "a:", "abc", `a:${"x".repeat(63)}`]) assert.equal(parseScoutbookKey(bad), null, bad);
  });

  it("needs a real, past date to mark, none to clear, and dedupes items", () => {
    const r = readScoutbookRequest([ref("a:1", "s2"), ref("a:1", "s2"), ref("r:2")], "mark", "2026-11-27", TODAY);
    assert.ok(r.ok);
    assert.equal(r.request.items.length, 2);
    assert.deepEqual(r.request.scoutIds, ["s1", "s2"]);
    assert.match((readScoutbookRequest([ref("a:1")], "mark", "", TODAY) as { error: string }).error, /date/);
    assert.match((readScoutbookRequest([ref("a:1")], "mark", "2026-11-29", TODAY) as { error: string }).error, /future/);
    const clear = readScoutbookRequest([ref("a:1")], "clear", "garbage", TODAY);
    assert.ok(clear.ok);
    assert.equal(clear.request.date, null);
  });

  it("refuses bad modes, empty or oversized lists, and malformed items", () => {
    assert.equal(readScoutbookRequest([ref("a:1")], "delete", null, TODAY).ok, false);
    assert.match((readScoutbookRequest([], "clear", null, TODAY) as { error: string }).error, /Tick at least one/);
    const many = Array.from({ length: MAX_SCOUTBOOK_BATCH + 1 }, (_, i) => ref(`a:${i}`));
    assert.match((readScoutbookRequest(many, "clear", null, TODAY) as { error: string }).error, /too many/);
    assert.equal(readScoutbookRequest([{ scoutId: "s1", key: "z:1" }], "clear", null, TODAY).ok, false);
    assert.equal(readScoutbookRequest(["a:1"], "clear", null, TODAY).ok, false);
  });

  it("reads an undo token and refuses a tampered one", () => {
    const before = { recordedAt: null, byUserId: null, awardRecorded: false };
    const after = { recordedAt: "2026-11-27", byUserId: "u1", awardRecorded: true };
    const r = readScoutbookUndo({ items: [{ scoutId: "s1", key: "a:1", before, after }] });
    assert.ok(r.ok);
    assert.deepEqual(r.scoutIds, ["s1"]);
    assert.equal(readScoutbookUndo({ items: [] }).ok, false);
    assert.equal(readScoutbookUndo({ items: [{ scoutId: "s1", key: "a:1", before, after: { ...after, recordedAt: "nope" } }] }).ok, false);
    assert.equal(readScoutbookUndo({ items: [{ scoutId: "s1", key: "a:1", before, after: { ...after, awardRecorded: "yes" } }] }).ok, false);
    assert.ok(sameScoutbookState(after, { ...after }));
    assert.ok(!sameScoutbookState(after, before));
  });
});
