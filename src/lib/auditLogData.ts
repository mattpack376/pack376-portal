import "server-only";
import { prisma } from "@/lib/prisma";
import { denDisplayName } from "@/lib/rankConfig";
import type { AuditDetail } from "@/lib/audit";
import { isOwnAccountUsername, type OwnAccountsView } from "@/lib/ownAccounts";
import { Role as RoleEnum } from "@/generated/prisma/enums";
import type { Role } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";

/**
 * The tabs on /portal/admin/audit, split by what kind of entry it is. The log
 * records everything (every attendance mark, every sign-in), so a single list
 * buried the entries worth reading under the routine ones.
 *
 * A tab claims entries by `category` (the first segment of the action key)
 * or, where a category is only partly relevant, by exact `action`. "Main" is
 * whatever no other tab claims, so a newly added action always lands
 * somewhere visible without anyone remembering to update this list. "All
 * activity" is the old single list, kept so a person's or an address's
 * activity can still be read across every type at once.
 *
 * Security covers anything that grants, changes or removes access: login
 * accounts and their roles, passwords and dens ("user.*"), Parent Portal
 * logins created or revoked from the parent contacts page, and the Danger
 * Zone season reset. The rest of the parent-contact actions are ordinary
 * roster edits and stay in Main.
 */
type AuditTabDef = {
  label: string;
  description: string;
  categories?: readonly string[];
  actions?: readonly string[];
};

const CLAIMING_TABS = {
  signins: {
    label: "Sign-ins",
    description:
      "Every successful sign-in, with the device it came from and an approximate location. Wrong passwords and blocked attempts are on the Failed Sign-ins tab.",
    actions: ["auth.signIn"],
  },
  failedSignins: {
    label: "Failed Sign-ins",
    description:
      "Every wrong password and every attempt on a locked or inactive account, so a run of guesses stands out from ordinary sign-ins. Each shows the device and an approximate location (worked out from the IP address, so a VPN or mobile carrier can show a different city). Attempts on usernames that match no account show as “No account”; click an address to see everything from it.",
    actions: ["auth.failed", "auth.blocked"],
  },
  security: {
    label: "Security",
    description:
      "Changes to who can get in and what they can do — logins created or deleted, access levels, den assignments, password resets, parent login access, and the season reset.",
    categories: ["user", "reset"],
    actions: [
      "parent.createAccount",
      "parent.invitePortal",
      "parent.linkPortal",
      "parent.unlinkPortal",
      "parent.revokePortal",
    ],
  },
  attendance: {
    label: "Attendance",
    description: "Every attendance mark, den reset, meeting status and meeting label change, and changes to when attendance locks.",
    categories: ["attendance"],
  },
  dues: {
    label: "Dues & Payments",
    description:
      "Dues payments, per-scout dues amounts and the dues settings, event payments from scouts and guest groups, changes to what a scout owes for an event, receipts generated, emailed or deleted, outcomes recorded on Payment Records (refunded, kept by the pack…), and every change to the Ledger. Camp Conron and Cyclones payments are on the Trips tab.",
    categories: ["dues", "eventPayment", "guestGroupPayment", "receipt", "paymentRecord", "ledger"],
    actions: ["eventRegistration.updateAmount"],
  },
  conron: {
    label: "Trips",
    description:
      "Everything on the Camp Conron and Cyclones Overnight pages — details, pricing, registrations, payments, expenses, duties and activities.",
    categories: ["trip", "tripPayment", "tripRegistration"],
  },
  raffles: {
    label: "50/50 Raffles",
    description:
      "Everything on the 50/50 raffles — raffles started, closed or imported, boxes given out, payments recorded, corrected, verified and voided, and the winner and prize.",
    categories: ["raffle"],
  },
} as const satisfies Record<string, AuditTabDef>;

export const AUDIT_TABS = {
  main: {
    label: "Main",
    description:
      "Everything that isn’t a sign-in, failed sign-in, security, attendance, payment, trip or raffle entry — advancement, scouts, events, calendar, announcements and the rest.",
  },
  ...CLAIMING_TABS,
  all: {
    label: "All activity",
    description: "Every entry from every tab in one list — useful with the Who filter, or after clicking an address.",
  },
} as const satisfies Record<string, AuditTabDef>;

export type AuditTab = keyof typeof AUDIT_TABS;

export function isAuditTab(value: string | undefined): value is AuditTab {
  return value !== undefined && Object.hasOwn(AUDIT_TABS, value);
}

function claimConditions(tab: AuditTabDef): Prisma.AuditLogWhereInput[] {
  const conditions: Prisma.AuditLogWhereInput[] = [];
  if (tab.categories?.length) conditions.push({ category: { in: [...tab.categories] } });
  if (tab.actions?.length) conditions.push({ action: { in: [...tab.actions] } });
  return conditions;
}

function tabWhere(tab: AuditTab): Prisma.AuditLogWhereInput {
  if (tab === "all") return {};
  if (tab === "main") {
    // category and action are both non-null, so NOT(OR(...)) can't drop rows
    // to SQL's NULL handling.
    return { NOT: { OR: Object.values(CLAIMING_TABS).flatMap(claimConditions) } };
  }
  return { OR: claimConditions(CLAIMING_TABS[tab]) };
}

/**
 * The Role filter. These used to be the tabs themselves; they're a dropdown
 * now that the tabs split by type. "none" picks out entries with no account
 * behind them at all (actorRole is null only for a failed sign-in against a
 * username that doesn't exist).
 */
export const NO_ACCOUNT_ROLE = "none";
export type AuditRoleFilter = Role | typeof NO_ACCOUNT_ROLE;

export function parseAuditRoleFilter(value: string | undefined): AuditRoleFilter | undefined {
  if (value === NO_ACCOUNT_ROLE) return value;
  return value !== undefined && Object.hasOwn(RoleEnum, value) ? (value as Role) : undefined;
}

/**
 * Failed and blocked sign-ins on the master admin's own accounts stay listed
 * when those accounts are hidden: a failed attempt isn't proof of who made it,
 * and someone guessing at one of those passwords is exactly what to look for.
 */
const NEVER_HIDDEN_ACTIONS = [...CLAIMING_TABS.failedSignins.actions];

/** The "Per page" choices. The first is the default. */
export const AUDIT_PAGE_SIZES = [10, 25, 50, 75, 100] as const;
export type AuditPageSize = (typeof AUDIT_PAGE_SIZES)[number];
export const DEFAULT_AUDIT_PAGE_SIZE: AuditPageSize = AUDIT_PAGE_SIZES[0];

export function parseAuditPageSize(value: string | undefined): AuditPageSize {
  const size = Number(value);
  return (AUDIT_PAGE_SIZES as readonly number[]).includes(size) ? (size as AuditPageSize) : DEFAULT_AUDIT_PAGE_SIZE;
}

/**
 * Human labels for the `category` column, which recordAudit derives from the
 * first segment of each action key. A category with no entry here falls back
 * to the raw value, so adding a new action never leaves a blank filter option.
 */
export const AUDIT_CATEGORY_LABELS: Record<string, string> = {
  adultLeader: "Leader & Committee List",
  advancement: "Advancement",
  album: "Photo Albums",
  alert: "Pack Alerts",
  auth: "Sign-ins",
  announcement: "Announcements",
  attendance: "Attendance",
  banner: "Homepage Banner",
  calendarEvent: "Calendar",
  deadline: "Deadlines",
  den: "Dens",
  dues: "Dues",
  event: "Events",
  eventPayment: "Event Payments",
  eventRegistration: "Event Registrations",
  guestGroup: "Guest Groups",
  guestGroupPayment: "Guest Group Payments",
  homepageEvent: "Homepage Events",
  household: "Households",
  ledger: "Ledger",
  parent: "Parent Contacts",
  paymentRecord: "Payment Records",
  permissionSlip: "Permission Slips",
  photoConsent: "Photo Consent",
  raffle: "50/50 Raffles",
  receipt: "Receipts",
  reset: "Season Reset",
  scout: "Scouts",
  trip: "Trip Page",
  tripPayment: "Trip Payments",
  tripRegistration: "Trip Registrations",
  training: "Training & Registration",
  user: "Logins & Roles",
  volunteerNeed: "Volunteer Needs",
};

export function auditCategoryLabel(category: string) {
  return AUDIT_CATEGORY_LABELS[category] ?? category;
}

/**
 * Reads the `details` JSON back into AuditDetail[]. The column is untyped
 * JSON, and entries written by an older version of recordAudit outlive the
 * code that wrote them, so anything that doesn't have the expected shape is
 * dropped rather than rendered as "[object Object]".
 */
export function parseAuditDetails(value: unknown): AuditDetail[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (entry): entry is AuditDetail =>
      !!entry &&
      typeof entry === "object" &&
      typeof (entry as AuditDetail).label === "string" &&
      typeof (entry as AuditDetail).from === "string" &&
      typeof (entry as AuditDetail).to === "string"
  );
}

export type AuditFilters = {
  tab: AuditTab;
  role?: AuditRoleFilter;
  actorUserId?: string;
  category?: string;
  denId?: string;
  /** Exact client address — reached by clicking one in the table, not a dropdown. */
  ipAddress?: string;
  /** Entries by the master admin's own accounts (src/lib/ownAccounts.ts). Hidden unless set. */
  mine?: OwnAccountsView;
  page: number;
  pageSize: AuditPageSize;
};

/**
 * One page of entries plus the values the filter dropdowns need. The dropdown
 * options are built from the log itself (not from the User/Den tables) so they
 * only ever offer filters that would actually return something — including
 * actors whose login has since been deleted, which is exactly when you most
 * want to look them up.
 *
 * Own accounts are matched on the username stored with each entry, so old
 * entries and ones from a deleted login are covered too. Which of the tab's
 * usernames are theirs is decided by isOwnAccountUsername alone; the queries
 * then use that exact list.
 */
export async function getAuditLogPage(filters: AuditFilters) {
  const mine = filters.mine ?? "hide";
  const tabScope = tabWhere(filters.tab);

  // The Who dropdown lists the whole tab whatever is hidden, so an own account
  // can still be picked by name.
  const actorGroups = await prisma.auditLog.groupBy({
    by: ["actorUserId", "actorUsername", "actorDisplayName"],
    where: tabScope,
    _count: { _all: true },
  });
  const ownUsernames = [...new Set(actorGroups.map((group) => group.actorUsername))].filter(isOwnAccountUsername);

  const ownWhere: Prisma.AuditLogWhereInput = { actorUsername: { in: ownUsernames } };
  const notHiddenWhere: Prisma.AuditLogWhereInput = {
    OR: [
      { actorUsername: { notIn: ownUsernames } },
      { action: { in: NEVER_HIDDEN_ACTIONS } },
      // Picking one of those accounts in the Who filter is asking to see it.
      ...(filters.actorUserId ? [{ actorUserId: filters.actorUserId }] : []),
    ],
  };
  const hiddenWhere: Prisma.AuditLogWhereInput = {
    AND: [ownWhere, { action: { notIn: NEVER_HIDDEN_ACTIONS } }],
  };

  // Combined with AND, never spread together: a tab's own condition is a
  // top-level NOT or OR, which another NOT or OR would silently replace.
  const scopeWhere: Prisma.AuditLogWhereInput = {
    AND: [tabScope, mine === "hide" ? notHiddenWhere : mine === "only" ? ownWhere : {}],
  };
  const filterWhere: Prisma.AuditLogWhereInput = {
    ...(filters.role ? { actorRole: filters.role === NO_ACCOUNT_ROLE ? null : filters.role } : {}),
    ...(filters.actorUserId ? { actorUserId: filters.actorUserId } : {}),
    ...(filters.category ? { category: filters.category } : {}),
    ...(filters.denId ? { denId: filters.denId } : {}),
    ...(filters.ipAddress ? { ipAddress: filters.ipAddress } : {}),
  };
  const where: Prisma.AuditLogWhereInput = { AND: [scopeWhere, filterWhere] };

  /*
   * Options come from the same tab as the table, so the Sign-ins tab doesn't
   * offer "Advancement" in the What dropdown. Grouped in the database rather
   * than derived from `entries`, which is only the current page.
   */
  const [total, entries, hiddenCount, categoryGroups, denGroups, roleGroups] = await Promise.all([
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (filters.page - 1) * filters.pageSize,
      take: filters.pageSize,
    }),
    // How many more this tab and these filters would list with nothing hidden.
    // None when a person is picked: their entries are never hidden then.
    mine === "hide" && !filters.actorUserId
      ? prisma.auditLog.count({ where: { AND: [tabScope, filterWhere, hiddenWhere] } })
      : 0,
    prisma.auditLog.groupBy({ by: ["category"], where: scopeWhere, _count: { _all: true } }),
    prisma.auditLog.groupBy({ by: ["denId"], where: { AND: [scopeWhere, { denId: { not: null } }] } }),
    prisma.auditLog.groupBy({ by: ["actorRole"], where: scopeWhere, _count: { _all: true } }),
  ]);

  const actors = actorGroups
    .map((group) => ({
      // Entries whose account was deleted have a null actorUserId and can't be
      // filtered to individually; they're still in the unfiltered list.
      id: group.actorUserId,
      username: group.actorUsername,
      displayName: group.actorDisplayName,
      count: group._count._all,
    }))
    .filter((actor): actor is { id: string; username: string; displayName: string; count: number } => actor.id !== null)
    .sort((a, b) => a.displayName.localeCompare(b.displayName));

  // Hiding entries can empty out the very option being filtered by. It stays in
  // its dropdown (counting 0) so the form never reads "Any" while still filtering.
  const categoryCounts = categoryGroups.map((group) => ({ value: group.category, count: group._count._all }));
  if (filters.category && !categoryCounts.some((option) => option.value === filters.category)) {
    categoryCounts.push({ value: filters.category, count: 0 });
  }
  const categories = categoryCounts
    .map(({ value, count }) => ({ value, label: auditCategoryLabel(value), count }))
    .sort((a, b) => a.label.localeCompare(b.label));

  const roles = roleGroups.map((group) => ({
    value: (group.actorRole ?? NO_ACCOUNT_ROLE) as AuditRoleFilter,
    count: group._count._all,
  }));
  if (filters.role && !roles.some((option) => option.value === filters.role)) {
    roles.push({ value: filters.role, count: 0 });
  }
  roles.sort((a, b) => b.count - a.count);

  const denIds = denGroups.map((group) => group.denId).filter((id): id is string => id !== null);
  if (filters.denId && !denIds.includes(filters.denId)) denIds.push(filters.denId);
  const denRows =
    denIds.length > 0
      ? await prisma.den.findMany({
          where: { id: { in: denIds } },
          select: { id: true, rank: true, scoutingYear: true, label: true },
        })
      : [];
  const dens = denRows
    .map((den) => ({ id: den.id, name: denDisplayName(den.rank, den.scoutingYear, den.label) }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return {
    entries,
    total,
    hiddenCount,
    page: filters.page,
    pageCount: Math.max(1, Math.ceil(total / filters.pageSize)),
    actors,
    categories,
    dens,
    roles,
  };
}
