/*
 * Sending to the iPhone app: the key is read only when it's whole and the
 * right kind, each request is addressed and signed as Apple requires, one
 * connection carries a batch, and a device's token never reaches the log.
 */
import assert from "node:assert/strict";
import { createPublicKey, generateKeyPairSync } from "node:crypto";
import http2 from "node:http2";
import type { AddressInfo } from "node:net";
import { after, afterEach, before, beforeEach, describe, it, mock } from "node:test";
import { jwtVerify } from "jose";
import { APP_BUNDLE_ID, createApnsSender, isApnsConfigured, readApnsKeys } from "@/lib/apns";
import { iosPayload } from "@/lib/alertSend";
import { apnsEndpoint, isApnsToken, parseApnsEndpoint } from "@/lib/alertRules";

const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const env = { APNS_KEY_ID: "ABC1234567", APNS_TEAM_ID: "TEAM123456", APNS_PRIVATE_KEY: pem };
const token = "ab".repeat(32);
const device = (sandbox = false, t = token) => ({ id: "d", kind: "IOS" as const, endpoint: apnsEndpoint(t, sandbox), p256dh: "", auth: "", portal: false });

describe("the Apple push key", () => {
  it("is off unless all three values are there and usable", () => {
    assert.equal(isApnsConfigured(), false);
    assert.equal(readApnsKeys({}), null);
    for (const name of Object.keys(env)) assert.equal(readApnsKeys({ ...env, [name]: "" }), null, name);
    assert.equal(readApnsKeys({ ...env, APNS_PRIVATE_KEY: "not a key" }), null);
    const p384 = generateKeyPairSync("ec", { namedCurve: "P-384" }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    assert.equal(readApnsKeys({ ...env, APNS_PRIVATE_KEY: p384 }), null);
  });
  it("takes the file as pasted, quoted, or with escaped line breaks", () => {
    for (const text of [pem, `"${pem.trim()}"`, pem.replace(/\n/g, "\\n")]) assert.ok(readApnsKeys({ ...env, APNS_PRIVATE_KEY: text }));
  });
});

describe("an app install's token", () => {
  it("is hex only", () => {
    assert.ok(isApnsToken(token));
    for (const bad of ["", "ab", token.toUpperCase(), `${token}/../x`, `${token}a`, "a".repeat(202), null, 3]) assert.equal(isApnsToken(bad), false, String(bad));
  });
  it("round-trips through the stored address", () => {
    assert.deepEqual(parseApnsEndpoint(apnsEndpoint(token, true)), { token, sandbox: true });
    assert.deepEqual(parseApnsEndpoint(apnsEndpoint(token, false)), { token, sandbox: false });
    for (const bad of ["https://web.push.apple.com/x", `apns:${token}x`, `other:${token}`]) assert.equal(parseApnsEndpoint(bad), null);
  });
});

describe("sending through Apple", () => {
  const keys = readApnsKeys(env)!;
  let server: http2.Http2Server;
  let hosts: { live: string; sandbox: string };
  let seen: { headers: http2.IncomingHttpHeaders; body: string }[] = [];
  let connections = 0;
  let answer: { status: number; body?: string } = { status: 200 };
  let logged: string[] = [];

  before(async () => {
    server = http2.createServer();
    server.on("session", () => connections++);
    server.on("stream", (stream, headers) => {
      let body = "";
      stream.on("data", (c) => (body += c));
      stream.on("end", () => {
        seen.push({ headers, body });
        stream.respond({ ":status": answer.status });
        stream.end(answer.body ?? "");
      });
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const host = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    hosts = { live: host, sandbox: "http://127.0.0.1:9" };
  });
  after(() => server.close());
  beforeEach(() => {
    seen = [];
    logged = [];
    connections = 0;
    answer = { status: 200 };
    mock.method(console, "error", (...args: unknown[]) => logged.push(args.join(" ")));
  });
  afterEach(() => mock.restoreAll());

  it("addresses and signs each request, over one connection", async () => {
    const apns = createApnsSender(keys, hosts);
    const payload = iosPayload({ title: "No meeting", body: "See you next week", link: "calendar" }, "msg1");
    const results = await Promise.all(Array.from({ length: 10 }, () => apns.send(device(), payload, "msg1")));
    apns.close();
    assert.deepEqual(new Set(results), new Set(["delivered"]));
    assert.equal(connections, 1);
    assert.equal(seen.length, 10);

    const { headers, body } = seen[0];
    assert.equal(headers[":path"], `/3/device/${token}`);
    assert.equal(headers["apns-topic"], APP_BUNDLE_ID);
    assert.equal(headers["apns-push-type"], "alert");
    assert.equal(headers["apns-collapse-id"], "msg1");
    assert.ok(Number(headers["apns-expiration"]) > Date.now() / 1000);
    const jwt = String(headers.authorization).replace(/^bearer /, "");
    const { payload: claims, protectedHeader } = await jwtVerify(jwt, createPublicKey(keys.privateKey), { issuer: env.APNS_TEAM_ID });
    assert.equal(protectedHeader.alg, "ES256");
    assert.equal(protectedHeader.kid, env.APNS_KEY_ID);
    assert.ok(claims.iat);
    assert.deepEqual(JSON.parse(body), {
      aps: { alert: { title: "No meeting", body: "See you next week" }, sound: "default", "thread-id": "pack-alerts" },
      link: "calendar",
      id: "msg1",
    });
  });

  it("tells delivered, gone and failed apart", async () => {
    const apns = createApnsSender(keys, hosts);
    for (const [status, reason, outcome] of [
      [200, "", "delivered"],
      [410, "Unregistered", "gone"],
      [400, "BadDeviceToken", "gone"],
      [400, "TopicDisallowed", "failed"],
      [403, "InvalidProviderToken", "failed"],
      [429, "TooManyRequests", "failed"],
      [500, "InternalServerError", "failed"],
    ] as const) {
      answer = { status, body: reason && JSON.stringify({ reason }) };
      assert.equal(await apns.send(device(), Buffer.from("{}"), "m"), outcome, reason);
    }
    apns.close();
    assert.ok(logged.some((l) => l.includes("403 InvalidProviderToken")));
    assert.ok(!logged.join("\n").includes(token), "a device's token is never logged");
  });

  it("keeps a device when Apple can't be reached or the batch runs out of time, and never contacts anything else", async () => {
    const apns = createApnsSender(keys, hosts);
    assert.equal(await apns.send(device(true), Buffer.from("{}"), "m"), "failed");
    assert.equal(await apns.send(device(), Buffer.from("{}"), "m", AbortSignal.abort()), "failed");
    assert.equal(await apns.send({ ...device(), endpoint: "https://web.push.apple.com/x" }, Buffer.from("{}"), "m"), "failed");
    apns.close();
    assert.equal(seen.length, 0);
    assert.ok(!logged.join("\n").includes(token));
  });
});
