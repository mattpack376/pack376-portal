"use server";

import { cookies, headers } from "next/headers";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/auth";
import { isRateLimited } from "@/lib/rateLimit";
import { isPushConfigured, isUsablePublicKey } from "@/lib/webPush";
import { MAX_DENS_PER_DEVICE, MAX_DEVICES, isAuthShape, isP256dhShape, isPushEndpoint } from "@/lib/alertRules";
import { LEADER_ALERT_ROLES, LEADER_DEVICE_COOKIE, currentAlertDens, deviceChoices } from "@/lib/alertDevices";

/*
 * The public side of Pack Alerts: a family's device turning alerts on,
 * choosing dens, and turning them off. No login. A device proves which row is
 * its own by its push address, which only its own browser (and the push
 * service) knows. Not audit-logged, like the other public forms: there is no
 * account behind it, and nothing recorded says whose device it is.
 */

export type DeviceChoices = { denIds: string[]; leaderAlerts: boolean };
export type SaveDeviceResult = { choices: DeviceChoices } | { error: string };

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
  if (!Array.isArray(denIds) || denIds.length > MAX_DENS_PER_DEVICE || !denIds.every((id) => typeof id === "string")) {
    return { error: `Choose up to ${MAX_DENS_PER_DEVICE} dens.` };
  }
  if (await isRateLimited("pack-alerts", await headers())) {
    return { error: "Too many tries from this Wi-Fi at once. Wait a minute, then try again." };
  }

  // Dens from this season only; anything else in the list is dropped.
  const offered = new Set((await currentAlertDens()).map((den) => den.id));
  const chosen = [...new Set(denIds as string[])].filter((id) => offered.has(id));

  // Off needs no login; on needs a leader signed in on this device.
  let leader: { leaderAlerts: boolean; userId: string | null; userSessionVersion: number | null } | undefined;
  if (leaderAlerts === false) {
    leader = { leaderAlerts: false, userId: null, userSessionVersion: null };
  } else if (leaderAlerts === true) {
    const session = await getSession();
    if (!session || !LEADER_ALERT_ROLES.includes(session.role)) return { error: "Sign in as a leader to get leader alerts." };
    leader = { leaderAlerts: true, userId: session.userId, userSessionVersion: session.sv };
  }

  const known = await prisma.pushDevice.findUnique({ where: { endpoint }, select: { id: true } });
  if (!known && (await prisma.pushDevice.count()) >= MAX_DEVICES) {
    console.error("[alerts] device limit reached; a new device was turned away");
    return { error: "Alerts can't be turned on right now. Please tell a pack leader." };
  }

  const device = await prisma.pushDevice.upsert({
    where: { endpoint },
    create: { endpoint, p256dh, auth, ...leader, dens: { create: chosen.map((denId) => ({ denId })) } },
    update: { p256dh, auth, ...leader, dens: { deleteMany: {}, create: chosen.map((denId) => ({ denId })) } },
    select: { id: true },
  });

  const jar = await cookies();
  if (leader?.leaderAlerts) {
    jar.set(LEADER_DEVICE_COOKIE, device.id, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 400 * 24 * 60 * 60,
    });
  } else if (leader) {
    jar.delete({ name: LEADER_DEVICE_COOKIE, path: "/" });
  }

  const choices = await deviceChoices(endpoint);
  return { choices: choices ?? { denIds: chosen, leaderAlerts: false } };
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
  const jar = await cookies();
  jar.delete({ name: LEADER_DEVICE_COOKIE, path: "/" });
}
