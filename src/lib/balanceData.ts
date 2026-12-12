import "server-only";
import { prisma } from "@/lib/prisma";
import { toDateOnlyString } from "@/lib/dateOnly";
import {
  balanceItem,
  groupFamilies,
  type FamilyBalance,
  type GuestGroupBalanceInput,
  type ScoutBalanceInput,
  type TripBalanceInput,
} from "@/lib/balanceRules";

const sum = (payments: { amountCents: number }[]) => payments.reduce((total, p) => total + p.amountCents, 0);

/**
 * Every family that owes the pack money right now (see balanceRules.ts):
 *  - the latest scouting year's dues, for every active scout enrolled that
 *    year (the sibling discount, duesOverrideCents, applies);
 *  - every event registration of an active scout;
 *  - every event guest group;
 *  - every Pack (not Troop) trip sign-up whose price has been posted.
 * Inactive and graduated scouts are left out, like everywhere else families
 * are contacted from.
 */
export async function getFamilyBalances(): Promise<{ scoutingYear: string | null; families: FamilyBalance[] }> {
  const latestDen = await prisma.den.findFirst({ orderBy: { scoutingYear: "desc" }, select: { scoutingYear: true } });
  const scoutingYear = latestDen?.scoutingYear ?? null;

  const [settings, scouts, guestGroups, trips] = await Promise.all([
    scoutingYear ? prisma.duesSettings.findUnique({ where: { scoutingYear } }) : null,
    prisma.scout.findMany({
      where: { active: true },
      orderBy: { id: "asc" },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        householdId: true,
        parents: { orderBy: { createdAt: "asc" }, select: { name: true, email: true } },
        enrollments: {
          where: { den: { scoutingYear: scoutingYear ?? "" } },
          select: { duesOverrideCents: true },
        },
        duesPayments: { where: { scoutingYear: scoutingYear ?? "" }, select: { amountCents: true } },
        eventRegistrations: {
          select: {
            amountOwedCents: true,
            event: { select: { title: true, eventDate: true } },
            payments: { select: { amountCents: true } },
          },
        },
      },
    }),
    prisma.eventGuestGroup.findMany({
      orderBy: { id: "asc" },
      select: {
        id: true,
        familyName: true,
        amountOwedCents: true,
        guestOfScoutId: true,
        event: { select: { title: true, eventDate: true } },
        payments: { select: { amountCents: true } },
        addedByUser: {
          select: { email: true, displayName: true, parentContacts: { select: { scoutId: true } } },
        },
        guestOfUser: { select: { email: true, displayName: true } },
      },
    }),
    prisma.tripRegistration.findMany({
      where: { affiliation: "PACK", owedPending: false },
      orderBy: { id: "asc" },
      select: {
        id: true,
        familyName: true,
        contactEmail: true,
        amountOwedCents: true,
        tripPage: { select: { title: true, startDate: true } },
        payments: { select: { amountCents: true } },
      },
    }),
  ]);

  const standardDues = settings?.amountCents ?? null;

  const scoutInputs: ScoutBalanceInput[] = scouts.map((scout) => {
    const items = [];
    const enrollment = scout.enrollments[0];
    const dueCents = enrollment ? (enrollment.duesOverrideCents ?? standardDues) : null;
    if (scoutingYear && dueCents !== null) {
      items.push(balanceItem("dues", `${scoutingYear} Dues`, null, dueCents, sum(scout.duesPayments)));
    }
    for (const reg of scout.eventRegistrations) {
      items.push(
        balanceItem("event", reg.event.title, toDateOnlyString(reg.event.eventDate), reg.amountOwedCents, sum(reg.payments)),
      );
    }
    return {
      id: scout.id,
      firstName: scout.firstName,
      lastName: scout.lastName,
      householdId: scout.householdId,
      parents: scout.parents,
      items,
    };
  });

  const guestInputs: GuestGroupBalanceInput[] = guestGroups.map((group) => ({
    id: group.id,
    familyName: group.familyName,
    addedByScoutIds: group.addedByUser?.parentContacts.map((p) => p.scoutId) ?? [],
    addedByEmail: group.addedByUser?.email ?? null,
    addedByName: group.addedByUser?.displayName ?? null,
    guestOfScoutId: group.guestOfScoutId,
    guestOfUserEmail: group.guestOfUser?.email ?? null,
    guestOfUserName: group.guestOfUser?.displayName ?? null,
    item: balanceItem(
      "guests",
      `${group.event.title} — guests (${group.familyName})`,
      toDateOnlyString(group.event.eventDate),
      group.amountOwedCents,
      sum(group.payments),
    ),
  }));

  const tripInputs: TripBalanceInput[] = trips.map((trip) => ({
    id: trip.id,
    familyName: trip.familyName,
    contactEmail: trip.contactEmail,
    item: balanceItem(
      "trip",
      trip.tripPage.title,
      trip.tripPage.startDate ? toDateOnlyString(trip.tripPage.startDate) : null,
      trip.amountOwedCents,
      sum(trip.payments),
    ),
  }));

  return { scoutingYear, families: groupFamilies({ scouts: scoutInputs, guestGroups: guestInputs, trips: tripInputs }) };
}

export const REMINDER_AUDIT_ACTION = "dues.reminder.send";
export const REMINDER_AUDIT_ENTITY = "BalanceFamily";

/** When each family was last sent a reminder (from the audit log), by family key. */
export async function lastRemindedByFamily(keys: string[]): Promise<Map<string, Date>> {
  if (keys.length === 0) return new Map();
  const rows = await prisma.auditLog.groupBy({
    by: ["entityId"],
    where: { action: REMINDER_AUDIT_ACTION, entityType: REMINDER_AUDIT_ENTITY, entityId: { in: keys } },
    _max: { createdAt: true },
  });
  return new Map(rows.flatMap((r) => (r.entityId && r._max.createdAt ? [[r.entityId, r._max.createdAt] as const] : [])));
}
