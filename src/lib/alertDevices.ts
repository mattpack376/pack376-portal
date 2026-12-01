import "server-only";
import { cookies } from "next/headers";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import type { Role } from "@/generated/prisma/enums";
import type { PushTarget } from "@/lib/webPush";

/** Who counts as a leader for leader alerts: every staff level, never a parent or a trip viewer. */
export const LEADER_ALERT_ROLES: readonly Role[] = [
  "ADMIN",
  "JUNIOR_ADMIN",
  "COMMITTEE",
  "DEN",
  "ATTENDANCE_ADMIN",
  "PHOTOGRAPHER",
];

/**
 * Remembers, on the device itself, which row carries its leader alerts, so
 * signing out there can end them. Set only when leader alerts are switched on.
 */
export const LEADER_DEVICE_COOKIE = "pack376_alert_device";

const leaderSelect = {
  leaderAlerts: true,
  userSessionVersion: true,
  user: { select: { active: true, role: true, sessionVersion: true } },
} satisfies Prisma.PushDeviceSelect;

type LeaderFields = Prisma.PushDeviceGetPayload<{ select: typeof leaderSelect }>;

/** Whether this device should get leader alerts right now (see PushDevice.leaderAlerts). */
export function hasLiveLeaderAlerts(device: LeaderFields): boolean {
  return (
    device.leaderAlerts &&
    device.user !== null &&
    device.user.active &&
    LEADER_ALERT_ROLES.includes(device.user.role) &&
    device.user.sessionVersion === device.userSessionVersion
  );
}

/** What a device has chosen, or null when the server doesn't know it. */
export async function deviceChoices(endpoint: string): Promise<{ leaderAlerts: boolean } | null> {
  const device = await prisma.pushDevice.findUnique({ where: { endpoint }, select: leaderSelect });
  return device && { leaderAlerts: hasLiveLeaderAlerts(device) };
}

const targetSelect = { id: true, kind: true, endpoint: true, p256dh: true, auth: true } satisfies Prisma.PushDeviceSelect;

export type AlertAudience =
  | { kind: "ALL" }
  | { kind: "LEADERS" }
  | { kind: "TEST"; userId: string };

/** The devices an alert to this audience goes to, worked out at the moment of sending. */
export async function devicesFor(audience: AlertAudience): Promise<PushTarget[]> {
  if (audience.kind === "ALL") return prisma.pushDevice.findMany({ select: targetSelect });
  const rows = await prisma.pushDevice.findMany({
    where: { leaderAlerts: true, userId: audience.kind === "TEST" ? audience.userId : { not: null } },
    select: { ...targetSelect, ...leaderSelect },
  });
  return rows
    .filter(hasLiveLeaderAlerts)
    .map(({ id, kind, endpoint, p256dh, auth }) => ({ id, kind, endpoint, p256dh, auth }));
}

/** How many devices each choice on the Admin form would reach. */
export async function alertAudienceCounts(userId: string) {
  const [all, leaders, test] = await Promise.all([
    prisma.pushDevice.count(),
    devicesFor({ kind: "LEADERS" }),
    devicesFor({ kind: "TEST", userId }),
  ]);
  return { all, leaders: leaders.length, test: test.length };
}

/**
 * Ends leader alerts on the device signing out. Never throws: signing out must
 * work even if this can't. (A session ended some other way — a password reset,
 * a role change, the account switched off — is caught at send time instead.)
 */
export async function endLeaderAlertsOnThisDevice(): Promise<void> {
  try {
    const jar = await cookies();
    const id = jar.get(LEADER_DEVICE_COOKIE)?.value;
    if (!id) return;
    jar.delete({ name: LEADER_DEVICE_COOKIE, path: "/" });
    await prisma.pushDevice.updateMany({
      where: { id },
      data: { leaderAlerts: false, userId: null, userSessionVersion: null },
    });
  } catch (error) {
    console.error(`[alerts] couldn't end leader alerts at sign-out: ${error instanceof Error ? error.name : "error"}`);
  }
}
