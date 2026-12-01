"use server";

import { prisma } from "@/lib/prisma";
import { isPushConfigured, isUsablePublicKey } from "@/lib/webPush";
import { isAuthShape, isP256dhShape, isPushEndpoint } from "@/lib/alertRules";
import { deviceChoices } from "@/lib/alertDevices";
import { forgetLeaderDeviceCookie, saveAlertDevice, type DeviceChoices, type SaveDeviceResult } from "@/lib/alertDeviceWrite";

/*
 * The public side of Pack Alerts: a family's browser turning alerts on,
 * choosing dens, and turning them off. No login. A device proves which row is
 * its own by its push address, which only its own browser (and the push
 * service) knows. Not audit-logged, like the other public forms: there is no
 * account behind it, and nothing recorded says whose device it is. The iPhone
 * app does the same through src/app/api/app/device/route.ts.
 */

export type SaveDeviceInput = {
  endpoint: string;
  p256dh: string;
  auth: string;
  denIds: string[];
  /** true needs a signed-in leader; false turns them off; left out keeps whatever is set. */
  leaderAlerts?: boolean;
};

const CANNOT_USE = "This device's browser gave alert details the site can't use. Try a different browser.";

export async function savePushDeviceAction(input: SaveDeviceInput): Promise<SaveDeviceResult> {
  if (!isPushConfigured()) return { error: "Alerts aren't switched on yet." };
  const { endpoint, p256dh, auth, denIds, leaderAlerts } = (input ?? {}) as Partial<Record<keyof SaveDeviceInput, unknown>>;
  if (!isPushEndpoint(endpoint) || !isP256dhShape(p256dh) || !isAuthShape(auth) || !isUsablePublicKey(p256dh)) {
    return { error: CANNOT_USE };
  }
  return saveAlertDevice({ kind: "WEB", endpoint, p256dh, auth }, denIds, leaderAlerts);
}

/** What this device has chosen; null when it isn't signed up. */
export async function getPushDeviceAction(endpoint: string): Promise<DeviceChoices | null> {
  if (!isPushEndpoint(endpoint)) return null;
  return deviceChoices(endpoint);
}

/** Turns alerts off for this device: its row is deleted, not just switched off. */
export async function removePushDeviceAction(endpoint: string): Promise<void> {
  if (!isPushEndpoint(endpoint)) return;
  await prisma.pushDevice.deleteMany({ where: { endpoint } });
  await forgetLeaderDeviceCookie();
}
