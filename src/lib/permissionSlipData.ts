import "server-only";
import { prisma } from "@/lib/prisma";
import { todayDateOnly } from "@/lib/dateOnly";
import type { SlipRelationship } from "@/lib/permissionSlipRules";

export type FamilySlip = {
  registrationId: string;
  eventTitle: string;
  eventDate: Date;
  signedAt: Date | null;
  signedByName: string | null;
  signedRelationship: SlipRelationship | null;
};

/**
 * The permission slips a family's scouts need for events that haven't
 * happened yet, signed or not, by scout. Read by the Parent Dashboard (and
 * the staff previews of it); never includes the medical notes or signature.
 */
export async function getFamilySlips(scoutIds: string[]): Promise<Map<string, FamilySlip[]>> {
  const byScout = new Map<string, FamilySlip[]>();
  if (scoutIds.length === 0) return byScout;
  const registrations = await prisma.eventRegistration.findMany({
    where: {
      scoutId: { in: scoutIds },
      event: { permissionSlipRequired: true, eventDate: { gte: todayDateOnly() } },
    },
    orderBy: { event: { eventDate: "asc" } },
    select: {
      id: true,
      scoutId: true,
      event: { select: { title: true, eventDate: true } },
      permissionSlip: { select: { signedAt: true, signedByName: true, signedRelationship: true } },
    },
  });
  for (const r of registrations) {
    const list = byScout.get(r.scoutId) ?? [];
    list.push({
      registrationId: r.id,
      eventTitle: r.event.title,
      eventDate: r.event.eventDate,
      signedAt: r.permissionSlip?.signedAt ?? null,
      signedByName: r.permissionSlip?.signedByName ?? null,
      signedRelationship: r.permissionSlip?.signedRelationship ?? null,
    });
    byScout.set(r.scoutId, list);
  }
  return byScout;
}
