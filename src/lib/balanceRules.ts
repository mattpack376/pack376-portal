/*
 * Who owes the pack money, family by family — the rules behind the Balances &
 * Reminders page, the every-other-Thursday Admin summary and the family
 * reminder emails. Pure: balanceData.ts loads the rows, this groups them.
 *
 * A family is every active scout linked by a shared parent email (any parent
 * contact on either scout, compared without case or spaces) or by the same
 * Household. Guest groups and trip sign-ups join the family they belong to;
 * when they belong to nobody on the roster they make a family of their own,
 * keyed by the email behind them.
 */
import { createHash } from "node:crypto";
import { isValidEmail } from "@/lib/formValues";

export type BalanceItemKind = "dues" | "event" | "guests" | "trip";

/** One thing a family owes on: a year's dues, an event, a guest group, a trip. */
export type BalanceItem = {
  kind: BalanceItemKind;
  /** "2026-2027 Dues", "Halloween Pack Night", "Camp Conron". */
  label: string;
  /** YYYY-MM-DD, for events and trips. */
  date: string | null;
  owedCents: number;
  paidCents: number;
  /** owed − paid. Only items with something left (> 0) are ever kept. */
  remainingCents: number;
};

export type ScoutBalanceInput = {
  id: string;
  firstName: string;
  lastName: string;
  householdId: string | null;
  parents: { name: string; email: string | null }[];
  items: BalanceItem[];
};

/**
 * A guest group's balance. Whose family it is, in order: the parent login
 * that registered it (when that login is linked to scouts), the scout the
 * guests came with, then the login that registered it or the leader the
 * guests came with, by that login's own email.
 */
export type GuestGroupBalanceInput = {
  id: string;
  familyName: string;
  addedByScoutIds: string[];
  addedByEmail: string | null;
  addedByName: string | null;
  guestOfScoutId: string | null;
  guestOfUserEmail: string | null;
  guestOfUserName: string | null;
  item: BalanceItem;
};

/** A pack family's public trip sign-up: matched to a family by its contact email. */
export type TripBalanceInput = {
  id: string;
  familyName: string;
  contactEmail: string;
  item: BalanceItem;
};

export type FamilyScout = { id: string; firstName: string; lastName: string; items: BalanceItem[] };

export type FamilyBalance = {
  /** Stable while the family's scouts (or, with none, its emails) stay the same. */
  key: string;
  /** "Smith" or "Smith / Jones" — the scouts' last names, else the sign-up's family name. */
  name: string;
  /** Parent names on file, for the greeting. */
  parentNames: string[];
  /** Every usable parent address on file for the family, lowercased. */
  emails: string[];
  /** Every scout in the family who owes something, by first name. */
  scouts: FamilyScout[];
  /** Guest groups and trips, which aren't one scout's. */
  otherItems: BalanceItem[];
  totalCents: number;
};

export function normalizeEmail(value: string | null | undefined): string | null {
  const email = value?.trim().toLowerCase();
  return email && isValidEmail(email) ? email : null;
}

/** Drops what's paid up or overpaid: a credit on one item isn't taken off another. */
export function owingItems(items: BalanceItem[]): BalanceItem[] {
  return items.filter((item) => item.remainingCents > 0);
}

export function balanceItem(
  kind: BalanceItemKind,
  label: string,
  date: string | null,
  owedCents: number,
  paidCents: number,
): BalanceItem {
  return { kind, label, date, owedCents, paidCents, remainingCents: owedCents - paidCents };
}

class UnionFind {
  private parent = new Map<string, string>();
  add(id: string) {
    if (!this.parent.has(id)) this.parent.set(id, id);
  }
  find(id: string): string {
    this.add(id);
    let root = id;
    while (this.parent.get(root) !== root) root = this.parent.get(root)!;
    let node = id;
    while (node !== root) {
      const next = this.parent.get(node)!;
      this.parent.set(node, root);
      node = next;
    }
    return root;
  }
  union(a: string, b: string) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb);
  }
  ids() {
    return [...this.parent.keys()];
  }
}

const byText = (a: string, b: string) => a.localeCompare(b, "en", { sensitivity: "base" });

function hashKey(parts: string[]) {
  return createHash("sha256").update(parts.join("\n")).digest("hex").slice(0, 20);
}

/**
 * Groups every balance into families and keeps the families that owe
 * something, A–Z by name. Scouts with nothing owed still link their siblings
 * (and their parents' addresses still count), but aren't listed.
 */
export function groupFamilies(input: {
  scouts: ScoutBalanceInput[];
  guestGroups: GuestGroupBalanceInput[];
  trips: TripBalanceInput[];
}): FamilyBalance[] {
  const uf = new UnionFind();
  const scoutNode = (id: string) => `scout:${id}`;
  const emailNode = (email: string) => `email:${email}`;
  const scoutIds = new Set(input.scouts.map((s) => s.id));
  const names = new Map<string, string[]>();
  const addName = (node: string, name: string | null | undefined) => {
    const trimmed = name?.trim();
    if (!trimmed) return;
    const list = names.get(node) ?? [];
    if (!list.includes(trimmed)) list.push(trimmed);
    names.set(node, list);
  };

  // Scouts: linked to each parent address and to their household.
  for (const scout of input.scouts) {
    const node = scoutNode(scout.id);
    uf.add(node);
    for (const parent of scout.parents) {
      const email = normalizeEmail(parent.email);
      if (email) uf.union(node, emailNode(email));
      addName(node, parent.name);
    }
    if (scout.householdId) uf.union(node, `household:${scout.householdId}`);
  }

  // Guest groups: to the family that owns them, else to an address of their own.
  const guestHome = new Map<string, string>();
  for (const group of input.guestGroups) {
    const parentScout = group.addedByScoutIds.find((id) => scoutIds.has(id));
    const addedBy = normalizeEmail(group.addedByEmail);
    const guestOf = normalizeEmail(group.guestOfUserEmail);
    let home: string;
    if (parentScout) home = scoutNode(parentScout);
    else if (group.guestOfScoutId && scoutIds.has(group.guestOfScoutId)) home = scoutNode(group.guestOfScoutId);
    else if (addedBy) {
      home = emailNode(addedBy);
      addName(home, group.addedByName);
    } else if (guestOf) {
      home = emailNode(guestOf);
      addName(home, group.guestOfUserName);
    } else home = `guests:${group.id}`;
    uf.add(home);
    guestHome.set(group.id, home);
  }

  // Trips: by the sign-up's contact email.
  const tripHome = new Map<string, string>();
  for (const trip of input.trips) {
    const email = normalizeEmail(trip.contactEmail);
    const home = email ? emailNode(email) : `trip:${trip.id}`;
    uf.add(home);
    tripHome.set(trip.id, home);
  }

  type Draft = {
    scouts: ScoutBalanceInput[];
    emails: Set<string>;
    parentNames: string[];
    otherItems: BalanceItem[];
    otherNames: string[];
  };
  const drafts = new Map<string, Draft>();
  const draft = (node: string) => {
    const root = uf.find(node);
    let d = drafts.get(root);
    if (!d) {
      d = { scouts: [], emails: new Set(), parentNames: [], otherItems: [], otherNames: [] };
      drafts.set(root, d);
    }
    return d;
  };
  for (const id of uf.ids()) {
    const d = draft(id);
    if (id.startsWith("email:")) d.emails.add(id.slice("email:".length));
    for (const name of names.get(id) ?? []) if (!d.parentNames.includes(name)) d.parentNames.push(name);
  }
  for (const scout of input.scouts) draft(scoutNode(scout.id)).scouts.push(scout);
  for (const group of input.guestGroups) {
    if (group.item.remainingCents <= 0) continue;
    const d = draft(guestHome.get(group.id)!);
    d.otherItems.push(group.item);
    d.otherNames.push(group.familyName);
  }
  for (const trip of input.trips) {
    if (trip.item.remainingCents <= 0) continue;
    const d = draft(tripHome.get(trip.id)!);
    d.otherItems.push(trip.item);
    d.otherNames.push(trip.familyName);
  }

  const families: FamilyBalance[] = [];
  for (const d of drafts.values()) {
    const scouts = d.scouts
      .map((s) => ({ id: s.id, firstName: s.firstName, lastName: s.lastName, items: owingItems(s.items) }))
      .filter((s) => s.items.length > 0)
      .sort((a, b) => byText(a.firstName, b.firstName) || byText(a.lastName, b.lastName));
    const otherItems = owingItems(d.otherItems).sort(
      (a, b) => (a.date ?? "").localeCompare(b.date ?? "") || byText(a.label, b.label),
    );
    const totalCents = [...scouts.flatMap((s) => s.items), ...otherItems].reduce((sum, i) => sum + i.remainingCents, 0);
    if (totalCents <= 0) continue;

    const lastNames = [...new Set(d.scouts.map((s) => s.lastName.trim()).filter(Boolean))].sort(byText);
    const otherNames = [...new Set(d.otherNames.map((n) => n.trim()).filter(Boolean))].sort(byText);
    const name = lastNames.length > 0 ? lastNames.join(" / ") : otherNames.join(" / ") || "Unknown family";
    const emails = [...d.emails].sort();
    const memberIds = d.scouts.map((s) => s.id).sort();
    const key = hashKey(
      memberIds.length > 0
        ? memberIds.map((id) => `scout:${id}`)
        : emails.length > 0
          ? emails.map((e) => `email:${e}`)
          : [`name:${name}`],
    );
    families.push({ key, name, parentNames: d.parentNames, emails, scouts, otherItems, totalCents });
  }
  return families.sort((a, b) => byText(a.name, b.name) || a.key.localeCompare(b.key));
}

export type BalanceTotals = {
  families: number;
  familiesWithoutEmail: number;
  totalCents: number;
  byKind: Record<BalanceItemKind, number>;
};

export function balanceTotals(families: FamilyBalance[]): BalanceTotals {
  const byKind: Record<BalanceItemKind, number> = { dues: 0, event: 0, guests: 0, trip: 0 };
  for (const family of families) {
    for (const item of [...family.scouts.flatMap((s) => s.items), ...family.otherItems]) {
      byKind[item.kind] += item.remainingCents;
    }
  }
  return {
    families: families.length,
    familiesWithoutEmail: families.filter((f) => f.emails.length === 0).length,
    totalCents: families.reduce((sum, f) => sum + f.totalCents, 0),
    byKind,
  };
}

/*
 * The Admin summary goes out every other Thursday. The cron runs every
 * Thursday (vercel.json); only every second one, counted from this one,
 * sends.
 */
export const SUMMARY_ANCHOR_THURSDAY = "2026-12-17";

function dayNumber(iso: string) {
  return Math.round(Date.parse(`${iso}T00:00:00.000Z`) / 86_400_000);
}

/** Whether `todayIso` (the pack's date) is a summary Thursday. */
export function isSummaryDay(todayIso: string): boolean {
  const diff = dayNumber(todayIso) - dayNumber(SUMMARY_ANCHOR_THURSDAY);
  return ((diff % 14) + 14) % 14 === 0;
}

/** The next summary Thursday on or after `todayIso`, as YYYY-MM-DD. */
export function nextSummaryDay(todayIso: string): string {
  const diff = dayNumber(todayIso) - dayNumber(SUMMARY_ANCHOR_THURSDAY);
  const ahead = (14 - (((diff % 14) + 14) % 14)) % 14;
  return new Date((dayNumber(todayIso) + ahead) * 86_400_000).toISOString().slice(0, 10);
}

export const BALANCE_KIND_LABELS: Record<BalanceItemKind, string> = {
  dues: "Dues",
  event: "Events",
  guests: "Event guests",
  trip: "Trips",
};
