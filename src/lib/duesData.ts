import "server-only";
import { prisma } from "@/lib/prisma";
import { RANK_ORDER } from "@/lib/rankConfig";
import type { Rank } from "@/generated/prisma/enums";

export function formatCents(cents: number) {
  return (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
}

export async function getDuesScoutingYears() {
  const dens = await prisma.den.findMany({ select: { scoutingYear: true }, distinct: ["scoutingYear"] });
  return dens.map((d) => d.scoutingYear).sort().reverse();
}

/**
 * One scouting year's dues, den by den. A den lists everyone enrolled in it
 * that year (ScoutDenEnrollment) — so a past year still shows the scouts
 * since promoted — and only the payments made toward that year count.
 */
export async function getDuesOverview(scoutingYear: string) {
  const [settings, dens] = await Promise.all([
    prisma.duesSettings.findUnique({ where: { scoutingYear } }),
    prisma.den.findMany({
      where: { scoutingYear },
      include: {
        enrollments: {
          include: { scout: { include: { duesPayments: { where: { scoutingYear } } } } },
        },
      },
    }),
  ]);
  dens.sort((a, b) => RANK_ORDER.indexOf(a.rank as Rank) - RANK_ORDER.indexOf(b.rank as Rank));

  const amountCents = settings?.amountCents ?? null;
  const byName = (a: { firstName: string; lastName: string }, b: { firstName: string; lastName: string }) =>
    a.lastName.localeCompare(b.lastName, "en", { sensitivity: "base" }) ||
    a.firstName.localeCompare(b.firstName, "en", { sensitivity: "base" });

  return {
    scoutingYear,
    amountCents,
    dens: dens.map((den) => ({
      id: den.id,
      rank: den.rank,
      label: den.label,
      scouts: den.enrollments
        .map(({ scout: s, duesOverrideCents }) => {
          const paidCents = s.duesPayments.reduce((sum, p) => sum + p.amountCents, 0);
          const dueCents = duesOverrideCents ?? amountCents;
          return {
            id: s.id,
            firstName: s.firstName,
            lastName: s.lastName,
            active: s.active,
            payments: s.duesPayments.map((p) => ({ paidOn: p.paidOn, amountCents: p.amountCents, note: p.note })),
            paidCents,
            dueCents,
            isOverridden: duesOverrideCents !== null,
            remainingCents: dueCents === null ? null : dueCents - paidCents,
          };
        })
        .sort(byName),
    })),
  };
}

/**
 * One scout's dues for one scouting year — their current den's year unless
 * another is asked for. Each year's fee, discount (the enrollment's
 * duesOverrideCents) and payments are kept apart, since the scout row is the
 * same every year. `years` lists every year they were enrolled, newest first.
 */
export async function getScoutDuesDetail(scoutId: string, scoutingYear?: string | null) {
  const scout = await prisma.scout.findUnique({
    where: { id: scoutId },
    include: { den: true, enrollments: { include: { den: true } } },
  });
  if (!scout) return null;

  const years = [...new Set([scout.den.scoutingYear, ...scout.enrollments.map((e) => e.den.scoutingYear)])].sort().reverse();
  const year = scoutingYear && years.includes(scoutingYear) ? scoutingYear : scout.den.scoutingYear;
  const enrollment =
    scout.enrollments.find((e) => e.denId === scout.denId && e.den.scoutingYear === year) ??
    scout.enrollments.find((e) => e.den.scoutingYear === year) ??
    null;
  const den = enrollment?.den ?? scout.den;

  const [settings, duesPayments] = await Promise.all([
    prisma.duesSettings.findUnique({ where: { scoutingYear: year } }),
    prisma.duesPayment.findMany({
      where: { scoutId, scoutingYear: year },
      orderBy: { paidOn: "desc" },
      include: { recordedByUser: { select: { username: true } } },
    }),
  ]);
  const standardAmountCents = settings?.amountCents ?? null;
  const overrideCents = enrollment?.duesOverrideCents ?? null;
  const amountCents = overrideCents ?? standardAmountCents;
  const paidCents = duesPayments.reduce((sum, p) => sum + p.amountCents, 0);

  return {
    scout: { id: scout.id, firstName: scout.firstName, lastName: scout.lastName },
    den,
    scoutingYear: year,
    years,
    standardAmountCents,
    amountCents,
    overrideCents,
    paidCents,
    remainingCents: amountCents === null ? null : amountCents - paidCents,
    payments: duesPayments.map((p) => ({
      id: p.id,
      amountCents: p.amountCents,
      paidOn: p.paidOn,
      note: p.note,
      createdAt: p.createdAt,
      recordedByUsername: p.recordedByUser?.username ?? null,
    })),
  };
}
