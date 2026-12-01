import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/auth";
import { apnsEndpoint, isApnsToken } from "@/lib/alertRules";
import { LEADER_ALERT_ROLES, deviceChoices } from "@/lib/alertDevices";
import { forgetLeaderDeviceCookie, saveAlertDevice } from "@/lib/alertDeviceWrite";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };
const MAX_BODY = 4096;

const answer = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: NO_STORE });

/**
 * The iPhone app's alert settings: read, save or remove this install's
 * choices. Anonymous like the website's (the Apple token is what proves whose
 * row it is); leader alerts need the portal session the app signed in with.
 *
 * Browsers always send Origin on a POST and the app never does, so anything
 * with one is a web page and is refused: no other site can ride on a signed-in
 * leader's cookie.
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
    case "read": {
      const session = await getSession();
      return answer({
        choices: await deviceChoices(endpoint),
        canGetLeaderAlerts: session !== null && LEADER_ALERT_ROLES.includes(session.role),
      });
    }
    case "save": {
      const result = await saveAlertDevice({ kind: "IOS", endpoint, p256dh: "", auth: "" }, body.denIds, body.leaderAlerts);
      return answer(result, "error" in result ? 422 : 200);
    }
    case "remove":
      await prisma.pushDevice.deleteMany({ where: { endpoint } });
      await forgetLeaderDeviceCookie();
      return answer({ choices: null });
    default:
      return answer({ error: "Not understood." }, 400);
  }
}
