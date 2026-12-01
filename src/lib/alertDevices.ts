import "server-only";
import { headers } from "next/headers";
import { prisma } from "@/lib/prisma";
import { isRateLimited } from "@/lib/rateLimit";
import { MAX_DEVICES } from "@/lib/alertRules";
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
 * Signs one device up, for the website and the iPhone app alike; null when it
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
  if (await isRateLimited("pack-alerts", await headers())) {
    return "Too many tries from this Wi-Fi at once. Wait a minute, then try again.";
  }
  const { endpoint, kind, p256dh, auth, portal } = device;
  if (!(await isAlertDevice(endpoint)) && (await prisma.pushDevice.count()) >= MAX_DEVICES) {
    console.error("[alerts] device limit reached; a new device was turned away");
    return "Alerts can't be turned on right now. Please tell a pack leader.";
  }
  await prisma.pushDevice.upsert({
    where: { endpoint },
    create: { kind, endpoint, p256dh, auth, portal },
    update: { p256dh, auth, portal },
  });
  return null;
}

/** Turns alerts off for one device: its row is deleted, not just switched off. */
export async function removeAlertDevice(endpoint: string): Promise<void> {
  await prisma.pushDevice.deleteMany({ where: { endpoint } });
}
