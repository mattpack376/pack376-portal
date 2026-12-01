/*
 * The apps' side of the site against the real database: its feeds show
 * only what the public pages do, its alert settings need no login, and a web
 * page can't use the settings call.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { afterEach, before, beforeEach, describe, it, mock } from "node:test";
import { withTestDatabase } from "../support/db";
import { asAnonymous, form, resetTestState, runAs, testState, type SessionUser } from "../support/context";
import { packFixtures } from "./fixtures/pack";
import { newRequestKey } from "@/lib/requestKey";

const db = withTestDatabase("app_api");
let device: typeof import("@/app/api/app/device/route");
let home: typeof import("@/app/api/app/home/route");
let requirements: typeof import("@/app/api/app/requirements/route");
let alerts: typeof import("@/lib/actions/alerts");
let fx: ReturnType<typeof packFixtures>;
let admin: SessionUser;

before(async () => {
  await db.ready;
  device = await import("@/app/api/app/device/route");
  home = await import("@/app/api/app/home/route");
  requirements = await import("@/app/api/app/requirements/route");
  alerts = await import("@/lib/actions/alerts");
  fx = packFixtures(db.prisma);
  admin = await fx.user("ADMIN");
});
beforeEach(async () => {
  resetTestState();
  await db.prisma.pushDevice.deleteMany();
  await db.prisma.pushMessage.deleteMany();
  mock.method(console, "error", () => undefined);
});
afterEach(() => mock.restoreAll());

const newToken = () => randomBytes(32).toString("hex");
const androidToken = () => `${randomBytes(16).toString("base64url")}:APA91b${randomBytes(96).toString("base64url")}`;
function request(body: unknown, headers: Record<string, string> = {}) {
  return new Request("https://portal.pack376nyc.org/api/app/device", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}
const call = (body: unknown, headers?: Record<string, string>) => device.POST(request(body, headers));
const anon = async (body: unknown, headers?: Record<string, string>) => (await asAnonymous(() => call(body, headers))).result;
const save = (token: string, over: Record<string, unknown> = {}) => ({ action: "save", token, sandbox: false, ...over });

describe("the app's alert settings", () => {
  it("need no login, and can be turned on, read and turned off", async () => {
    const token = newToken();
    const saved = await anon(save(token));
    assert.equal(saved.status, 200);
    assert.match(saved.headers.get("cache-control") ?? "", /no-store/);
    assert.deepEqual(await saved.json(), { on: true });
    const row = await db.prisma.pushDevice.findFirstOrThrow();
    assert.deepEqual([row.kind, row.endpoint, row.userId], ["IOS", `apns:${token}`, null]);

    const read = await anon({ action: "read", token, sandbox: false });
    assert.deepEqual(await read.json(), { on: true });
    // The same token is a different device to Apple's sandbox.
    assert.equal((await (await anon({ action: "read", token, sandbox: true })).json()).on, false);

    await anon(save(token));
    assert.equal(await db.prisma.pushDevice.count(), 1);
    await anon({ action: "remove", token, sandbox: false });
    assert.equal(await db.prisma.pushDevice.count(), 0);
  });

  it("work the same for the Android app, with Google's token", async () => {
    const token = androidToken();
    const saved = await anon({ platform: "android", action: "save", token });
    assert.deepEqual([saved.status, await saved.json()], [200, { on: true }]);
    const row = await db.prisma.pushDevice.findFirstOrThrow();
    assert.deepEqual([row.kind, row.endpoint, row.deviceLabel, row.userId], ["ANDROID", `fcm:${token}`, null, null]);
    assert.deepEqual(await (await anon({ platform: "android", action: "read", token })).json(), { on: true });
    assert.deepEqual(await (await anon({ platform: "android", action: "remove", token })).json(), { on: false });
    assert.equal(await db.prisma.pushDevice.count(), 0);
  });

  it("never tie a device to an account, even when someone is signed in", async () => {
    await runAs(admin, () => call(save(newToken(), { leaderAlerts: true })));
    const row = await db.prisma.pushDevice.findFirstOrThrow();
    assert.deepEqual([row.leaderAlerts, row.userId], [false, null]);
  });

  it("refuse a web page, wherever it's from", async () => {
    for (const origin of ["https://evil.example", "https://pack376nyc.org", "null", ""]) {
      const answer = await runAs(admin, () => call(save(newToken()), { origin }));
      assert.equal(answer.status, 403, origin);
    }
    assert.equal((await anon(save(newToken()), { "content-type": "text/plain" })).status, 415);
    assert.equal(await db.prisma.pushDevice.count(), 0);
  });

  it("refuse anything malformed, saving nothing", async () => {
    for (const [body, status] of [
      ["{", 400],
      ["null", 400],
      ["[]", 400],
      [save("not hex"), 400],
      [save(newToken(), { sandbox: "no" }), 400],
      [save(newToken(), { action: "other" }), 400],
      [{ platform: "android", action: "save", token: "short" }, 400],
      [{ platform: "android", action: "save", token: `${androidToken()}/../x` }, 400],
      [{ platform: "other", action: "save", token: androidToken() }, 400],
      [save(newToken(), { platform: "ios" }), 400],
      // Each kind of token belongs to its own app.
      [save(androidToken()), 400],
      [{ pad: "x".repeat(5000) }, 413],
    ] as const) assert.equal((await anon(body)).status, status, JSON.stringify(body).slice(0, 80));
    assert.equal(await db.prisma.pushDevice.count(), 0);
  });

  it("are rate limited with the website's", async () => {
    testState.rateLimited = true;
    assert.equal((await anon(save(newToken()))).status, 422);
    assert.equal(testState.rateLimitCalls[0].rateLimitKey, "pack-alerts:127.0.0.1");
    assert.equal(await db.prisma.pushDevice.count(), 0);
  });
});

describe("an app device an Admin removes", () => {
  // What the app does each time it's opened with alerts on: see AlertSettings.register.
  const openApp = async (token: string) => {
    if (!(await (await anon({ action: "read", token, sandbox: false })).json()).on) return (await anon(save(token))).status;
    return 200;
  };
  async function signedUpThenRemoved() {
    const token = newToken();
    await anon(save(token));
    const { id } = await db.prisma.pushDevice.findFirstOrThrow({ where: { endpoint: `apns:${token}` } });
    await runAs(admin, () => alerts.removeAlertDeviceAction(form({ id })));
    return token;
  }
  beforeEach(() => db.prisma.removedAppDevice.deleteMany());

  it("stays off when the app is opened again, and its address isn't kept", async () => {
    const token = await signedUpThenRemoved();
    assert.equal(await openApp(token), 422);
    assert.equal(await db.prisma.pushDevice.count(), 0);
    assert.ok(!JSON.stringify(await db.prisma.removedAppDevice.findMany()).includes(token));
    // Nobody else's is held off.
    assert.equal(await openApp(newToken()), 200);
  });

  it("can be turned on again by its owner, after turning it off in the app", async () => {
    const token = await signedUpThenRemoved();
    await anon({ action: "remove", token, sandbox: false });
    assert.equal(await openApp(token), 200);
    assert.equal(await db.prisma.removedAppDevice.count(), 0);
  });

  it("can be allowed back by an Admin, once, and it's logged", async () => {
    const token = await signedUpThenRemoved();
    const { id, kind } = await db.prisma.removedAppDevice.findFirstOrThrow();
    assert.equal(kind, "IOS");
    for (let press = 0; press < 2; press++) await runAs(admin, () => alerts.allowAppDeviceAction(form({ id })));
    assert.equal(await db.prisma.auditLog.count({ where: { action: "alert.deviceAllow", entityId: id } }), 1);
    assert.equal(await openApp(token), 200);
  });
});

describe("an Android device an Admin removes", () => {
  it("stays off until it's allowed back, and is named for what it is", async () => {
    await db.prisma.removedAppDevice.deleteMany();
    const token = androidToken();
    const saveAndroid = async () => (await anon({ platform: "android", action: "save", token })).status;
    await saveAndroid();
    const { id } = await db.prisma.pushDevice.findFirstOrThrow();
    await runAs(admin, () => alerts.removeAlertDeviceAction(form({ id })));
    assert.equal(await saveAndroid(), 422);
    const removed = await db.prisma.removedAppDevice.findFirstOrThrow();
    assert.equal(removed.kind, "ANDROID");
    assert.ok(!JSON.stringify(removed).includes(token));
    await runAs(admin, () => alerts.allowAppDeviceAction(form({ id: removed.id })));
    const entry = await db.prisma.auditLog.findFirstOrThrow({ where: { action: "alert.deviceAllow", entityId: removed.id } });
    assert.match(entry.summary, /Android app/);
    assert.equal(await saveAndroid(), 200);
  });
});

describe("alerts reach app and web devices together", () => {
  it("counts Android devices as failed, and keeps them, until Google's key is set", async () => {
    await anon({ platform: "android", action: "save", token: androidToken() });
    process.env.VAPID_PRIVATE_KEY = "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw";
    try {
      await runAs(admin, () =>
        alerts.sendAlertAction({}, form({ title: "Hi", body: "News", link: "calendar", requestKey: newRequestKey() })),
      );
    } finally {
      delete process.env.VAPID_PRIVATE_KEY;
    }
    const message = await db.prisma.pushMessage.findFirstOrThrow();
    assert.deepEqual([message.deviceCount, message.failedCount], [1, 1]);
    assert.equal(await db.prisma.pushDevice.count(), 1);
  });

  it("counts app devices as failed, and keeps them, until Apple's key is set", async () => {
    process.env.VAPID_PRIVATE_KEY = "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw";
    mock.method(globalThis, "fetch", async () => new Response(null, { status: 201 }));
    try {
      await anon(save(newToken()));
      await db.prisma.pushDevice.create({
        data: {
          endpoint: "https://web.push.apple.com/abc",
          p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
          auth: "BTBZMqHH6r4Tts7J_aSIgg",
        },
      });
      await runAs(admin, () =>
        alerts.sendAlertAction({}, form({ title: "Hi", body: "News", link: "calendar", requestKey: newRequestKey() })),
      );
      const message = await db.prisma.pushMessage.findFirstOrThrow();
      assert.deepEqual([message.deviceCount, message.deliveredCount, message.failedCount, message.goneCount], [2, 1, 1, 0]);
      assert.equal(await db.prisma.pushDevice.count(), 2);
    } finally {
      delete process.env.VAPID_PRIVATE_KEY;
    }
  });
});

describe("the app's public feeds", () => {
  it("carry the calendar and pack-wide alerts, and nothing private", async () => {
    const base = { title: "t", link: "calendar", deviceCount: 0, audienceName: "x", sentByName: "Private Name", sentByUserId: admin.id };
    await db.prisma.pushMessage.create({ data: { ...base, requestKey: newRequestKey(), body: "for everyone", audience: "ALL" } });
    await db.prisma.pushMessage.create({ data: { ...base, requestKey: newRequestKey(), body: "leaders only", audience: "LEADERS" } });
    const text = await (await home.GET()).text();
    const data = JSON.parse(text);
    assert.deepEqual(data.alerts.map((a: { body: string }) => a.body), ["for everyone"]);
    assert.ok(!text.includes("Private Name") && !text.includes("leaders only"));
    assert.ok(Array.isArray(data.events));
  });

  it("carry each rank's adventures and requirements", async () => {
    const adventure = await db.prisma.adventure.create({ data: { rank: "LION", name: "Test Trail", type: "REQUIRED", sortOrder: 1, note: "Note" } });
    const parent = await db.prisma.adventureRequirement.create({ data: { adventureId: adventure.id, code: "1", text: "Do one:", pick: 1, isGroup: true, sortOrder: 1 } });
    for (const [i, [code, text]] of [["1a", "This"], ["1b", "That"]].entries()) {
      await db.prisma.adventureRequirement.create({ data: { adventureId: adventure.id, parentId: parent.id, code, text, sortOrder: i + 2 } });
    }
    const data = await (await requirements.GET()).json();
    assert.deepEqual(data.ranks.map((r: { rank: string }) => r.rank), ["LION", "TIGER", "WOLF", "BEAR", "WEBELOS", "AOL"]);
    const lion = data.ranks[0];
    assert.equal(lion.name, "Lion");
    assert.deepEqual(lion.adventures, [
      {
        id: adventure.id,
        name: "Test Trail",
        required: true,
        notes: ["Note"],
        pick: null,
        requirements: [
          { code: "1", text: "Do one:", pick: 1, children: [{ code: "1a", text: "This", pick: null, children: [] }, { code: "1b", text: "That", pick: null, children: [] }] },
        ],
      },
    ]);
  });
});
