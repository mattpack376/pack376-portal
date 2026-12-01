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

/** Google's token for one Android app install: an opaque string, around 150 characters today. */
export function isFcmToken(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_:-]{100,1000}$/.test(value);
}

/** How an Android app install is stored in PushDevice.endpoint. */
export function fcmEndpoint(token: string): string {
  return `fcm:${token}`;
}

export function parseFcmEndpoint(endpoint: string): string | null {
  const token = endpoint.startsWith("fcm:") ? endpoint.slice("fcm:".length) : "";
  return isFcmToken(token) ? token : null;
}

const DEVICE_NAMES: Record<string, string> = {
  "Phone · iOS": "iPhone",
  "Tablet · iPadOS": "iPad",
  "Phone · Android": "Android phone",
  "Tablet · Android": "Android tablet",
  "Computer · Windows": "Windows computer",
  "Computer · macOS": "Mac",
  "Computer · ChromeOS": "Chromebook",
  "Computer · Linux": "Linux computer",
};

/** What one signed-up device is, in words, for the Admin's list. Never includes its address. */
export function alertDeviceName(device: { kind: "WEB" | "IOS" | "ANDROID"; endpoint: string; deviceLabel: string | null }): string {
  if (device.kind === "IOS") return parseApnsEndpoint(device.endpoint)?.sandbox ? "iPhone or iPad (test copy)" : "iPhone or iPad";
  if (device.kind === "ANDROID") return "Android phone or tablet";
  const host = URL.canParse(device.endpoint) ? new URL(device.endpoint).hostname : "";
  const apple = host.endsWith(".push.apple.com");
  if (device.deviceLabel) {
    const [type, os, ...browser] = device.deviceLabel.split(" · ");
    const name = DEVICE_NAMES[`${type} · ${os}`];
    if (!name) return device.deviceLabel;
    // iPads call themselves Macs; only Safari's alerts, which go through Apple, could be one.
    return [name === "Mac" && apple ? "Mac or iPad" : name, ...browser].join(" · ");
  }
  // Signed up before the label was kept: all that's known is whose push service it uses.
  if (apple) return "Apple device";
  if (host === "fcm.googleapis.com") return "Android or Chrome";
  if (host.endsWith(".mozilla.com")) return "Firefox";
  if (host.endsWith(".notify.windows.com")) return "Windows computer";
  return "Device";
}

/** Where a device signed up for alerts. */
export function alertDeviceSource(device: {
  kind: "WEB" | "IOS" | "ANDROID";
  portal: boolean;
}): "iPhone app" | "Android app" | "Portal" | "Website" {
  if (device.kind === "IOS") return "iPhone app";
  return device.kind === "ANDROID" ? "Android app" : device.portal ? "Portal" : "Website";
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
