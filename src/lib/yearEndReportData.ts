import "server-only";
import { prisma } from "@/lib/prisma";
import { getAttendanceDuesReport } from "@/lib/attendanceDuesReportData";
import { getAdminScoutingYears } from "@/lib/attendanceData";
import { toDateOnlyString, todayDateOnlyString } from "@/lib/dateOnly";
import { scoutingYearRange, signedCents, sortLedgerCategories } from "@/lib/ledgerMath";
import { duesDenName } from "@/lib/duesExportModel";
import { RANK_ORDER } from "@/lib/rankConfig";
import { consentGroup } from "@/lib/photoConsentGroups";
import { summarizeRaffle } from "@/lib/raffleMath";
import { buildYearEndReport, type YearEndFacts } from "@/lib/yearEndReport";

/*
 * Loads one scouting year's facts for the Year-End Report (yearEndReport.ts
 * builds the figures). Read-only. The caller checks who is asking first
 * (requireYearEndReportSession on the page, loadYearEndExport for the files);
 * includeLedger is true only for the ledger accounts (isLedgerSession), the
 * only people who see the Treasurer Ledger anywhere else.
 *
 * A scouting year runs September 1 through August 31 ("2026-2027"), the same
 * span the dens, dues and the ledger use.
 */

/** The years the report offers: every year with a den, newest first. */
export const getYearEndScoutingYears = getAdminScoutingYears;

export async function getYearEndFacts(scoutingYear: string, opts: { includeLedger: boolean }): Promise<YearEndFacts> {
  const today = todayDateOnlyString();
  const { from, to } = scoutingYearRange(scoutingYear);
  const inYear = { gte: from, lte: to };
  // createdAt is a timestamp, not a date: up to (not including) the day after the year ends.
  const createdInYear = { gte: from, lt: new Date(to.getTime() + 24 * 60 * 60 * 1000) };
  const inRange = (date: Date | null) => !!date && date >= from && date <= to;

  const [report, dens, graduates, leaders, advancementRecords, rankBadges, specialAwards, events, trips, raffles, receipts, ledger] =
    await Promise.all([
      getAttendanceDuesReport(scoutingYear),
      prisma.den.findMany({
        where: { scoutingYear },
        select: {
          id: true,
          rank: true,
          label: true,
          enrollments: {
            select: {
              scout: {
                select: {
                  id: true,
                  active: true,
                  graduatedOn: true,
                  registrationExpiresOn: true,
                  photoConsent: { select: { facebook: true, website: true, fliers: true } },
                  enrollments: { select: { den: { select: { scoutingYear: true } } } },
                },
              },
            },
          },
        },
      }),
      prisma.scout.findMany({ where: { graduatedOn: inYear }, select: { crossedOverTo: true } }),
      prisma.adultLeader.findMany({
        where: { active: true },
        select: { name: true, positions: true, section: true, yptCompletedOn: true, registrationExpiresOn: true },
      }),
      prisma.advancementRecord.findMany({
        where: { OR: [{ completed: true, completedDate: inYear }, { awardedDate: inYear }] },
        select: { completed: true, completedDate: true, awardedDate: true, adventure: { select: { rank: true } } },
      }),
      prisma.scoutRankAward.findMany({ where: { awardedDate: inYear }, select: { rank: true } }),
      prisma.scoutSpecialAward.findMany({ where: { earnedDate: inYear }, select: { category: true, awardedDate: true } }),
      prisma.event.findMany({
        where: { eventDate: inYear },
        orderBy: [{ eventDate: "asc" }, { title: "asc" }],
        select: {
          title: true,
          eventDate: true,
          permissionSlipRequired: true,
          registrations: {
            select: {
              amountOwedCents: true,
              payments: { select: { amountCents: true } },
              permissionSlip: { select: { signedAt: true } },
            },
          },
          guestGroups: {
            select: { adultCount: true, childCount: true, amountOwedCents: true, payments: { select: { amountCents: true } } },
          },
        },
      }),
      prisma.tripPage.findMany({
        where: { startDate: inYear },
        orderBy: { startDate: "asc" },
        select: {
          title: true,
          startDate: true,
          endDate: true,
          registrations: {
            select: { payingCount: true, freeCount: true, amountOwedCents: true, payments: { select: { amountCents: true } } },
          },
          expenses: { select: { amountCents: true, isCredit: true } },
        },
      }),
      prisma.raffle.findMany({
        where: { OR: [{ drawingDate: inYear }, { drawingDate: null, createdAt: createdInYear }] },
        orderBy: [{ drawingDate: "asc" }, { createdAt: "asc" }],
        select: {
          name: true,
          drawingDate: true,
          boxCount: true,
          priceCents: true,
          prizePercent: true,
          prizeCents: true,
          prizePaid: true,
          entries: { select: { id: true, boxes: { select: { number: true } } } },
          payments: { select: { entryId: true, method: true, amountCents: true, verifiedAt: true, voidedAt: true } },
        },
      }),
      prisma.receipt.findMany({ where: { receiptDate: inYear }, select: { kind: true, amountCents: true } }),
      opts.includeLedger
        ? Promise.all([
            prisma.ledgerEntry.findMany({
              where: { deletedAt: null },
              select: { entryDate: true, direction: true, amountCents: true, transferId: true, categoryId: true },
            }),
            prisma.ledgerCategory.findMany({ select: { id: true, name: true } }),
          ])
        : null,
    ]);

  // ---- Scouts, den by den, Lion first. Every den of the year, even one whose
  // scouts have all left (the attendance report leaves such a den out). ----
  const reportDenById = new Map(report.scouts.dens.map((den) => [den.id, den]));
  const factsDens: YearEndFacts["dens"] = [...dens]
    .sort((a, b) => RANK_ORDER.indexOf(a.rank) - RANK_ORDER.indexOf(b.rank) || a.label.localeCompare(b.label))
    .map((den) => {
      const rows = reportDenById.get(den.id)?.rows ?? [];
      const rowById = new Map(rows.map((row) => [row.id, row]));
      const scouts = den.enrollments.map(({ scout }) => {
        const row = rowById.get(scout.id);
        return {
          active: scout.active,
          isNew: !scout.enrollments.some((e) => e.den.scoutingYear < scoutingYear),
          graduatedInYear: inRange(scout.graduatedOn),
          registrationExpiresOn: toDateOnlyString(scout.registrationExpiresOn),
          consent: consentGroup(scout.photoConsent),
          duesPaid: !row || row.remainingCents === null ? null : row.remainingCents <= 0,
        };
      });
      return {
        name: duesDenName(den.rank, den.label),
        rank: den.rank,
        scouts,
        presentCount: rows.reduce((sum, r) => sum + r.presentCount, 0),
        takenCount: rows.reduce((sum, r) => sum + r.takenCount, 0),
      };
    });

  const scoutColumns = report.scouts.columns.filter((c) => c.taken);
  const leaderColumns = report.leaders.columns.filter((c) => c.taken);

  // ---- Treasurer Ledger: this year's money in and out, moves between categories left out ----
  let ledgerFacts: YearEndFacts["ledger"] = null;
  if (ledger) {
    const [entries, categories] = ledger;
    const byCategory = new Map<string, { inCents: number; outCents: number }>();
    let inCents = 0;
    let outCents = 0;
    let bankBalanceCents = 0;
    for (const entry of entries) {
      bankBalanceCents += signedCents(entry);
      if (entry.transferId !== null || !inRange(entry.entryDate)) continue;
      const total = byCategory.get(entry.categoryId) ?? { inCents: 0, outCents: 0 };
      if (entry.direction === "IN") {
        inCents += entry.amountCents;
        total.inCents += entry.amountCents;
      } else {
        outCents += entry.amountCents;
        total.outCents += entry.amountCents;
      }
      byCategory.set(entry.categoryId, total);
    }
    ledgerFacts = {
      inCents,
      outCents,
      bankBalanceCents,
      categories: sortLedgerCategories(categories)
        .filter((c) => byCategory.has(c.id))
        .map((c) => ({ name: c.name, ...byCategory.get(c.id)! })),
    };
  }

  const sum = (items: { amountCents: number }[]) => items.reduce((total, item) => total + item.amountCents, 0);

  return {
    scoutingYear,
    from,
    to,
    today,
    dens: factsDens,
    crossedOverTo: graduates.map((g) => g.crossedOverTo),
    leaders: leaders.map((l) => ({
      name: l.name,
      positions: l.positions,
      section: l.section,
      yptCompletedOn: toDateOnlyString(l.yptCompletedOn),
      registrationExpiresOn: toDateOnlyString(l.registrationExpiresOn),
    })),
    attendance: {
      scoutMeetings: scoutColumns.length,
      scoutPresent: scoutColumns.reduce((total, c) => total + c.presentCount, 0),
      scoutListed: scoutColumns.reduce((total, c) => total + c.listedCount, 0),
      leaderMeetings: leaderColumns.length,
      leaderPresent: leaderColumns.reduce((total, c) => total + c.presentCount, 0),
    },
    advancement: {
      records: advancementRecords.map((r) => ({
        rank: r.adventure.rank,
        completedInYear: r.completed && inRange(r.completedDate),
        awardedInYear: inRange(r.awardedDate),
        awaitingAward: r.completed && inRange(r.completedDate) && r.awardedDate === null,
      })),
      rankBadges: rankBadges.map((b) => b.rank),
      specialAwards: specialAwards.map((s) => ({ category: s.category, awardedInYear: inRange(s.awardedDate) })),
    },
    events: events.map((e) => ({
      title: e.title,
      date: e.eventDate,
      scoutsRegistered: e.registrations.length,
      guestAdults: e.guestGroups.reduce((total, g) => total + g.adultCount, 0),
      guestChildren: e.guestGroups.reduce((total, g) => total + g.childCount, 0),
      owedCents:
        e.registrations.reduce((total, r) => total + r.amountOwedCents, 0) +
        e.guestGroups.reduce((total, g) => total + g.amountOwedCents, 0),
      collectedCents:
        e.registrations.reduce((total, r) => total + sum(r.payments), 0) +
        e.guestGroups.reduce((total, g) => total + sum(g.payments), 0),
      slipsRequired: e.permissionSlipRequired,
      slipsSigned: e.registrations.filter((r) => r.permissionSlip?.signedAt).length,
    })),
    trips: trips.map((t) => ({
      title: t.title,
      startDate: t.startDate!,
      endDate: t.endDate,
      families: t.registrations.length,
      people: t.registrations.reduce((total, r) => total + r.payingCount + r.freeCount, 0),
      owedCents: t.registrations.reduce((total, r) => total + r.amountOwedCents, 0),
      collectedCents: t.registrations.reduce((total, r) => total + sum(r.payments), 0),
      netExpenseCents: t.expenses.reduce((total, x) => total + (x.isCredit ? -x.amountCents : x.amountCents), 0),
    })),
    dues: report.dues,
    raffles: raffles.map((r) => {
      const summary = summarizeRaffle(
        { boxCount: r.boxCount, priceCents: r.priceCents, prizePercent: r.prizePercent, prizeCents: r.prizeCents, prizePaid: r.prizePaid },
        r.entries.map((e) => ({ id: e.id, boxNumbers: e.boxes.map((b) => b.number) })),
        r.payments.map((p) => ({
          entryId: p.entryId,
          method: p.method,
          amountCents: p.amountCents,
          verified: p.verifiedAt !== null,
          voided: p.voidedAt !== null,
        })),
      );
      return {
        name: r.name,
        drawingDate: r.drawingDate,
        soldBoxes: summary.soldBoxes,
        salesCents: summary.salesCents,
        collectedCents: summary.collectedCents,
        prizeCents: summary.prizeCents,
        packShareCents: summary.packShareCents,
      };
    }),
    receipts,
    ledger: ledgerFacts,
  };
}

/** The finished report for one scouting year. */
export async function getYearEndReport(scoutingYear: string, opts: { includeLedger: boolean }) {
  return buildYearEndReport(await getYearEndFacts(scoutingYear, opts));
}
