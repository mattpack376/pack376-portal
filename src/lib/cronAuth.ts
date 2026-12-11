import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";

/** Shorter secrets are refused outright, so a weak one can't be guessed. */
const MIN_SECRET_LENGTH = 32;

function sha256(value: string) {
  return createHash("sha256").update(value).digest();
}

/**
 * Vercel's cron sends "Authorization: Bearer <CRON_SECRET>". Both sides are
 * hashed first so the comparison is fixed-length and constant-time. Shared by
 * every route under /api/cron.
 */
export function isCronRequest(request: Request): boolean {
  const secret = process.env.CRON_SECRET ?? "";
  if (secret.length < MIN_SECRET_LENGTH) return false;
  const header = request.headers.get("authorization") ?? "";
  return timingSafeEqual(sha256(header), sha256(`Bearer ${secret}`));
}
