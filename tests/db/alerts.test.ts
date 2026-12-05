/*
 * Pack Alerts against the real database: signing a device up without a login,
 * alerts reaching everyone, one press sending once, and who may send.
 */
import assert from "node:assert/strict";
import { createECDH, randomBytes } from "node:crypto";
import { afterEach, before, beforeEach, describe, it, mock } from "node:test";
import { withTestDatabase } from "../support/db";
import { asAnonymous, form, gate, resetTestState, runAs, settle, testState, type SessionUser } from "../support/context";
import { packFixtures } from "./fixtures/pack";
import { newRequestKey } from "@/lib/requestKey";

const db = withTestDatabase("alerts");
let devices: typeof import("@/lib/actions/alertDevices");
let alerts: typeof import("@/lib/actions/alerts");
let deviceLib: typeof import("@/lib/alertDevices");
let sender: typeof import("@/lib/alertSend");
let data: typeof import("@/lib/alertsData");
let fx: ReturnType<typeof packFixtures>;
let admin: SessionUser;

process.env.VAPID_PRIVATE_KEY = "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw";

/** Every device address sent to, and what each answers. */
let sentTo: string[] = [];
let statusFor: (endpoint: string) => number | Promise<number> = () => 201;

before(async () => {
  await db.ready;
  devices = await import("@/lib/actions/alertDevices");
  alerts = await import("@/lib/actions/alerts");
  deviceLib = await import("@/lib/alertDevices");
  sender = await import("@/lib/alertSend");
  data = await import("@/lib/alertsData");
  fx = packFixtures(db.prisma);
  admin = await fx.user("ADMIN");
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

async function signUp(device = newDevice()): Promise<Device> {
  const { result } = await asAnonymous(() => devices.savePushDeviceAction(device));
  assert.ok(!result.error, JSON.stringify(result));
  return device;
}
const send = (user: SessionUser, over: Record<string, string> = {}) =>
  runAs(user, () =>
    alerts.sendAlertAction({}, form({ title: "Hello", body: "Pack news", link: "calendar", requestKey: newRequestKey(), ...over })),
  );
const reached = (...wanted: Device[]) => assert.deepEqual([...sentTo].sort(), wanted.map((d) => d.endpoint).sort());

describe("signing a device up", () => {
  it("needs no login, can be repeated, and can be removed", async () => {
    const device = await signUp();
    const read = async () => (await asAnonymous(() => devices.hasPushDeviceAction(device.endpoint))).result;
    assert.equal(await read(), true);

    await signUp(device);
    assert.equal(await db.prisma.pushDevice.count(), 1);

    await asAnonymous(() => devices.removePushDeviceAction(device.endpoint));
    assert.equal(await read(), false);
  });

  it("refuses bad details, saving nothing", async () => {
    const good = newDevice();
    for (const bad of [
      { ...good, endpoint: "https://evil.example/x" },
      { ...good, p256dh: Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]).toString("base64url") },
      { ...good, auth: "short" },
      null,
    ]) {
      const { result } = await asAnonymous(() => devices.savePushDeviceAction(bad as never));
      assert.ok(result.error, JSON.stringify(bad));
    }
    assert.equal(await db.prisma.pushDevice.count(), 0);
  });

  it("is rate limited under its own count", async () => {
    testState.rateLimited = true;
    const { result } = await asAnonymous(() => devices.savePushDeviceAction(newDevice()));
    assert.ok(result.error);
    assert.equal(testState.rateLimitCalls[0].rateLimitKey, "pack-alerts:127.0.0.1");
    assert.equal(await db.prisma.pushDevice.count(), 0);
  });

  it("won't look up or remove by anything but a device's whole address", async () => {
    await signUp();
    for (const guess of ["", "https://web.push.apple.com/", { startsWith: "https" } as never]) {
      assert.equal((await asAnonymous(() => devices.hasPushDeviceAction(guess))).result, false);
      await asAnonymous(() => devices.removePushDeviceAction(guess));
    }
    assert.equal(await db.prisma.pushDevice.count(), 1);
  });
});

describe("a browser that changes its push address", () => {
  const resubscribe = async (body: unknown, origin: string | null = "https://pack376nyc.org") => {
    const { POST } = await import("@/app/api/alerts/resubscribe/route");
    const headers: Record<string, string> = { "content-type": "application/json", host: "pack376nyc.org" };
    if (origin) headers.origin = origin;
    const { result } = await asAnonymous(() =>
      POST(new Request("https://pack376nyc.org/api/alerts/resubscribe", { method: "POST", headers, body: JSON.stringify(body) })),
    );
    return result;
  };

  it("keeps the device on the list under its new address", async () => {
    const old = await signUp();
    const fresh = newDevice();
    const response = await resubscribe({ oldEndpoint: old.endpoint, ...fresh });
    assert.equal(response.status, 200);
    const rows = await db.prisma.pushDevice.findMany({ select: { endpoint: true, p256dh: true, auth: true } });
    assert.deepEqual(rows, [{ endpoint: fresh.endpoint, p256dh: fresh.p256dh, auth: fresh.auth }]);
  });

  it("moves nothing without the old address, from another site, or for an app's row", async () => {
    const old = await signUp();
    assert.equal((await resubscribe({ oldEndpoint: newDevice().endpoint, ...newDevice() })).status, 404);
    assert.equal((await resubscribe({ oldEndpoint: old.endpoint, ...newDevice() }, "https://evil.example")).status, 403);
    assert.equal((await resubscribe({ oldEndpoint: old.endpoint, ...newDevice() }, null)).status, 403);
    assert.equal((await resubscribe({ oldEndpoint: old.endpoint, ...newDevice(), auth: "short" })).status, 400);
    await db.prisma.pushDevice.create({ data: { kind: "IOS", endpoint: "apns:abc" } });
    assert.equal((await resubscribe({ oldEndpoint: "apns:abc", ...newDevice() })).status, 400);
    const endpoints = (await db.prisma.pushDevice.findMany({ select: { endpoint: true } })).map((d) => d.endpoint).sort();
    assert.deepEqual(endpoints, ["apns:abc", old.endpoint].sort());
  });
});

describe("a device signed up in the portal", () => {
  const portalHost = { host: "portal.pack376nyc.org" };
  const isPortal = async (d: Device) => (await db.prisma.pushDevice.findUniqueOrThrow({ where: { endpoint: d.endpoint } })).portal;
  const opens = (link: "calendar" | "portal", portal: boolean) =>
    JSON.parse(sender.webPayload({ title: "t", body: "b", link }, "m", portal).toString()).notification.navigate as string;

  it("is known by the address it signed up on, and gets every alert too", async () => {
    const [site, portal, phoneApp] = [await signUp(), newDevice(), newDevice()];
    assert.ok(!(await asAnonymous(() => devices.savePushDeviceAction(portal), portalHost)).result.error);
    // Looks like the portal's address but isn't.
    await asAnonymous(() => devices.savePushDeviceAction(phoneApp), { host: "portal.pack376nyc.org.evil.example" });
    assert.deepEqual([await isPortal(site), await isPortal(portal), await isPortal(phoneApp)], [false, true, false]);
    assert.ok((await send(admin)).sent);
    reached(site, portal, phoneApp);
  });

  it("opens the portal's own pages; every other device opens the site's", () => {
    const portalPages = [opens("calendar", true), opens("portal", true)].map((url) => new URL(url));
    assert.deepEqual(portalPages.map((url) => url.pathname), ["/portal/alerts", "/portal"]);
    for (const url of portalPages) assert.match(url.hostname, /^portal\./);
    const sitePage = new URL(opens("calendar", false));
    assert.equal(sitePage.pathname, "/calendar");
    assert.doesNotMatch(sitePage.hostname, /^portal\./);
  });
});

describe("who an alert reaches", () => {
  it("everyone with alerts on, whatever they chose back when there were choices", async () => {
    const [plain, denPicker, leader] = [await signUp(), await signUp(), await signUp()];
    const row = async (d: Device) => (await db.prisma.pushDevice.findUniqueOrThrow({ where: { endpoint: d.endpoint } })).id;
    const den = await db.prisma.den.create({ data: { rank: "WOLF", scoutingYear: "2026-2027" } });
    await db.prisma.pushDeviceDen.create({ data: { deviceId: await row(denPicker), denId: den.id } });
    await db.prisma.pushDevice.update({ where: { id: await row(leader) }, data: { leaderAlerts: true, userId: admin.id, userSessionVersion: 0 } });

    assert.ok((await send(admin)).sent);
    reached(plain, denPicker, leader);
    assert.equal(await deviceLib.alertDeviceCount(), 3);
  });

  it("nobody when a page from before asks for a test, leaders or a den", async () => {
    await signUp();
    for (const audience of ["test", "leaders", "den:x", ""]) assert.match((await send(admin, { audience })).error ?? "", /out of date/, audience);
    assert.equal(sentTo.length, 0);
    assert.equal(await db.prisma.pushMessage.count(), 0);
    // That page's "Everyone" still means everyone.
    assert.ok((await send(admin, { audience: "all" })).sent);
  });

  it("says so when nobody has signed up", async () => {
    assert.match((await send(admin)).error ?? "", /nobody/);
    assert.equal(await db.prisma.pushMessage.count(), 0);
  });

  it("only alerts sent to everyone appear on the public app page", async () => {
    await signUp();
    await send(admin, { title: "Public" });
    const before = { body: "b", link: "app", deviceCount: 1, sentByName: "x" };
    await db.prisma.pushMessage.create({ data: { ...before, requestKey: newRequestKey(), title: "Leaders only", audience: "LEADERS", audienceName: "Leaders" } });
    await db.prisma.pushMessage.create({ data: { ...before, requestKey: newRequestKey(), title: "Trial", audience: "TEST", audienceName: "Test" } });
    assert.deepEqual((await data.getRecentPackAlerts()).map((a) => a.title), ["Public"]);
    assert.deepEqual((await data.getSentAlerts()).map((a) => a.title).sort(), ["Leaders only", "Public"]);
    assert.equal((await data.getRecentPackAlerts(new Date(Date.now() + 31 * 86_400_000))).length, 0);
  });
});

describe("the Admin's device list", () => {
  const remove = (user: SessionUser, id: string) => runAs(user, () => alerts.removeAlertDeviceAction(form({ id })));
  const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";

  it("says what each device is and how its last alert went, never its address", async () => {
    const [fine, down] = [newDevice(), newDevice()];
    await asAnonymous(() => devices.savePushDeviceAction(fine), { host: "portal.pack376nyc.org", "user-agent": iphone });
    await asAnonymous(() => devices.savePushDeviceAction(down), { "user-agent": "<b>nothing known</b>" });
    statusFor = (endpoint) => (endpoint === down.endpoint ? 503 : 201);
    await send(admin);

    const rows = await deviceLib.listAlertDevices();
    const portal = rows.find((r) => r.source === "Portal")!;
    const site = rows.find((r) => r.source === "Website")!;
    assert.equal(portal.name, "iPhone · Safari");
    assert.ok(portal.lastDeliveredAt && !portal.lastFailedAt);
    assert.equal(site.name, "Apple device");
    assert.ok(site.lastFailedAt && !site.lastDeliveredAt);
    const text = JSON.stringify(rows);
    for (const secret of [fine, down].flatMap((d) => Object.values(d))) assert.ok(!text.includes(secret));
  });

  it("removes one device, for good until its browser turns alerts on again, and logs it without its address", async () => {
    const [gone, kept] = [await signUp(), await signUp()];
    const { id } = await db.prisma.pushDevice.findUniqueOrThrow({ where: { endpoint: gone.endpoint } });
    await remove(admin, id);
    await remove(admin, id);
    assert.equal((await asAnonymous(() => devices.hasPushDeviceAction(gone.endpoint))).result, false);
    await send(admin);
    reached(kept);

    const entries = await db.prisma.auditLog.findMany({ where: { action: "alert.deviceRemove" } });
    assert.equal(entries.length, 1, "a second press changes and logs nothing");
    assert.equal(entries[0].category, "alert");
    assert.ok(!JSON.stringify(entries).includes(gone.endpoint));
    await signUp(gone);
    assert.equal(await db.prisma.removedAppDevice.count(), 0);
  });

  it("knows the Admin's own device by its address, and no other", async () => {
    const mine = await signUp();
    const { id } = await db.prisma.pushDevice.findUniqueOrThrow({ where: { endpoint: mine.endpoint } });
    const ask = (endpoint: string) => runAs(admin, () => alerts.thisAlertDeviceIdAction(endpoint));
    assert.equal(await ask(mine.endpoint), id);
    for (const other of [newDevice().endpoint, "", { startsWith: "https" } as never]) assert.equal(await ask(other), null);
  });

  it("is Admin-only", async () => {
    const mine = await signUp();
    const { id } = await db.prisma.pushDevice.findFirstOrThrow();
    const tries = [
      () => alerts.removeAlertDeviceAction(form({ id })),
      () => alerts.allowAppDeviceAction(form({ id })),
      () => alerts.thisAlertDeviceIdAction(mine.endpoint),
    ];
    for (const role of ["JUNIOR_ADMIN", "COMMITTEE", "DEN", "ATTENDANCE_ADMIN", "PHOTOGRAPHER", "PARENT", "TRIP_VIEWER"] as const) {
      const user = await fx.user(role);
      for (const attempt of tries) assert.equal((await settle(runAs<unknown>(user, attempt))).ok, false, role);
    }
    for (const attempt of tries) assert.equal((await asAnonymous(() => settle<unknown>(attempt()))).result.ok, false);
    assert.equal(await db.prisma.pushDevice.count(), 1);
  });
});

describe("sending", () => {
  it("is Admin-only", async () => {
    await signUp();
    for (const role of ["JUNIOR_ADMIN", "COMMITTEE", "DEN", "ATTENDANCE_ADMIN", "PHOTOGRAPHER", "PARENT", "TRIP_VIEWER"] as const) {
      const user = await fx.user(role);
      assert.equal((await settle(send(user))).ok, false, role);
      assert.equal((await settle(runAs(user, () => alerts.deleteAlertAction(form({ id: "x" }))))).ok, false, role);
    }
    const { result } = await asAnonymous(() => settle(alerts.sendAlertAction({}, form({ title: "x", body: "x", link: "app", requestKey: newRequestKey() }))));
    assert.equal(result.ok, false);
    assert.equal(sentTo.length, 0);
  });

  it("records the outcome, forgets devices that are gone, keeps ones that failed", async () => {
    const [fine, gone, down] = [await signUp(), await signUp(), await signUp()];
    statusFor = (endpoint) => (endpoint === gone.endpoint ? 410 : endpoint === down.endpoint ? 503 : 201);
    const result = await send(admin);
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
    const first = send(admin, { requestKey });
    const second = send(admin, { requestKey });
    setTimeout(opened.open, 300);
    await Promise.all([first, second]);
    assert.match((await send(admin, { requestKey, title: "Changed" })).sent ?? "", /not sent again/);
    reached(device);
    assert.equal(await db.prisma.pushMessage.count(), 1);
    assert.equal(await db.prisma.auditLog.count({ where: { category: "alert" } }), 1);
  });

  it("refuses bad text or a missing key before anything is saved", async () => {
    await signUp();
    for (const over of <Record<string, string>[]>[{ title: "" }, { body: "x".repeat(201) }, { link: "https://evil.example" }, { requestKey: "nope" }]) {
      assert.ok((await send(admin, over)).error, JSON.stringify(over));
    }
    assert.equal(sentTo.length, 0);
    assert.equal(await db.prisma.pushMessage.count(), 0);
  });

  it("does nothing while the signing key isn't set", async () => {
    const device = await signUp();
    const key = process.env.VAPID_PRIVATE_KEY;
    delete process.env.VAPID_PRIVATE_KEY;
    try {
      assert.match((await send(admin)).error ?? "", /aren't switched on/);
      assert.ok((await asAnonymous(() => devices.savePushDeviceAction(device))).result.error);
    } finally {
      process.env.VAPID_PRIVATE_KEY = key;
    }
    assert.equal(sentTo.length, 0);
  });

  it("removing an alert takes it off the app page and is audited", async () => {
    await signUp();
    await send(admin);
    const message = await db.prisma.pushMessage.findFirstOrThrow();
    testState.revalidated.length = 0;
    await runAs(admin, () => alerts.deleteAlertAction(form({ id: message.id })));
    assert.equal((await data.getRecentPackAlerts()).length, 0);
    assert.equal(await db.prisma.auditLog.count({ where: { action: "alert.delete" } }), 1);
    assert.ok(testState.revalidated.includes("/api/app/home"), "the iPhone app's feed catches up right away");
  });
});
