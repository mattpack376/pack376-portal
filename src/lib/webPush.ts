import "server-only";
import { createCipheriv, createECDH, hkdfSync, randomBytes } from "node:crypto";
import { SignJWT, importJWK } from "jose";
import { isPushEndpoint } from "@/lib/alertRules";
import type { PushDeviceKind } from "@/generated/prisma/enums";

/*
 * Sends one encrypted notification to one device, following the Web Push
 * standards every browser's push service uses: RFC 8291 (the message is
 * encrypted to the device, so Apple/Google/Mozilla only carry it), RFC 8188
 * (how that is packed) and RFC 8292 / VAPID (the pack's key signs each
 * request). tests/unit/webPush.test.ts checks the encryption against the
 * worked example published in RFC 8291.
 */

const CURVE = "prime256v1";
/** Push services accept at most 4096 bytes encrypted; ours are a few hundred. */
const MAX_PAYLOAD = 3000;
/** How long a push service holds an alert for a phone that's off: a day. */
const TTL_SECONDS = 24 * 60 * 60;
const REQUEST_TIMEOUT_MS = 8_000;
/** Who a push service can contact about misuse. The site, never a person's address. */
const VAPID_SUBJECT = "https://pack376nyc.org";

export type VapidKeys = { publicKey: string; privateKey: string };

/**
 * The pack's signing key, from VAPID_PRIVATE_KEY (32 bytes, base64url). The
 * public half is worked out from it, so there is one value to set and the two
 * can't get out of step. Null while it isn't set: Pack Alerts is then off.
 */
export function readVapidKeys(raw = process.env.VAPID_PRIVATE_KEY): VapidKeys | null {
  const privateKey = raw?.trim();
  if (!privateKey || !/^[A-Za-z0-9_-]{43}$/.test(privateKey)) return null;
  try {
    const ecdh = createECDH(CURVE);
    ecdh.setPrivateKey(Buffer.from(privateKey, "base64url"));
    return { publicKey: ecdh.getPublicKey().toString("base64url"), privateKey };
  } catch {
    return null;
  }
}

export function isPushConfigured(): boolean {
  return readVapidKeys() !== null;
}

/** True when a device's public key is a real point on the curve, so encrypting to it can't fail later. */
export function isUsablePublicKey(p256dh: string): boolean {
  try {
    const ecdh = createECDH(CURVE);
    ecdh.generateKeys();
    ecdh.computeSecret(Buffer.from(p256dh, "base64url"));
    return true;
  } catch {
    return false;
  }
}

/** RFC 8291 encryption, aes128gcm. `fixed` is for the RFC's worked example only. */
export function encryptForDevice(
  payload: Buffer,
  device: { p256dh: string; auth: string },
  fixed?: { salt: Buffer; privateKey: Buffer },
): Buffer {
  if (payload.length > MAX_PAYLOAD) throw new Error("Alert is too long to send.");
  const devicePublic = Buffer.from(device.p256dh, "base64url");
  const authSecret = Buffer.from(device.auth, "base64url");
  const salt = fixed?.salt ?? randomBytes(16);

  const ecdh = createECDH(CURVE);
  if (fixed) ecdh.setPrivateKey(fixed.privateKey);
  else ecdh.generateKeys();
  const serverPublic = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(devicePublic);

  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), devicePublic, serverPublic]);
  const ikm = Buffer.from(hkdfSync("sha256", shared, authSecret, keyInfo, 32));
  const cek = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));

  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  // 0x02 marks the last (only) record.
  const sealed = Buffer.concat([cipher.update(Buffer.concat([payload, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);

  const recordSize = Buffer.alloc(4);
  recordSize.writeUInt32BE(4096);
  return Buffer.concat([salt, recordSize, Buffer.from([serverPublic.length]), serverPublic, sealed]);
}

/** The Authorization header proving a request comes from the pack. Good for one push service for 12 hours. */
async function vapidAuthorization(origin: string, keys: VapidKeys): Promise<string> {
  const point = Buffer.from(keys.publicKey, "base64url");
  const key = await importJWK(
    {
      kty: "EC",
      crv: "P-256",
      d: keys.privateKey,
      x: point.subarray(1, 33).toString("base64url"),
      y: point.subarray(33).toString("base64url"),
    },
    "ES256",
  );
  const token = await new SignJWT({ aud: origin, sub: VAPID_SUBJECT })
    .setProtectedHeader({ alg: "ES256", typ: "JWT" })
    .setExpirationTime("12h")
    .sign(key);
  return `vapid t=${token}, k=${keys.publicKey}`;
}

export type PushTarget = { id: string; kind: PushDeviceKind; endpoint: string; p256dh: string; auth: string; portal: boolean };

/**
 * delivered: the push service took it. gone: the device turned alerts off or
 * removed the app, so its row should go. failed: anything else (the push
 * service is down, refused us, or didn't answer); the row stays.
 */
export type PushOutcome = "delivered" | "gone" | "failed";

/** A sender that signs once per push service, for one batch. */
export function createPushSender(keys: VapidKeys) {
  const authorizations = new Map<string, Promise<string>>();

  return async function send(device: PushTarget, payload: Buffer, signal?: AbortSignal): Promise<PushOutcome> {
    // Checked when saved; checked again here because this is the line that makes the request.
    if (!isPushEndpoint(device.endpoint)) return "failed";
    try {
      const { origin, hostname } = new URL(device.endpoint);
      let authorization = authorizations.get(origin);
      if (!authorization) authorizations.set(origin, (authorization = vapidAuthorization(origin, keys)));

      const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
      const response = await fetch(device.endpoint, {
        method: "POST",
        headers: {
          Authorization: await authorization,
          "Content-Encoding": "aes128gcm",
          // Apple shows this kind itself, without waking the page's own code.
          "Content-Type": "application/notification+json",
          TTL: String(TTL_SECONDS),
          Urgency: "normal",
        },
        body: new Uint8Array(encryptForDevice(payload, device)),
        // A push service never redirects; following one would undo the address check.
        redirect: "error",
        cache: "no-store",
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      await response.body?.cancel().catch(() => undefined);
      if (response.ok) return "delivered";
      if (response.status === 404 || response.status === 410) return "gone";
      console.error(`[alerts] ${hostname} answered ${response.status}`);
      return "failed";
    } catch (error) {
      // The name only: a fetch error's message can include the device's private address.
      console.error(`[alerts] send failed: ${error instanceof Error ? error.name : "error"}`);
      return "failed";
    }
  };
}
