/*
 * Which Google Drive database backups are kept (scripts/backup/retention.mjs):
 * the last 30 days, the first backup of each of the last 12 months, and
 * always the newest 7.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { planRetention } from "../../scripts/backup/retention.mjs";

const DAY = 24 * 60 * 60 * 1000;
const now = new Date("2026-12-11T12:00:00Z");

function nightly(days: number) {
  return Array.from({ length: days }, (_, i) => {
    const at = new Date(now.getTime() - i * DAY);
    at.setUTCHours(7, 17, 0, 0);
    return { id: at.toISOString().slice(0, 10), backupAt: at.toISOString() };
  });
}

describe("planRetention", () => {
  it("keeps everything while there are fewer than 30 days of backups", () => {
    const files = nightly(20);
    assert.deepEqual(planRetention(files, now).trash, []);
  });

  it("keeps the last 30 days plus the first backup of each of the last 12 months", () => {
    const files = nightly(500);
    const { keep, trash } = planRetention(files, now);
    const monthlies = keep.filter((id) => id.endsWith("-01"));
    // Dec 2026 back to Jan 2026: 12 months, each kept by its 1st.
    assert.deepEqual(
      monthlies.sort(),
      [
        "2026-01-01", "2026-02-01", "2026-03-01", "2026-04-01", "2026-05-01", "2026-06-01",
        "2026-07-01", "2026-08-01", "2026-09-01", "2026-10-01", "2026-11-01", "2026-12-01",
      ],
    );
    // Last 30 days (Nov 12 – Dec 11 inclusive at 07:17) + 11 older monthlies.
    const recent = keep.filter((id) => id >= "2026-11-12");
    assert.equal(recent.length, 30);
    assert.equal(keep.length, 30 + 11);
    assert.equal(trash.length, 500 - keep.length);
    assert.ok(trash.includes("2025-12-01"), "Dec 2025 is 12 months back, outside the window");
  });

  it("trashes a month's first backup once it is 12 months old", () => {
    const files = [...nightly(3), { id: "old", backupAt: "2025-12-01T07:17:00Z" }];
    // 2025-12 is 12 months before 2026-12: outside the window.
    assert.deepEqual(planRetention(files, now, { keepMin: 0 }).trash, ["old"]);
  });

  it("uses the earliest backup of a month even when a later one sorts first", () => {
    const files = [
      { id: "mid", backupAt: "2026-06-15T07:17:00Z" },
      { id: "first", backupAt: "2026-06-02T07:17:00Z" },
      { id: "late", backupAt: "2026-06-28T07:17:00Z" },
    ];
    assert.deepEqual(planRetention(files, now, { keepMin: 0 }).trash.sort(), ["late", "mid"]);
  });

  it("always keeps the newest 7, however old", () => {
    const files = Array.from({ length: 10 }, (_, i) => ({
      id: `f${i}`,
      backupAt: new Date(Date.UTC(2024, 0, 10 - i)).toISOString(),
    }));
    const { keep, trash } = planRetention(files, now);
    assert.deepEqual(keep, ["f0", "f1", "f2", "f3", "f4", "f5", "f6"]);
    assert.deepEqual(trash, ["f7", "f8", "f9"]);
  });

  it("never trashes a backup whose date can't be read", () => {
    const files = [
      { id: "bad", backupAt: "not a date" },
      { id: "missing", backupAt: null },
      { id: "old", backupAt: "2020-01-01T00:00:00Z" },
    ];
    assert.deepEqual(planRetention(files, now, { keepMin: 0 }).trash, ["old"]);
  });

  it("gives the same answer whatever order Drive lists the files in", () => {
    const files = nightly(400);
    const shuffled = [...files].reverse();
    assert.deepEqual(planRetention(files, now).trash.sort(), planRetention(shuffled, now).trash.sort());
  });
});
