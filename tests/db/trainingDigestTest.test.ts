/*
 * The Training & Registration page's "Email Me a Test Copy" button: only a
 * master admin can press it, it goes only to that account's own address
 * (never other Admins'), even with nothing to report, and one press sends once.
 */
import assert from "node:assert/strict";
import { afterEach, before, describe, it, mock } from "node:test";
import { withTestDatabase } from "../support/db";
import { form, resetTestState, runAs, settle, testState, type SessionUser } from "../support/context";

const db = withTestDatabase("training_digest_test");
let training: typeof import("@/lib/actions/training");

let master: SessionUser;
let admin: SessionUser;
let junior: SessionUser;

before(async () => {
  await db.ready;
  mock.method(console, "error", () => {});
  training = await import("@/lib/actions/training");
  const make = (username: string, role: "ADMIN" | "JUNIOR_ADMIN", email: string) =>
    db.prisma.user.create({ data: { username, passwordHash: "x", role, displayName: username, email } });
  const m = await make("mattrosen", "ADMIN", "Master@Example.com");
  const a = await make("other-admin", "ADMIN", "other@example.com");
  const j = await make("some-junior", "JUNIOR_ADMIN", "junior@example.com");
  master = { id: m.id, role: "ADMIN", sessionVersion: 0 };
  admin = { id: a.id, role: "ADMIN", sessionVersion: 0 };
  junior = { id: j.id, role: "JUNIOR_ADMIN", sessionVersion: 0 };
});

afterEach(() => resetTestState());

const press = (user: SessionUser, requestKey = "abcdefghijklmnop1234") =>
  runAs(user, () => training.sendTrainingDigestTestAction({}, form({ requestKey })));

describe("training digest test send", () => {
  it("emails only the master admin's own address, marked as a test, even with nothing to report", async () => {
    const result = await press(master);
    assert.equal(result.tone, "ok");
    assert.match(result.message ?? "", /master@example\.com/);
    assert.equal(testState.emails.length, 1);
    assert.equal(testState.emails[0].to, "master@example.com");
    assert.match(testState.emails[0].subject, /^\[Test\] Training & Registration/);
  });

  it("refuses other Admins and Junior Admins without sending", async () => {
    assert.equal((await settle(press(admin))).ok, false);
    assert.equal((await settle(press(junior))).ok, false);
    assert.equal(testState.emails.length, 0);
  });

  it("one press sends once; a new press sends again", async () => {
    await press(master, "samekeysamekey123456");
    await press(master, "samekeysamekey123456");
    const keys = new Set(testState.emails.map((m) => JSON.stringify(m.sendOptions)));
    assert.equal(keys.size, 1, "a repeat of one press reuses its idempotency key");
    await press(master, "anotherkeyanother123");
    assert.equal(new Set(testState.emails.map((m) => JSON.stringify(m.sendOptions))).size, 2);
  });
});
