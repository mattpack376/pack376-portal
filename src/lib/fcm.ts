import "server-only";
import { createPrivateKey, type KeyObject } from "node:crypto";
import { SignJWT } from "jose";
import { parseFcmEndpoint } from "@/lib/alertRules";
import { normalizePrivateKey } from "@/lib/googleSheetsConfig";
import type { PushOutcome, PushTarget } from "@/lib/webPush";

/*
 * Sends alerts to the Android app through Google's Firebase Cloud Messaging.
 * No Google library: a service-account sign-in (a JWT signed with jose) and one
 * request per device. With no key set, Android app alerts are simply off.
 */

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SEND_HOST = "https://fcm.googleapis.com";
const SCOPE = "https://www.googleapis.com/auth/firebase.messaging";
const REQUEST_TIMEOUT_MS = 8_000;

export type FcmKeys = { projectId: string; email: string; privateKey: KeyObject };

/** FCM_SERVICE_ACCOUNT: the whole text of the key file Firebase gives you. */
export function readFcmKeys(env: Record<string, string | undefined> = process.env): FcmKeys | null {
  try {
    const file = JSON.parse(env.FCM_SERVICE_ACCOUNT ?? "") as Record<string, unknown>;
    const { project_id: projectId, client_email: email, private_key: pem } = file;
    if (typeof projectId !== "string" || !/^[a-z][a-z0-9-]{4,40}$/.test(projectId)) return null;
    if (typeof email !== "string" || !/^[^\s@]{1,100}@[^\s@]{1,200}$/.test(email)) return null;
    if (typeof pem !== "string") return null;
    const privateKey = createPrivateKey(normalizePrivateKey(pem));
    return privateKey.asymmetricKeyType === "rsa" ? { projectId, email, privateKey } : null;
  } catch {
    return null;
  }
}

export function isFcmConfigured(): boolean {
  return readFcmKeys() !== null;
}

/** Google turned the pack's key away, or didn't answer. */
class SignInError extends Error {}

async function signIn(keys: FcmKeys): Promise<string> {
  const assertion = await new SignJWT({ scope: SCOPE })
    .setProtectedHeader({ alg: "RS256", typ: "JWT" })
    .setIssuer(keys.email)
    .setAudience(TOKEN_URL)
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(keys.privateKey);
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
    redirect: "error",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const body = (await response.json().catch(() => null)) as { access_token?: unknown } | null;
  if (!response.ok || typeof body?.access_token !== "string") throw new SignInError(`Google sign-in answered ${response.status}`);
  return body.access_token;
}

/** One batch's sender: signs in once, before the first device. */
export function createFcmSender(keys: FcmKeys) {
  let access: Promise<string> | undefined;
  let reported = false;

  return async function send(device: PushTarget, data: Record<string, string>, signal?: AbortSignal): Promise<PushOutcome> {
    const token = parseFcmEndpoint(device.endpoint);
    if (!token) return "failed";
    try {
      const bearer = await (access ??= signIn(keys));
      const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
      const response = await fetch(`${SEND_HOST}/v1/projects/${keys.projectId}/messages:send`, {
        method: "POST",
        headers: { Authorization: `Bearer ${bearer}`, "Content-Type": "application/json" },
        // Data only: the app makes the notification itself, so two sent while a phone is off both arrive.
        body: JSON.stringify({ message: { token, data, android: { priority: "HIGH", ttl: "86400s" } } }),
        redirect: "error",
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      if (response.ok) return "delivered";
      const reason = readReason(await response.json().catch(() => null));
      // The app was removed, or the token was never real. A live install registers again the next time it opens.
      if (reason.code === "UNREGISTERED" || reason.badToken) return "gone";
      console.error(`[alerts] Google answered ${response.status}${reason.code ? ` ${reason.code}` : ""}`);
      return "failed";
    } catch (error) {
      // One bad sign-in fails the whole batch, so it's logged once. Names only: never the device's token.
      if (!(error instanceof SignInError)) console.error(`[alerts] send to Google failed: ${error instanceof Error ? error.name : "error"}`);
      else if (!reported) {
        reported = true;
        console.error(`[alerts] ${error.message}`);
      }
      return "failed";
    }
  };
}

/**
 * Google's reason word, letters only, so nothing odd reaches the log. A bad
 * argument only counts against the device when Google says it's the token:
 * otherwise a mistake in the message itself would wipe out every device.
 */
function readReason(body: unknown): { code: string; badToken: boolean } {
  const details = ((body as { error?: { details?: unknown } } | null)?.error?.details ?? []) as unknown;
  let code = "";
  let badToken = false;
  for (const detail of Array.isArray(details) ? details : []) {
    const { errorCode, fieldViolations } = (detail ?? {}) as { errorCode?: unknown; fieldViolations?: unknown };
    if (typeof errorCode === "string" && /^[A-Z_]{1,60}$/.test(errorCode)) code = errorCode;
    if (Array.isArray(fieldViolations)) {
      badToken = fieldViolations.some((violation) => (violation as { field?: unknown } | null)?.field === "message.token");
    }
  }
  return { code, badToken };
}
