import "server-only";
import { cookies, headers } from "next/headers";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/auth";
import { isRateLimited } from "@/lib/rateLimit";
import { MAX_DENS_PER_DEVICE, MAX_DEVICES } from "@/lib/alertRules";
import { LEADER_ALERT_ROLES, LEADER_DEVICE_COOKIE, currentAlertDens, deviceChoices } from "@/lib/alertDevices";
import type { PushDeviceKind } from "@/generated/prisma/enums";

export type DeviceChoices = { denIds: string[]; leaderAlerts: boolean };
export type SaveDeviceResult = { choices: DeviceChoices } | { error: string };

/**
 * Saves one device's alert choices, for the website and the iPhone app alike.
 * The caller has already checked the device's own details; the choices come
 * straight from the request and are checked here.
 */
export async function saveAlertDevice(
  device: { kind: PushDeviceKind; endpoint: string; p256dh: string; auth: string },
  denIds: unknown,
  leaderAlerts: unknown,
): Promise<SaveDeviceResult> {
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

  const { endpoint, kind, p256dh, auth } = device;
  const known = await prisma.pushDevice.findUnique({ where: { endpoint }, select: { id: true } });
  if (!known && (await prisma.pushDevice.count()) >= MAX_DEVICES) {
    console.error("[alerts] device limit reached; a new device was turned away");
    return { error: "Alerts can't be turned on right now. Please tell a pack leader." };
  }

  const saved = await prisma.pushDevice.upsert({
    where: { endpoint },
    create: { kind, endpoint, p256dh, auth, ...leader, dens: { create: chosen.map((denId) => ({ denId })) } },
    update: { p256dh, auth, ...leader, dens: { deleteMany: {}, create: chosen.map((denId) => ({ denId })) } },
    select: { id: true },
  });

  if (leader?.leaderAlerts) {
    const jar = await cookies();
    jar.set(LEADER_DEVICE_COOKIE, saved.id, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 400 * 24 * 60 * 60,
    });
  } else if (leader) {
    await forgetLeaderDeviceCookie();
  }

  const choices = await deviceChoices(endpoint);
  return { choices: choices ?? { denIds: chosen, leaderAlerts: false } };
}

export async function forgetLeaderDeviceCookie() {
  const jar = await cookies();
  jar.delete({ name: LEADER_DEVICE_COOKIE, path: "/" });
}
