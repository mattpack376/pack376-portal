/*
 * Pack Alerts against the real database: signing a device up without a login,
 * who each alert reaches, leader alerts ending when access does, one press
 * sending once, and who may send.
 */
import assert from "node:assert/strict";
import { createECDH, randomBytes } from "node:crypto";
import { afterEach, before, beforeEach, describe, it, mock } from "node:test";
import { withTestDatabase } from "../support/db";
import { asAnonymous, form, gate, resetTestState, runAs, settle, testState, type SessionUser } from "../support/context";
import { packFixtures } from "./fixtures/pack";
import { todayDateOnly } from "@/lib/dateOnly";
import { newRequestKey } from "@/lib/requestKey";

const db = withTestDatabase("alerts");
let devices: typeof import("@/lib/actions/alertDevices");
let alerts: typeof import("@/lib/actions/alerts");
let deviceLib: typeof import("@/lib/alertDevices");
let data: typeof import("@/lib/alertsData");
let portal: typeof import("@/app/portal/actions");
let scoutingYearForDate: typeof import("@/lib/attendanceSchedule").scoutingYearForDate;
let fx: ReturnType<typeof packFixtures>;
let admin: SessionUser;
let den: { id: string };
let otherDen: { id: string };
let oldDen: { id: string };

process.env.VAPID_PRIVATE_KEY = "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw";

/** Every device address sent to, and what each answers. */
let sentTo: string[] = [];
let statusFor: (endpoint: string) => number | Promise<number> = () => 201;

before(async () => {
  await db.ready;
  devices = await import("@/lib/actions/alertDevices");
  alerts = await import("@/lib/actions/alerts");
  deviceLib = await import("@/lib/alertDevices");
  data = await import("@/lib/alertsData");
  portal = await import("@/app/portal/actions");
  ({ scoutingYearForDate } = await import("@/lib/attendanceSchedule"));
  fx = packFixtures(db.prisma);
  admin = await fx.user("ADMIN");
  const scoutingYear = scoutingYearForDate(todayDateOnly());
  den = await db.prisma.den.create({ data: { rank: "WOLF", scoutingYear } });
  otherDen = await db.prisma.den.create({ data: { rank: "BEAR", scoutingYear } });
  oldDen = await db.prisma.den.create({ data: { rank: "BEAR", scoutingYear: "2019-2020" } });
});

beforeEach(async () => {
  resetTestState();
  sentTo = [];
  statusFor = () => 201;
  await db.prisma.pushDevice.deleteMany();
  await db.prisma.pushMessage.deleteMany();
  await db.prisma.auditLog.deleteMany();
  mock.method(globalThis, "fetch", async (url: string) => {
    sentTo.push(String(url));
    return new Response(null, { status: await statusFor(String(url)) });
  });
  mock.method(console, "error", () => undefined);
});
afterEach(() => mock.restoreAll());

function newDevice() {
  const ecdh = createECDH("prime256v1");
  return {
    endpoint: `https://web.push.apple.com/${randomBytes(12).toString("hex")}`,
    p256dh: ecdh.generateKeys().toString("base64url"),
    auth: randomBytes(16).toString("base64url"),
  };
}
type Device = ReturnType<typeof newDevice>;

async function signUp(denIds: string[] = [], device = newDevice()): Promise<Device> {
  const { result } = await asAnonymous(() => devices.savePushDeviceAction({ ...device, denIds }));
  assert.ok("choices" in result, JSON.stringify(result));
  return device;
}
async function leaderSignUp(user: SessionUser, device = newDevice()): Promise<Device> {
  const result = await runAs(user, () => devices.savePushDeviceAction({ ...device, denIds: [], leaderAlerts: true }));
  assert.ok("choices" in result && result.choices.leaderAlerts, JSON.stringify(result));
  return device;
}
const send = (user: SessionUser, audience: string, over: Record<string, string> = {}) =>
  runAs(user, () =>
    alerts.sendAlertAction({}, form({ title: "Hello", body: "Pack news", link: "calendar", audience, requestKey: newRequestKey(), ...over })),
  );
const reached = (...wanted: Device[]) => assert.deepEqual([...sentTo].sort(), wanted.map((d) => d.endpoint).sort());

describe("signing a device up", () => {
  it("needs no login, keeps this season's dens only, and can be changed and removed", async () => {
    const device = await signUp([den.id, den.id, oldDen.id, "made-up"]);
    const read = async () => (await asAnonymous(() => devices.getPushDeviceAction(device.endpoint))).result;
    assert.deepEqual(await read(), { denIds: [den.id], leaderAlerts: false });

    await signUp([den.id, otherDen.id], device);
    assert.deepEqual((await read())?.denIds.sort(), [den.id, otherDen.id].sort());
    assert.equal(await db.prisma.pushDevice.count(), 1);

    await asAnonymous(() => devices.removePushDeviceAction(device.endpoint));
    assert.equal(await read(), null);
    assert.equal(await db.prisma.pushDeviceDen.count(), 0);
  });

  it("refuses bad details, saving nothing", async () => {
    const good = newDevice();
    for (const bad of [
      { ...good, endpoint: "https://evil.example/x" },
      { ...good, p256dh: Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]).toString("base64url") },
      { ...good, auth: "short" },
      { ...good, denIds: "x" },
      { ...good, denIds: Array(13).fill("x") },
      { ...good, denIds: [{ contains: "" }] },
      null,
    ]) {
      const { result } = await asAnonymous(() => devices.savePushDeviceAction((bad && { denIds: [], ...bad }) as never));
      assert.ok("error" in result, JSON.stringify(bad));
    }
    assert.equal(await db.prisma.pushDevice.count(), 0);
  });

  it("is rate limited under its own count", async () => {
    testState.rateLimited = true;
    const { result } = await asAnonymous(() => devices.savePushDeviceAction({ ...newDevice(), denIds: [] }));
    assert.ok("error" in result);
    assert.equal(testState.rateLimitCalls[0].rateLimitKey, "pack-alerts:127.0.0.1");
    assert.equal(await db.prisma.pushDevice.count(), 0);
  });

  it("won't look up or remove by anything but a device's whole address", async () => {
    await signUp();
    for (const guess of ["", "https://web.push.apple.com/", { startsWith: "https" } as never]) {
      assert.equal((await asAnonymous(() => devices.getPushDeviceAction(guess))).result, null);
      await asAnonymous(() => devices.removePushDeviceAction(guess));
    }
    assert.equal(await db.prisma.pushDevice.count(), 1);
  });
});

describe("leader alerts", () => {
  it("need a signed-in leader", async () => {
    const parent = await fx.user("PARENT");
    const viewer = await fx.user("TRIP_VIEWER");
    const ask = () => devices.savePushDeviceAction({ ...newDevice(), denIds: [], leaderAlerts: true });
    for (const result of [(await asAnonymous(ask)).result, await runAs(parent, ask), await runAs(viewer, ask)]) assert.ok("error" in result);
    assert.equal(await db.prisma.pushDevice.count(), 0);
  });

  it("survive the session running out and a den change made while signed out", async () => {
    const leader = await fx.user("DEN");
    const device = await leaderSignUp(leader);
    await signUp([den.id], device);
    await send(admin, "leaders");
    reached(device);
  });

  it("can be switched off without signing in", async () => {
    const device = await leaderSignUp(await fx.user("DEN"));
    await asAnonymous(() => devices.savePushDeviceAction({ ...device, denIds: [], leaderAlerts: false }));
    assert.match((await send(admin, "leaders")).error ?? "", /nobody/);
  });

  for (const [what, change] of [
    ["the password or access changes", { sessionVersion: { increment: 1 } }],
    ["the account is switched off", { active: false }],
    ["the person becomes a parent-only login", { role: "PARENT" as const }],
  ] as const) {
    it(`end when ${what}`, async () => {
      const leader = await fx.user("DEN");
      const device = await leaderSignUp(leader);
      const kept = await leaderSignUp(admin);
      await db.prisma.user.update({ where: { id: leader.id }, data: change });
      await send(admin, "leaders");
      reached(kept);
      assert.equal((await asAnonymous(() => devices.getPushDeviceAction(device.endpoint))).result?.leaderAlerts, false);
    });
  }

  it("end when the account is deleted, keeping the device's own alerts", async () => {
    const leader = await fx.user("DEN");
    const device = await leaderSignUp(leader);
    await db.prisma.user.delete({ where: { id: leader.id } });
    assert.equal((await deviceLib.devicesFor({ kind: "LEADERS" })).length, 0);
    await send(admin, "all");
    reached(device);
  });

  it("end on the device that logs out, and log-out still works if that fails", async () => {
    const leader = await fx.user("DEN");
    const device = await leaderSignUp(leader);
    const row = await db.prisma.pushDevice.findUniqueOrThrow({ where: { endpoint: device.endpoint } });
    const other = await leaderSignUp(leader);
    const logOut = (id: string) =>
      runAs(leader, async () => {
        const { cookies } = await import("next/headers");
        (await cookies()).set(deviceLib.LEADER_DEVICE_COOKIE, id);
        return settle(portal.logoutAction());
      });
    await logOut(row.id);
    await send(admin, "leaders");
    reached(other);
    // redirect() throws in a Server Action: reaching it is what "worked" means here.
    const out = await logOut("\u0000not-a-row");
    assert.ok(!out.ok && /redirect/i.test(`${out.error.message} ${out.error.name}`), "still redirected to sign-in");
  });
});

describe("who an alert reaches", () => {
  it("everyone, one den, leaders, or only the sender's own devices", async () => {
    const [plain, wolf, both] = [await signUp(), await signUp([den.id]), await signUp([den.id, otherDen.id])];
    const mine = await leaderSignUp(admin);
    const theirs = await leaderSignUp(await fx.user("COMMITTEE"));

    const run = async (audience: string) => {
      sentTo = [];
      const result = await send(admin, audience);
      assert.ok(result.sent, JSON.stringify(result));
    };
    await run("all");
    reached(plain, wolf, both, mine, theirs);
    await run(`den:${den.id}`);
    reached(wolf, both);
    await run("leaders");
    reached(mine, theirs);
    await run("test");
    reached(mine);

    const counts = await deviceLib.alertAudienceCounts(admin.id, await deviceLib.currentAlertDens());
    assert.deepEqual(counts, { all: 5, leaders: 2, test: 1, dens: { [den.id]: 2, [otherDen.id]: 1 } });
  });

  it("refuses a past season's den, a made-up one, and nobody at all", async () => {
    await signUp([den.id]);
    for (const audience of [`den:${oldDen.id}`, "den:", "den:x", "", "ALL"]) assert.ok((await send(admin, audience)).error, audience);
    assert.ok((await send(admin, `den:${otherDen.id}`)).error, "nobody signed up");
    assert.ok((await send(admin, "test")).error, "no device of the sender's");
    assert.equal(sentTo.length, 0);
    assert.equal(await db.prisma.pushMessage.count(), 0);
  });

  it("only pack-wide alerts appear on the public app page", async () => {
    await signUp([den.id]);
    await leaderSignUp(admin);
    await send(admin, "all", { title: "Public" });
    await send(admin, `den:${den.id}`, { title: "Den only" });
    await send(admin, "leaders", { title: "Leaders only" });
    await send(admin, "test", { title: "Trial" });
    assert.deepEqual((await data.getRecentPackAlerts()).map((a) => a.title), ["Public"]);
    assert.deepEqual((await data.getSentAlerts()).map((a) => a.title).sort(), ["Den only", "Leaders only", "Public"]);
    assert.equal((await data.getRecentPackAlerts(new Date(Date.now() + 31 * 86_400_000))).length, 0);
  });
});

describe("sending", () => {
  it("is Admin-only", async () => {
    await signUp();
    for (const role of ["JUNIOR_ADMIN", "COMMITTEE", "DEN", "ATTENDANCE_ADMIN", "PHOTOGRAPHER", "PARENT", "TRIP_VIEWER"] as const) {
      const user = await fx.user(role);
      assert.equal((await settle(send(user, "all"))).ok, false, role);
      assert.equal((await settle(runAs(user, () => alerts.deleteAlertAction(form({ id: "x" }))))).ok, false, role);
    }
    const { result } = await asAnonymous(() => settle(alerts.sendAlertAction({}, form({ title: "x", body: "x", link: "app", audience: "all", requestKey: newRequestKey() }))));
    assert.equal(result.ok, false);
    assert.equal(sentTo.length, 0);
  });

  it("records the outcome, forgets devices that are gone, keeps ones that failed", async () => {
    const [fine, gone, down] = [await signUp(), await signUp(), await signUp()];
    statusFor = (endpoint) => (endpoint === gone.endpoint ? 410 : endpoint === down.endpoint ? 503 : 201);
    const result = await send(admin, "all");
    assert.match(result.sent ?? "", /Sent to 1 device\..*1 device had turned alerts off and was removed; 1 device couldn't be reached/);
    const left = (await db.prisma.pushDevice.findMany()).map((d) => d.endpoint).sort();
    assert.deepEqual(left, [fine.endpoint, down.endpoint].sort());
    const message = await db.prisma.pushMessage.findFirstOrThrow();
    assert.deepEqual([message.deviceCount, message.deliveredCount, message.goneCount, message.failedCount], [3, 1, 1, 1]);
    assert.ok(message.finishedAt);

    const [entry] = await db.prisma.auditLog.findMany({ where: { category: "alert" } });
    assert.equal(entry.action, "alert.send");
    assert.match(entry.summary, /“Hello” to Everyone \(3 devices\)/);
    assert.ok(!JSON.stringify(entry).includes("push.apple.com"), "no device addresses in the log");
  });

  it("goes out once per press, whether repeated or at the same moment", async () => {
    const device = await signUp();
    const requestKey = newRequestKey();
    const opened = gate();
    statusFor = async () => {
      await opened.wait;
      return 201;
    };
    const first = send(admin, "all", { requestKey });
    const second = send(admin, "all", { requestKey });
    setTimeout(opened.open, 300);
    await Promise.all([first, second]);
    assert.match((await send(admin, "all", { requestKey, title: "Changed" })).sent ?? "", /not sent again/);
    reached(device);
    assert.equal(await db.prisma.pushMessage.count(), 1);
    assert.equal(await db.prisma.auditLog.count({ where: { category: "alert" } }), 1);
  });

  it("refuses bad text or a missing key before anything is saved", async () => {
    await signUp();
    for (const over of <Record<string, string>[]>[{ title: "" }, { body: "x".repeat(201) }, { link: "https://evil.example" }, { requestKey: "nope" }]) {
      assert.ok((await send(admin, "all", over)).error, JSON.stringify(over));
    }
    assert.equal(sentTo.length, 0);
    assert.equal(await db.prisma.pushMessage.count(), 0);
  });

  it("does nothing while the signing key isn't set", async () => {
    const device = await signUp();
    const key = process.env.VAPID_PRIVATE_KEY;
    delete process.env.VAPID_PRIVATE_KEY;
    try {
      assert.match((await send(admin, "all")).error ?? "", /aren't switched on/);
      assert.ok("error" in (await asAnonymous(() => devices.savePushDeviceAction({ ...device, denIds: [] }))).result);
    } finally {
      process.env.VAPID_PRIVATE_KEY = key;
    }
    assert.equal(sentTo.length, 0);
  });

  it("removing an alert takes it off the app page and is audited", async () => {
    await signUp();
    await send(admin, "all");
    const message = await db.prisma.pushMessage.findFirstOrThrow();
    await runAs(admin, () => alerts.deleteAlertAction(form({ id: message.id })));
    assert.equal((await data.getRecentPackAlerts()).length, 0);
    assert.equal(await db.prisma.auditLog.count({ where: { action: "alert.delete" } }), 1);
  });

  it("a removed den takes its choices with it and keeps the sent alert", async () => {
    const gone = await db.prisma.den.create({ data: { rank: "TIGER", scoutingYear: scoutingYearForDate(todayDateOnly()), label: "Z" } });
    await signUp([gone.id]);
    await send(admin, `den:${gone.id}`);
    await db.prisma.den.delete({ where: { id: gone.id } });
    assert.equal(await db.prisma.pushDeviceDen.count(), 0);
    assert.equal((await db.prisma.pushMessage.findFirstOrThrow()).audienceName, "Tiger Z Den");
  });
});
