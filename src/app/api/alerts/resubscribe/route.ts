import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { isPushConfigured, isUsablePublicKey } from "@/lib/webPush";
import { isAuthShape, isP256dhShape, isPushEndpoint } from "@/lib/alertRules";
import { replaceWebAlertDevice } from "@/lib/alertDevices";
import { isRateLimited } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };
const MAX_BODY = 4096;

const answer = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: NO_STORE });

/**
 * The website's service worker (public/sw.js) reporting that the browser
 * replaced this device's push address ("pushsubscriptionchange"), so the
 * family keeps getting alerts instead of silently dropping off the list.
 *
 * Anonymous like the rest of Pack Alerts: the old address is what proves
 * which row is this device's, and only a browser row with exactly that
 * address is moved. Same-origin only: a service worker's fetch carries its
 * own Origin, and the apps (which never send one) use /api/app/device.
 */
export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  let sameOrigin = false;
  try {
    sameOrigin = !!origin && !!host && new URL(origin).host === host;
  } catch {
    sameOrigin = false;
  }
  if (!sameOrigin) return answer({ error: "Not allowed." }, 403);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return answer({ error: "Not allowed." }, 415);
  if (!isPushConfigured()) return answer({ error: "Alerts aren't switched on." }, 503);
  if (await isRateLimited("pack-alerts", await headers())) return answer({ error: "Too many tries." }, 429);

  const text = await request.text();
  if (text.length > MAX_BODY) return answer({ error: "Too long." }, 413);
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== "object") throw new Error();
    body = parsed as Record<string, unknown>;
  } catch {
    return answer({ error: "Not understood." }, 400);
  }

  const { oldEndpoint, endpoint, p256dh, auth } = body;
  if (!isPushEndpoint(oldEndpoint) || !isPushEndpoint(endpoint) || !isP256dhShape(p256dh) || !isAuthShape(auth) || !isUsablePublicKey(p256dh)) {
    return answer({ error: "Not understood." }, 400);
  }
  const moved = await replaceWebAlertDevice(oldEndpoint, { endpoint, p256dh, auth });
  return moved ? answer({ on: true }) : answer({ on: false }, 404);
}
