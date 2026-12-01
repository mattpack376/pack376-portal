import { NextResponse } from "next/server";
import { apnsEndpoint, isApnsToken } from "@/lib/alertRules";
import { addAlertDevice, isAlertDevice, removeAlertDevice } from "@/lib/alertDevices";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };
const MAX_BODY = 4096;

const answer = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: NO_STORE });

/**
 * The iPhone app turning its alerts on or off. Anonymous like the website's:
 * the Apple token is what proves whose row it is, and no cookie is read.
 * Browsers always send Origin on a POST and the app never does, so anything
 * with one is a web page and is refused.
 */
export async function POST(request: Request) {
  if (request.headers.get("origin") !== null) return answer({ error: "Not allowed." }, 403);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return answer({ error: "Not allowed." }, 415);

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

  if (!isApnsToken(body.token) || typeof body.sandbox !== "boolean") return answer({ error: "Not understood." }, 400);
  const endpoint = apnsEndpoint(body.token, body.sandbox);

  switch (body.action) {
    case "read":
      return answer({ on: await isAlertDevice(endpoint) });
    case "save": {
      const error = await addAlertDevice({ kind: "IOS", endpoint, p256dh: "", auth: "", portal: false });
      return error ? answer({ error }, 422) : answer({ on: true });
    }
    case "remove":
      await removeAlertDevice(endpoint);
      return answer({ on: false });
    default:
      return answer({ error: "Not understood." }, 400);
  }
}
