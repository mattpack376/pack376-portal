/*
 * Sending to the Android app: the key file is read only when it's whole and
 * the right kind, a batch signs in once, only an answer about the device
 * itself removes it, and a device's token never reaches the log.
 */
import assert from "node:assert/strict";
import { createPublicKey, generateKeyPairSync } from "node:crypto";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { jwtVerify } from "jose";
import { createFcmSender, isFcmConfigured, readFcmKeys } from "@/lib/fcm";
import { androidData } from "@/lib/alertSend";
import { fcmEndpoint, isFcmToken, parseFcmEndpoint } from "@/lib/alertRules";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const file = { project_id: "pack-376-nyc", client_email: "alerts@example-project.example.com", private_key: pem };
const read = (over: Record<string, unknown> = {}) => readFcmKeys({ FCM_SERVICE_ACCOUNT: JSON.stringify({ ...file, ...over }) });
const token = `cAbC-_123456789012345:APA91b${"x".repeat(134)}`;
const device = { id: "d", kind: "ANDROID" as const, endpoint: fcmEndpoint(token), p256dh: "", auth: "", portal: false };
const data = androidData({ title: "No meeting", body: "See you next week", link: "calendar" }, "msg1");

describe("the Google key file", () => {
  it("is off unless it's whole and usable", () => {
    assert.equal(isFcmConfigured(), false);
    assert.equal(readFcmKeys({ FCM_SERVICE_ACCOUNT: "not json" }), null);
    assert.equal(readFcmKeys({ FCM_SERVICE_ACCOUNT: "null" }), null);
    for (const name of Object.keys(file)) assert.equal(read({ [name]: undefined }), null, name);
    for (const project_id of ["../other", "a/b", "UPPER", "x"]) assert.equal(read({ project_id }), null, project_id);
    assert.equal(read({ client_email: "not an email" }), null);
    const ec = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    for (const private_key of ["not a key", ec]) assert.equal(read({ private_key }), null);
  });
  it("takes the file as downloaded", () => assert.ok(readFcmKeys({ FCM_SERVICE_ACCOUNT: `\n${JSON.stringify(file, null, 2)}\n` })));
});

describe("an Android install's token", () => {
  it("is Google's letters only", () => {
    assert.ok(isFcmToken(token));
    for (const bad of ["", "short", `${token}/x`, `${token} `, `${token}\n`, "a".repeat(1001), null, 3]) assert.equal(isFcmToken(bad), false, String(bad));
  });
  it("round-trips through the stored address", () => {
    assert.equal(parseFcmEndpoint(fcmEndpoint(token)), token);
    for (const bad of [token, `apns:${token}`, "fcm:", "https://fcm.googleapis.com/x"]) assert.equal(parseFcmEndpoint(bad), null);
  });
});

describe("sending through Google", () => {
  const keys = read()!;
  let seen: { url: string; init: RequestInit }[] = [];
  let answer: { status: number; body?: unknown } = { status: 200 };
  let signIn: { status: number; body?: unknown } = { status: 200, body: { access_token: "access" } };
  let logged: string[] = [];
  const sends = () => seen.filter((s) => s.url.startsWith("https://fcm."));

  beforeEach(() => {
    seen = [];
    logged = [];
    answer = { status: 200 };
    signIn = { status: 200, body: { access_token: "access" } };
    mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
      init.signal?.throwIfAborted();
      seen.push({ url: String(url), init });
      const { status, body } = String(url).startsWith("https://oauth2.") ? signIn : answer;
      return new Response(JSON.stringify(body ?? {}), { status });
    });
    mock.method(console, "error", (...args: unknown[]) => logged.push(args.join(" ")));
  });
  afterEach(() => mock.restoreAll());

  const error = (status: number, errorCode: string, more: unknown[] = []) => ({
    status,
    body: {
      error: {
        code: status,
        message: `about ${token}`,
        details: [{ "@type": "type.googleapis.com/google.firebase.fcm.v1.FcmError", errorCode }, ...more],
      },
    },
  });

  it("signs in once for a batch and addresses each device", async () => {
    const send = createFcmSender(keys);
    const results = await Promise.all(Array.from({ length: 10 }, () => send(device, data)));
    assert.deepEqual(new Set(results), new Set(["delivered"]));
    assert.equal(seen.length - sends().length, 1);

    const assertion = (seen[0].init.body as URLSearchParams).get("assertion")!;
    const { payload } = await jwtVerify(assertion, createPublicKey(keys.privateKey), {
      issuer: file.client_email,
      audience: "https://oauth2.googleapis.com/token",
    });
    assert.equal(payload.scope, "https://www.googleapis.com/auth/firebase.messaging");

    const { url, init } = sends()[0];
    assert.equal(url, "https://fcm.googleapis.com/v1/projects/pack-376-nyc/messages:send");
    assert.equal(new Headers(init.headers).get("authorization"), "Bearer access");
    assert.deepEqual(JSON.parse(String(init.body)), {
      message: {
        token,
        data: { id: "msg1", title: "No meeting", body: "See you next week", link: "calendar" },
        android: { priority: "HIGH", ttl: "86400s" },
      },
    });
  });

  it("tells delivered, gone and failed apart", async () => {
    const bad = (field: string) => [{ "@type": "type.googleapis.com/google.rpc.BadRequest", fieldViolations: [{ field }] }];
    for (const [given, outcome] of [
      [error(404, "UNREGISTERED"), "gone"],
      [error(400, "INVALID_ARGUMENT", bad("message.token")), "gone"],
      // A mistake in the message must never clear the list.
      [error(400, "INVALID_ARGUMENT", bad("message.data[0].value")), "failed"],
      [error(400, "INVALID_ARGUMENT"), "failed"],
      [error(403, "SENDER_ID_MISMATCH"), "failed"],
      [error(429, "QUOTA_EXCEEDED"), "failed"],
      [error(503, "UNAVAILABLE"), "failed"],
      [{ status: 404 }, "failed"],
      [{ status: 401, body: { error: { details: "odd" } } }, "failed"],
    ] as const) {
      answer = given;
      assert.equal(await createFcmSender(keys)(device, data), outcome, JSON.stringify(given));
    }
    assert.ok(logged.some((l) => l.includes("403 SENDER_ID_MISMATCH")));
    assert.ok(!logged.join("\n").includes(token), "a device's token is never logged");
  });

  it("keeps devices when the key is refused, and says so once", async () => {
    signIn = { status: 400, body: { error: "invalid_grant" } };
    const send = createFcmSender(keys);
    for (let i = 0; i < 3; i++) assert.equal(await send(device, data), "failed");
    assert.equal(sends().length, 0);
    assert.equal(logged.length, 1);
  });

  it("stops when the batch runs out of time, and never contacts anything else", async () => {
    const send = createFcmSender(keys);
    assert.equal(await send(device, data, AbortSignal.abort()), "failed");
    assert.equal(await send({ ...device, endpoint: "https://fcm.googleapis.com/fcm/send/x" }, data), "failed");
    assert.equal(sends().length, 0);
  });
});
