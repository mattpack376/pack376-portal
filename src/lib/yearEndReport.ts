import type { Rank } from "@/generated/prisma/enums";
import { RANK_INFO, RANK_ORDER } from "@/lib/rankConfig";
import type { ConsentGroup } from "@/lib/photoConsentGroups";
import {
  TRAINING_STATE_LABELS,
  trainingState,
  yptExpiresOn,
  type TrainingState,
} from "@/lib/trainingRules";

/*
 * The Year-End Report (/portal/admin/year-end): one scouting year of the pack
 * summed up for the chartered organization and the pack committee —
 * membership, leaders and Youth Protection, advancement, attendance, events
 * and trips, and money.
 *
 * Pure: yearEndReportData.ts gathers the facts from the database, and this
 * turns them into sections of ready-to-print figures and tables. The page, the
 * PDF and the CSV all draw the same YearEndReport, so they can't disagree.
 */

// ---- What the report is made of ----

export type YearEndStat = { label: string; value: string; detail?: string };

export type YearEndTable = {
  kind: "table";
  title: string;
  columns: string[];
  /** Which columns hold numbers (right-aligned). */
  numeric: boolean[];
  /** Relative column widths for the PDF. */
  widths: number[];
  rows: string[][];
  /** A closing Total row, when the columns add up. */
  total?: string[];
  /** Shown instead of the table when it has no rows. */
  empty: string;
};

export type YearEndStats = { kind: "stats"; title?: string; stats: YearEndStat[] };

export type YearEndBlock = YearEndTable | YearEndStats;

export type YearEndSection = { key: string; title: string; note?: string; blocks: YearEndBlock[] };

export type YearEndReport = {
  scoutingYear: string;
  /** "September 1, 2026 – August 31, 2027". */
  periodLabel: string;
  /** True until the scouting year's last day has passed. */
  inProgress: boolean;
  /** "December 11, 2026": the figures run through this day. */
  throughLabel: string;
  highlights: YearEndStat[];
  sections: YearEndSection[];
};

// ---- What the database gives it (yearEndReportData.ts) ----

export type YearEndScoutFact = {
  active: boolean;
  /** Not enrolled in any den of an earlier scouting year. */
  isNew: boolean;
  graduatedInYear: boolean;
  /** YYYY-MM-DD or null. */
  registrationExpiresOn: string | null;
  consent: ConsentGroup;
  /** Null when the season fee isn't set. */
  duesPaid: boolean | null;
};

export type YearEndDenFact = {
  name: string;
  rank: Rank;
  scouts: YearEndScoutFact[];
  /** Friday nights present / nights attendance was taken, summed over the den's scouts. */
  presentCount: number;
  takenCount: number;
};

export type YearEndLeaderFact = {
  name: string;
  positions: string[];
  section: "COMMITTEE" | "LEADERS";
  yptCompletedOn: string | null;
  registrationExpiresOn: string | null;
};

export type YearEndEventFact = {
  title: string;
  date: Date;
  scoutsRegistered: number;
  guestAdults: number;
  guestChildren: number;
  owedCents: number;
  collectedCents: number;
  slipsRequired: boolean;
  slipsSigned: number;
};

export type YearEndTripFact = {
  title: string;
  startDate: Date;
  endDate: Date | null;
  families: number;
  people: number;
  owedCents: number;
  collectedCents: number;
  /** Expenses less vendor credits/refunds. */
  netExpenseCents: number;
};

export type YearEndRaffleFact = {
  name: string;
  drawingDate: Date | null;
  soldBoxes: number;
  salesCents: number;
  collectedCents: number;
  prizeCents: number;
  packShareCents: number;
};

export type YearEndFacts = {
  scoutingYear: string;
  from: Date;
  to: Date;
  /** Today, YYYY-MM-DD in the pack's time zone. */
  today: string;
  dens: YearEndDenFact[];
  /** Where each scout who graduated this year crossed over to (blank when not recorded). */
  crossedOverTo: (string | null)[];
  leaders: YearEndLeaderFact[];
  attendance: {
    /** Fridays (so far) with attendance taken for scouts. */
    scoutMeetings: number;
    scoutPresent: number;
    scoutListed: number;
    leaderMeetings: number;
    leaderPresent: number;
  };
  advancement: {
    /** One per adventure record: its rank and whether each date falls in the year. */
    records: { rank: Rank; completedInYear: boolean; awardedInYear: boolean; awaitingAward: boolean }[];
    rankBadges: Rank[];
    specialAwards: { category: string; awardedInYear: boolean }[];
  };
  events: YearEndEventFact[];
  trips: YearEndTripFact[];
  dues: {
    totalDueCents: number | null;
    collectedCents: number;
    remainingCents: number | null;
    activeScoutCount: number;
    paidScoutCount: number;
  };
  raffles: YearEndRaffleFact[];
  receipts: { kind: string; amountCents: number }[];
  /** Only for the ledger accounts (isLedgerSession); null for everyone else. */
  ledger: null | {
    inCents: number;
    outCents: number;
    bankBalanceCents: number;
    categories: { name: string; inCents: number; outCents: number }[];
  };
};

// ---- Formatting ----

const moneyFormat = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
export const money = (cents: number) => moneyFormat.format(cents / 100);
const count = (n: number) => n.toLocaleString("en-US");
export const percent = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : "—");
const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;
const average = (total: number, n: number) => (n > 0 ? (total / n).toFixed(1) : "—");

const longDateFormat = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", year: "numeric", month: "long", day: "numeric" });
const shortDateFormat = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", year: "numeric", month: "short", day: "numeric" });
const isoDate = (date: Date) => date.toISOString().slice(0, 10);
const fromIso = (iso: string) => new Date(`${iso}T00:00:00Z`);
const shortDate = (date: Date) => shortDateFormat.format(date);
const shortIso = (iso: string | null) => (iso ? shortDate(fromIso(iso)) : "not on file");

function dateRange(start: Date, end: Date | null) {
  if (!end || isoDate(end) === isoDate(start)) return shortDate(start);
  return `${shortDate(start)} – ${shortDate(end)}`;
}

export const RECEIPT_KIND_LABELS: Record<string, string> = {
  DONATION: "Donations",
  DUES: "Dues",
  CAMPING: "Camping",
  EVENT: "Events",
  OTHER: "Other",
};

export const SPECIAL_AWARD_LABELS: Record<string, string> = {
  RELIGIOUS_EMBLEM: "Religious emblems",
  RECRUITER: "Recruiter strips",
  PACK_AWARD: "Pack awards",
  OTHER: "Other awards",
};

const STATE_ORDER: TrainingState[] = ["current", "soon", "expired", "notSet"];

function table(
  title: string,
  columns: { label: string; numeric?: boolean; width?: number }[],
  rows: string[][],
  empty: string,
  total?: string[],
): YearEndTable {
  return {
    kind: "table",
    title,
    columns: columns.map((c) => c.label),
    numeric: columns.map((c) => c.numeric ?? false),
    widths: columns.map((c) => c.width ?? 1),
    rows,
    total: rows.length > 0 ? total : undefined,
    empty,
  };
}

// ---- The report ----

export function buildYearEndReport(facts: YearEndFacts): YearEndReport {
  const { today } = facts;
  const inProgress = today <= isoDate(facts.to);
  const through = inProgress ? fromIso(today) : facts.to;

  const scouts = facts.dens.flatMap((d) => d.scouts);
  const activeScouts = scouts.filter((s) => s.active);
  const newCount = scouts.filter((s) => s.isNew).length;
  const graduatedCount = facts.crossedOverTo.length;

  // ---- Membership ----
  const denRows = facts.dens.map((den) => {
    const paidKnown = den.scouts.filter((s) => s.active && s.duesPaid !== null);
    return [
      den.name,
      count(den.scouts.length),
      count(den.scouts.filter((s) => s.isNew).length),
      count(den.scouts.filter((s) => !s.isNew).length),
      count(den.scouts.filter((s) => s.active).length),
      percent(den.presentCount, den.takenCount),
      paidKnown.length > 0 ? `${paidKnown.filter((s) => s.duesPaid).length} of ${paidKnown.length}` : "—",
    ];
  });
  const totalPresent = facts.dens.reduce((sum, d) => sum + d.presentCount, 0);
  const totalTaken = facts.dens.reduce((sum, d) => sum + d.takenCount, 0);
  const paidKnownAll = activeScouts.filter((s) => s.duesPaid !== null);

  const destinations = new Map<string, number>();
  for (const to of facts.crossedOverTo) {
    const key = to?.trim() || "Not recorded";
    destinations.set(key, (destinations.get(key) ?? 0) + 1);
  }

  const membership: YearEndSection = {
    key: "membership",
    title: "Membership",
    note:
      "Scouts are everyone enrolled in one of this year's dens, including any who have since left or graduated. " +
      "New means not in any den in an earlier year. Attendance is Friday nights present out of nights attendance was taken.",
    blocks: [
      {
        kind: "stats",
        stats: [
          { label: "Scouts enrolled", value: count(scouts.length) },
          { label: "New this year", value: count(newCount) },
          { label: "Returning", value: count(scouts.length - newCount) },
          { label: "Active today", value: count(activeScouts.length) },
          { label: "Graduated (Arrow of Light)", value: count(graduatedCount) },
        ],
      },
      table(
        "Dens",
        [
          { label: "Den", width: 2.2 },
          { label: "Scouts", numeric: true },
          { label: "New", numeric: true },
          { label: "Returning", numeric: true },
          { label: "Active", numeric: true },
          { label: "Attendance", numeric: true },
          { label: "Dues paid", numeric: true, width: 1.1 },
        ],
        denRows,
        "No dens in this scouting year.",
        [
          "All dens",
          count(scouts.length),
          count(newCount),
          count(scouts.length - newCount),
          count(activeScouts.length),
          percent(totalPresent, totalTaken),
          paidKnownAll.length > 0 ? `${paidKnownAll.filter((s) => s.duesPaid).length} of ${paidKnownAll.length}` : "—",
        ],
      ),
      ...(graduatedCount > 0
        ? [
            table(
              "Crossed over",
              [{ label: "To", width: 3 }, { label: "Scouts", numeric: true }],
              [...destinations.entries()]
                .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
                .map(([to, n]) => [to, count(n)]),
              "",
            ),
          ]
        : []),
    ],
  };

  // ---- Leaders & Youth Protection (as of today, not the year's end: only the latest dates are kept) ----
  const leaderStates = facts.leaders.map((l) => {
    const yptExpiry = l.yptCompletedOn ? yptExpiresOn(l.yptCompletedOn) : null;
    return {
      ...l,
      yptExpiry,
      ypt: trainingState(yptExpiry, today),
      registration: trainingState(l.registrationExpiresOn, today),
    };
  });
  const sortedLeaders = [...leaderStates].sort(
    (a, b) => (a.section === b.section ? 0 : a.section === "COMMITTEE" ? -1 : 1) || a.name.localeCompare(b.name),
  );
  const leaderCell = (state: TrainingState, iso: string | null, verb: string) =>
    state === "notSet" ? TRAINING_STATE_LABELS.notSet : `${TRAINING_STATE_LABELS[state]} (${verb} ${shortIso(iso)})`;
  const yptCurrent = leaderStates.filter((l) => l.ypt === "current" || l.ypt === "soon").length;
  const regCurrent = leaderStates.filter((l) => l.registration === "current" || l.registration === "soon").length;
  const activeScoutStates = activeScouts.map((s) => trainingState(s.registrationExpiresOn, today));

  const leaders: YearEndSection = {
    key: "leaders",
    title: "Leaders & Youth Protection",
    note:
      `Everyone on the Committee & Leaders list today. Youth Protection and registration are as of ${longDateFormat.format(fromIso(today))}, ` +
      "from the Training & Registration page; Expires Soon means within 30 days and still counts as current.",
    blocks: [
      {
        kind: "stats",
        stats: [
          { label: "Adult volunteers", value: count(leaderStates.length) },
          { label: "Committee", value: count(leaderStates.filter((l) => l.section === "COMMITTEE").length) },
          { label: "Pack & den leaders", value: count(leaderStates.filter((l) => l.section === "LEADERS").length) },
          {
            label: "Youth Protection current",
            value: percent(yptCurrent, leaderStates.length),
            detail: `${yptCurrent} of ${leaderStates.length}`,
          },
          {
            label: "Leader registration current",
            value: percent(regCurrent, leaderStates.length),
            detail: `${regCurrent} of ${leaderStates.length}`,
          },
        ],
      },
      table(
        "Committee & Leaders",
        [
          { label: "Name", width: 1.4 },
          { label: "Positions", width: 1.8 },
          { label: "Youth Protection", width: 1.6 },
          { label: "Registration", width: 1.6 },
        ],
        sortedLeaders.map((l) => [
          l.name,
          l.positions.join(", ") || (l.section === "COMMITTEE" ? "Committee" : "Leader"),
          leaderCell(l.ypt, l.yptExpiry, l.ypt === "expired" ? "expired" : "valid through"),
          leaderCell(l.registration, l.registrationExpiresOn, l.registration === "expired" ? "expired" : "through"),
        ]),
        "Nobody is on the Committee & Leaders list.",
      ),
      table(
        "Scout registration (active scouts)",
        [{ label: "Status", width: 3 }, { label: "Scouts", numeric: true }],
        STATE_ORDER.map((state) => [TRAINING_STATE_LABELS[state], count(activeScoutStates.filter((s) => s === state).length)]),
        "No active scouts.",
        ["Total", count(activeScoutStates.length)],
      ),
    ],
  };

  // ---- Advancement ----
  const records = facts.advancement.records;
  const completed = records.filter((r) => r.completedInYear).length;
  const awarded = records.filter((r) => r.awardedInYear).length;
  const awaiting = records.filter((r) => r.awaitingAward).length;
  const specialsInYear = facts.advancement.specialAwards;
  const rankRows = RANK_ORDER.map((rank) => {
    const forRank = records.filter((r) => r.rank === rank);
    return {
      rank,
      completed: forRank.filter((r) => r.completedInYear).length,
      awarded: forRank.filter((r) => r.awardedInYear).length,
      badges: facts.advancement.rankBadges.filter((b) => b === rank).length,
    };
  }).filter((r) => r.completed + r.awarded + r.badges > 0 || facts.dens.some((d) => d.rank === r.rank));
  const specialCounts = new Map<string, number>();
  for (const s of specialsInYear) specialCounts.set(s.category, (specialCounts.get(s.category) ?? 0) + 1);

  const advancement: YearEndSection = {
    key: "advancement",
    title: "Advancement",
    note:
      "Counted by the dates leaders entered: an adventure counts in the year it was completed, and again under " +
      "Awarded in the year its badge was handed out. Rank badges count in the year they were presented.",
    blocks: [
      {
        kind: "stats",
        stats: [
          { label: "Adventures completed", value: count(completed) },
          { label: "Adventure badges awarded", value: count(awarded) },
          { label: "Rank badges awarded", value: count(facts.advancement.rankBadges.length) },
          { label: "Special awards earned", value: count(specialsInYear.length) },
          { label: "Completed, not yet awarded", value: count(awaiting) },
        ],
      },
      table(
        "By rank",
        [
          { label: "Rank", width: 1.6 },
          { label: "Adventures completed", numeric: true, width: 1.3 },
          { label: "Adventures awarded", numeric: true, width: 1.3 },
          { label: "Rank badges awarded", numeric: true, width: 1.3 },
        ],
        rankRows.map((r) => [RANK_INFO[r.rank].label, count(r.completed), count(r.awarded), count(r.badges)]),
        "No advancement recorded this year.",
        ["Total", count(completed), count(awarded), count(facts.advancement.rankBadges.length)],
      ),
      ...(specialsInYear.length > 0
        ? [
            table(
              "Special awards",
              [{ label: "Award", width: 3 }, { label: "Earned", numeric: true }],
              [...specialCounts.entries()].map(([category, n]) => [SPECIAL_AWARD_LABELS[category] ?? category, count(n)]),
              "",
              ["Total", count(specialsInYear.length)],
            ),
          ]
        : []),
    ],
  };

  // ---- Attendance ----
  const att = facts.attendance;
  const attendance: YearEndSection = {
    key: "attendance",
    title: "Attendance",
    note: "Friday pack meetings with attendance taken; Scout Sundays and No Meeting nights are left out. Each den's rate is under Membership.",
    blocks: [
      {
        kind: "stats",
        stats: [
          { label: "Meetings with attendance", value: count(att.scoutMeetings) },
          { label: "Scout attendance rate", value: percent(att.scoutPresent, att.scoutListed) },
          { label: "Average scouts per meeting", value: average(att.scoutPresent, att.scoutMeetings) },
          { label: "Total scout check-ins", value: count(att.scoutPresent) },
          { label: "Average leaders per meeting", value: average(att.leaderPresent, att.leaderMeetings) },
        ],
      },
    ],
  };

  // ---- Events & Trips ----
  const slipEvents = facts.events.filter((e) => e.slipsRequired);
  const slipsNeeded = slipEvents.reduce((sum, e) => sum + e.scoutsRegistered, 0);
  const slipsSigned = slipEvents.reduce((sum, e) => sum + e.slipsSigned, 0);
  const consent = (group: ConsentGroup) => activeScouts.filter((s) => s.consent === group).length;
  const upcoming = (date: Date) => (isoDate(date) > today ? " (upcoming)" : "");

  const events: YearEndSection = {
    key: "events",
    title: "Events & Trips",
    note: "Events dated in this scouting year, and the trip pages (Camp Conron, Cyclones Overnight) whose first day falls in it.",
    blocks: [
      {
        kind: "stats",
        stats: [
          { label: "Events", value: count(facts.events.length) },
          { label: "Trips", value: count(facts.trips.length) },
          { label: "Scout registrations", value: count(facts.events.reduce((sum, e) => sum + e.scoutsRegistered, 0)) },
          {
            label: "Permission slips signed",
            value: slipsNeeded > 0 ? percent(slipsSigned, slipsNeeded) : "—",
            detail: slipsNeeded > 0 ? `${slipsSigned} of ${slipsNeeded}` : "none required",
          },
          {
            label: "Photo consent on file",
            value: percent(consent("consented") + consent("declined"), activeScouts.length),
            detail: `${consent("consented")} consented, ${consent("declined")} declined, ${consent("unanswered")} not answered`,
          },
        ],
      },
      table(
        "Events",
        [
          { label: "Date", width: 1.3 },
          { label: "Event", width: 2.4 },
          { label: "Scouts", numeric: true, width: 0.8 },
          { label: "Guests", numeric: true, width: 0.8 },
          { label: "Permission slips", numeric: true, width: 1.1 },
        ],
        facts.events.map((e) => [
          shortDate(e.date) + upcoming(e.date),
          e.title,
          count(e.scoutsRegistered),
          count(e.guestAdults + e.guestChildren),
          e.slipsRequired ? `${e.slipsSigned} of ${e.scoutsRegistered}` : "—",
        ]),
        "No events dated in this scouting year.",
        [
          "",
          plural(facts.events.length, "event"),
          count(facts.events.reduce((sum, e) => sum + e.scoutsRegistered, 0)),
          count(facts.events.reduce((sum, e) => sum + e.guestAdults + e.guestChildren, 0)),
          slipsNeeded > 0 ? `${slipsSigned} of ${slipsNeeded}` : "—",
        ],
      ),
      table(
        "Trips",
        [
          { label: "Dates", width: 1.6 },
          { label: "Trip", width: 2.2 },
          { label: "Families", numeric: true, width: 0.8 },
          { label: "People", numeric: true, width: 0.8 },
        ],
        facts.trips.map((t) => [dateRange(t.startDate, t.endDate) + upcoming(t.startDate), t.title, count(t.families), count(t.people)]),
        "No trips in this scouting year.",
      ),
    ],
  };

  // ---- Finances ----
  const d = facts.dues;
  const eventOwed = facts.events.reduce((sum, e) => sum + e.owedCents, 0);
  const eventCollected = facts.events.reduce((sum, e) => sum + e.collectedCents, 0);
  const tripCollected = facts.trips.reduce((sum, t) => sum + t.collectedCents, 0);
  const tripExpenses = facts.trips.reduce((sum, t) => sum + t.netExpenseCents, 0);
  const raffleShare = facts.raffles.reduce((sum, r) => sum + r.packShareCents, 0);
  const receiptKinds = new Map<string, { n: number; cents: number }>();
  for (const r of facts.receipts) {
    const k = receiptKinds.get(r.kind) ?? { n: 0, cents: 0 };
    receiptKinds.set(r.kind, { n: k.n + 1, cents: k.cents + r.amountCents });
  }

  const finances: YearEndSection = {
    key: "finances",
    title: "Finances",
    note:
      "Money recorded in the portal for this scouting year: dues toward this season, and payments on its events, trips and raffles. " +
      (facts.ledger
        ? "The Treasurer Ledger lines are the bank account's money in and out, moves between categories left out."
        : "Bank totals are on the Treasurer Ledger, not here."),
    blocks: [
      {
        kind: "stats",
        stats: [
          {
            label: "Dues collected",
            value: money(d.collectedCents),
            detail:
              d.totalDueCents === null
                ? "season fee not set"
                : `of ${money(d.totalDueCents)}; ${d.paidScoutCount} of ${d.activeScoutCount} active scouts paid`,
          },
          { label: "Dues outstanding", value: d.remainingCents === null ? "—" : money(d.remainingCents) },
          { label: "Event payments", value: money(eventCollected), detail: `of ${money(eventOwed)} owed` },
          { label: "Trip payments", value: money(tripCollected), detail: `${money(tripExpenses)} in trip expenses` },
          { label: "50/50 raffles kept", value: money(raffleShare), detail: plural(facts.raffles.length, "raffle") },
        ],
      },
      table(
        "Events",
        [
          { label: "Event", width: 2.6 },
          { label: "Owed", numeric: true },
          { label: "Collected", numeric: true },
          { label: "Outstanding", numeric: true },
        ],
        facts.events
          .filter((e) => e.owedCents > 0 || e.collectedCents > 0)
          .map((e) => [e.title, money(e.owedCents), money(e.collectedCents), money(Math.max(e.owedCents - e.collectedCents, 0))]),
        "No event money this year.",
        [
          "Total",
          money(eventOwed),
          money(eventCollected),
          money(facts.events.reduce((sum, e) => sum + Math.max(e.owedCents - e.collectedCents, 0), 0)),
        ],
      ),
      table(
        "Trips",
        [
          { label: "Trip", width: 2.6 },
          { label: "Collected", numeric: true },
          { label: "Expenses", numeric: true },
          { label: "Net", numeric: true },
        ],
        facts.trips.map((t) => [t.title, money(t.collectedCents), money(t.netExpenseCents), money(t.collectedCents - t.netExpenseCents)]),
        "No trips this year.",
        ["Total", money(tripCollected), money(tripExpenses), money(tripCollected - tripExpenses)],
      ),
      ...(facts.raffles.length > 0
        ? [
            table(
              "50/50 raffles",
              [
                { label: "Raffle", width: 2 },
                { label: "Boxes sold", numeric: true, width: 0.9 },
                { label: "Sales", numeric: true },
                { label: "Prize", numeric: true },
                { label: "Pack share", numeric: true },
              ],
              facts.raffles.map((r) => [
                r.drawingDate ? `${r.name} (${shortDate(r.drawingDate)})` : r.name,
                count(r.soldBoxes),
                money(r.salesCents),
                money(r.prizeCents),
                money(r.packShareCents),
              ]),
              "",
              [
                "Total",
                count(facts.raffles.reduce((s, r) => s + r.soldBoxes, 0)),
                money(facts.raffles.reduce((s, r) => s + r.salesCents, 0)),
                money(facts.raffles.reduce((s, r) => s + r.prizeCents, 0)),
                money(raffleShare),
              ],
            ),
          ]
        : []),
      table(
        "Receipts issued",
        [{ label: "Kind", width: 2.6 }, { label: "Receipts", numeric: true }, { label: "Amount", numeric: true }],
        Object.keys(RECEIPT_KIND_LABELS)
          .filter((kind) => receiptKinds.has(kind))
          .concat([...receiptKinds.keys()].filter((kind) => !(kind in RECEIPT_KIND_LABELS)))
          .map((kind) => [RECEIPT_KIND_LABELS[kind] ?? kind, count(receiptKinds.get(kind)!.n), money(receiptKinds.get(kind)!.cents)]),
        "No receipts dated in this scouting year.",
        ["Total", count(facts.receipts.length), money(facts.receipts.reduce((s, r) => s + r.amountCents, 0))],
      ),
      ...(facts.ledger
        ? [
            {
              kind: "stats" as const,
              title: "Treasurer Ledger",
              stats: [
                { label: "Money in", value: money(facts.ledger.inCents) },
                { label: "Money out", value: money(facts.ledger.outCents) },
                { label: "Net for the year", value: money(facts.ledger.inCents - facts.ledger.outCents) },
                { label: "Bank balance today", value: money(facts.ledger.bankBalanceCents) },
              ],
            },
            table(
              "Ledger by category",
              [
                { label: "Category", width: 2.6 },
                { label: "In", numeric: true },
                { label: "Out", numeric: true },
                { label: "Net", numeric: true },
              ],
              facts.ledger.categories.map((c) => [c.name, money(c.inCents), money(c.outCents), money(c.inCents - c.outCents)]),
              "No ledger lines in this scouting year.",
              [
                "Total",
                money(facts.ledger.inCents),
                money(facts.ledger.outCents),
                money(facts.ledger.inCents - facts.ledger.outCents),
              ],
            ),
          ]
        : []),
    ],
  };

  return {
    scoutingYear: facts.scoutingYear,
    periodLabel: `${longDateFormat.format(facts.from)} – ${longDateFormat.format(facts.to)}`,
    inProgress,
    throughLabel: longDateFormat.format(through),
    highlights: [
      { label: "Scouts", value: count(scouts.length), detail: `${newCount} new` },
      { label: "Adult volunteers", value: count(leaderStates.length) },
      { label: "Meetings", value: count(att.scoutMeetings), detail: `${percent(att.scoutPresent, att.scoutListed)} attendance` },
      { label: "Adventures completed", value: count(completed) },
      { label: "Rank badges", value: count(facts.advancement.rankBadges.length) },
      { label: "Events & trips", value: count(facts.events.length + facts.trips.length) },
    ],
    sections: [membership, leaders, advancement, attendance, events, finances],
  };
}

export function yearEndExportFilename(scoutingYear: string, ext: "pdf" | "csv") {
  return `pack376-year-end-report-${scoutingYear}.${ext}`;
}
