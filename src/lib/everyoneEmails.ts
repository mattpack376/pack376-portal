import "server-only";
import { prisma } from "@/lib/prisma";

/**
 * Every address "Email Everyone" reaches (the Admin Dashboard card and
 * Alerts & Notifications → Email Everyone): each active scout's
 * parents/guardians, every active login, and every active person on the
 * Committee & Leaders list who has no login. Not deduped — the buttons do
 * that. The caller checks the session first; these are families' addresses,
 * Admin only.
 */
export async function getEveryoneEmails(): Promise<(string | null)[]> {
  // Inactive leaders/committee members are off the list going forward, so they
  // aren't emailed either; their address stays on file if they're restored.
  const [parentEmails, userEmails, leaderEmails] = await Promise.all([
    // Parents of an inactive scout and inactive logins are left out too.
    prisma.parent.findMany({ where: { email: { not: null }, scout: { active: true } }, select: { email: true } }),
    prisma.user.findMany({ where: { email: { not: null }, active: true }, select: { email: true } }),
    // Linked entries are skipped: their address is the login's, already counted above.
    prisma.adultLeader.findMany({
      where: { active: true, userId: null, email: { not: null } },
      select: { email: true },
    }),
  ]);
  return [...parentEmails, ...userEmails, ...leaderEmails].map((r) => r.email);
}
