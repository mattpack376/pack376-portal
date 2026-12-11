/*
 * Trip permission slips against a real database: a parent can open only their
 * own scout's slip, signing records once and spends the link (so the medical
 * notes can't be read back through it), bad input is refused before anything
 * is written, and only Admins set slips up, email links or clear a slip.
 */
import assert from "node:assert/strict";
import { afterEach, before, describe, it, mock } from "node:test";
import { withTestDatabase } from "../support/db";
import { asAnonymous, form, resetTestState, runAs, settle, type SessionUser } from "../support/context";
import { installControllableResend, resetResendControl } from "../doubles/resend";
import { newRequestKey } from "@/lib/requestKey";

const resend = installControllableResend();
const db = withTestDatabase("permission_slips");
let slips: typeof import("@/lib/actions/permissionSlips");

// A real 1×1 PNG: enough for the signature check.
const SIGNATURE =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

type Fixture = { admin: SessionUser; junior: SessionUser; denId: string; eventId: string };
let fx: Fixture;
let counter = 0;

before(async () => {
  await db.ready;
  mock.method(console, "error", () => {});
  slips = await import("@/lib/actions/permissionSlips");
  const den = await db.prisma.den.create({ data: { rank: "WOLF", scoutingYear: "2026-2027" } });
  const admin = await db.prisma.user.create({
    data: { username: "slip-admin", passwordHash: "x", role: "ADMIN", displayName: "Slip Admin" },
  });
  const junior = await db.prisma.user.create({
    data: { username: "slip-junior", passwordHash: "x", role: "JUNIOR_ADMIN", displayName: "Slip Junior" },
  });
  const event = await db.prisma.event.create({
    data: {
      title: "Camp Alpine",
      eventDate: new Date("2199-05-07T00:00:00Z"),
      feeCents: 1000,
      permissionSlipRequired: true,
      permissionSlipText: "I give permission.",
    },
  });
  fx = {
    admin: { id: admin.id, role: "ADMIN", sessionVersion: 0 },
    junior: { id: junior.id, role: "JUNIOR_ADMIN", sessionVersion: 0 },
    denId: den.id,
    eventId: event.id,
  };
});

afterEach(() => {
  resetTestState();
  resetResendControl(resend);
});

async function makeRegistration(email: string | null = "parent@example.com") {
  counter += 1;
  const scout = await db.prisma.scout.create({ data: { denId: fx.denId, firstName: `Kid${counter}`, lastName: "Test" } });
  if (email) await db.prisma.parent.create({ data: { scoutId: scout.id, name: "Pat", email } });
  const parentUser = await db.prisma.user.create({
    data: { username: `slip-parent-${counter}`, passwordHash: "x", role: "PARENT", displayName: "Pat" },
  });
  const registration = await db.prisma.eventRegistration.create({
    data: { eventId: fx.eventId, scoutId: scout.id, amountOwedCents: 1000 },
  });
  const parent: SessionUser = { id: parentUser.id, role: "PARENT", sessionVersion: 0, scoutIds: [scout.id] };
  return { scout, registration, parent };
}

const redirectOf = (error: Error) => (error as Error & { redirect?: string }).redirect ?? error.message;

async function openSlip(user: SessionUser, registrationId: string) {
  const outcome = await settle(runAs(user, () => slips.openMyPermissionSlipAction(form({ registrationId }))));
  assert.equal(outcome.ok, false, "a redirect or refusal is always thrown");
  return redirectOf((outcome as { error: Error }).error);
}

const good = (token: string, overrides: Record<string, string> = {}) =>
  form({
    token,
    emergencyContactName: "Grandma Jo",
    emergencyContactPhone: "718 555 0123",
    medicalNotes: "Peanut allergy",
    signedByName: "Pat Parent",
    signedRelationship: "MOTHER",
    agree: "on",
    signature: SIGNATURE,
    ...overrides,
  });

async function sign(data: FormData) {
  return (await asAnonymous(() => slips.signPermissionSlipAction({}, data))).result;
}

describe("a parent opening their slip", () => {
  it("makes the link and sends them to it, for their own scout only", async () => {
    const mine = await makeRegistration();
    const other = await makeRegistration();
    const target = await openSlip(mine.parent, mine.registration.id);
    const slip = await db.prisma.permissionSlip.findUniqueOrThrow({ where: { registrationId: mine.registration.id } });
    assert.match(target, new RegExp(`/permission/${slip.token}$`));

    const refused = await openSlip(mine.parent, other.registration.id);
    assert.match(refused, /Not authorized/);
    assert.equal(await db.prisma.permissionSlip.count({ where: { registrationId: other.registration.id } }), 0);
  });

  it("is a PARENT-only button", async () => {
    const { registration } = await makeRegistration();
    assert.match(await openSlip(fx.admin, registration.id), /Not authorized/);
  });
});

describe("signing", () => {
  it("records once, keeps the words signed, and spends the link", async () => {
    const { registration, parent } = await makeRegistration();
    await openSlip(parent, registration.id);
    const before = await db.prisma.permissionSlip.findUniqueOrThrow({ where: { registrationId: registration.id } });

    const result = await sign(good(before.token));
    assert.deepEqual(result, { signed: { name: "Pat Parent" } });
    const after = await db.prisma.permissionSlip.findUniqueOrThrow({ where: { registrationId: registration.id } });
    assert.ok(after.signedAt);
    assert.notEqual(after.token, before.token, "token rotated");
    assert.equal(after.signedRelationship, "MOTHER");
    assert.equal(after.emergencyContactPhone, "(718)555-0123");
    assert.equal(after.permissionTextSigned, "I give permission.");

    const again = await sign(good(before.token, { signedByName: "Someone Else" }));
    assert.match(again.error ?? "", /isn't valid/);
    const still = await db.prisma.permissionSlip.findUniqueOrThrow({ where: { registrationId: registration.id } });
    assert.equal(still.signedByName, "Pat Parent");
  });

  it("refuses a missing signature, an SVG, no consent tick or a bad phone, writing nothing", async () => {
    const { registration, parent } = await makeRegistration();
    await openSlip(parent, registration.id);
    const { token } = await db.prisma.permissionSlip.findUniqueOrThrow({ where: { registrationId: registration.id } });
    const cases: [Record<string, string>, string][] = [
      [{ signature: "" }, "signature"],
      [{ signature: `data:image/svg+xml;base64,${btoa("<svg onload=alert(1)>".repeat(10))}` }, "signature"],
      [{ agree: "" }, "agree"],
      [{ emergencyContactPhone: "555" }, "emergencyContactPhone"],
      [{ signedRelationship: "PARENT" }, "signedRelationship"],
    ];
    for (const [overrides, field] of cases) {
      const result = await sign(good(token, overrides));
      assert.equal(result.field, field, JSON.stringify(overrides));
    }
    const slip = await db.prisma.permissionSlip.findUniqueOrThrow({ where: { registrationId: registration.id } });
    assert.equal(slip.signedAt, null);
    assert.equal(slip.token, token);
  });

  it("two submissions of one link at once record a single signature", async () => {
    const { registration, parent } = await makeRegistration();
    await openSlip(parent, registration.id);
    const { token } = await db.prisma.permissionSlip.findUniqueOrThrow({ where: { registrationId: registration.id } });
    const results = await Promise.all([sign(good(token)), sign(good(token, { signedByName: "Second" }))]);
    assert.equal(results.filter((r) => r.signed).length, 1);
  });
});

describe("Admin-only slip controls", () => {
  it("only an Admin changes settings, emails links or clears a slip", async () => {
    const { registration, parent } = await makeRegistration();
    const settings = form({ eventId: fx.eventId, permissionSlipRequired: "on", permissionSlipText: "Changed" });
    assert.equal((await settle(runAs(fx.junior, () => slips.updatePermissionSlipSettingsAction(settings)))).ok, false);
    const emailed = await runAs(fx.junior, () =>
      slips.sendPermissionSlipLinkEmailAction(
        {},
        form({ registrationId: registration.id, parentEmail: "parent@example.com", requestKey: newRequestKey() }),
      ),
    );
    assert.match(emailed.error ?? "", /Only Admins/);

    await openSlip(parent, registration.id);
    const { token } = await db.prisma.permissionSlip.findUniqueOrThrow({ where: { registrationId: registration.id } });
    await sign(good(token));
    const clear = form({ registrationId: registration.id });
    assert.equal((await settle(runAs(fx.junior, () => slips.clearPermissionSlipAction(clear)))).ok, false);
    assert.ok((await db.prisma.permissionSlip.findUniqueOrThrow({ where: { registrationId: registration.id } })).signedAt);

    await runAs(fx.admin, () => slips.clearPermissionSlipAction(clear));
    const cleared = await db.prisma.permissionSlip.findUniqueOrThrow({ where: { registrationId: registration.id } });
    assert.equal(cleared.signedAt, null);
    assert.equal(cleared.medicalNotes, null);
    assert.equal(cleared.signatureImage, null);
  });

  it("Email Link goes only to a parent address on file", async () => {
    const { registration } = await makeRegistration("family@example.com");
    const result = await runAs(fx.admin, () =>
      slips.sendPermissionSlipLinkEmailAction(
        {},
        form({ registrationId: registration.id, parentEmail: "attacker@example.com", requestKey: newRequestKey() }),
      ),
    );
    assert.match(result.error ?? "", /isn't a parent email on file/);
  });

  it("deleting the registration deletes its slip", async () => {
    const { registration, parent } = await makeRegistration();
    await openSlip(parent, registration.id);
    await db.prisma.eventRegistration.delete({ where: { id: registration.id } });
    assert.equal(await db.prisma.permissionSlip.count({ where: { registrationId: registration.id } }), 0);
  });
});
