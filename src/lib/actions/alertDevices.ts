"use server";

import { headers } from "next/headers";
import { isPushConfigured, isUsablePublicKey } from "@/lib/webPush";
import { isAuthShape, isP256dhShape, isPushEndpoint } from "@/lib/alertRules";
import { isPortalHost } from "@/lib/portalHost";
import { addAlertDevice, isAlertDevice, removeAlertDevice } from "@/lib/alertDevices";

/*
 * The public side of Pack Alerts: a family's browser turning alerts on and
 * off. No login. A device proves which row is its own by its push address,
 * which only its own browser (and the push service) knows. Not audit-logged,
 * like the other public forms: there is no account behind it, and nothing
 * recorded says whose device it is. The iPhone app does the same through
 * src/app/api/app/device/route.ts.
 */

export type SaveDeviceInput = { endpoint: string; p256dh: string; auth: string };

const CANNOT_USE = "This device's browser gave alert details the site can't use. Try a different browser.";

export async function savePushDeviceAction(input: SaveDeviceInput): Promise<{ error?: string }> {
  if (!isPushConfigured()) return { error: "Alerts aren't switched on yet." };
  const { endpoint, p256dh, auth } = (input ?? {}) as Partial<Record<keyof SaveDeviceInput, unknown>>;
  if (!isPushEndpoint(endpoint) || !isP256dhShape(p256dh) || !isAuthShape(auth) || !isUsablePublicKey(p256dh)) {
    return { error: CANNOT_USE };
  }
  const portal = isPortalHost((await headers()).get("host"));
  const error = await addAlertDevice({ kind: "WEB", endpoint, p256dh, auth, portal });
  return error ? { error } : {};
}

/** Whether this device is signed up. */
export async function hasPushDeviceAction(endpoint: string): Promise<boolean> {
  return isPushEndpoint(endpoint) && (await isAlertDevice(endpoint));
}

export async function removePushDeviceAction(endpoint: string): Promise<void> {
  if (isPushEndpoint(endpoint)) await removeAlertDevice(endpoint);
}
