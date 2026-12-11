/*
 * Reads the pack's roster CSV (the "Full Roster" sheet copied from
 * my.scouting.org: Reg Expiration, Last Name, First Name, Gender, Grade,
 * ID Number, YPT Expiration, …) for the Training & Registration tracker's
 * "Update from Roster File" step, and matches each row to a scout or leader
 * already in the portal. Pure functions, so the matching unit-tests directly.
 *
 * Only the dates are taken. Emails and phone numbers in the file are used to
 * find a leader, never stored.
 */
import { yptCompletedFromExpiry } from "@/lib/trainingRules";

export type RosterRow = {
  /** The file's line number, for messages. */
  line: number;
  kind: "scout" | "leader";
  firstName: string;
  lastName: string;
  idNumber: string;
  email: string;
  /** YYYY-MM-DD, or null when the cell is blank. */
  registrationExpiresOn: string | null;
  /** YYYY-MM-DD, or null when blank or "N/A". Leaders only. */
  yptExpiresOn: string | null;
};

export type RosterParse = { rows: RosterRow[]; problems: string[] };

const COLUMNS = {
  reg: "reg expiration",
  last: "last name",
  first: "first name",
  grade: "grade",
  id: "id number",
  ypt: "ypt expiration",
  email: "primary email",
} as const;

/** "1/31/2027", "01/31/2027" or "2027-01-31" → "2027-01-31"; null for anything else. */
export function parseRosterDate(raw: string): string | null {
  const text = raw.trim();
  let y: number, m: number, d: number;
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (us) [m, d, y] = [Number(us[1]), Number(us[2]), Number(us[3])];
  else if (iso) [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else return null;
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1) return null;
  if (d > new Date(Date.UTC(y, m, 0)).getUTCDate()) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** True for a blank date cell or one saying there's no date ("N/A", "--"). */
function isBlankDate(raw: string) {
  return /^(|n\/?a|none|-+)$/i.test(raw.trim());
}

/**
 * The people in the roster grid. The header row is found by its column
 * names, so the section rows the sheet adds ("Adult Leaders", "Active
 * Scouts", blank lines) are skipped. A Grade of "--" (or blank) is an adult.
 */
export function parseRosterGrid(grid: string[][]): RosterParse {
  const problems: string[] = [];
  const headerIndex = grid.findIndex((row) => {
    const cells = row.map((c) => c.trim().toLowerCase());
    return cells.includes(COLUMNS.last) && cells.includes(COLUMNS.first) && cells.includes(COLUMNS.reg);
  });
  if (headerIndex < 0) {
    return {
      rows: [],
      problems: ["This doesn't look like the roster: no row has Reg Expiration, Last Name and First Name columns."],
    };
  }
  const header = grid[headerIndex].map((c) => c.trim().toLowerCase());
  const col = (name: string) => header.indexOf(name);
  const at = (row: string[], name: string) => {
    const i = col(name);
    return i >= 0 ? (row[i] ?? "").trim() : "";
  };

  const rows: RosterRow[] = [];
  for (let i = headerIndex + 1; i < grid.length; i++) {
    const row = grid[i];
    const line = i + 1;
    const lastName = at(row, COLUMNS.last);
    const firstName = at(row, COLUMNS.first);
    const regRaw = at(row, COLUMNS.reg);
    // Section rows ("Active Scouts,25") and blank lines have no first name.
    if (!lastName || !firstName) continue;
    const name = `${firstName} ${lastName}`;

    const registrationExpiresOn = parseRosterDate(regRaw);
    if (!registrationExpiresOn && !isBlankDate(regRaw)) {
      problems.push(`Line ${line} (${name}): "${regRaw}" isn't a date, so their registration was skipped.`);
    }
    const grade = at(row, COLUMNS.grade);
    const kind = grade === "" || /^-+$/.test(grade) ? "leader" : "scout";
    let yptExpiresOn: string | null = null;
    if (kind === "leader") {
      const yptRaw = at(row, COLUMNS.ypt);
      yptExpiresOn = parseRosterDate(yptRaw);
      if (!yptExpiresOn && !isBlankDate(yptRaw)) {
        problems.push(`Line ${line} (${name}): "${yptRaw}" isn't a date, so their Youth Protection was skipped.`);
      }
    }
    rows.push({
      line,
      kind,
      firstName,
      lastName,
      idNumber: at(row, COLUMNS.id).replace(/\D/g, ""),
      email: at(row, COLUMNS.email).toLowerCase(),
      registrationExpiresOn,
      yptExpiresOn,
    });
  }
  if (rows.length === 0) problems.push("No people were found under the roster's header row.");
  return { rows, problems };
}

/** Lowercase letters only, accents dropped; hyphens and spaces split words. */
export function nameTokens(text: string): string[] {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z\s-]/g, "")
    .split(/[\s-]+/)
    .filter(Boolean);
}

const joined = (text: string) => nameTokens(text).join(" ");

export type PortalScout = {
  id: string;
  firstName: string;
  lastName: string;
  scouterId: string | null;
  registrationExpiresOn: string | null;
};
export type PortalLeader = {
  id: string;
  name: string;
  email: string | null;
  yptCompletedOn: string | null;
  registrationExpiresOn: string | null;
};

export type RosterChange = { field: "registration" | "ypt"; from: string | null; to: string };

export type RosterMatch = {
  row: RosterRow;
  /** The portal person it matched, or null. */
  match: { id: string; name: string; how: "id" | "email" | "name" | "lastName" } | null;
  /** Why there's no match, when there isn't one. */
  reason?: string;
  changes: RosterChange[];
};

export type RosterPlan = {
  matches: RosterMatch[];
  /** Active portal scouts and leaders no roster row matched. */
  missingScouts: string[];
  missingLeaders: string[];
};

/** The one candidate, or null with why. */
function only<T>(found: T[], what: string): { one: T | null; reason?: string } {
  if (found.length === 1) return { one: found[0] };
  if (found.length > 1) return { one: null, reason: `More than one ${what} could be this person.` };
  return { one: null };
}

function matchScout(row: RosterRow, scouts: PortalScout[]) {
  if (row.idNumber) {
    const byId = only(
      scouts.filter((s) => (s.scouterId ?? "").replace(/\D/g, "") === row.idNumber),
      "scout with that ID number",
    );
    if (byId.one) return { scout: byId.one, how: "id" as const };
  }
  const first = joined(row.firstName);
  const last = joined(row.lastName);
  // Same first and last name; then the two swapped (the sheet sometimes has them the other way round).
  for (const [f, l] of [
    [first, last],
    [last, first],
  ]) {
    const found = only(
      scouts.filter((s) => joined(s.firstName) === f && joined(s.lastName) === l),
      "scout",
    );
    if (found.one) return { scout: found.one, how: "name" as const };
    if (found.reason) return { reason: found.reason };
  }
  // Same last name and same first word of the first name ("Claire" / "Claire Marie").
  const firstWord = nameTokens(row.firstName)[0];
  const loose = only(
    scouts.filter((s) => joined(s.lastName) === last && nameTokens(s.firstName)[0] === firstWord),
    "scout",
  );
  if (loose.one) return { scout: loose.one, how: "name" as const };
  return { reason: loose.reason ?? "No scout in the portal has this name." };
}

function matchLeader(row: RosterRow, leaders: PortalLeader[]) {
  if (row.email) {
    const byEmail = only(
      leaders.filter((l) => (l.email ?? "").trim().toLowerCase() === row.email),
      "leader with that email",
    );
    if (byEmail.one) return { leader: byEmail.one, how: "email" as const };
  }
  const firstWords = nameTokens(row.firstName);
  const lastWords = nameTokens(row.lastName);
  const full = [...firstWords, ...lastWords].join(" ");
  const exact = only(leaders.filter((l) => joined(l.name) === full), "leader");
  if (exact.one) return { leader: exact.one, how: "name" as const };
  if (exact.reason) return { reason: exact.reason };

  // The portal name ends with the roster's last name…
  const sameLast = leaders.filter((l) => {
    const words = nameTokens(l.name);
    return words.length >= lastWords.length && words.slice(-lastWords.length).join(" ") === lastWords.join(" ");
  });
  // …and shares a word of the first name ("Jeanne Ann Drago" / "Jeanne Drago").
  const sharesFirst = only(
    sameLast.filter((l) => nameTokens(l.name).some((w) => firstWords.includes(w))),
    "leader",
  );
  if (sharesFirst.one) return { leader: sharesFirst.one, how: "name" as const };
  if (sharesFirst.reason) return { reason: sharesFirst.reason };
  // Only one leader has that last name at all — shown as "last name only" so it gets a look.
  const lastOnly = only(sameLast, "leader with that last name");
  if (lastOnly.one) return { leader: lastOnly.one, how: "lastName" as const };
  return { reason: lastOnly.reason ?? "Nobody on the Committee & Leaders list has this name." };
}

/**
 * Matches every roster row to a portal scout (scout rows) or leader (adult
 * rows) and lists the dates that would change. A blank date in the file
 * never clears one in the portal. Two rows matching the same person: the
 * second is left out, so nobody is written twice.
 */
export function planRosterUpdate(
  rows: RosterRow[],
  portal: { scouts: PortalScout[]; leaders: PortalLeader[]; activeScoutIds: Set<string>; activeLeaderIds: Set<string> },
): RosterPlan {
  const used = new Set<string>();
  const matches: RosterMatch[] = rows.map((row) => {
    const changes: RosterChange[] = [];
    if (row.kind === "scout") {
      const found = matchScout(row, portal.scouts);
      if (!("scout" in found) || !found.scout) return { row, match: null, reason: found.reason, changes };
      const scout = found.scout;
      if (used.has(scout.id)) {
        return { row, match: null, reason: "An earlier row already matched this scout.", changes };
      }
      used.add(scout.id);
      if (row.registrationExpiresOn && row.registrationExpiresOn !== scout.registrationExpiresOn) {
        changes.push({ field: "registration", from: scout.registrationExpiresOn, to: row.registrationExpiresOn });
      }
      return {
        row,
        match: { id: scout.id, name: `${scout.firstName} ${scout.lastName}`, how: found.how },
        changes,
      };
    }

    const found = matchLeader(row, portal.leaders);
    if (!("leader" in found) || !found.leader) return { row, match: null, reason: found.reason, changes };
    const leader = found.leader;
    if (used.has(leader.id)) {
      return { row, match: null, reason: "An earlier row already matched this person.", changes };
    }
    used.add(leader.id);
    if (row.registrationExpiresOn && row.registrationExpiresOn !== leader.registrationExpiresOn) {
      changes.push({ field: "registration", from: leader.registrationExpiresOn, to: row.registrationExpiresOn });
    }
    if (row.yptExpiresOn) {
      const completed = yptCompletedFromExpiry(row.yptExpiresOn);
      if (completed !== leader.yptCompletedOn) {
        changes.push({ field: "ypt", from: leader.yptCompletedOn, to: completed });
      }
    }
    return { row, match: { id: leader.id, name: leader.name, how: found.how }, changes };
  });

  return {
    matches,
    missingScouts: portal.scouts
      .filter((s) => portal.activeScoutIds.has(s.id) && !used.has(s.id))
      .map((s) => `${s.firstName} ${s.lastName}`),
    missingLeaders: portal.leaders.filter((l) => portal.activeLeaderIds.has(l.id) && !used.has(l.id)).map((l) => l.name),
  };
}
