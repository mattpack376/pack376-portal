"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/auth";
import { assertAdmin } from "@/lib/authorize";
import { recordAudit, changedFields } from "@/lib/audit";
import { parseDateOnlyString } from "@/lib/dateOnly";
import {
  CAMPING_TILE_BADGE_MAX,
  CAMPING_TILE_BODY_MAX,
  CAMPING_TILE_TITLE_MAX,
  DEFAULT_HOMEPAGE_CAMPING_TILE,
  normalizeCampingTileBody,
} from "@/lib/homepageCampingTile";

const HOMEPAGE_EVENTS_ADMIN_PATH = "/portal/admin/homepage-events";
const HOME_PATH = "/";

export async function createHomepageEventAction(formData: FormData) {
  const session = await getSession();
  if (!session) throw new Error("Not authorized.");
  assertAdmin(session);

  const dateLabel = String(formData.get("dateLabel") || "").trim();
  const title = String(formData.get("title") || "").trim();
  const description = String(formData.get("description") || "").trim();
  const sortDateRaw = String(formData.get("sortDate") || "").trim();
  if (!dateLabel || !title || !sortDateRaw) {
    throw new Error("Date label, title, and sort date are required.");
  }

  const sortDate = parseDateOnlyString(sortDateRaw, "Invalid sort date.") as Date;

  const event = await prisma.homepageEvent.create({
    data: { dateLabel, title, description: description || null, sortDate },
  });

  await recordAudit(session, {
    action: "homepageEvent.create",
    summary: `Added the homepage event “${title}” (${dateLabel})`,
    entityType: "HomepageEvent",
    entityId: event.id,
    details: [
      { label: "Title", from: "—", to: title },
      { label: "Date label", from: "—", to: dateLabel },
      ...(description ? [{ label: "Description", from: "—", to: description }] : []),
    ],
  });

  revalidatePath(HOMEPAGE_EVENTS_ADMIN_PATH);
  revalidatePath(HOME_PATH);
}

export async function updateHomepageEventAction(formData: FormData) {
  const session = await getSession();
  if (!session) throw new Error("Not authorized.");
  assertAdmin(session);

  const id = String(formData.get("id") || "");
  const dateLabel = String(formData.get("dateLabel") || "").trim();
  const title = String(formData.get("title") || "").trim();
  const description = String(formData.get("description") || "").trim();
  const sortDateRaw = String(formData.get("sortDate") || "").trim();
  if (!id || !dateLabel || !title || !sortDateRaw) {
    throw new Error("Date label, title, and sort date are required.");
  }

  const sortDate = parseDateOnlyString(sortDateRaw, "Invalid sort date.") as Date;

  const before = await prisma.homepageEvent.findUnique({
    where: { id },
    select: { dateLabel: true, title: true, description: true, sortDate: true },
  });

  await prisma.homepageEvent.update({
    where: { id },
    data: { dateLabel, title, description: description || null, sortDate },
  });

  await recordAudit(session, {
    action: "homepageEvent.update",
    summary: `Edited the homepage event “${title}”`,
    entityType: "HomepageEvent",
    entityId: id,
    details: changedFields({
      Title: [before?.title, title],
      "Date label": [before?.dateLabel, dateLabel],
      Description: [before?.description, description || null],
      "Sort date": [before?.sortDate, sortDate],
    }),
  });

  revalidatePath(HOMEPAGE_EVENTS_ADMIN_PATH);
  revalidatePath(HOME_PATH);
}

export async function toggleHomepageEventVisibilityAction(formData: FormData) {
  const session = await getSession();
  if (!session) throw new Error("Not authorized.");
  assertAdmin(session);

  const id = String(formData.get("id") || "");
  const visible = String(formData.get("visible") || "") === "true";
  if (!id) throw new Error("Missing event id.");

  const event = await prisma.homepageEvent.update({ where: { id }, data: { visible: !visible } });

  await recordAudit(session, {
    action: "homepageEvent.toggle",
    summary: `${event.visible ? "Showed" : "Hid"} the homepage event “${event.title}”`,
    entityType: "HomepageEvent",
    entityId: id,
    details: [{ label: "Visible", from: visible ? "Yes" : "No", to: event.visible ? "Yes" : "No" }],
  });

  revalidatePath(HOMEPAGE_EVENTS_ADMIN_PATH);
  revalidatePath(HOME_PATH);
}

export async function deleteHomepageEventAction(formData: FormData) {
  const session = await getSession();
  if (!session) throw new Error("Not authorized.");
  assertAdmin(session);

  const id = String(formData.get("id") || "");
  if (!id) throw new Error("Missing event id.");

  const event = await prisma.homepageEvent.delete({ where: { id } });

  await recordAudit(session, {
    action: "homepageEvent.delete",
    summary: `Deleted the homepage event “${event.title}” (${event.dateLabel})`,
    entityType: "HomepageEvent",
    entityId: id,
    details: [{ label: "Title", from: event.title, to: "—" }],
  });

  revalidatePath(HOMEPAGE_EVENTS_ADMIN_PATH);
  revalidatePath(HOME_PATH);
}

/** The homepage "Camping Trips" tile — see HomepageCampingTile in the schema. Admin only. */
export async function updateHomepageCampingTileAction(formData: FormData) {
  const session = await getSession();
  if (!session) throw new Error("Not authorized.");
  assertAdmin(session);

  const badge = String(formData.get("badge") ?? "").trim();
  const title = String(formData.get("title") ?? "").trim();
  const body = normalizeCampingTileBody(String(formData.get("body") ?? ""));
  if (!badge) throw new Error("The badge label is required.");
  if (badge.length > CAMPING_TILE_BADGE_MAX) {
    throw new Error(`The badge label can be at most ${CAMPING_TILE_BADGE_MAX} characters.`);
  }
  if (!title) throw new Error("The heading is required.");
  if (title.length > CAMPING_TILE_TITLE_MAX) {
    throw new Error(`The heading can be at most ${CAMPING_TILE_TITLE_MAX} characters.`);
  }
  if (!body) throw new Error("List at least one camping trip.");
  if (body.length > CAMPING_TILE_BODY_MAX) {
    throw new Error(`The trips list can be at most ${CAMPING_TILE_BODY_MAX} characters.`);
  }

  const before = (await prisma.homepageCampingTile.findUnique({ where: { id: "main" } })) ?? DEFAULT_HOMEPAGE_CAMPING_TILE;
  await prisma.homepageCampingTile.upsert({
    where: { id: "main" },
    create: { id: "main", badge, title, body, visible: true },
    update: { badge, title, body },
  });

  const details = changedFields({
    Badge: [before.badge, badge],
    Heading: [before.title, title],
    Trips: [normalizeCampingTileBody(before.body), body],
  });
  if (details.length > 0) {
    await recordAudit(session, {
      action: "homepageEvent.campingTile.update",
      summary: `Edited the homepage camping trips tile (“${title}”)`,
      entityType: "HomepageCampingTile",
      entityId: "main",
      details,
    });
  }

  revalidatePath(HOMEPAGE_EVENTS_ADMIN_PATH);
  revalidatePath(HOME_PATH);
}

export async function toggleHomepageCampingTileVisibilityAction() {
  const session = await getSession();
  if (!session) throw new Error("Not authorized.");
  assertAdmin(session);

  const current = (await prisma.homepageCampingTile.findUnique({ where: { id: "main" } })) ?? DEFAULT_HOMEPAGE_CAMPING_TILE;
  const tile = await prisma.homepageCampingTile.upsert({
    where: { id: "main" },
    create: {
      id: "main",
      badge: current.badge,
      title: current.title,
      body: current.body,
      visible: !current.visible,
    },
    update: { visible: !current.visible },
  });

  await recordAudit(session, {
    action: "homepageEvent.campingTile.toggle",
    summary: `${tile.visible ? "Showed" : "Hid"} the homepage camping trips tile`,
    entityType: "HomepageCampingTile",
    entityId: "main",
    details: [{ label: "Visible", from: current.visible ? "Yes" : "No", to: tile.visible ? "Yes" : "No" }],
  });

  revalidatePath(HOMEPAGE_EVENTS_ADMIN_PATH);
  revalidatePath(HOME_PATH);
}
