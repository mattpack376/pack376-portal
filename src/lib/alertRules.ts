/*
 * The plain rules for Pack Alerts (push notifications): limits, where an alert
 * may lead, and what a device's details must look like. No server imports, so
 * the sign-up page, the Admin form and the tests all share them.
 */

export const ALERT_TITLE_MAX = 60;
export const ALERT_BODY_MAX = 200;

/**
 * Where tapping an alert can go. A fixed list rather than an address box, so
 * an alert can only ever open the pack's own pages.
 */
export const ALERT_LINKS = {
  app: { label: "Pack 376 app home", path: "/app" },
  calendar: { label: "Calendar", path: "/calendar" },
  requirements: { label: "Rank Requirements", path: "/rank-requirements" },
  gallery: { label: "Photo Albums", path: "/gallery" },
  portal: { label: "Portal sign-in", path: "/portal" },
} as const;

export type AlertLink = keyof typeof ALERT_LINKS;

export function isAlertLink(value: unknown): value is AlertLink {
  return typeof value === "string" && Object.hasOwn(ALERT_LINKS, value);
}

/** How long a pack-wide alert stays listed on the app's home page. */
export const RECENT_ALERT_DAYS = 30;

/** Most dens one device may follow. Generous for a family; keeps a made-up request small. */
export const MAX_DENS_PER_DEVICE = 12;

/** A ceiling on stored devices, far above what the pack could have, so a script can't fill the table. */
export const MAX_DEVICES = 3000;

/** One address may be up to this long; real ones are under 500. */
const ENDPOINT_MAX = 1024;

/**
 * The push services browsers use: Apple, Google (Chrome, Edge on Android,
 * Samsung), Mozilla and Microsoft. The server sends a request to whatever
 * address a device gives it, so anything else is refused: otherwise a made-up
 * "device" could point the server at any address on the internet or inside
 * the host's own network.
 */
function isPushServiceHost(host: string): boolean {
  return (
    host === "fcm.googleapis.com" ||
    host.endsWith(".push.apple.com") ||
    host.endsWith(".push.services.mozilla.com") ||
    host.endsWith(".notify.windows.com")
  );
}

export function isPushEndpoint(value: unknown): value is string {
  if (typeof value !== "string" || value.length > ENDPOINT_MAX) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (
    url.protocol === "https:" &&
    url.port === "" &&
    url.username === "" &&
    url.password === "" &&
    // As written, not as parsed: "https://fcm.googleapis.com\\@x" and friends normalize.
    url.href === value &&
    isPushServiceHost(url.hostname)
  );
}

const BASE64URL = /^[A-Za-z0-9_-]+$/;

/** A device's public key: 65 bytes, uncompressed point. (That it's really on the curve is checked when saving.) */
export function isP256dhShape(value: unknown): value is string {
  return typeof value === "string" && value.length === 87 && BASE64URL.test(value) && value.startsWith("B");
}

/** A device's 16-byte auth secret. */
export function isAuthShape(value: unknown): value is string {
  return typeof value === "string" && value.length === 22 && BASE64URL.test(value);
}

/** Apple's token for one app install: hex, 64 characters today, but Apple says not to count on the length. */
export function isApnsToken(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{64,200}$/.test(value) && value.length % 2 === 0;
}

/**
 * How an iPhone app install is stored in PushDevice.endpoint. Copies run from
 * Xcode get tokens that only Apple's sandbox accepts; TestFlight and App Store
 * copies use the real service.
 */
export function apnsEndpoint(token: string, sandbox: boolean): string {
  return `${sandbox ? "apns-sandbox" : "apns"}:${token}`;
}

export function parseApnsEndpoint(endpoint: string): { token: string; sandbox: boolean } | null {
  const match = /^(apns|apns-sandbox):(.+)$/.exec(endpoint);
  return match && isApnsToken(match[2]) ? { token: match[2], sandbox: match[1] === "apns-sandbox" } : null;
}

export type AlertFields = { title: string; body: string; link: AlertLink };

/** Reads the Admin form's text; returns what's wrong in words the form can show. */
export function readAlertFields(raw: { title: unknown; body: unknown; link: unknown }): AlertFields | { error: string } {
  const title = oneLine(raw.title);
  const body = oneLine(raw.body);
  if (!title) return { error: "Enter a title." };
  if (!body) return { error: "Enter a message." };
  if (title.length > ALERT_TITLE_MAX) return { error: `Keep the title to ${ALERT_TITLE_MAX} characters.` };
  if (body.length > ALERT_BODY_MAX) return { error: `Keep the message to ${ALERT_BODY_MAX} characters.` };
  if (!isAlertLink(raw.link)) return { error: "Choose what tapping the alert opens." };
  return { title, body, link: raw.link };
}

/** Phones show an alert as a short run of text, so line breaks become spaces. */
function oneLine(value: unknown): string {
  return typeof value === "string" ? value.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").replace(/ {2,}/g, " ").trim() : "";
}

export function deviceWord(count: number): string {
  return `${count} ${count === 1 ? "device" : "devices"}`;
}
