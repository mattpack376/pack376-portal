/**
 * The master admin's own logins, used to run and test the portal. The Audit
 * Log (/portal/admin/audit) hides what they did unless asked, so everyone
 * else's entries aren't buried. This is only about what that page displays:
 * it grants nothing, changes no permission, and their entries are recorded
 * and kept like anyone's.
 *
 * To add or remove one, edit this list in code and deploy. Use the username
 * in lower case, up to any "@": Parent Portal logins use the person's email
 * address as their username, so "name" also covers "name@…". The repository
 * is public — never put a whole email address here.
 */
export const OWN_ACCOUNT_USERNAMES = ["mattrosen", "denmatt", "mattbouncer"];

/** The whole username, or everything before its "@" — never part of a longer name. */
export function isOwnAccountUsername(username: string) {
  const name = username.toLowerCase();
  return OWN_ACCOUNT_USERNAMES.some((own) => name === own || name.startsWith(`${own}@`));
}

/** What the Audit Log does with those accounts' entries. "hide" is the default. */
export type OwnAccountsView = "hide" | "show" | "only";

/** The Audit Log's `mine` search param. No param, or anything unknown, hides them. */
export function parseOwnAccountsView(value: string | string[] | undefined): OwnAccountsView {
  return value === "show" || value === "only" ? value : "hide";
}
