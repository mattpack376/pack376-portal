/*
 * Arrow of Light Duty to God is kept exactly as scouting.org publishes it: no
 * religious-emblem alternative (no requirementsNote, so the audit's
 * hasAlternative is false) and all three requirements needed.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

type Adventure = { portalName: string; note?: string; pick: number | null; requirements: unknown[] };

describe("AOL Duty to God", () => {
  it("has no alternative and needs all three requirements", () => {
    const file = JSON.parse(readFileSync(path.join(process.cwd(), "prisma", "advancement-requirements", "aol.json"), "utf8"));
    const duty = (file.adventures as Adventure[]).find((a) => a.portalName === "Duty to God");
    assert.ok(duty);
    assert.equal(duty.note, undefined, "hasAlternative = false");
    assert.equal(duty.pick, null);
    assert.equal(duty.requirements.length, 3);
  });
});
