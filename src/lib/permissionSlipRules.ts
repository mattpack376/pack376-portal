/*
 * Rules for trip permission slips (PermissionSlip in schema.prisma): what a
 * signature may be, the signer's relationship choices, field limits, and the
 * starting text an Admin edits per event. Pure, so they unit-test directly.
 */

export const SLIP_RELATIONSHIPS = ["FATHER", "MOTHER", "GUARDIAN"] as const;
export type SlipRelationship = (typeof SLIP_RELATIONSHIPS)[number];

export const SLIP_RELATIONSHIP_LABELS: Record<SlipRelationship, string> = {
  FATHER: "Father",
  MOTHER: "Mother",
  GUARDIAN: "Guardian",
};

export function isSlipRelationship(value: string): value is SlipRelationship {
  return (SLIP_RELATIONSHIPS as readonly string[]).includes(value);
}

export const MAX_SLIP_NAME_LENGTH = 100;
export const MAX_SLIP_PHONE_LENGTH = 40;
export const MAX_SLIP_MEDICAL_LENGTH = 2000;
export const MAX_SLIP_TEXT_LENGTH = 5000;

/**
 * The largest signature accepted, as the data URL's length. The signing pad
 * draws a black line on a transparent canvas of at most ~1200×400 pixels,
 * which comes to well under 100 KB as a PNG; this leaves room without
 * letting one slip fill the database.
 */
export const MAX_SIGNATURE_DATA_URL_LENGTH = 300_000;

const PNG_PREFIX = "data:image/png;base64,";
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/**
 * True for what the signing pad sends: a base64 PNG data URL within the size
 * cap whose bytes really start like a PNG. Anything else (another image type,
 * an SVG that could carry script, plain text) is refused.
 */
export function isSignatureDataUrl(value: string): boolean {
  if (!value.startsWith(PNG_PREFIX) || value.length > MAX_SIGNATURE_DATA_URL_LENGTH) return false;
  const base64 = value.slice(PNG_PREFIX.length);
  if (base64.length < 60 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return false;
  const head = atob(base64.slice(0, 12));
  return PNG_MAGIC.every((byte, i) => head.charCodeAt(i) === byte);
}

/** A name or phone typed on a phone, as one tidy line (control characters become spaces). */
export function oneLineField(raw: string): string {
  return raw
    .replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Free text kept with its line breaks, minus other control characters and NUL bytes Postgres can't store. */
export function multiLineField(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]+/g, " ")
    .trim();
}

/** True when a phone number has at least 10 digits, so a typo is caught before it matters on a trip. */
export function isUsablePhone(value: string): boolean {
  return value.replace(/\D/g, "").length >= 10;
}

/**
 * The text an event's slip starts with when an Admin first switches slips on,
 * for them to edit. Event title and date are filled in.
 */
export function defaultPermissionSlipText(eventTitle: string, eventDate: string): string {
  return [
    `I give permission for my child to attend ${eventTitle} with Cub Scout Pack 376 on ${eventDate}, and to take part in its activities, including any transportation arranged by the pack.`,
    "",
    "In an emergency, I authorize the adult leaders to seek medical treatment for my child if I cannot be reached.",
    "",
    "I understand that Scouting activities carry some risk, and that my child is expected to follow the Scout Law and the leaders' instructions.",
  ].join("\n");
}

export type SlipState = "signed" | "unsigned";

/** Where a registration's slip stands; no slip row yet is "unsigned". */
export function slipState(slip: { signedAt: Date | null } | null | undefined): SlipState {
  return slip?.signedAt ? "signed" : "unsigned";
}
