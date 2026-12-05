import "server-only";
import { createHash } from "node:crypto";
import { headers } from "next/headers";
import { prisma } from "@/lib/prisma";
import { isRateLimited } from "@/lib/rateLimit";
import { clientDeviceFromHeaders } from "@/lib/clientInfo";
import { MAX_DEVICES, alertDeviceName, alertDeviceSource } from "@/lib/alertRules";
import type { PushDeviceKind } from "@/generated/prisma/enums";
import type { PushTarget } from "@/lib/webPush";

/** Every signed-up device. Alerts always go to everyone. */
export async function alertDevices(): Promise<PushTarget[]> {
  return prisma.pushDevice.findMany({ select: { id: true, kind: true, endpoint: true, p256dh: true, auth: true, portal: true } });
}

export async function alertDeviceCount(): Promise<number> {
  return prisma.pushDevice.count();
}

/** Whether the device with this push address gets alerts. */
export async function isAlertDevice(endpoint: string): Promise<boolean> {
  return (await prisma.pushDevice.count({ where: { endpoint } })) > 0;
}

/**
 * Signs one device up, for the website and the apps alike; null when it
 * worked, otherwise what to tell the person. The caller has already checked
 * the device's details. No login, and nothing that says whose device it is.
 */
export async function addAlertDevice(device: {
  kind: PushDeviceKind;
  endpoint: string;
  p256dh: string;
  auth: string;
  portal: boolean;
}): Promise<string | null> {
  const headerList = await headers();
  if (await isRateLimited("pack-alerts", headerList)) {
    return "Too many tries from this Wi-Fi at once. Wait a minute, then try again.";
  }
  const { endpoint, kind, p256dh, auth, portal } = device;
  if (kind !== "WEB" && (await prisma.removedAppDevice.count({ where: { endpointHash: endpointHash(endpoint) } })) > 0) {
    return "This device was taken off the alerts list. Turn alerts off, then on again. If that doesn't work, tell a pack leader.";
  }
  const deviceLabel = kind === "WEB" ? clientDeviceFromHeaders(headerList) : null;
  if (!(await isAlertDevice(endpoint)) && (await prisma.pushDevice.count()) >= MAX_DEVICES) {
    console.error("[alerts] device limit reached; a new device was turned away");
    return "Alerts can't be turned on right now. Please tell a pack leader.";
  }
  await prisma.pushDevice.upsert({
    where: { endpoint },
    create: { kind, endpoint, p256dh, auth, portal, deviceLabel },
    update: { p256dh, auth, portal, deviceLabel },
  });
  return null;
}

/**
 * A browser replaced its push address (a "pushsubscriptionchange"): move the
 * old row over to the new address, keeping when it signed up. Only a browser
 * row whose old address matches is touched, so knowing the new address alone
 * changes nothing. False when there was no such row.
 */
export async function replaceWebAlertDevice(oldEndpoint: string, next: { endpoint: string; p256dh: string; auth: string }): Promise<boolean> {
  const old = await prisma.pushDevice.findUnique({ where: { endpoint: oldEndpoint }, select: { id: true, kind: true } });
  if (!old || old.kind !== "WEB") return false;
  if (oldEndpoint === next.endpoint) {
    await prisma.pushDevice.update({ where: { id: old.id }, data: { p256dh: next.p256dh, auth: next.auth } });
    return true;
  }
  await prisma.$transaction([
    // The new address may already have a row of its own (signed up again by hand); keep just one.
    prisma.pushDevice.deleteMany({ where: { endpoint: next.endpoint } }),
    prisma.pushDevice.update({
      where: { id: old.id },
      data: { endpoint: next.endpoint, p256dh: next.p256dh, auth: next.auth, lastFailedAt: null },
    }),
  ]);
  return true;
}

/** Turns alerts off for one device, by its owner: its row is deleted, not just switched off. */
export async function removeAlertDevice(endpoint: string): Promise<void> {
  await prisma.$transaction([
    prisma.pushDevice.deleteMany({ where: { endpoint } }),
    // Choosing to turn alerts off is also what lets the owner choose them again.
    prisma.removedAppDevice.deleteMany({ where: { endpointHash: endpointHash(endpoint) } }),
  ]);
}

/** Remembers an app install's address without keeping it: tokens are long and random, so this can't be undone. */
export function endpointHash(endpoint: string): string {
  return createHash("sha256").update(endpoint).digest("hex");
}

export type AlertDeviceRow = {
  id: string;
  name: string;
  source: ReturnType<typeof alertDeviceSource>;
  createdAt: Date;
  lastDeliveredAt: Date | null;
  lastFailedAt: Date | null;
};

/** The Admin's list, newest first. Addresses and keys stay behind: only what each device is. */
export async function listAlertDevices(): Promise<AlertDeviceRow[]> {
  const devices = await prisma.pushDevice.findMany({
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    select: { id: true, kind: true, endpoint: true, portal: true, deviceLabel: true, createdAt: true, lastDeliveredAt: true, lastFailedAt: true },
  });
  return devices.map(({ id, createdAt, lastDeliveredAt, lastFailedAt, ...device }) => ({
    id,
    name: alertDeviceName(device),
    source: alertDeviceSource(device),
    createdAt,
    lastDeliveredAt,
    lastFailedAt,
  }));
}

/** App installs an Admin removed that haven't been let back on. */
export async function listRemovedAppDevices() {
  return prisma.removedAppDevice.findMany({
    orderBy: { removedAt: "desc" },
    select: { id: true, kind: true, signedUpAt: true, removedAt: true },
  });
}
