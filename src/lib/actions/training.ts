"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/auth";
import { assertTrainingAccess } from "@/lib/authorize";
import { parseDateOnlyString } from "@/lib/dateOnly";
import { recordAudit, changedFields } from "@/lib/audit";

const TRAINING_PATH = "/portal/admin/training";

/**
 * A leader's Youth Protection completion date and registration expiry, from
 * the tracker's Edit box. Blank clears a date.
 */
export async function updateLeaderTrainingAction(formData: FormData) {
  const session = await getSession();
  if (!session) throw new Error("Not authorized.");
  assertTrainingAccess(session);

  const id = String(formData.get("id") || "");
  if (!id) throw new Error("Missing leader.");
  const yptCompletedOn = parseDateOnlyString(
    String(formData.get("yptCompletedOn") ?? ""),
    "Youth Protection completed date isn't a real date.",
  );
  const registrationExpiresOn = parseDateOnlyString(
    String(formData.get("registrationExpiresOn") ?? ""),
    "Registration expiration date isn't a real date.",
  );

  const before = await prisma.adultLeader.findUnique({
    where: { id },
    select: { name: true, yptCompletedOn: true, registrationExpiresOn: true },
  });
  if (!before) throw new Error("That person is no longer on the list.");

  await prisma.adultLeader.update({ where: { id }, data: { yptCompletedOn, registrationExpiresOn } });

  const details = changedFields({
    "Youth Protection completed": [before.yptCompletedOn, yptCompletedOn],
    "Registration expires": [before.registrationExpiresOn, registrationExpiresOn],
  });
  if (details.length > 0) {
    await recordAudit(session, {
      action: "training.leader.update",
      summary: `Updated training & registration dates for ${before.name}`,
      entityType: "AdultLeader",
      entityId: id,
      details,
    });
  }

  revalidatePath(TRAINING_PATH);
}

/**
 * A scout's registration expiry, from the tracker. The same field Users →
 * Scouts edits (an Admin-only page), so Junior Admins can keep it up to date
 * too without the rest of that screen.
 */
export async function updateScoutRegistrationAction(formData: FormData) {
  const session = await getSession();
  if (!session) throw new Error("Not authorized.");
  assertTrainingAccess(session);

  const id = String(formData.get("id") || "");
  if (!id) throw new Error("Missing scout.");
  const registrationExpiresOn = parseDateOnlyString(
    String(formData.get("registrationExpiresOn") ?? ""),
    "Registration expiration date isn't a real date.",
  );

  const before = await prisma.scout.findUnique({
    where: { id },
    select: { firstName: true, lastName: true, denId: true, registrationExpiresOn: true },
  });
  if (!before) throw new Error("Scout not found.");

  await prisma.scout.update({ where: { id }, data: { registrationExpiresOn } });

  const details = changedFields({ "Registration expires": [before.registrationExpiresOn, registrationExpiresOn] });
  if (details.length > 0) {
    await recordAudit(session, {
      action: "training.scout.registration",
      summary: `Updated registration expiration for scout ${before.firstName} ${before.lastName}`,
      entityType: "Scout",
      entityId: id,
      denId: before.denId,
      details,
    });
  }

  revalidatePath(TRAINING_PATH);
  revalidatePath("/portal/admin/users/scouts");
  revalidatePath(`/portal/admin/users/scouts/${id}`);
}
