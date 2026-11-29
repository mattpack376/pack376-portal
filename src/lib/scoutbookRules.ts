import type { Rank } from "@/generated/prisma/enums";
import { isDateOnlyString } from "@/lib/dateOnly";
import { RANK_INFO, RANK_ORDER } from "@/lib/rankConfig";

/*
 * Scoutbook Plus Sync (/portal/awards/scoutbook): which earned adventures,
 * rank badges and special awards still have to be typed into Scouting
 * America's Scoutbook Plus, and the CSV a leader works from. Nothing here
 * talks to Scoutbook — it's a manual "Mark Entered" checklist. Pure rules so
 * they can be unit tested; loading is scoutbookData.ts, writes
 * src/lib/actions/scoutbook.ts.
 */

export type ScoutbookStatus =
  /** Earned in the portal, never marked as entered. */
  | "NOT_ENTERED"
  /** Entered while it was only earned; the badge has been awarded since. */
  | "AWARD_TO_ADD"
  /** Marked as entered, then unchecked in the portal — Scoutbook needs fixing. */
  | "UNCHECKED"
  /** Entered, with every date the portal has. */
  | "ENTERED";

export const SCOUTBOOK_STATUS_LABELS: Record<ScoutbookStatus, string> = {
  NOT_ENTERED: "Not entered",
  AWARD_TO_ADD: "Award date to add",
  UNCHECKED: "Unchecked since entry",
  ENTERED: "Entered",
};

export const SCOUTBOOK_STATUS_HELP: Record<ScoutbookStatus, string> = {
  NOT_ENTERED: "Earned here but not yet typed into Scoutbook Plus.",
  AWARD_TO_ADD: "Entered in Scoutbook Plus before it was awarded — add the award date there too.",
  UNCHECKED: "Marked as entered, but it has since been unchecked here. Fix it in Scoutbook Plus, then clear the mark.",
  ENTERED: "In Scoutbook Plus with every date on file here.",
};

/**
 * Where a row stands, or null when it doesn't belong on the list at all (not
 * earned, never entered). A rank badge only has a row once awarded, so for it
 * `awardRecorded` is simply "entered".
 */
export function scoutbookStatus(input: {
  earned: boolean;
  awardedDate: string | null;
  recordedAt: string | null;
  awardRecorded: boolean;
}): ScoutbookStatus | null {
  if (!input.earned) return input.recordedAt ? "UNCHECKED" : null;
  if (!input.recordedAt) return "NOT_ENTERED";
  if (input.awardedDate && !input.awardRecorded) return "AWARD_TO_ADD";
  return "ENTERED";
}

/** Rows a leader still has to act on. */
export const isScoutbookToDo = (status: ScoutbookStatus) => status !== "ENTERED";

export type ScoutbookItemKind = "adventure" | "rank" | "special";

export type ScoutbookItem = {
  /** "a:<AdvancementRecord id>", "r:<ScoutRankAward id>" or "s:<ScoutSpecialAward id>" — what the checkboxes and actions use. */
  key: string;
  kind: ScoutbookItemKind;
  scoutId: string;
  firstName: string;
  lastName: string;
  scouterId: string | null;
  denId: string;
  denName: string;
  /** "Graduated" / "Inactive", or null for an active scout. */
  scoutState: string | null;
  /** The adventure's or badge's rank; a special award carries the scout's current den rank. */
  rank: Rank;
  itemName: string;
  /** "Required adventure", "Rank badge", "Religious emblem"… */
  typeLabel: string;
  sortOrder: number;
  /** YYYY-MM-DD. */
  earnedDate: string | null;
  awardedDate: string | null;
  note: string | null;
  recordedAt: string | null;
  recordedBy: string | null;
  status: ScoutbookStatus;
};

export const SCOUTBOOK_TYPE_FILTERS = {
  all: "Everything",
  adventures: "Adventures",
  ranks: "Rank badges",
  special: "Special awards",
} as const;
export type ScoutbookTypeFilter = keyof typeof SCOUTBOOK_TYPE_FILTERS;

export const SCOUTBOOK_STATUS_FILTERS = {
  todo: "Needs Scoutbook entry",
  entered: "Entered",
  all: "All",
} as const;
export type ScoutbookStatusFilter = keyof typeof SCOUTBOOK_STATUS_FILTERS;

export type ScoutbookFilters = {
  denId: string | null;
  type: ScoutbookTypeFilter;
  status: ScoutbookStatusFilter;
  /** Only scouts with no Scouter ID# on file. */
  missingId: boolean;
};

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export type ScoutbookSearchParams = Partial<Record<"denId" | "type" | "status" | "missingId", string | string[]>>;

export function parseScoutbookFilters(params: ScoutbookSearchParams): ScoutbookFilters {
  const denId = one(params.denId);
  const type = one(params.type);
  const status = one(params.status);
  return {
    denId: denId && denId.length <= 64 ? denId : null,
    type: type && Object.hasOwn(SCOUTBOOK_TYPE_FILTERS, type) ? (type as ScoutbookTypeFilter) : "all",
    status: status && Object.hasOwn(SCOUTBOOK_STATUS_FILTERS, status) ? (status as ScoutbookStatusFilter) : "todo",
    missingId: one(params.missingId) === "1",
  };
}

export function scoutbookQuery(filters: ScoutbookFilters): URLSearchParams {
  const query = new URLSearchParams();
  if (filters.denId) query.set("denId", filters.denId);
  if (filters.type !== "all") query.set("type", filters.type);
  if (filters.status !== "todo") query.set("status", filters.status);
  if (filters.missingId) query.set("missingId", "1");
  return query;
}

export function filterScoutbookItems(items: readonly ScoutbookItem[], filters: ScoutbookFilters): ScoutbookItem[] {
  return items.filter(
    (item) =>
      (!filters.denId || item.denId === filters.denId) &&
      (filters.type === "all" ||
        (filters.type === "adventures" && item.kind === "adventure") ||
        (filters.type === "ranks" && item.kind === "rank") ||
        (filters.type === "special" && item.kind === "special")) &&
      (filters.status === "all" ||
        (filters.status === "todo" ? isScoutbookToDo(item.status) : item.status === "ENTERED")) &&
      (!filters.missingId || !item.scouterId),
  );
}

/** Den, then scout (last name first — Scoutbook lists them that way), then rank, badge first, then checklist order. */
export function sortScoutbookItems(items: ScoutbookItem[], denOrder: ReadonlyMap<string, number>): ScoutbookItem[] {
  const kindOrder = { rank: 0, adventure: 1, special: 2 } as const;
  return items.sort(
    (a, b) =>
      (denOrder.get(a.denId) ?? 0) - (denOrder.get(b.denId) ?? 0) ||
      a.lastName.localeCompare(b.lastName, "en", { sensitivity: "base" }) ||
      a.firstName.localeCompare(b.firstName, "en", { sensitivity: "base" }) ||
      a.scoutId.localeCompare(b.scoutId) ||
      RANK_ORDER.indexOf(a.rank) - RANK_ORDER.indexOf(b.rank) ||
      kindOrder[a.kind] - kindOrder[b.kind] ||
      a.sortOrder - b.sortOrder,
  );
}

/** 2026-09-10 → 09/10/2026, the way Scoutbook Plus's date boxes take it. */
export function scoutbookDate(iso: string | null): string {
  if (!iso) return "";
  const [y, m, d] = iso.split("-");
  return `${m}/${d}/${y}`;
}

/**
 * The CSV a leader types from, one row per item, scout by scout. Every cell
 * goes through toCsv (formula-safe) at the call site — this only lays out rows.
 */
export function scoutbookCsvRows(items: readonly ScoutbookItem[]): (string | number)[][] {
  return [
    [
      "BSA Member ID",
      "Scout Name",
      "Den",
      "Rank",
      "Adventure / Award",
      "Type",
      "Date Earned",
      "Date Awarded",
      "Scoutbook Status",
      "Note",
      "Missing Scouter ID#",
    ],
    ...items.map((i) => [
      i.scouterId ?? "",
      `${i.lastName}, ${i.firstName}`,
      i.denName,
      RANK_INFO[i.rank].label,
      i.itemName,
      i.typeLabel,
      scoutbookDate(i.earnedDate),
      scoutbookDate(i.awardedDate),
      SCOUTBOOK_STATUS_LABELS[i.status],
      i.note ?? "",
      i.scouterId ? "" : "MISSING",
    ]),
  ];
}

export function scoutbookFilename(filters: ScoutbookFilters, today: string) {
  return `pack376-scoutbook-${filters.status === "todo" ? "to-enter" : filters.status}-${today}.csv`;
}

// ---- Mark / clear / undo requests ----

export const MAX_SCOUTBOOK_BATCH = 500;

export type ScoutbookItemRef = { scoutId: string; key: string };

const UNREADABLE = "That request couldn't be read. Reload the page and try again.";
const isId = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 64;

export function parseScoutbookKey(key: string): { kind: ScoutbookItemKind; id: string } | null {
  const m = /^([ars]):(.{1,62})$/.exec(key);
  if (!m) return null;
  return { kind: m[1] === "a" ? "adventure" : m[1] === "r" ? "rank" : "special", id: m[2] };
}

export function readScoutbookRequest(
  items: unknown,
  mode: unknown,
  date: unknown,
  today: string,
):
  | { ok: true; request: { items: ScoutbookItemRef[]; scoutIds: string[]; mode: "mark" | "clear"; date: string | null } }
  | { ok: false; error: string } {
  if (mode !== "mark" && mode !== "clear") return { ok: false, error: UNREADABLE };
  if (!Array.isArray(items)) return { ok: false, error: UNREADABLE };
  if (items.length === 0) return { ok: false, error: "Tick at least one item first." };
  if (items.length > MAX_SCOUTBOOK_BATCH) {
    return { ok: false, error: `That's too many at once — ${MAX_SCOUTBOOK_BATCH} at most. Do them a den at a time.` };
  }
  const byKey = new Map<string, ScoutbookItemRef>();
  for (const raw of items) {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return { ok: false, error: UNREADABLE };
    const { scoutId, key } = raw as Record<string, unknown>;
    if (!isId(scoutId) || typeof key !== "string" || !parseScoutbookKey(key)) return { ok: false, error: UNREADABLE };
    byKey.set(key, { scoutId, key });
  }
  let entered: string | null = null;
  if (mode === "mark") {
    if (typeof date !== "string" || !date) return { ok: false, error: "Enter the date you entered them in Scoutbook Plus." };
    if (!isDateOnlyString(date)) return { ok: false, error: "That date isn't a real date." };
    if (date > today) return { ok: false, error: "The date can't be in the future." };
    entered = date;
  }
  const list = [...byKey.values()];
  return { ok: true, request: { items: list, scoutIds: [...new Set(list.map((i) => i.scoutId))].sort(), mode, date: entered } };
}

/** One item's Scoutbook fields — what a batch found, and what it wrote. */
export type ScoutbookState = { recordedAt: string | null; byUserId: string | null; awardRecorded: boolean };

/** What Undo sends back: for each item the batch changed, its state before and right after. */
export type ScoutbookUndoToken = { items: { scoutId: string; key: string; before: ScoutbookState; after: ScoutbookState }[] };

function readState(raw: unknown): ScoutbookState | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const { recordedAt, byUserId, awardRecorded } = raw as Record<string, unknown>;
  if (recordedAt !== null && (typeof recordedAt !== "string" || !isDateOnlyString(recordedAt))) return null;
  if (byUserId !== null && !isId(byUserId)) return null;
  if (typeof awardRecorded !== "boolean") return null;
  return { recordedAt: recordedAt as string | null, byUserId: byUserId as string | null, awardRecorded };
}

export function readScoutbookUndo(
  token: unknown,
): { ok: true; items: ScoutbookUndoToken["items"]; scoutIds: string[] } | { ok: false; error: string } {
  const bad = { ok: false as const, error: "That undo couldn't be read. Reload the page and check the list." };
  if (typeof token !== "object" || token === null || Array.isArray(token)) return bad;
  const { items } = token as Record<string, unknown>;
  if (!Array.isArray(items) || items.length === 0 || items.length > MAX_SCOUTBOOK_BATCH) return bad;
  const byKey = new Map<string, ScoutbookUndoToken["items"][number]>();
  for (const raw of items) {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return bad;
    const { scoutId, key, before, after } = raw as Record<string, unknown>;
    const b = readState(before);
    const a = readState(after);
    if (!isId(scoutId) || typeof key !== "string" || !parseScoutbookKey(key) || !b || !a) return bad;
    byKey.set(key, { scoutId, key, before: b, after: a });
  }
  const list = [...byKey.values()];
  return { ok: true, items: list, scoutIds: [...new Set(list.map((i) => i.scoutId))].sort() };
}

export const sameScoutbookState = (a: ScoutbookState, b: ScoutbookState) =>
  a.recordedAt === b.recordedAt && a.byUserId === b.byUserId && a.awardRecorded === b.awardRecorded;
