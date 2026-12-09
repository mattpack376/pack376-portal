import "server-only";
import { prisma } from "@/lib/prisma";
import { todayDateOnly } from "@/lib/dateOnly";
import { DEFAULT_HOMEPAGE_CAMPING_TILE, type HomepageCampingTileValues } from "@/lib/homepageCampingTile";

/** Homepage "Upcoming Attractions" ticket list — past events drop off on their own, hidden events are excluded. */
export async function getUpcomingHomepageEvents() {
  return prisma.homepageEvent.findMany({
    where: { sortDate: { gte: todayDateOnly() }, visible: true },
    orderBy: { sortDate: "asc" },
  });
}

/** Every homepage event, past and future, for the admin editor. */
export async function getAllHomepageEvents() {
  return prisma.homepageEvent.findMany({ orderBy: { sortDate: "asc" } });
}

/** The homepage "Camping Trips" tile, or its seeded defaults if the row is missing. */
export async function getHomepageCampingTile(): Promise<HomepageCampingTileValues> {
  const row = await prisma.homepageCampingTile.findUnique({ where: { id: "main" } });
  if (!row) return { ...DEFAULT_HOMEPAGE_CAMPING_TILE };
  return { badge: row.badge, title: row.title, body: row.body, visible: row.visible };
}
