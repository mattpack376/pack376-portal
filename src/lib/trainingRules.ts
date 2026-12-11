/*
 * Rules for the Training & Registration tracker (/portal/admin/training) and
 * its weekly email to Admins. Pure functions on YYYY-MM-DD strings, so the
 * day never drifts with a time zone and they unit-test directly.
 */

/** Youth Protection training lasts this long from the day it was finished. */
export const YPT_VALID_YEARS = 2;

/** Within this many days of expiring, a date shows (and is emailed) as "Expires Soon". */
export const EXPIRING_SOON_DAYS = 30;

export type TrainingState = "notSet" | "expired" | "soon" | "current";

export const TRAINING_STATE_LABELS: Record<TrainingState, string> = {
  notSet: "Not Set",
  expired: "Expired",
  soon: "Expires Soon",
  current: "Current",
};

/** The same badge colors Users → Scouts uses for registration. */
export const TRAINING_STATE_BADGE: Record<TrainingState, string> = {
  notSet: "badge-pending",
  expired: "badge-decline",
  soon: "badge-junior",
  current: "badge-attendance",
};

const DAY_MS = 24 * 60 * 60 * 1000;

function utc(iso: string) {
  return Date.parse(`${iso}T00:00:00.000Z`);
}

/**
 * The day Youth Protection finished on `completedOn` runs out: the same day
 * two years later. A February 29 finish lands on February 28, never March 1.
 */
export function yptExpiresOn(completedOn: string): string {
  const year = Number(completedOn.slice(0, 4)) + YPT_VALID_YEARS;
  const month = Number(completedOn.slice(5, 7));
  const day = Number(completedOn.slice(8, 10));
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const mm = String(month).padStart(2, "0");
  const dd = String(Math.min(day, lastDay)).padStart(2, "0");
  return `${year}-${mm}-${dd}`;
}

/**
 * The completion date that gives `expiresOn` (yptExpiresOn's inverse), for a
 * roster that lists only the expiration: the same day two years earlier. A
 * February 28 expiry maps to February 28 — it gives the same expiry either way.
 */
export function yptCompletedFromExpiry(expiresOn: string): string {
  const year = Number(expiresOn.slice(0, 4)) - YPT_VALID_YEARS;
  const month = Number(expiresOn.slice(5, 7));
  const day = Number(expiresOn.slice(8, 10));
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const mm = String(month).padStart(2, "0");
  const dd = String(Math.min(day, lastDay)).padStart(2, "0");
  return `${year}-${mm}-${dd}`;
}

/** Whole days from `today` to `expiresOn` (negative once it's past). */
export function daysUntil(expiresOn: string, today: string): number {
  return Math.round((utc(expiresOn) - utc(today)) / DAY_MS);
}

/**
 * Where an expiry date stands on `today` (both YYYY-MM-DD, `today` in the
 * pack's time zone). Still good through the whole expiry day itself.
 */
export function trainingState(expiresOn: string | null, today: string): TrainingState {
  if (!expiresOn) return "notSet";
  const days = daysUntil(expiresOn, today);
  if (days < 0) return "expired";
  if (days <= EXPIRING_SOON_DAYS) return "soon";
  return "current";
}

/** True when the state needs someone to do something (the "Needs Attention" view). */
export function needsAttention(state: TrainingState): boolean {
  return state !== "current";
}

export type TrainingItemKind = "leaderYpt" | "leaderRegistration" | "scoutRegistration";

export const TRAINING_ITEM_LABELS: Record<TrainingItemKind, string> = {
  leaderYpt: "Youth Protection",
  leaderRegistration: "Registration",
  scoutRegistration: "Registration",
};

/** One dated item on one person, as the weekly email lists it. */
export type DigestItem = {
  kind: TrainingItemKind;
  name: string;
  /** The positions (leaders) or den (scouts), for telling people apart. */
  detail: string;
  expiresOn: string;
  state: "expired" | "soon";
};

/**
 * The weekly email's list: what's already expired, then what runs out within
 * EXPIRING_SOON_DAYS, each soonest first. "Not Set" dates stay out of the
 * email (they'd be the same list every week) — the email gives their count
 * and the page lists them.
 */
export function sortDigestItems(items: DigestItem[]): DigestItem[] {
  const rank = { expired: 0, soon: 1 } as const;
  return [...items].sort(
    (a, b) =>
      rank[a.state] - rank[b.state] ||
      a.expiresOn.localeCompare(b.expiresOn) ||
      a.name.localeCompare(b.name),
  );
}

type DigestLeader = {
  name: string;
  positions: string;
  yptExpiresOn: string | null;
  yptState: TrainingState;
  registrationExpiresOn: string | null;
  registrationState: TrainingState;
};
type DigestScout = {
  name: string;
  den: string;
  registrationExpiresOn: string | null;
  registrationState: TrainingState;
};

/**
 * The weekly email's contents: expired and expiring-soon dates, plus how many
 * aren't entered yet — leaders' dates and scouts' registrations counted apart.
 */
export function trainingDigest(tracker: { leaders: DigestLeader[]; scouts: DigestScout[] }) {
  const items: DigestItem[] = [];
  const notSet = { leaders: 0, scouts: 0 };
  const add = (kind: TrainingItemKind, name: string, detail: string, expiresOn: string | null, state: TrainingState) => {
    if (state === "notSet") notSet[kind === "scoutRegistration" ? "scouts" : "leaders"] += 1;
    else if ((state === "expired" || state === "soon") && expiresOn) {
      items.push({ kind, name, detail, expiresOn, state });
    }
  };
  for (const leader of tracker.leaders) {
    add("leaderYpt", leader.name, leader.positions, leader.yptExpiresOn, leader.yptState);
    add("leaderRegistration", leader.name, leader.positions, leader.registrationExpiresOn, leader.registrationState);
  }
  for (const scout of tracker.scouts) {
    add("scoutRegistration", scout.name, scout.den, scout.registrationExpiresOn, scout.registrationState);
  }
  return { items: sortDigestItems(items), notSet };
}
