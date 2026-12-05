import "server-only";
import { prisma } from "@/lib/prisma";
import type { SessionPayload } from "@/lib/session";
import type { AdventureType, Rank } from "@/generated/prisma/enums";
import { RANK_INFO, RANK_ORDER } from "@/lib/rankConfig";
import { isDateOnlyString, toDateOnlyString, todayDateOnly } from "@/lib/dateOnly";
import { scoutingYearForDate } from "@/lib/attendanceSchedule";
import { assertAdvancementDenAccess, isAdvancementAuditEditor } from "@/lib/authorize";
import { buildRequirementTree } from "@/lib/requirementProgress";
import {
  AUDIT_STATUS_FILTERS,
  auditRank,
  auditRecord,
  rankBadgeName,
  rankItemId,
  rankLastEdited,
  rankProgress,
  isAuditStatusFilter,
  statusMatchesFilter,
  activeMark,
  lastEdited,
  summarizeRequirements,
  type AdvancementAuditRecord,
  type AuditRequirementInput,
  type AdvancementAuditStatus,
  type AuditStatusFilter,
} from "@/lib/advancementAuditRules";

/*
 * Loads Audits -> Advancement: every adventure record of the chosen season's
 * dens that the viewer may see, run through the checks in
 * advancementAuditRules.ts, then filtered and paged.
 *
 * The filtering happens here on the server, after the checks, because a
 * record's status depends on its dates and its Admin mark together — it isn't
 * a column the database could filter on. A pack's whole season is a few
 * thousand rows at most, which is quick to check in one pass.
 */

export const ADVANCEMENT_AUDIT_PAGE_SIZES = [25, 50, 100] as const;
export const DEFAULT_ADVANCEMENT_AUDIT_PAGE_SIZE = 25;
const MAX_QUERY_LENGTH = 80;

/** The filter and paging state, as read from the page's search params. */
export type AdvancementAuditFilters = {
  /** "2026-2027". */
  year: string;
  denId: string | null;
  rank: Rank | null;
  status: AuditStatusFilter;
  /** YYYY-MM-DD, on the completion date. */
  from: string | null;
  to: string | null;
  /** Scout or adventure name, any part of it. */
  q: string | null;
  page: number;
  pageSize: number;
};

export type AdvancementAuditSearchParams = Partial<
  Record<"year" | "denId" | "rank" | "status" | "from" | "to" | "q" | "page" | "per", string | string[]>
>;

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export function parseAdvancementAuditFilters(
  params: AdvancementAuditSearchParams,
  now: Date = new Date(),
): AdvancementAuditFilters {
  const year = one(params.year);
  const rank = one(params.rank);
  const status = one(params.status);
  const from = one(params.from);
  const to = one(params.to);
  const q = one(params.q)?.trim().slice(0, MAX_QUERY_LENGTH);
  const page = Number(one(params.page));
  const per = Number(one(params.per));
  const denId = one(params.denId);
  return {
    year: year && /^\d{4}-\d{4}$/.test(year) ? year : scoutingYearForDate(todayDateOnly(now)),
    denId: denId && denId.length <= 64 ? denId : null,
    rank: rank && (RANK_ORDER as string[]).includes(rank) ? (rank as Rank) : null,
    status: isAuditStatusFilter(status) ? status : "all",
    from: from && isDateOnlyString(from) ? from : null,
    to: to && isDateOnlyString(to) ? to : null,
    q: q || null,
    page: Number.isInteger(page) && page > 0 ? page : 1,
    pageSize: (ADVANCEMENT_AUDIT_PAGE_SIZES as readonly number[]).includes(per)
      ? per
      : DEFAULT_ADVANCEMENT_AUDIT_PAGE_SIZE,
  };
}

/** The filters as a query string — for links, the export buttons and the redirect after an action. */
export function advancementAuditQuery(
  filters: AdvancementAuditFilters,
  overrides: Partial<AdvancementAuditFilters> = {},
): URLSearchParams {
  const f = { ...filters, ...overrides };
  const query = new URLSearchParams();
  query.set("year", f.year);
  if (f.denId) query.set("denId", f.denId);
  if (f.rank) query.set("rank", f.rank);
  if (f.status !== "all") query.set("status", f.status);
  if (f.from) query.set("from", f.from);
  if (f.to) query.set("to", f.to);
  if (f.q) query.set("q", f.q);
  if (f.page > 1) query.set("page", String(f.page));
  if (f.pageSize !== DEFAULT_ADVANCEMENT_AUDIT_PAGE_SIZE) query.set("per", String(f.pageSize));
  return query;
}

export type AdvancementAuditMetrics = {
  /** Records checked (after the den, rank, date and name filters). */
  audited: number;
  /** Flagged or marked for correction — still waiting on someone. */
  needsReview: number;
  /** Of those, the ones an Admin sent back to the den leader. */
  needsCorrection: number;
  /** Every record that failed a check, including the resolved ones. */
  discrepancies: number;
  /** Complete, clean dates, badge not yet handed out. */
  readyForAward: number;
  /** Scouts who have finished their rank badge itself. */
  scoutsRankEarned: number;
};

/**
 * Which dens the viewer may audit: every den for Admin and Junior Admin, none
 * for anyone else (Den Leaders lost the audit page 2026-12-05). Pending Awards
 * passes its own `denIds`, so a Den Leader still reads their own dens there.
 */
function auditDenIds(session: SessionPayload): "all" | string[] {
  return isAdvancementAuditEditor(session) ? "all" : [];
}

function denScope(denIds: "all" | string[], year: string) {
  return denIds === "all" ? { scoutingYear: year } : { scoutingYear: year, id: { in: denIds } };
}

/** "Wolf Den", "Bear B Den" — the season is already chosen on the page, so it's left off. */
function shortDenName(rank: Rank, label: string) {
  return `${RANK_INFO[rank].label}${label ? ` ${label}` : ""} Den`;
}

const pairKey = (scoutId: string, adventureId: string) => `${scoutId}\u0000${adventureId}`;

/**
 * Each scout's requirement checks on each adventure, summed up for the audit
 * checks. Keyed by scout + adventure; an adventure with no requirements on
 * file has no entry. The audit page and the Resolve action both use this, so
 * a mark is pinned to the same "last edited" time the page judges it by.
 */
export async function loadRequirementAuditInputs(
  pairs: readonly { scoutId: string; adventureId: string }[],
): Promise<Map<string, AuditRequirementInput>> {
  const result = new Map<string, AuditRequirementInput>();
  if (pairs.length === 0) return result;
  // Deduped: a repeated id in a Prisma `in:` list breaks included relations (adapter-pg).
  const adventureIds = [...new Set(pairs.map((p) => p.adventureId))];
  const scoutIds = [...new Set(pairs.map((p) => p.scoutId))];

  const [adventures, checks] = await Promise.all([
    prisma.adventure.findMany({
      where: { id: { in: adventureIds } },
      select: {
        id: true,
        requirementsNote: true,
        requirementsPick: true,
        requirements: {
          select: { id: true, parentId: true, code: true, text: true, pick: true, isGroup: true, sortOrder: true },
        },
      },
    }),
    prisma.requirementRecord.findMany({
      where: { scoutId: { in: scoutIds }, requirement: { adventureId: { in: adventureIds } } },
      select: {
        scoutId: true,
        requirementId: true,
        completed: true,
        completedDate: true,
        updatedAt: true,
        requirement: { select: { adventureId: true } },
      },
    }),
  ]);

  const checksByPair = new Map<string, typeof checks>();
  for (const check of checks) {
    const key = pairKey(check.scoutId, check.requirement.adventureId);
    checksByPair.set(key, [...(checksByPair.get(key) ?? []), check]);
  }
  const adventureById = new Map(
    adventures
      .filter((a) => a.requirements.length > 0)
      .map((a) => [a.id, { ...a, tree: buildRequirementTree(a.requirements) }]),
  );

  for (const { scoutId, adventureId } of pairs) {
    const adventure = adventureById.get(adventureId);
    if (!adventure) continue;
    const key = pairKey(scoutId, adventureId);
    result.set(
      key,
      summarizeRequirements(
        adventure.tree,
        adventure.requirementsPick,
        adventure.requirementsNote !== null,
        checksByPair.get(key) ?? [],
      ),
    );
  }
  return result;
}

export function requirementAuditInputFor(
  inputs: Map<string, AuditRequirementInput>,
  scoutId: string,
  adventureId: string,
): AuditRequirementInput | null {
  return inputs.get(pairKey(scoutId, adventureId)) ?? null;
}

/**
 * Every record in scope that passes the den, rank, date and name filters, checked, sorted, unpaged.
 *
 * `denIds` widens or narrows which dens are read; it defaults to the audit's
 * own rule (every den for an audit editor, none for anyone else).
 * Pending Awards passes its own (Committee Members see every den there), so
 * both pages judge "Ready for award" with this one function.
 */
export async function loadAdvancementAudit(
  session: SessionPayload,
  filters: AdvancementAuditFilters,
  {
    denIds = auditDenIds(session),
    scope = "season",
  }: {
    denIds?: "all" | string[];
    /**
     * "season" (the audit page): the chosen year's dens, each listing every
     * active scout enrolled in it that year, judged on that den's rank.
     * "current" (Pending Awards): the viewer's dens of any year with active
     * scouts in them now, each scout judged on every rank they've been
     * enrolled in — so a den promoted over the summer, and a Lion adventure
     * still waiting for its award in the Tiger year, both show up.
     */
    scope?: "season" | "current";
  } = {},
) {
  const today = todayDateOnly();
  const scoutInclude = {
    enrollments: { select: { den: { select: { rank: true, scoutingYear: true } } } },
    records: {
      include: {
        adventure: true,
        updatedByUser: { select: { displayName: true } },
        completedByUser: { select: { displayName: true } },
        awardedByUser: { select: { displayName: true } },
        auditMark: { include: { markedByUser: { select: { displayName: true } } } },
      },
    },
    rankAwards: {
      include: {
        updatedByUser: { select: { displayName: true } },
        auditMark: { include: { markedByUser: { select: { displayName: true } } } },
      },
    },
    rankBadgeTracking: { select: { rank: true, purchasedAt: true } },
  } as const;

  const [denRows, yearRows] = await Promise.all([
    scope === "season"
      ? prisma.den
          .findMany({
            where: denScope(denIds, filters.year),
            orderBy: [{ rank: "asc" }, { label: "asc" }],
            include: {
              enrollments: {
                where: { scout: { active: true } },
                include: { scout: { include: scoutInclude } },
              },
            },
          })
          .then((rows) => rows.map(({ enrollments, ...den }) => ({ ...den, scouts: enrollments.map((e) => e.scout) })))
      : prisma.den.findMany({
          where: {
            ...(denIds === "all" ? {} : { id: { in: denIds } }),
            scouts: { some: { active: true } },
          },
          orderBy: [{ rank: "asc" }, { scoutingYear: "desc" }, { label: "asc" }],
          include: { scouts: { where: { active: true }, include: scoutInclude } },
        }),
    prisma.den.findMany({
      where: denIds === "all" ? {} : { id: { in: denIds } },
      distinct: ["scoutingYear"],
      select: { scoutingYear: true },
      orderBy: { scoutingYear: "desc" },
    }),
  ]);
  const byFirstName = (a: { firstName: string; lastName: string }, b: { firstName: string; lastName: string }) =>
    a.firstName.localeCompare(b.firstName) || a.lastName.localeCompare(b.lastName);
  const dens = denRows.map((den) => ({ ...den, scouts: [...den.scouts].sort(byFirstName) }));
  // Over the summer the viewer's dens can span two seasons ("Tiger" last year, "Wolf" this year);
  // the year is added to tell same-named dens apart.
  const severalYears = new Set(dens.map((d) => d.scoutingYear)).size > 1;
  const denLabel = (den: { rank: Rank; label: string; scoutingYear: string }) =>
    severalYears ? `${shortDenName(den.rank, den.label)} ${den.scoutingYear}` : shortDenName(den.rank, den.label);

  /*
   * What gets judged: one unit per (den, scout, rank). The row is filed under
   * `den`; `scoutingYear` is the season the rank was held in, which the
   * program-year check compares dates against.
   */
  type Unit = { den: (typeof dens)[number]; scout: (typeof dens)[number]["scouts"][number]; rank: Rank; scoutingYear: string };
  const units: Unit[] = [];
  for (const den of dens) {
    for (const scout of den.scouts) {
      if (scope === "season") {
        units.push({ den, scout, rank: den.rank, scoutingYear: den.scoutingYear });
        continue;
      }
      const yearOfRank = new Map<Rank, string>([[den.rank, den.scoutingYear]]);
      for (const e of scout.enrollments) {
        if (e.den.rank === den.rank) continue;
        const seen = yearOfRank.get(e.den.rank);
        if (!seen || e.den.scoutingYear > seen) yearOfRank.set(e.den.rank, e.den.scoutingYear);
      }
      for (const [rank, scoutingYear] of [...yearOfRank].sort((a, b) => RANK_ORDER.indexOf(a[0]) - RANK_ORDER.indexOf(b[0]))) {
        units.push({ den, scout, rank, scoutingYear });
      }
    }
  }

  const ranks = Array.from(new Set(units.map((u) => u.rank)));
  const adventures = await prisma.adventure.findMany({
    where: { rank: { in: ranks } },
    select: { id: true, rank: true, type: true, sortOrder: true },
  });
  const adventuresByRank = new Map<Rank, { id: string; type: AdventureType }[]>();
  for (const adventure of adventures) {
    adventuresByRank.set(adventure.rank, [...(adventuresByRank.get(adventure.rank) ?? []), adventure]);
  }

  const requirementInputs = await loadRequirementAuditInputs(
    units.flatMap(({ scout, rank }) =>
      scout.records.filter((r) => r.adventure.rank === rank).map((r) => ({ scoutId: scout.id, adventureId: r.adventureId })),
    ),
  );

  const needle = filters.q?.toLowerCase() ?? null;
  const todayString = toDateOnlyString(today) as string;
  const from = filters.from ? new Date(`${filters.from}T00:00:00Z`) : null;
  const to = filters.to ? new Date(`${filters.to}T00:00:00Z`) : null;

  const rows: AdvancementAuditRecord[] = [];
  const sortOrder = new Map<string, number>();
  let scoutsRankEarned = 0;

  for (const { den, scout, rank, scoutingYear } of units) {
    if (filters.denId && den.id !== filters.denId) continue;
    if (filters.rank && rank !== filters.rank) continue;
    // A carried-over rank (Pending Awards) names its rank beside the current den: "Tiger · Lion".
    const denName = rank === den.rank ? denLabel(den) : `${denLabel(den)} · ${RANK_INFO[rank].label}`;

    {
      const scoutName = `${scout.firstName} ${scout.lastName}`.trim();
      // Only this rank's adventures: the checklist never shows another
      // rank's, so a stray one couldn't be fixed from the den page anyway.
      const records = scout.records.filter((r) => r.adventure.rank === rank);

      const progress = rankProgress(
        adventuresByRank.get(rank) ?? [],
        records.map((r) => ({ adventureId: r.adventureId, completed: r.completed, completedDate: toDateOnlyString(r.completedDate) })),
      );
      if (progress.earned) scoutsRankEarned += 1;

      // The rank badge itself: one row once it's earned or awarded. A prior or
      // transfer rank has no adventures behind it to check, so it isn't audited.
      const award = scout.rankAwards.find((a) => a.rank === rank) ?? null;
      const badgeName = rankBadgeName(RANK_INFO[rank].label);
      const inDates =
        (!filters.from || (!!progress.earnedDate && progress.earnedDate >= filters.from)) &&
        (!filters.to || (!!progress.earnedDate && progress.earnedDate <= filters.to));
      const nameMatch = !needle || scoutName.toLowerCase().includes(needle) || badgeName.toLowerCase().includes(needle);
      if (inDates && nameMatch && award?.origin !== "PRIOR_OR_TRANSFER") {
        const rankInput = {
          earned: progress.earned,
          earnedDate: progress.earnedDate,
          awardedDate: toDateOnlyString(award?.awardedDate ?? null),
          updatedAt: award ? rankLastEdited(award.updatedAt, records) : rankLastEdited(new Date(0), records),
          mark: award?.auditMark
            ? { kind: award.auditMark.kind, recordUpdatedAt: award.auditMark.recordUpdatedAt }
            : null,
        };
        const result = auditRank(rankInput, todayString);
        if (result) {
          const mark = activeMark(rankInput) && award?.auditMark ? award.auditMark : null;
          const recordId = award ? `rank:${award.id}` : `rank-pending:${scout.id}`;
          rows.push({
            kind: "rank",
            recordId,
            scoutId: scout.id,
            scoutName,
            scouterId: scout.scouterId,
            denId: den.id,
            denName,
            rank,
            adventureId: rankItemId(rank),
            adventureName: badgeName,
            adventureType: null,
            sortOrder: -1,
            completed: progress.earned,
            completedDate: progress.earnedDate,
            awardedDate: rankInput.awardedDate,
            enteredBy: award?.updatedByUser?.displayName ?? null,
            completedBy: null,
            awardedBy: award?.updatedByUser?.displayName ?? null,
            updatedAt: rankInput.updatedAt,
            status: result.status,
            discrepancies: result.discrepancies,
            mark: mark
              ? { kind: mark.kind, note: mark.note, by: mark.markedByUser?.displayName ?? null, at: mark.createdAt }
              : null,
            note: award?.note ?? null,
            purchasedAt: toDateOnlyString(scout.rankBadgeTracking.find((t) => t.rank === rank)?.purchasedAt ?? null),
          });
          sortOrder.set(recordId, -1);
        }
      }

      for (const record of records) {
        if (from && (!record.completedDate || record.completedDate < from)) continue;
        if (to && (!record.completedDate || record.completedDate > to)) continue;
        if (needle && !scoutName.toLowerCase().includes(needle) && !record.adventure.name.toLowerCase().includes(needle)) {
          continue;
        }

        const markInput = record.auditMark
          ? { kind: record.auditMark.kind, recordUpdatedAt: record.auditMark.recordUpdatedAt }
          : null;
        const requirements = requirementAuditInputFor(requirementInputs, scout.id, record.adventureId);
        const updatedAt = lastEdited(record.updatedAt, requirements);
        const input = {
          completed: record.completed,
          completedDate: record.completedDate,
          awardedDate: record.awardedDate,
          updatedAt,
          scoutingYear,
          mark: markInput,
          requirements,
        };
        const result = auditRecord(input, today);
        if (!result) continue;
        const mark = activeMark(input) && record.auditMark ? record.auditMark : null;

        rows.push({
          kind: "adventure",
          recordId: record.id,
          scoutId: scout.id,
          scoutName,
          scouterId: scout.scouterId,
          denId: den.id,
          denName,
          rank,
          adventureId: record.adventureId,
          adventureName: record.adventure.name,
          adventureType: record.adventure.type,
          sortOrder: record.adventure.sortOrder,
          completed: record.completed,
          completedDate: toDateOnlyString(record.completedDate),
          awardedDate: toDateOnlyString(record.awardedDate),
          enteredBy: record.updatedByUser?.displayName ?? null,
          completedBy: record.completed ? (record.completedByUser?.displayName ?? null) : null,
          awardedBy: record.awardedDate ? (record.awardedByUser?.displayName ?? null) : null,
          updatedAt,
          status: result.status,
          discrepancies: result.discrepancies,
          mark: mark
            ? { kind: mark.kind, note: mark.note, by: mark.markedByUser?.displayName ?? null, at: mark.createdAt }
            : null,
          note: record.note,
          purchasedAt: toDateOnlyString(record.purchasedAt),
        });
        sortOrder.set(record.id, record.adventure.sortOrder);
      }
    }
  }

  const metrics: AdvancementAuditMetrics = {
    audited: rows.length,
    needsReview: rows.filter((r) => statusMatchesFilter(r.status, "review")).length,
    needsCorrection: rows.filter((r) => r.status === "NEEDS_CORRECTION").length,
    discrepancies: rows.filter((r) => r.discrepancies.length > 0).length,
    readyForAward: rows.filter((r) => r.status === "READY_FOR_AWARD").length,
    scoutsRankEarned,
  };

  // What needs a person first, then by den, scout and the checklist's own order.
  const priority: Record<AdvancementAuditStatus, number> = {
    NEEDS_CORRECTION: 0,
    FLAGGED: 1,
    READY_FOR_AWARD: 2,
    RESOLVED: 3,
    AWARDED: 4,
  };
  const denOrder = new Map(dens.map((d, i) => [d.id, i]));
  const matching = rows
    .filter((r) => statusMatchesFilter(r.status, filters.status))
    .sort(
      (a, b) =>
        priority[a.status] - priority[b.status] ||
        (denOrder.get(a.denId) ?? 0) - (denOrder.get(b.denId) ?? 0) ||
        a.scoutName.localeCompare(b.scoutName) ||
        (sortOrder.get(a.recordId) ?? 0) - (sortOrder.get(b.recordId) ?? 0),
    );

  return {
    records: matching,
    metrics,
    dens: dens.map((d) => ({ id: d.id, name: denLabel(d), rank: d.rank })),
    years: Array.from(new Set([filters.year, ...yearRows.map((r) => r.scoutingYear)])).sort().reverse(),
  };
}

/**
 * The "needs correction" notes an Admin or Junior Admin left on the audit page
 * that still apply to one den's active scouts — shown to the Den Leader on
 * their den page, since Den Leaders no longer open the audit page itself
 * (2026-12-05). Same rules as the audit: a note stops counting once the record
 * is saved again, and every rank a scout in the den has held is covered (the
 * "current" scope Pending Awards uses). Throws for a viewer without that den.
 */
export async function loadDenCorrectionNotes(session: SessionPayload, denId: string, now: Date = new Date()) {
  assertAdvancementDenAccess(session, denId);
  const year = scoutingYearForDate(todayDateOnly(now));
  const { records } = await loadAdvancementAudit(
    session,
    parseAdvancementAuditFilters({ year, status: "review" }, now),
    { denIds: [denId], scope: "current" },
  );
  return records
    .filter((r) => r.status === "NEEDS_CORRECTION" && r.mark)
    .map((r) => ({
      recordId: r.recordId,
      scoutId: r.scoutId,
      scoutName: r.scoutName,
      rank: r.rank,
      itemName: r.adventureName,
      discrepancies: r.discrepancies,
      note: r.mark!.note,
      by: r.mark!.by,
      at: r.mark!.at,
    }));
}

export type DenCorrectionNote = Awaited<ReturnType<typeof loadDenCorrectionNotes>>[number];

/** One page of the audit. */
export async function getAdvancementAuditPage(session: SessionPayload, filters: AdvancementAuditFilters) {
  const { records, ...rest } = await loadAdvancementAudit(session, filters);
  const total = records.length;
  const pageCount = Math.max(1, Math.ceil(total / filters.pageSize));
  const page = Math.min(filters.page, pageCount);
  const start = (page - 1) * filters.pageSize;
  return { ...rest, records: records.slice(start, start + filters.pageSize), total, page, pageCount };
}

export type AdvancementHistoryEntry = { at: Date; who: string; text: string };

/**
 * The change history of each record on the page, from the audit log: the
 * leader's saves of that adventure (before -> after), and every Admin mark.
 * Goes back as far as the log keeps advancement entries (ADVANCEMENT_AUDIT_RETENTION_MONTHS).
 */
export async function getAdvancementHistory(
  records: Pick<AdvancementAuditRecord, "recordId" | "scoutId" | "adventureName">[],
): Promise<Map<string, AdvancementHistoryEntry[]>> {
  const history = new Map<string, AdvancementHistoryEntry[]>(records.map((r) => [r.recordId, []]));
  if (records.length === 0) return history;

  const entries = await prisma.auditLog.findMany({
    where: {
      OR: [
        { action: "advancement.update", entityType: "Scout", entityId: { in: [...new Set(records.map((r) => r.scoutId))] } },
        {
          action: { startsWith: "advancement.audit." },
          entityType: "AdvancementRecord",
          entityId: { in: records.map((r) => r.recordId) },
        },
        // A rank badge's marks are logged against its ScoutRankAward ("rank:<id>" on the page).
        {
          action: { startsWith: "advancement.audit." },
          entityType: "ScoutRankAward",
          entityId: { in: records.flatMap((r) => (r.recordId.startsWith("rank:") ? [r.recordId.slice(5)] : [])) },
        },
      ],
    },
    orderBy: { createdAt: "desc" },
    take: 2000,
    select: { createdAt: true, actorDisplayName: true, action: true, entityId: true, summary: true, details: true },
  });

  for (const entry of entries) {
    if (entry.action === "advancement.update") {
      const details = Array.isArray(entry.details) ? (entry.details as { label?: unknown; from?: unknown; to?: unknown }[]) : [];
      for (const record of records) {
        if (record.scoutId !== entry.entityId) continue;
        for (const detail of details) {
          // The adventure itself, or one of its requirements ("Bear Habitat · requirement 3").
          const label = typeof detail?.label === "string" ? detail.label : "";
          if (label !== record.adventureName && !label.startsWith(`${record.adventureName} · requirement `)) continue;
          history.get(record.recordId)?.push({
            at: entry.createdAt,
            who: entry.actorDisplayName,
            text: `${label === record.adventureName ? "" : `Requirement ${label.slice(record.adventureName.length + " · requirement ".length)}: `}${String(detail.from)} → ${String(detail.to)}`,
          });
        }
      }
    } else if (entry.entityId) {
      const key = history.has(entry.entityId) ? entry.entityId : `rank:${entry.entityId}`;
      history.get(key)?.push({ at: entry.createdAt, who: entry.actorDisplayName, text: entry.summary });
    }
  }
  return history;
}

export const STATUS_FILTER_OPTIONS = Object.entries(AUDIT_STATUS_FILTERS) as [AuditStatusFilter, string][];
