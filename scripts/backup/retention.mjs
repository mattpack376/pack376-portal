/*
 * Which Google Drive backups to keep (docs/database-backups.md).
 *
 * Kept:
 *   - every backup from the last `keepDays` days;
 *   - the first backup of each of the last `keepMonths` calendar months
 *     (UTC), the current month included;
 *   - the newest `keepMin` backups whatever their age, so a long run of
 *     failed nights can never prune the folder down to nothing;
 *   - anything whose date can't be read (never delete what we don't understand).
 * Everything else is returned for trashing.
 *
 * Pure and dependency-free: scripts/backup/drive.mjs runs it in GitHub
 * Actions with plain `node`, and tests/unit/backupRetention.test.ts covers it.
 */

export const DEFAULT_RETENTION = Object.freeze({ keepDays: 30, keepMonths: 12, keepMin: 7 });

const DAY_MS = 24 * 60 * 60 * 1000;

/** @param {Date} date */
function monthIndex(date) {
  return date.getUTCFullYear() * 12 + date.getUTCMonth();
}

/**
 * @param {{ id: string, backupAt: string | Date | null | undefined }[]} files
 * @param {Date} now
 * @param {{ keepDays?: number, keepMonths?: number, keepMin?: number }} [options]
 * @returns {{ keep: string[], trash: string[] }}
 */
export function planRetention(files, now, options = {}) {
  const { keepDays, keepMonths, keepMin } = { ...DEFAULT_RETENTION, ...options };
  const keep = new Set();
  /** @type {{ id: string, at: Date }[]} */
  const dated = [];

  for (const file of files) {
    const at = file.backupAt instanceof Date ? file.backupAt : new Date(file.backupAt ?? "");
    if (!file.backupAt || Number.isNaN(at.getTime())) keep.add(file.id);
    else dated.push({ id: file.id, at });
  }

  // Newest first; ties broken by id so the result never depends on list order.
  dated.sort((a, b) => b.at.getTime() - a.at.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  dated.slice(0, keepMin).forEach((f) => keep.add(f.id));

  const cutoff = now.getTime() - keepDays * DAY_MS;
  for (const f of dated) if (f.at.getTime() >= cutoff) keep.add(f.id);

  const nowMonth = monthIndex(now);
  /** @type {Map<number, { id: string, at: Date }>} */
  const firstOfMonth = new Map();
  for (const f of dated) {
    const m = monthIndex(f.at);
    if (nowMonth - m >= keepMonths || m > nowMonth) continue;
    const current = firstOfMonth.get(m);
    // `dated` is newest first, so a later entry with the same month is older.
    if (!current || f.at.getTime() <= current.at.getTime()) firstOfMonth.set(m, f);
  }
  for (const f of firstOfMonth.values()) keep.add(f.id);

  const trash = dated.filter((f) => !keep.has(f.id)).map((f) => f.id);
  return { keep: files.map((f) => f.id).filter((id) => keep.has(id)), trash };
}
