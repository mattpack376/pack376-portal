/*
 * The Training & Registration tracker's date rules (src/lib/trainingRules.ts).
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  daysUntil,
  sortDigestItems,
  trainingState,
  yptCompletedFromExpiry,
  yptExpiresOn,
  type DigestItem,
} from "@/lib/trainingRules";

describe("yptCompletedFromExpiry", () => {
  it("is two years before, and round-trips through yptExpiresOn", () => {
    assert.equal(yptCompletedFromExpiry("2027-03-19"), "2025-03-19");
    for (const exp of ["2027-03-19", "2030-02-28", "2028-12-31"]) {
      assert.equal(yptExpiresOn(yptCompletedFromExpiry(exp)), exp);
    }
  });
  it("turns a February 29 expiry into February 28 when two years back isn't a leap year", () => {
    assert.equal(yptCompletedFromExpiry("2028-02-29"), "2026-02-28");
  });
});

describe("Youth Protection expiry", () => {
  it("is the same day two years later", () => {
    assert.equal(yptExpiresOn("2025-03-15"), "2027-03-15");
    assert.equal(yptExpiresOn("2026-12-31"), "2028-12-31");
  });

  it("moves a February 29 finish to February 28, never March 1", () => {
    assert.equal(yptExpiresOn("2028-02-29"), "2030-02-28");
  });

  it("keeps a February 29 two years after a leap day that lands on one", () => {
    assert.equal(yptExpiresOn("2026-02-28"), "2028-02-28");
  });
});

describe("trainingState", () => {
  const today = "2026-12-11";

  it("is Not Set with no date", () => {
    assert.equal(trainingState(null, today), "notSet");
  });

  it("stays good through the expiry day itself", () => {
    assert.equal(trainingState("2026-12-11", today), "soon");
    assert.equal(trainingState("2026-12-10", today), "expired");
  });

  it("is Expires Soon within 30 days and Current after that", () => {
    assert.equal(daysUntil("2027-01-10", today), 30);
    assert.equal(trainingState("2027-01-10", today), "soon");
    assert.equal(trainingState("2027-01-11", today), "current");
  });

  it("counts days across a daylight-saving change without drifting", () => {
    assert.equal(daysUntil("2027-03-20", "2027-03-10"), 10);
    assert.equal(daysUntil("2026-11-05", "2026-10-30"), 6);
  });
});

describe("the weekly email's order", () => {
  it("lists expired first, then expiring, each soonest first", () => {
    const item = (name: string, expiresOn: string, state: DigestItem["state"]): DigestItem => ({
      kind: "leaderYpt",
      name,
      detail: "",
      expiresOn,
      state,
    });
    const sorted = sortDigestItems([
      item("Soon later", "2027-01-05", "soon"),
      item("Expired recently", "2026-12-01", "expired"),
      item("Soon first", "2026-12-20", "soon"),
      item("Expired long ago", "2025-06-01", "expired"),
    ]);
    assert.deepEqual(
      sorted.map((i) => i.name),
      ["Expired long ago", "Expired recently", "Soon first", "Soon later"],
    );
  });
});

describe("what the weekly email lists", () => {
  it("lists expired and expiring dates, counts blanks, and leaves current ones out", async () => {
    const { trainingDigest } = await import("@/lib/trainingRules");
    const { items, notSet } = trainingDigest({
      leaders: [
        {
          name: "Jane",
          positions: "Cubmaster",
          yptExpiresOn: "2026-12-20",
          yptState: "soon",
          registrationExpiresOn: "2027-06-30",
          registrationState: "current",
        },
        {
          name: "Raj",
          positions: "Wolf Den Leader",
          yptExpiresOn: null,
          yptState: "notSet",
          registrationExpiresOn: "2026-11-30",
          registrationState: "expired",
        },
      ],
      scouts: [
        { name: "Ava Lopez", den: "Wolf Den", registrationExpiresOn: null, registrationState: "notSet" },
        { name: "Cal Ng", den: "Wolf Den", registrationExpiresOn: "2027-01-02", registrationState: "soon" },
      ],
    });
    assert.deepEqual(notSet, { leaders: 1, scouts: 1 });
    assert.deepEqual(
      items.map((i) => [i.kind, i.name, i.state]),
      [
        ["leaderRegistration", "Raj", "expired"],
        ["leaderYpt", "Jane", "soon"],
        ["scoutRegistration", "Cal Ng", "soon"],
      ],
    );
  });
});
