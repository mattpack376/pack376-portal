import "server-only";
import { createPrivateKey, type KeyObject } from "node:crypto";
import http2 from "node:http2";
import { SignJWT } from "jose";
import { parseApnsEndpoint } from "@/lib/alertRules";
import type { PushOutcome, PushTarget } from "@/lib/webPush";

/*
 * Sends alerts to the iPhone app through Apple's push service. Apple takes
 * HTTP/2 only, so this keeps one connection per service for a batch and sends
 * every alert over it. Requests are signed with the pack's push key from the
 * Apple developer account; with no key set, iPhone app alerts are simply off.
 */

/** The app's bundle identifier; Apple delivers only to the app it names. */
export const APP_BUNDLE_ID = "org.pack376nyc.app";

const HOSTS = { live: "https://api.push.apple.com", sandbox: "https://api.sandbox.push.apple.com" };
const REQUEST_TIMEOUT_MS = 8_000;
const EXPIRES_AFTER_SECONDS = 24 * 60 * 60;

export type ApnsKeys = { keyId: string; teamId: string; privateKey: KeyObject };

/** APNS_KEY_ID, APNS_TEAM_ID and APNS_PRIVATE_KEY (the .p8 file's text; "\n" for line breaks is fine). */
export function readApnsKeys(env: Record<string, string | undefined> = process.env): ApnsKeys | null {
  const keyId = env.APNS_KEY_ID?.trim() ?? "";
  const teamId = env.APNS_TEAM_ID?.trim() ?? "";
  const pem = env.APNS_PRIVATE_KEY?.trim().replace(/^"|"$/g, "").replace(/\\n/g, "\n") ?? "";
  if (!/^[A-Z0-9]{10}$/.test(keyId) || !/^[A-Z0-9]{10}$/.test(teamId) || !pem) return null;
  try {
    const privateKey = createPrivateKey(pem);
    return privateKey.asymmetricKeyDetails?.namedCurve === "prime256v1" ? { keyId, teamId, privateKey } : null;
  } catch {
    return null;
  }
}

export function isApnsConfigured(): boolean {
  return readApnsKeys() !== null;
}

async function bearer(keys: ApnsKeys): Promise<string> {
  const token = await new SignJWT({})
    .setProtectedHeader({ alg: "ES256", kid: keys.keyId })
    .setIssuer(keys.teamId)
    .setIssuedAt()
    .sign(keys.privateKey);
  return `bearer ${token}`;
}

/** One batch's sender. Call close() when the batch is done, or the connection keeps the function alive. */
export function createApnsSender(keys: ApnsKeys, hosts = HOSTS) {
  const sessions = new Map<string, http2.ClientHttp2Session>();
  let authorization: Promise<string> | undefined;

  function connection(host: string): http2.ClientHttp2Session {
    const open = sessions.get(host);
    if (open && !open.closed && !open.destroyed) return open;
    const session = http2.connect(host);
    // Each request reports its own failure; without a listener this would crash the process.
    session.on("error", () => undefined);
    sessions.set(host, session);
    return session;
  }

  async function send(device: PushTarget, payload: Buffer, collapseId: string, signal?: AbortSignal): Promise<PushOutcome> {
    const target = parseApnsEndpoint(device.endpoint);
    if (!target) return "failed";
    try {
      const auth = await (authorization ??= bearer(keys));
      const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
      const { status, reason } = await post(
        connection(target.sandbox ? hosts.sandbox : hosts.live),
        {
          ":method": "POST",
          ":path": `/3/device/${target.token}`,
          authorization: auth,
          "apns-topic": APP_BUNDLE_ID,
          "apns-push-type": "alert",
          "apns-priority": "10",
          "apns-expiration": String(Math.floor(Date.now() / 1000) + EXPIRES_AFTER_SECONDS),
          "apns-collapse-id": collapseId.slice(0, 64),
        },
        payload,
        signal ? AbortSignal.any([signal, timeout]) : timeout,
      );
      if (status === 200) return "delivered";
      // The app was removed, or the token was never real. A live install registers again the next time it opens.
      if (status === 410 || reason === "BadDeviceToken") return "gone";
      console.error(`[alerts] Apple answered ${status}${reason ? ` ${reason}` : ""}`);
      return "failed";
    } catch (error) {
      // The name only: never the device's token.
      console.error(`[alerts] send to Apple failed: ${error instanceof Error ? error.name : "error"}`);
      return "failed";
    }
  }

  return {
    send,
    close() {
      for (const session of sessions.values()) session.close();
      sessions.clear();
    },
  };
}

function post(session: http2.ClientHttp2Session, headers: http2.OutgoingHttpHeaders, body: Buffer, signal: AbortSignal) {
  return new Promise<{ status: number; reason: string }>((resolve, reject) => {
    const request = session.request(headers, { signal });
    let status = 0;
    let text = "";
    request.setEncoding("utf8");
    request.on("response", (response) => {
      status = Number(response[":status"]);
    });
    request.on("data", (chunk: string) => {
      if (text.length < 1000) text += chunk;
    });
    request.on("end", () => {
      if (status === 0) return reject(new Error("no answer"));
      resolve({ status, reason: readReason(text) });
    });
    request.on("error", reject);
    request.end(body);
  });
}

/** Apple's short reason code, letters only, so nothing odd reaches the log. */
function readReason(text: string): string {
  try {
    const reason = (JSON.parse(text) as { reason?: unknown }).reason;
    return typeof reason === "string" && /^[A-Za-z]{1,60}$/.test(reason) ? reason : "";
  } catch {
    return "";
  }
}
