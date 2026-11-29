import "server-only";
import { prisma } from "@/lib/prisma";
import { ELECTIVES_REQUIRED } from "@/lib/rankConfig";
import { toDateOnlyString } from "@/lib/dateOnly";
import type { AdventureType, Rank } from "@/generated/prisma/enums";
import type { RequirementRow } from "@/lib/requirementProgress";
import { loadRankStatuses, type ScoutRankStatus } from "@/lib/rankStatus";
import { enrolledInDen } from "@/lib/scoutEnrollment";
import { denDisplayName } from "@/lib/rankConfig";
import { formatDateOnly } from "@/lib/dateOnly";
import { SPECIAL_AWARD_CATEGORY_LABELS, type SpecialAwardView } from "@/lib/specialAwardRules";

/** One requirement as the card shows it: the official text plus this scout's check. */
export type ChecklistRequirement = RequirementRow & {
  completed: boolean;
  /** YYYY-MM-DD, or null when not checked. */
  completedDate: string | null;
};

export type ChecklistAdventure = {
  id: string;
  name: string;
  type: AdventureType;
  sortOrder: number;
  note: string | null;
  completed: boolean;
  /** YYYY-MM-DD, or null when never recorded — see @/lib/dateOnly. */
  completedDate: string | null;
  awardedDate: string | null;
  updatedAt: Date | null;
  updatedByUsername: string | null;
  /** Display names: who checked it off, and who recorded the award (see AdvancementRecord). */
  completedByName: string | null;
  awardedByName: string | null;
  /** The leader's note on this record ("Completed at Camp Conron"), or null. */
  recordNote: string | null;
  /** Another way to earn the adventure (a religious emblem), shown above its requirements. */
  requirementsNote: string | null;
  /** Top-level requirements needed; null means all. */
  requirementsPick: number | null;
  /** Flat, in no particular order — the card builds the tree (@/lib/requirementProgress). */
  requirements: ChecklistRequirement[];
};

export type ChecklistScout = {
  id: string;
  firstName: string;
  lastName: string;
  requiredDone: number;
  requiredTotal: number;
  electivesDone: number;
  electivesRequired: number;
  adventures: ChecklistAdventure[];
  /** The den's rank badge: earned, awarded (and when), earlier seasons' ranks. See rankStatus.ts. */
  rankStatus: ScoutRankStatus | null;
  /**
   * Set when this card is for a den the scout has since left — promoted,
   * moved or graduated — e.g. "Tiger 2026-2027" or "Graduated Jun 1, 2027".
   * Null on a card in the scout's current den.
   */
  movedOnTo: string | null;
  /** False for a graduated or inactive scout: the card is shown read-only. */
  canEdit: boolean;
  /** Religious emblems, Recruiter strip, pack awards — read-only on the card (edited from the transcript). */
  specialAwards: SpecialAwardView[];
};

type ScoutWithRecords = {
  id: string;
  firstName: string;
  lastName: string;
  records: {
    adventureId: string;
    completed: boolean;
    completedDate: Date | null;
    awardedDate: Date | null;
    updatedAt: Date;
    updatedByUser: { username: string } | null;
    completedByUser: { displayName: string } | null;
    awardedByUser: { displayName: string } | null;
    note: string | null;
  }[];
  requirementRecords: { requirementId: string; completed: boolean; completedDate: Date | null }[];
};

type AdventureRow = {
  id: string;
  name: string;
  type: AdventureType;
  sortOrder: number;
  note: string | null;
  requirementsNote: string | null;
  requirementsPick: number | null;
  requirements: RequirementRow[];
};

/** What every checklist query loads for an adventure, requirements included. */
const ADVENTURE_SELECT = {
  id: true,
  rank: true,
  name: true,
  type: true,
  sortOrder: true,
  note: true,
  requirementsNote: true,
  requirementsPick: true,
  requirements: {
    select: { id: true, parentId: true, code: true, text: true, pick: true, isGroup: true, sortOrder: true },
  },
} as const;

/** A scout's requirement checks, loaded alongside their adventure records. */
const REQUIREMENT_RECORDS_INCLUDE = {
  select: { requirementId: true, completed: true, completedDate: true },
} as const;

function toChecklistScout(
  scout: ScoutWithRecords,
  adventures: AdventureRow[],
  rankStatus: ScoutRankStatus | null,
  specialAwards: SpecialAwardView[],
  extra: { movedOnTo: string | null; canEdit: boolean } = { movedOnTo: null, canEdit: true },
): ChecklistScout {
  const recordByAdventureId = new Map(scout.records.map((r) => [r.adventureId, r]));
  const requirementRecordById = new Map(scout.requirementRecords.map((r) => [r.requirementId, r]));
  const list: ChecklistAdventure[] = adventures.map((adv) => {
    const rec = recordByAdventureId.get(adv.id);
    return {
      id: adv.id,
      name: adv.name,
      type: adv.type,
      sortOrder: adv.sortOrder,
      note: adv.note,
      completed: rec?.completed ?? false,
      completedDate: toDateOnlyString(rec?.completedDate),
      awardedDate: toDateOnlyString(rec?.awardedDate),
      updatedAt: rec?.updatedAt ?? null,
      updatedByUsername: rec?.updatedByUser?.username ?? null,
      completedByName: rec?.completed ? (rec.completedByUser?.displayName ?? null) : null,
      awardedByName: rec?.awardedDate ? (rec.awardedByUser?.displayName ?? null) : null,
      recordNote: rec?.note ?? null,
      requirementsNote: adv.requirementsNote,
      requirementsPick: adv.requirementsPick,
      requirements: adv.requirements.map((req) => {
        const check = requirementRecordById.get(req.id);
        const completed = check?.completed ?? false;
        return { ...req, completed, completedDate: completed ? toDateOnlyString(check?.completedDate) : null };
      }),
    };
  });
  const required = list.filter((a) => a.type === "REQUIRED");
  const electives = list.filter((a) => a.type === "ELECTIVE");

  return {
    id: scout.id,
    firstName: scout.firstName,
    lastName: scout.lastName,
    requiredDone: required.filter((a) => a.completed).length,
    requiredTotal: required.length,
    electivesDone: electives.filter((a) => a.completed).length,
    electivesRequired: ELECTIVES_REQUIRED,
    adventures: list,
    rankStatus,
    specialAwards,
    ...extra,
  };
}

/** Each scout's special awards, oldest first, keyed by scout id. */
async function loadSpecialAwards(scoutIds: readonly string[]): Promise<Map<string, SpecialAwardView[]>> {
  const ids = [...new Set(scoutIds)];
  const result = new Map<string, SpecialAwardView[]>();
  if (ids.length === 0) return result;
  const rows = await prisma.scoutSpecialAward.findMany({
    where: { scoutId: { in: ids } },
    orderBy: [{ earnedDate: "asc" }, { name: "asc" }],
    select: { id: true, scoutId: true, name: true, category: true, earnedDate: true, awardedDate: true, note: true },
  });
  for (const r of rows) {
    result.set(r.scoutId, [
      ...(result.get(r.scoutId) ?? []),
      {
        id: r.id,
        name: r.name,
        category: r.category,
        categoryLabel: SPECIAL_AWARD_CATEGORY_LABELS[r.category],
        earnedDate: toDateOnlyString(r.earnedDate) as string,
        awardedDate: toDateOnlyString(r.awardedDate),
        note: r.note,
      },
    ]);
  }
  return result;
}

/** What every checklist loads for a scout's adventure records. */
const RECORDS_INCLUDE = {
  include: {
    updatedByUser: { select: { username: true } },
    completedByUser: { select: { displayName: true } },
    awardedByUser: { select: { displayName: true } },
  },
} as const;

/**
 * A den's advancement page: everyone ever enrolled in it (ScoutDenEnrollment),
 * each with their records for this den's rank. `scouts` are the den's current
 * active members; `movedOn` are scouts who've since been promoted, moved or
 * graduated — so last year's Lion den still shows its Lions and their Lion
 * advancement. Those cards stay editable for scouts still active in the pack
 * (a late Lion adventure can still be logged), read-only for graduates.
 */
export async function getDenChecklist(denId: string) {
  const den = await prisma.den.findUnique({ where: { id: denId } });
  if (!den) return null;

  const enrolled = await prisma.scout.findMany({
    where: { OR: [{ denId }, enrolledInDen(denId)] },
    orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
    include: {
      den: true,
      records: { where: { adventure: { rank: den.rank } }, ...RECORDS_INCLUDE },
      requirementRecords: { where: { requirement: { adventure: { rank: den.rank } } }, ...REQUIREMENT_RECORDS_INCLUDE },
    },
  });

  const adventures = await prisma.adventure.findMany({
    where: { rank: den.rank },
    orderBy: { sortOrder: "asc" },
    select: ADVENTURE_SELECT,
  });

  // Sorted here rather than trusting the DB collation, so "alex" doesn't land after "Zane".
  const byName = (a: { firstName: string; lastName: string }, b: { firstName: string; lastName: string }) =>
    a.firstName.localeCompare(b.firstName, "en", { sensitivity: "base" }) ||
    a.lastName.localeCompare(b.lastName, "en", { sensitivity: "base" });

  const current = enrolled.filter((s) => s.denId === denId && s.active);
  const inactiveScouts = enrolled
    .filter((s) => s.denId === denId && !s.active && !s.graduatedOn)
    .map((s) => ({ id: s.id, firstName: s.firstName, lastName: s.lastName }))
    .sort(byName);
  // Promoted or moved elsewhere, or graduated from this den.
  const movedOnRows = enrolled.filter((s) => s.denId !== denId || s.graduatedOn);

  const rankStatuses = await loadRankStatuses(
    [...current, ...movedOnRows].map((s) => s.id),
    new Map([...current, ...movedOnRows].map((s) => [s.id, den.rank])),
  );
  const specials = await loadSpecialAwards([...current, ...movedOnRows].map((s) => s.id));
  const scouts: ChecklistScout[] = current
    .map((scout) => toChecklistScout(scout, adventures, rankStatuses.get(scout.id) ?? null, specials.get(scout.id) ?? []))
    .sort(byName);
  const movedOn: ChecklistScout[] = movedOnRows
    .map((scout) =>
      toChecklistScout(scout, adventures, rankStatuses.get(scout.id) ?? null, specials.get(scout.id) ?? [], {
        movedOnTo: scout.graduatedOn
          ? `Graduated ${formatDateOnly(toDateOnlyString(scout.graduatedOn))}${scout.crossedOverTo ? ` · ${scout.crossedOverTo}` : ""}`
          : `Now in ${denDisplayName(scout.den.rank, scout.den.scoutingYear, scout.den.label)}${scout.active ? "" : " (inactive)"}`,
        canEdit: scout.active,
      }),
    )
    .sort(byName);

  return { den, scouts, inactiveScouts, movedOn };
}

/** Read-only advancement checklist for an arbitrary set of scouts (e.g. a parent's linked kids), which may span more than one den/rank. */
export async function getScoutsAdvancementByIds(scoutIds: string[]): Promise<ChecklistScout[]> {
  // Deduped: a repeated id in a Prisma `in:` list breaks included relations (adapter-pg).
  const ids = [...new Set(scoutIds)];
  if (ids.length === 0) return [];

  const scouts = await prisma.scout.findMany({
    where: { id: { in: ids }, active: true },
    orderBy: [{ firstName: "asc" }],
    include: {
      den: true,
      records: RECORDS_INCLUDE,
      requirementRecords: REQUIREMENT_RECORDS_INCLUDE,
    },
  });
  if (scouts.length === 0) return [];

  /*
   * Scout.den is a required relation, so this filter should never drop
   * anything — but a row whose denId points at a den that is no longer there
   * comes back with den: null and used to throw here. This runs on the Parent
   * Dashboard, where that meant one bad row 500'd a family's whole page
   * instead of costing them one checklist. Skip the scout, keep the page.
   */
  const withDen = scouts.filter((s) => s.den !== null);
  if (withDen.length === 0) return [];

  const ranks = Array.from(new Set(withDen.map((s) => s.den.rank))) as Rank[];
  const adventures = await prisma.adventure.findMany({
    where: { rank: { in: ranks } },
    orderBy: { sortOrder: "asc" },
    select: ADVENTURE_SELECT,
  });
  const adventuresByRank = new Map<Rank, AdventureRow[]>();
  for (const adv of adventures) {
    const list = adventuresByRank.get(adv.rank) ?? [];
    list.push(adv);
    adventuresByRank.set(adv.rank, list);
  }

  const rankStatuses = await loadRankStatuses(withDen.map((s) => s.id));
  const specials = await loadSpecialAwards(withDen.map((s) => s.id));
  return withDen.map((scout) =>
    toChecklistScout(scout, adventuresByRank.get(scout.den.rank) ?? [], rankStatuses.get(scout.id) ?? null, specials.get(scout.id) ?? []),
  );
}

/** A recent meeting for Quick Entry's "Pre-fill from a meeting": its date, label and who was there. */
export type QuickEntryMeeting = { date: string; label: string | null; presentScoutIds: string[] };

/**
 * The den's last ten meetings (Fridays and Scout Sundays alike) at which any of
 * these scouts was marked present, newest first. Read only for a den the
 * viewer already edits — the den pages call it for their own den.
 */
export async function loadQuickEntryMeetings(scoutIds: readonly string[]): Promise<QuickEntryMeeting[]> {
  const ids = [...new Set(scoutIds)];
  if (ids.length === 0) return [];
  const rows = await prisma.attendance.findMany({
    where: { scoutId: { in: ids }, present: true, meetingDate: { date: { lte: new Date() } } },
    select: { scoutId: true, meetingDate: { select: { date: true, label: true } } },
  });
  const byDate = new Map<string, QuickEntryMeeting>();
  for (const r of rows) {
    const date = toDateOnlyString(r.meetingDate.date) as string;
    const meeting = byDate.get(date) ?? { date, label: r.meetingDate.label, presentScoutIds: [] };
    meeting.presentScoutIds.push(r.scoutId);
    byDate.set(date, meeting);
  }
  return [...byDate.values()].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 10);
}
