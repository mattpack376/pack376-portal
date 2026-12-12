/*
 * Balances & Reminders against a real database: families come out grouped
 * (siblings by a shared parent address, the sibling dues discount applied,
 * inactive scouts and Troop trip sign-ups left out); a reminder goes to every
 * parent address of the family and nobody else's; pressing Send again — the
 * same press repeated, or a new one the same day — never sends a second copy;
 * only an Admin can send, and only the master admin can send the test copy,
 * which goes to their own address alone; and the Admin summary goes to Admins
 * on summary Thursdays only. Resend is the controllable stand-in from
 * tests/doubles, which keeps Resend's idempotency-key rule; nothing is sent.
 */
import assert from "node:assert/strict";
import { afterEach, before, describe, it, mock } from "node:test";
import { withTestDatabase } from "../support/db";
import { form, resetTestState, runAs, settle, testState, type SessionUser } from "../support/context";
import { installControllableResend, resetResendControl } from "../doubles/resend";

const resend = installControllableResend();
const db = withTestDatabase("balance_reminders");
let balances: typeof import("@/lib/actions/balances");
let data: typeof import("@/lib/balanceData");
let send: typeof import("@/lib/balanceReminderSend");

let master: SessionUser;
let admin: SessionUser;
let junior: SessionUser;
let parent: SessionUser;

const YEAR = "2026-2027";

before(async () => {
  await db.ready;
  mock.method(console, "error", () => {});
  balances = await import("@/lib/actions/balances");
  data = await import("@/lib/balanceData");
  send = await import("@/lib/balanceReminderSend");

  const p = db.prisma;
  const user = (username: string, role: "ADMIN" | "JUNIOR_ADMIN" | "PARENT", email: string) =>
    p.user.create({ data: { username, passwordHash: "x", role, displayName: username, email } });
  const m = await user("mattrosen", "ADMIN", "Master@Example.com");
  const a = await user("other-admin", "ADMIN", "other-admin@example.com");
  const j = await user("some-junior", "JUNIOR_ADMIN", "junior@example.com");
  const par = await user("smith-parent", "PARENT", "mom@example.com");
  master = { id: m.id, role: "ADMIN", sessionVersion: 0 };
  admin = { id: a.id, role: "ADMIN", sessionVersion: 0 };
  junior = { id: j.id, role: "JUNIOR_ADMIN", sessionVersion: 0 };

  await p.den.create({ data: { rank: "LION", scoutingYear: "2025-2026" } });
  const den = await p.den.create({ data: { rank: "WOLF", scoutingYear: YEAR } });
  await p.duesSettings.create({ data: { scoutingYear: YEAR, amountCents: 10000 } });

  const makeScout = async (
    firstName: string,
    lastName: string,
    parents: { name: string; email: string | null; userId?: string }[],
    opts: { override?: number; active?: boolean } = {},
  ) => {
    const s = await p.scout.create({
      data: { denId: den.id, firstName, lastName, active: opts.active ?? true, parents: { create: parents } },
    });
    await p.scoutDenEnrollment.create({ data: { scoutId: s.id, denId: den.id, duesOverrideCents: opts.override ?? null } });
    return s;
  };
  // Siblings: one shared address (in another case), the younger with the $80 discount.
  const amy = await makeScout("Amy", "Smith", [
    { name: "Mom Smith", email: "Mom@Example.com", userId: par.id },
    { name: "Dad Smith", email: "dad@example.com" },
  ]);
  const ben = await makeScout("Ben", "Smith", [{ name: "Mom Smith", email: "mom@example.com" }], { override: 8000 });
  // Same last name, different parents: their own family, paid in full.
  const cal = await makeScout("Cal", "Smith", [{ name: "Other Smith", email: "other@example.com" }]);
  await p.duesPayment.create({ data: { scoutId: cal.id, scoutingYear: YEAR, amountCents: 10000, paidOn: new Date("2026-09-01") } });
  // No email on file.
  await makeScout("Dee", "Nomail", [{ name: "No Mail", email: null }]);
  // Inactive: never billed.
  await makeScout("Eli", "Gone", [{ name: "Gone Parent", email: "gone@example.com" }], { active: false });

  parent = { id: par.id, role: "PARENT", sessionVersion: 0, scoutIds: [amy.id, ben.id] };

  const ev = await p.event.create({ data: { title: "Pack Picnic", eventDate: new Date("2026-11-01") } });
  const reg = await p.eventRegistration.create({ data: { eventId: ev.id, scoutId: amy.id, amountOwedCents: 2500 } });
  await p.eventPayment.create({ data: { eventRegistrationId: reg.id, amountCents: 1000, paidOn: new Date("2026-10-20") } });
  await p.eventGuestGroup.create({
    data: { eventId: ev.id, familyName: "Smith Grandparents", adultCount: 2, amountOwedCents: 3000, addedByUserId: par.id },
  });

  const trip = await p.tripPage.create({ data: { slug: "camp-conron", title: "Camp Conron", regularPriceCents: 5000 } });
  await p.tripRegistration.create({
    data: { tripPageId: trip.id, familyName: "Smith", contactEmail: "DAD@example.com", affiliation: "PACK", payingCount: 1, amountOwedCents: 5000 },
  });
  await p.tripRegistration.create({
    data: { tripPageId: trip.id, familyName: "Troopers", contactEmail: "troop@example.com", affiliation: "TROOP", payingCount: 1, amountOwedCents: 5000 },
  });
});

afterEach(async () => {
  resetTestState();
  resetResendControl(resend);
  await db.prisma.auditLog.deleteMany({});
});

const sendAs = (user: SessionUser, family: string) =>
  runAs(user, () => balances.sendFamilyRemindersAction({}, form({ family })));

describe("family balances", () => {
  it("groups siblings by shared address, applies the sibling discount and leaves out the inactive and Troop", async () => {
    const { scoutingYear, families } = await data.getFamilyBalances();
    assert.equal(scoutingYear, YEAR);
    assert.deepEqual(families.map((f) => f.name), ["Nomail", "Smith"]);
    const smith = families.find((f) => f.name === "Smith")!;
    assert.deepEqual(smith.emails, ["dad@example.com", "mom@example.com"]);
    assert.deepEqual(smith.scouts.map((s) => s.firstName), ["Amy", "Ben"]);
    const ben = smith.scouts.find((s) => s.firstName === "Ben")!;
    assert.deepEqual(ben.items.map((i) => i.remainingCents), [8000]);
    assert.equal(smith.otherItems.length, 2, "the parent's guest group and the trip matched by email");
    assert.equal(smith.totalCents, 10000 + 1500 + 8000 + 3000 + 5000);
    const nomail = families.find((f) => f.name === "Nomail")!;
    assert.deepEqual(nomail.emails, []);
  });
});

describe("family reminders", () => {
  it("emails every parent address of the family, once each, with How to Pay", async () => {
    const result = await sendAs(admin, "all");
    assert.equal(result.sent, 1);
    assert.equal(result.noEmail, 1);
    const to = testState.emails.map((m) => m.to).sort();
    assert.deepEqual(to, ["dad@example.com", "mom@example.com"]);
    for (const email of testState.emails) {
      assert.match(email.subject, /\$275\.00 due/);
      assert.match(email.html ?? "", /How to Pay/);
      assert.match(email.html ?? "", /zelle-payment-qr\.png/);
    }
    const entries = await db.prisma.auditLog.findMany({ where: { action: "dues.reminder.send" } });
    assert.equal(entries.length, 1);
  });

  it("a second press the same day sends nothing new", async () => {
    await sendAs(admin, "all");
    const first = testState.emails.length;
    const again = await sendAs(master, "all");
    assert.equal(testState.emails.length, first);
    assert.equal(again.skippedToday, 1);
    assert.equal(again.sent, 0);
  });

  it("a repeat of a send whose answer was lost is recognized by Resend, not sent twice", async () => {
    resend.queue.push({ delivered: true, throws: new Error("socket hang up") });
    const lost = await sendAs(admin, "all");
    assert.equal(lost.unconfirmed, 1);
    assert.equal(testState.emails.length, 2, "it did go out");
    const retry = await sendAs(admin, "all");
    assert.equal(retry.sent, 1);
    assert.equal(testState.emails.length, 2, "the retry got Resend's first result back");
  });

  it("sends to one family by key", async () => {
    const { families } = await data.getFamilyBalances();
    const smith = families.find((f) => f.name === "Smith")!;
    const result = await sendAs(admin, smith.key);
    assert.equal(result.sent, 1);
    assert.equal(testState.emails.length, 2);
  });

  it("refuses Junior Admins, parents and a made-up family without sending", async () => {
    assert.equal((await settle(sendAs(junior, "all"))).ok, false);
    assert.equal((await settle(sendAs(parent, "all"))).ok, false);
    const bad = await sendAs(admin, "<script>");
    assert.ok(bad.error);
    assert.equal(testState.emails.length, 0);
  });
});

describe("balance test copy", () => {
  const press = (user: SessionUser, requestKey = "abcdefghijklmnop1234") =>
    runAs(user, () => balances.sendBalanceTestAction({}, form({ requestKey })));

  it("sends the summary and one sample to the master admin's own address only", async () => {
    const result = await press(master);
    assert.equal(result.tone, "ok");
    assert.deepEqual(testState.emails.map((m) => m.to), ["master@example.com", "master@example.com"]);
    assert.match(testState.emails[0].subject, /^\[Test\] Balances:/);
    assert.match(testState.emails[1].subject, /^\[Test — sample for the .* family, sent only to you\]/);
  });

  it("one press sends once", async () => {
    await press(master, "samekeysamekey123456");
    await press(master, "samekeysamekey123456");
    assert.equal(testState.emails.length, 2);
  });

  it("refuses other Admins and Junior Admins", async () => {
    assert.equal((await settle(press(admin))).ok, false);
    assert.equal((await settle(press(junior))).ok, false);
    assert.equal(testState.emails.length, 0);
  });
});

describe("Admin summary", () => {
  it("goes to every active Admin on a summary Thursday, once per day", async () => {
    const thursday = new Date("2026-12-17T13:00:00Z");
    const outcome = await send.runBalanceSummary(thursday);
    assert.deepEqual(outcome, { status: "sent", sent: 2, failed: 0 });
    assert.deepEqual(testState.emails.map((m) => m.to).sort(), ["master@example.com", "other-admin@example.com"]);
    await send.runBalanceSummary(thursday);
    assert.equal(testState.emails.length, 2, "a retried run the same day sends nothing new");
  });

  it("sends nothing on the off Thursday", async () => {
    assert.deepEqual(await send.runBalanceSummary(new Date("2026-12-24T13:00:00Z")), { status: "not-this-week" });
    assert.equal(testState.emails.length, 0);
  });
});
