import "server-only";
import { cookies, headers } from "next/headers";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/auth";
import { isRateLimited } from "@/lib/rateLimit";
import { MAX_DEVICES } from "@/lib/alertRules";
import { LEADER_ALERT_ROLES, LEADER_DEVICE_COOKIE, deviceChoices } from "@/lib/alertDevices";
import type { PushDeviceKind } from "@/generated/prisma/enums";

export type DeviceChoices = { leaderAlerts: boolean };
export type SaveDeviceResult = { choices: DeviceChoices } | { error: string };

/**
 * Saves one device's alert choices, for the website and the iPhone app alike.
 * The caller has already checked the device's own details; `leaderAlerts`
 * comes straight from the request and is checked here.
 */
export async function saveAlertDevice(
  device: { kind: PushDeviceKind; endpoint: string; p256dh: string; auth: string },
  leaderAlerts: unknown,
): Promise<SaveDeviceResult> {
  if (await isRateLimited("pack-alerts", await headers())) {
    return { error: "Too many tries from this Wi-Fi at once. Wait a minute, then try again." };
  }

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
    create: { kind, endpoint, p256dh, auth, ...leader },
    update: { p256dh, auth, ...leader },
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
  return { choices: choices ?? { leaderAlerts: false } };
}

export async function forgetLeaderDeviceCookie() {
  const jar = await cookies();
  jar.delete({ name: LEADER_DEVICE_COOKIE, path: "/" });
}
