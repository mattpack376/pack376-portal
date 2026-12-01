/*
 * The push encryption matches the worked example in RFC 8291 section 5 byte
 * for byte, each request is signed and addressed as the push services
 * require, and an address that isn't a push service is never contacted.
 */
import assert from "node:assert/strict";
import { createECDH, createPublicKey, verify } from "node:crypto";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { createPushSender, encryptForDevice, isPushConfigured, isUsablePublicKey, readVapidKeys } from "@/lib/webPush";
import {
  ALERT_BODY_MAX,
  ALERT_LINKS,
  ALERT_TITLE_MAX,
  isAlertLink,
  isAuthShape,
  isP256dhShape,
  isPushEndpoint,
  readAlertFields,
} from "@/lib/alertRules";

const b64 = (value: string) => Buffer.from(value, "base64url");
const RFC = {
  p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
  serverPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  serverPublic: "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  body:
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};

describe("web push encryption", () => {
  it("matches RFC 8291's worked example", () => {
    const out = encryptForDevice(Buffer.from("When I grow up, I want to be a watermelon"), RFC, {
      salt: b64(RFC.salt),
      privateKey: b64(RFC.serverPrivate),
    });
    assert.equal(out.toString("base64url"), RFC.body);
  });

  it("never reuses a salt or key", () => {
    const one = encryptForDevice(Buffer.from("x"), RFC);
    const two = encryptForDevice(Buffer.from("x"), RFC);
    assert.notDeepEqual(one.subarray(0, 86), two.subarray(0, 86));
  });

  it("refuses an oversized message and an off-curve device key", () => {
    assert.throws(() => encryptForDevice(Buffer.alloc(3001), RFC));
    assert.equal(isUsablePublicKey(RFC.p256dh), true);
    assert.equal(isUsablePublicKey(Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]).toString("base64url")), false);
  });
});

describe("the signing key", () => {
  it("is off when missing or malformed, and works out its own public half", () => {
    for (const bad of [undefined, "", "short", "!".repeat(43), "A".repeat(43)]) assert.equal(readVapidKeys(bad), null, String(bad));
    assert.equal(readVapidKeys(RFC.serverPrivate)?.publicKey, RFC.serverPublic);
    assert.equal(readVapidKeys(`  ${RFC.serverPrivate}\n`)?.publicKey, RFC.serverPublic);
    assert.equal(isPushConfigured(), false, "tests run without one");
  });
});

describe("sending", () => {
  const keys = readVapidKeys(RFC.serverPrivate)!;
  const device = { id: "d1", kind: "WEB" as const, endpoint: "https://web.push.apple.com/abc", p256dh: RFC.p256dh, auth: RFC.auth, portal: false };
  let calls: { url: string; init: RequestInit & { headers: Record<string, string> } }[];
  let answer: () => Response | Promise<Response>;
  let logged: string[];

  beforeEach(() => {
    calls = [];
    logged = [];
    answer = () => new Response(null, { status: 201 });
    mock.method(globalThis, "fetch", async (url: string, init: never) => {
      calls.push({ url, init });
      return answer();
    });
    mock.method(console, "error", (...args: unknown[]) => void logged.push(args.map(String).join(" ")));
  });
  afterEach(() => mock.restoreAll());

  it("signs each request for that push service, with the pack's own key", async () => {
    assert.equal(await createPushSender(keys)(device, Buffer.from("hi")), "delivered");
    const { url, init } = calls[0];
    assert.equal(url, device.endpoint);
    assert.equal(init.redirect, "error");
    assert.equal(init.headers["Content-Encoding"], "aes128gcm");
    assert.ok(Number(init.headers.TTL) > 0);

    const [, token, k] = /^vapid t=(.+), k=(.+)$/.exec(init.headers.Authorization)!;
    assert.equal(k, keys.publicKey);
    const [head, claims, signature] = token.split(".");
    const point = b64(keys.publicKey);
    const key = createPublicKey({
      format: "jwk",
      key: { kty: "EC", crv: "P-256", x: point.subarray(1, 33).toString("base64url"), y: point.subarray(33).toString("base64url") },
    });
    assert.ok(verify("sha256", Buffer.from(`${head}.${claims}`), { key, dsaEncoding: "ieee-p1363" }, b64(signature)));
    const body = JSON.parse(b64(claims).toString());
    assert.equal(body.aud, "https://web.push.apple.com");
    assert.ok(body.exp - Date.now() / 1000 <= 24 * 60 * 60, "push services refuse more than a day");
    assert.match(body.sub, /^https:\/\/pack376nyc\.org$/);
  });

  it("tells delivered, gone and failed apart", async () => {
    const send = createPushSender(keys);
    for (const [status, outcome] of [[200, "delivered"], [201, "delivered"], [404, "gone"], [410, "gone"], [403, "failed"], [429, "failed"], [500, "failed"]] as const) {
      answer = () => new Response(null, { status });
      assert.equal(await send(device, Buffer.from("x")), outcome, String(status));
    }
    answer = () => {
      throw new TypeError(`fetch failed for ${device.endpoint}`);
    };
    assert.equal(await send(device, Buffer.from("x")), "failed");
    assert.ok(!logged.join("\n").includes(device.endpoint), "a device's address is never logged");
  });

  it("never contacts an address that isn't a push service", async () => {
    assert.equal(await createPushSender(keys)({ ...device, endpoint: "https://169.254.169.254/latest" }, Buffer.from("x")), "failed");
    assert.equal(calls.length, 0);
  });
});

describe("what a device may send", () => {
  it("accepts the real push services only", () => {
    for (const ok of [
      "https://fcm.googleapis.com/fcm/send/abc:def",
      "https://web.push.apple.com/QGx",
      "https://updates.push.services.mozilla.com/wpush/v2/gAAA",
      "https://wns2-by3p.notify.windows.com/w/?token=abc",
    ]) assert.equal(isPushEndpoint(ok), true, ok);
    for (const bad of [
      "http://fcm.googleapis.com/x",
      "https://fcm.googleapis.com:8443/x",
      "https://user:pw@fcm.googleapis.com/x",
      "https://fcm.googleapis.com.evil.example/x",
      "https://evilpush.apple.com/x",
      "https://push.apple.com.evil.example/x",
      "https://localhost/x",
      "https://10.0.0.1/x",
      "https://[::1]/x",
      "https://evil.example/?fcm.googleapis.com",
      "https://evil.example\\@fcm.googleapis.com/x",
      " https://fcm.googleapis.com/x",
      "javascript:alert(1)",
      `https://fcm.googleapis.com/${"a".repeat(1100)}`,
      "", null, 7, {},
    ]) assert.equal(isPushEndpoint(bad), false, String(bad));
  });

  it("checks the shape of the keys", () => {
    assert.ok(isP256dhShape(RFC.p256dh) && isAuthShape(RFC.auth));
    for (const bad of ["", RFC.p256dh.slice(1), `${RFC.p256dh}A`, RFC.p256dh.replace("_", "/"), null]) assert.equal(isP256dhShape(bad), false);
    for (const bad of ["", RFC.auth + "A", null, 3]) assert.equal(isAuthShape(bad), false);
  });

  it("gives device keys from a real browser-style key pair a pass", () => {
    const ecdh = createECDH("prime256v1");
    const key = ecdh.generateKeys().toString("base64url");
    assert.ok(isP256dhShape(key) && isUsablePublicKey(key));
  });
});

describe("what an Admin may send", () => {
  const good = { title: "No meeting", body: "See you next week", link: "calendar" };
  it("takes plain text, flattening line breaks", () => {
    assert.deepEqual(readAlertFields({ ...good, body: " a\r\n\r\nb c\u0000 " }), { ...good, body: "a b c" });
  });
  it("refuses blanks, overlong text and any other destination", () => {
    for (const bad of [
      { ...good, title: " \n" },
      { ...good, body: "" },
      { ...good, title: "x".repeat(ALERT_TITLE_MAX + 1) },
      { ...good, body: "x".repeat(ALERT_BODY_MAX + 1) },
      { ...good, link: "https://evil.example" },
      { ...good, link: "constructor" },
      { title: null, body: null, link: null },
    ]) assert.ok("error" in readAlertFields(bad), JSON.stringify(bad));
  });
  it("only opens the pack's own pages", () => {
    for (const { path } of Object.values(ALERT_LINKS)) assert.match(path, /^\/[a-z-]+$/);
    assert.equal(isAlertLink("toString"), false);
  });
});
