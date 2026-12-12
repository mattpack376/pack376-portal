/*
 * Balances & Reminders rules (src/lib/balanceRules.ts) and the two emails
 * built from them: siblings who share a parent address or a household are one
 * family, different parents are two, a family with no usable address is kept
 * (and marked) rather than dropped, paid-up and overpaid lines don't count,
 * totals add up, and every other Thursday is a summary day.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  balanceItem,
  balanceTotals,
  groupFamilies,
  isSummaryDay,
  nextSummaryDay,
  type GuestGroupBalanceInput,
  type ScoutBalanceInput,
  type TripBalanceInput,
} from "@/lib/balanceRules";
import { balanceSummaryEmail, familyBalanceReminderEmail } from "@/lib/email";
import { HOW_TO_PAY_TEXT, ZELLE_ADDRESS, ZELLE_QR_PATH } from "@/lib/paymentInstructions";

const dues = (owed: number, paid = 0) => balanceItem("dues", "2026-2027 Dues", null, owed, paid);
const event = (title: string, owed: number, paid = 0) => balanceItem("event", title, "2026-10-31", owed, paid);

function scout(id: string, last: string, emails: (string | null)[], items = [dues(10000)], householdId: string | null = null): ScoutBalanceInput {
  return {
    id,
    firstName: id,
    lastName: last,
    householdId,
    parents: emails.map((email, i) => ({ name: `${last} Parent ${i + 1}`, email })),
    items,
  };
}

const group = (scouts: ScoutBalanceInput[], guestGroups: GuestGroupBalanceInput[] = [], trips: TripBalanceInput[] = []) =>
  groupFamilies({ scouts, guestGroups, trips });

describe("groupFamilies", () => {
  it("puts siblings who share a parent email (any case or spacing) in one family", () => {
    const families = group([
      scout("Amy", "Smith", ["Mom@Example.com"]),
      scout("Ben", "Smith", [" mom@example.com ", "dad@example.com"], [dues(8000)]),
    ]);
    assert.equal(families.length, 1);
    assert.deepEqual(families[0].emails, ["dad@example.com", "mom@example.com"]);
    assert.deepEqual(families[0].scouts.map((s) => s.id), ["Amy", "Ben"]);
    assert.equal(families[0].totalCents, 18000);
  });

  it("joins a chain: A shares with B, B shares with C", () => {
    const families = group([
      scout("A", "Lee", ["one@example.com"]),
      scout("B", "Lee", ["one@example.com", "two@example.com"]),
      scout("C", "Park", ["two@example.com"]),
    ]);
    assert.equal(families.length, 1);
    assert.equal(families[0].name, "Lee / Park");
  });

  it("keeps scouts with different parents apart, even with the same last name", () => {
    const families = group([scout("A", "Jones", ["a@example.com"]), scout("B", "Jones", ["b@example.com"])]);
    assert.equal(families.length, 2);
    assert.notEqual(families[0].key, families[1].key);
  });

  it("joins siblings in the same household even with no shared email", () => {
    const families = group([
      scout("A", "Diaz", ["a@example.com"], [dues(10000)], "house-1"),
      scout("B", "Diaz", ["b@example.com"], [dues(8000)], "house-1"),
    ]);
    assert.equal(families.length, 1);
    assert.deepEqual(families[0].emails, ["a@example.com", "b@example.com"]);
  });

  it("keeps a family with no usable email, with no addresses, and counts it", () => {
    const families = group([scout("A", "Nomail", [null, "not an email", "a@b.com, c@d.com"])]);
    assert.equal(families.length, 1);
    assert.deepEqual(families[0].emails, []);
    assert.equal(balanceTotals(families).familiesWithoutEmail, 1);
  });

  it("does not link two scouts through an unusable address", () => {
    const families = group([scout("A", "X", ["broken"]), scout("B", "Y", ["broken"])]);
    assert.equal(families.length, 2);
  });

  it("leaves out paid-up and overpaid lines; a credit isn't taken off another line", () => {
    const families = group([
      scout("A", "Kim", ["k@example.com"], [dues(10000, 12000), event("Pack Night", 2500, 1000)]),
      scout("B", "Kim", ["k@example.com"], [dues(10000, 10000)]),
    ]);
    assert.equal(families.length, 1);
    assert.deepEqual(families[0].scouts.map((s) => s.id), ["A"], "a scout who owes nothing isn't listed");
    assert.deepEqual(families[0].scouts[0].items.map((i) => i.remainingCents), [1500]);
    assert.equal(families[0].totalCents, 1500);
  });

  it("drops a family that owes nothing", () => {
    assert.equal(group([scout("A", "Paid", ["p@example.com"], [dues(10000, 10000)])]).length, 0);
  });

  it("puts a parent's guest group and a trip sign-up with the family, and others on their own", () => {
    const guest = (id: string, extra: Partial<GuestGroupBalanceInput>): GuestGroupBalanceInput => ({
      id,
      familyName: `Guests ${id}`,
      addedByScoutIds: [],
      addedByEmail: null,
      addedByName: null,
      guestOfScoutId: null,
      guestOfUserEmail: null,
      guestOfUserName: null,
      item: balanceItem("guests", `Picnic guests ${id}`, "2026-11-01", 2000, 0),
      ...extra,
    });
    const families = group(
      [scout("A", "Ray", ["ray@example.com"])],
      [
        guest("g1", { addedByScoutIds: ["A"] }),
        guest("g2", { guestOfScoutId: "A" }),
        guest("g3", { addedByEmail: "Leader@Example.com", addedByName: "Leader Lou" }),
        guest("g4", {}),
      ],
      [
        { id: "t1", familyName: "Ray", contactEmail: "RAY@example.com", item: balanceItem("trip", "Camp Conron", "2026-10-09", 5000, 1000) },
        { id: "t2", familyName: "Outsider", contactEmail: "out@example.com", item: balanceItem("trip", "Camp Conron", "2026-10-09", 5000, 0) },
      ],
    );
    const ray = families.find((f) => f.name === "Ray")!;
    assert.equal(ray.otherItems.length, 3, "two guest groups and the trip");
    assert.equal(ray.totalCents, 10000 + 2000 + 2000 + 4000);
    const leader = families.find((f) => f.emails.includes("leader@example.com"))!;
    assert.deepEqual(leader.parentNames, ["Leader Lou"]);
    assert.ok(families.some((f) => f.name === "Outsider" && f.emails[0] === "out@example.com"));
    assert.ok(families.some((f) => f.name === "Guests g4" && f.emails.length === 0));
  });

  it("keeps a family's key when its balances change", () => {
    const before = group([scout("A", "Key", ["k@example.com"], [dues(10000)])]);
    const after = group([scout("A", "Key", ["k@example.com"], [dues(10000, 5000)])]);
    assert.equal(before[0].key, after[0].key);
    assert.match(before[0].key, /^[0-9a-f]{20}$/);
  });
});

describe("balanceTotals", () => {
  it("adds up families, totals by kind and families without email", () => {
    const families = group(
      [scout("A", "One", ["one@example.com"], [dues(10000, 2000), event("Trip", 3000)]), scout("B", "Two", [null], [dues(8000)])],
      [],
      [{ id: "t", familyName: "One", contactEmail: "one@example.com", item: balanceItem("trip", "Cyclones", null, 4500, 0) }],
    );
    const totals = balanceTotals(families);
    assert.equal(totals.families, 2);
    assert.equal(totals.familiesWithoutEmail, 1);
    assert.equal(totals.totalCents, 8000 + 3000 + 4500 + 8000);
    assert.deepEqual(totals.byKind, { dues: 16000, event: 3000, guests: 0, trip: 4500 });
  });
});

describe("summary schedule", () => {
  it("is every other Thursday from Dec 17, 2026", () => {
    assert.equal(isSummaryDay("2026-12-17"), true);
    assert.equal(isSummaryDay("2026-12-24"), false);
    assert.equal(isSummaryDay("2026-12-31"), true);
    assert.equal(isSummaryDay("2026-12-03"), true);
    assert.equal(isSummaryDay("2026-12-18"), false);
  });

  it("names the next summary day", () => {
    assert.equal(nextSummaryDay("2026-12-12"), "2026-12-17");
    assert.equal(nextSummaryDay("2026-12-17"), "2026-12-17");
    assert.equal(nextSummaryDay("2026-12-18"), "2026-12-31");
  });
});

describe("balance emails", () => {
  const hostile = `<img src=x onerror=alert(1)>`;
  const [family] = group([
    scout("Amy", "Smith", ["mom@example.com"], [dues(10000, 2000), event(hostile, 2500)]),
    scout("Ben", "Smith", ["mom@example.com"], [dues(8000)]),
  ]);

  it("lists each scout, the family total and How to Pay with an absolute QR image", () => {
    const email = familyBalanceReminderEmail(family);
    assert.match(email.subject, /\$185\.00 due/);
    for (const part of [email.html, email.text]) {
      assert.match(part, /Amy Smith/);
      assert.match(part, /Ben Smith/);
      assert.match(part, /Family total due: \$185\.00/);
      assert.ok(part.includes(ZELLE_ADDRESS));
    }
    assert.ok(email.html.includes(HOW_TO_PAY_TEXT.replace(/'/g, "&#39;")));
    assert.ok(email.text.includes(HOW_TO_PAY_TEXT));
    assert.match(email.html, new RegExp(`<img src="http://localhost:3000${ZELLE_QR_PATH}"`));
    assert.match(email.html, /of \$100\.00; \$20\.00 paid/);
  });

  it("escapes names and labels", () => {
    const email = familyBalanceReminderEmail(family);
    assert.ok(!email.html.includes(hostile));
    assert.ok(email.html.includes("&lt;img src=x onerror=alert(1)&gt;"));
  });

  it("the Admin summary lists each family, who it goes to and when it was last reminded", () => {
    const [noEmail] = group([scout("Cal", "Gone", [null])]);
    const families = [family, noEmail];
    const email = balanceSummaryEmail({
      families,
      totals: balanceTotals(families),
      lastReminded: new Map([[family.key, new Date("2026-12-10T15:00:00Z")]]),
    });
    assert.match(email.subject, /2 families owe \$285\.00/);
    assert.match(email.text, /mom@example\.com · Last reminded Dec 10, 2026/);
    assert.match(email.text, /No email on file · Not reminded yet/);
    assert.match(email.text, /1 family has no usable parent email/);
    assert.match(email.text, /\/portal\/admin\/balances/);
  });
});
