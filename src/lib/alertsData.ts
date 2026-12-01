import "server-only";
import { prisma } from "@/lib/prisma";
import { RECENT_ALERT_DAYS } from "@/lib/alertRules";

/**
 * Pack-wide alerts from the last month, for the app's public home page. Only
 * ones sent to everyone: ones sent to leaders, when that was offered, are never
 * shown on a page.
 */
export async function getRecentPackAlerts(now = new Date()) {
  const since = new Date(now.getTime() - RECENT_ALERT_DAYS * 24 * 60 * 60 * 1000);
  return prisma.pushMessage.findMany({
    where: { audience: "ALL", createdAt: { gte: since } },
    orderBy: { createdAt: "desc" },
    take: 10,
    select: { id: true, title: true, body: true, link: true, createdAt: true },
  });
}

/** Everything sent, newest first, for the Admin page. Tests, when they were offered, went nowhere but the sender. */
export async function getSentAlerts() {
  return prisma.pushMessage.findMany({
    where: { audience: { not: "TEST" } },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
}
