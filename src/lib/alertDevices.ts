import "server-only";
import { cookies } from "next/headers";
import { prisma } from "@/lib/prisma";
import { RANK_INFO, RANK_ORDER } from "@/lib/rankConfig";
import { scoutingYearForDate } from "@/lib/attendanceSchedule";
import { todayDateOnly } from "@/lib/dateOnly";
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

export type AlertDen = { id: string; name: string };

/** This season's dens, youngest rank first. A past season's den stops being offered (and stops getting alerts). */
export async function currentAlertDens(now = new Date()): Promise<AlertDen[]> {
  const dens = await prisma.den.findMany({
    where: { scoutingYear: scoutingYearForDate(todayDateOnly(now)) },
    select: { id: true, rank: true, label: true },
  });
  return dens
    .sort((a, b) => RANK_ORDER.indexOf(a.rank) - RANK_ORDER.indexOf(b.rank) || a.label.localeCompare(b.label))
    .map((den) => ({ id: den.id, name: `${RANK_INFO[den.rank].label}${den.label ? ` ${den.label}` : ""} Den` }));
}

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
export async function deviceChoices(endpoint: string): Promise<{ denIds: string[]; leaderAlerts: boolean } | null> {
  const device = await prisma.pushDevice.findUnique({
    where: { endpoint },
    select: { ...leaderSelect, dens: { select: { denId: true } } },
  });
  if (!device) return null;
  return { denIds: device.dens.map((d) => d.denId), leaderAlerts: hasLiveLeaderAlerts(device) };
}

const targetSelect = { id: true, kind: true, endpoint: true, p256dh: true, auth: true } satisfies Prisma.PushDeviceSelect;

export type AlertAudience =
  | { kind: "ALL" }
  | { kind: "DEN"; denId: string }
  | { kind: "LEADERS" }
  | { kind: "TEST"; userId: string };

/** The devices an alert to this audience goes to, worked out at the moment of sending. */
export async function devicesFor(audience: AlertAudience): Promise<PushTarget[]> {
  if (audience.kind === "ALL") return prisma.pushDevice.findMany({ select: targetSelect });
  if (audience.kind === "DEN") {
    return prisma.pushDevice.findMany({ where: { dens: { some: { denId: audience.denId } } }, select: targetSelect });
  }
  const rows = await prisma.pushDevice.findMany({
    where: { leaderAlerts: true, userId: audience.kind === "TEST" ? audience.userId : { not: null } },
    select: { ...targetSelect, ...leaderSelect },
  });
  return rows
    .filter(hasLiveLeaderAlerts)
    .map(({ id, kind, endpoint, p256dh, auth }) => ({ id, kind, endpoint, p256dh, auth }));
}

/** How many devices each choice on the Admin form would reach. */
export async function alertAudienceCounts(userId: string, dens: readonly AlertDen[]) {
  const [all, perDen, leaders, test] = await Promise.all([
    prisma.pushDevice.count(),
    prisma.pushDeviceDen.groupBy({ by: ["denId"], where: { denId: { in: dens.map((d) => d.id) } }, _count: true }),
    devicesFor({ kind: "LEADERS" }),
    devicesFor({ kind: "TEST", userId }),
  ]);
  return {
    all,
    leaders: leaders.length,
    test: test.length,
    dens: Object.fromEntries(perDen.map((row) => [row.denId, row._count])) as Record<string, number>,
  };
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
