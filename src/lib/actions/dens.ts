"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/auth";
import { assertAdmin, assertCanAddScoutsToDens, isReservedUsername } from "@/lib/authorize";
import { hashPassword } from "@/lib/auth";
import { generatePassword } from "@/lib/passwords";
import { deleteScoutCascade, keptPaymentsNote } from "@/lib/scoutDeletion";
import { issueInviteToken } from "@/lib/resetTokens";
import { getAppBaseUrl } from "@/lib/appUrl";
import { nextRank as computeNextRank, denDisplayName } from "@/lib/rankConfig";
import { parseScoutingYear } from "@/lib/attendanceSchedule";
import { recordAudit, changedFields, auditDate } from "@/lib/audit";
import { Prisma } from "@/generated/prisma/client";
import type { Rank } from "@/generated/prisma/enums";
import { isUsernameTooLong, USERNAME_TOO_LONG_MESSAGE } from "@/lib/credentialInput";
import { enrollScout } from "@/lib/scoutEnrollment";
import { InvalidDateError, parseDateOnlyString, todayDateOnlyString } from "@/lib/dateOnly";

export type CreatedInvite = { username: string; url: string };
export type DenActionState = { error?: string; invite?: CreatedInvite };

/**
 * Den logins never collect an email address, so their setup link always has
 * to be relayed on screen for the admin to share manually. The account's
 * initial passwordHash is a random value that's discarded immediately — no
 * one, including the creating admin, ever knows it. The den leader sets
 * their own password by following the link.
 */
async function createDenAccount(denId: string, rank: Rank, scoutingYear: string, username: string) {
  // The master-admin names are reserved everywhere a User row is created, not
  // just in the Users panel — see the same check in createAdminAction
  // (actions/users.ts). A den login can't become a master admin by itself,
  // but squatting one of those names would still block restoring the real one.
  if (isReservedUsername(username)) throw new Error("That username is reserved.");
  // Returns userId alongside the invite so the caller can audit the account it
  // just made; CreatedInvite itself stays username+url for the UI.
  const user = await prisma.user.create({
    data: {
      username: username.toLowerCase(),
      passwordHash: await hashPassword(generatePassword()),
      role: "DEN",
      displayName: `${rank} ${scoutingYear}`,
    },
  });
  await prisma.denAssignment.create({ data: { userId: user.id, denId } });
  const token = await issueInviteToken(user.id);
  return { userId: user.id, username: user.username, url: `${getAppBaseUrl()}/portal/reset/${token}` };
}

/** A den's display name for audit text, falling back to the raw id. */
async function denLabel(denId: string) {
  if (!denId) return "a den";
  const den = await prisma.den.findUnique({
    where: { id: denId },
    select: { rank: true, scoutingYear: true, label: true },
  });
  return den ? denDisplayName(den.rank, den.scoutingYear, den.label) : denId;
}

export async function createDenAction(
  _prevState: DenActionState,
  formData: FormData
): Promise<DenActionState> {
  const session = await getSession();
  if (!session) return { error: "Not authorized." };
  try {
    assertAdmin(session);
  } catch {
    return { error: "Not authorized." };
  }

  const rank = String(formData.get("rank") || "") as Rank;
  const scoutingYear = String(formData.get("scoutingYear") || "").trim();
  const label = String(formData.get("label") || "").trim();
  const createLogin = formData.get("createLogin") === "on";
  const username = String(formData.get("username") || "").trim();

  if (!rank || !scoutingYear) {
    return { error: "Rank and scouting year are required." };
  }
  try {
    parseScoutingYear(scoutingYear);
  } catch {
    return { error: 'Scouting year must look like "2026-2027" (two consecutive years).' };
  }

  const existing = await prisma.den.findUnique({
    where: { rank_scoutingYear_label: { rank, scoutingYear, label } },
  });
  if (existing) {
    return { error: "A den with this rank, year, and label already exists." };
  }

  const den = await prisma.den.create({ data: { rank, scoutingYear, label } });

  await recordAudit(session, {
    action: "den.create",
    summary: `Created ${denDisplayName(rank, scoutingYear, label)}`,
    entityType: "Den",
    entityId: den.id,
    denId: den.id,
  });

  let invite: CreatedInvite | undefined;
  if (createLogin) {
    if (!username) return { error: "Den created, but a username is required to create its login." };
    const usernameTaken = await prisma.user.findUnique({ where: { username: username.toLowerCase() } });
    if (usernameTaken) return { error: "Den created, but that username is already taken." };
    if (isReservedUsername(username)) return { error: "Den created, but that username is reserved." };
    if (isUsernameTooLong(username.toLowerCase())) return { error: `Den created, but its login wasn't. ${USERNAME_TOO_LONG_MESSAGE}` };
    const account = await createDenAccount(den.id, rank, scoutingYear, username);
    invite = { username: account.username, url: account.url };
    await recordAudit(session, {
      action: "user.create",
      summary: `Created den leader login "${account.username}" for ${denDisplayName(rank, scoutingYear, label)}`,
      entityType: "User",
      entityId: account.userId,
      denId: den.id,
    });
  }

  revalidatePath("/portal/admin");
  return { invite };
}

// Junior Admins can add a scout too; renaming and removing stay admin-only.
export async function addScoutAction(formData: FormData) {
  const session = await getSession();
  if (!session) throw new Error("Not authorized.");
  assertCanAddScoutsToDens(session);

  const denId = String(formData.get("denId") || "");
  const firstName = String(formData.get("firstName") || "").trim();
  const lastName = String(formData.get("lastName") || "").trim();
  if (!denId || !firstName || !lastName) throw new Error("Missing scout name.");

  const scout = await prisma.$transaction(async (tx) => {
    const created = await tx.scout.create({ data: { denId, firstName, lastName } });
    await enrollScout(tx, created.id, denId);
    return created;
  });

  await recordAudit(session, {
    action: "scout.create",
    summary: `Added scout ${firstName} ${lastName} to ${await denLabel(denId)}`,
    entityType: "Scout",
    entityId: scout.id,
    denId,
  });

  revalidatePath(`/portal/admin/dens/${denId}`);
}

export async function updateScoutNameAction(formData: FormData) {
  const session = await getSession();
  if (!session) throw new Error("Not authorized.");
  assertAdmin(session);

  const scoutId = String(formData.get("scoutId") || "");
  const denId = String(formData.get("denId") || "");
  const firstName = String(formData.get("firstName") || "").trim();
  const lastName = String(formData.get("lastName") || "").trim();
  if (!scoutId || !firstName || !lastName) throw new Error("First and last name are required.");

  const before = await prisma.scout.findUnique({
    where: { id: scoutId },
    select: { firstName: true, lastName: true },
  });

  await prisma.scout.update({ where: { id: scoutId }, data: { firstName, lastName } });

  await recordAudit(session, {
    action: "scout.rename",
    summary: before
      ? `Renamed scout ${before.firstName} ${before.lastName} to ${firstName} ${lastName}`
      : `Renamed a scout to ${firstName} ${lastName}`,
    entityType: "Scout",
    entityId: scoutId,
    denId: denId || null,
    details: changedFields({
      "First name": [before?.firstName, firstName],
      "Last name": [before?.lastName, lastName],
    }),
  });

  revalidatePath(`/portal/admin/dens/${denId}`);
  revalidatePath("/portal/roster");
}

export async function removeScoutAction(formData: FormData) {
  const session = await getSession();
  if (!session) throw new Error("Not authorized.");
  assertAdmin(session);

  const scoutId = String(formData.get("scoutId") || "");
  const denId = String(formData.get("denId") || "");
  if (!scoutId) throw new Error("Missing scout id.");

  const scout = await prisma.scout.findUnique({
    where: { id: scoutId },
    select: { firstName: true, lastName: true },
  });

  const name = scout ? `${scout.firstName} ${scout.lastName}` : scoutId;
  const kept = await deleteScoutCascade(scoutId, { session, reason: `Scout ${name} deleted` });

  await recordAudit(session, {
    action: "scout.delete",
    summary: `Removed scout ${name} from ${await denLabel(denId)} — with their advancement, attendance, dues and parent contacts${keptPaymentsNote(kept)}`,
    entityType: "Scout",
    entityId: scoutId,
    denId: denId || null,
  });

  revalidatePath(`/portal/admin/dens/${denId}`);
  revalidatePath("/portal/admin/users/scouts");
  revalidatePath("/portal/roster");
}

/** The scout ids a form's checkboxes picked (name="scoutIds"), deduped. */
function selectedScoutIds(formData: FormData) {
  return [...new Set(formData.getAll("scoutIds").map(String).filter((id) => id.length > 0 && id.length <= 64))];
}

export type PromoteDenState = DenActionState;

/**
 * Moves the chosen scouts up to a brand-new den of the next rank. Nothing is
 * copied: each scout keeps their one Scout row — every adventure,
 * requirement, rank badge, parent contact and Parent Portal login, Scouter
 * ID# and registration expiry stays exactly where it is — and gets an
 * enrollment in the new den, which becomes their current den. Their old
 * den's enrollment stays, so last year's den page still lists them. Anyone
 * left unticked (leaving, repeating the rank) stays in the old den.
 */
export async function promoteDenAction(
  _prevState: PromoteDenState,
  formData: FormData
): Promise<PromoteDenState> {
  const session = await getSession();
  if (!session) return { error: "Not authorized." };
  try {
    assertAdmin(session);
  } catch {
    return { error: "Not authorized." };
  }

  const denId = String(formData.get("denId") || "");
  const scoutingYear = String(formData.get("scoutingYear") || "").trim();
  const createLogin = formData.get("createLogin") === "on";
  const username = String(formData.get("username") || "").trim();
  const scoutIds = selectedScoutIds(formData);

  const den = await prisma.den.findUnique({ where: { id: denId } });
  if (!den) return { error: "Den not found." };

  const next = computeNextRank(den.rank);
  if (!next) return { error: "Arrow of Light is the final rank — use Graduate / Cross Over instead." };
  if (!scoutingYear) return { error: "Enter the new scouting year." };
  try {
    parseScoutingYear(scoutingYear);
  } catch {
    return { error: 'Scouting year must look like "2027-2028" (two consecutive years).' };
  }
  if (scoutingYear <= den.scoutingYear) {
    return { error: `The new scouting year has to come after ${den.scoutingYear}.` };
  }
  if (scoutIds.length === 0) return { error: "Tick at least one scout to move up." };

  const existing = await prisma.den.findUnique({
    where: { rank_scoutingYear_label: { rank: next, scoutingYear, label: den.label } },
  });
  if (existing) return { error: "A den already exists for that rank, year, and label." };

  class PromoteError extends Error {}
  let result: { newDen: { id: string }; moved: { firstName: string; lastName: string }[] };
  try {
    result = await prisma.$transaction(
      async (tx) => {
        // Locked so an edit or a second promote can't move one of them meanwhile.
        await tx.$queryRaw`SELECT id FROM "Scout" WHERE id IN (${Prisma.join(scoutIds)}) ORDER BY id FOR UPDATE`;
        const scouts = await tx.scout.findMany({
          where: { id: { in: scoutIds }, denId: den.id, active: true },
          select: { id: true, firstName: true, lastName: true },
        });
        if (scouts.length !== scoutIds.length) {
          throw new PromoteError(
            "One or more of those scouts is no longer an active member of this den. Reload the page and try again.",
          );
        }
        const created = await tx.den.create({ data: { rank: next, scoutingYear, label: den.label } });
        await tx.scout.updateMany({ where: { id: { in: scoutIds } }, data: { denId: created.id } });
        await tx.scoutDenEnrollment.createMany({
          data: scoutIds.map((scoutId) => ({ scoutId, denId: created.id })),
        });
        return { newDen: created, moved: scouts };
      },
      { timeout: 20_000 },
    );
  } catch (error) {
    if (error instanceof PromoteError) return { error: error.message };
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return { error: "A den already exists for that rank, year, and label." };
    }
    throw error;
  }
  const { newDen, moved } = result;
  const fromName = denDisplayName(den.rank, den.scoutingYear, den.label);
  const toName = denDisplayName(next, scoutingYear, den.label);
  const names = moved.map((s) => `${s.firstName} ${s.lastName}`).sort();

  await recordAudit(session, {
    action: "den.promote",
    summary: `Promoted ${fromName} to ${toName} — moved ${moved.length} scout${moved.length === 1 ? "" : "s"} up with all their advancement`,
    entityType: "Den",
    entityId: newDen.id,
    denId: newDen.id,
    details: [
      { label: "From den", from: fromName, to: toName },
      { label: "Scouts moved up", from: "—", to: names.join(", ") },
    ],
  });

  let invite: CreatedInvite | undefined;
  if (createLogin) {
    if (!username) return { error: "Den promoted, but a username is required to create its login." };
    const usernameTaken = await prisma.user.findUnique({ where: { username: username.toLowerCase() } });
    if (usernameTaken) return { error: "Den promoted, but that username is already taken." };
    if (isReservedUsername(username)) return { error: "Den promoted, but that username is reserved." };
    if (isUsernameTooLong(username.toLowerCase())) return { error: `Den promoted, but its login wasn't. ${USERNAME_TOO_LONG_MESSAGE}` };
    const account = await createDenAccount(newDen.id, next, scoutingYear, username);
    invite = { username: account.username, url: account.url };
    await recordAudit(session, {
      action: "user.create",
      summary: `Created den leader login "${account.username}" for ${denDisplayName(next, scoutingYear, den.label)}`,
      entityType: "User",
      entityId: account.userId,
      denId: newDen.id,
    });
  }

  revalidatePath("/portal", "layout");
  if (!invite) {
    redirect(`/portal/admin/dens/${newDen.id}`);
  }
  return { invite };
}

export type GraduateDenState = { error?: string; graduated?: number };

/** Longest troop name accepted ("Troop 376", "Troop 123 — Brooklyn"). */
const MAX_TROOP_NAME = 80;

/**
 * Graduate / Cross Over, for an Arrow of Light den: the chosen scouts are
 * marked graduated on the date given (and, optionally, which troop they
 * joined). That makes them inactive, so they drop off every active roster,
 * attendance list, sign-up and Email Everyone, while their whole record —
 * every rank, adventure, requirement, attendance mark and dues payment —
 * stays, read-only, on their transcript.
 */
export async function graduateDenAction(_prev: GraduateDenState, formData: FormData): Promise<GraduateDenState> {
  const session = await getSession();
  if (!session) return { error: "Not authorized." };
  try {
    assertAdmin(session);
  } catch {
    return { error: "Not authorized." };
  }

  const denId = String(formData.get("denId") || "");
  const scoutIds = selectedScoutIds(formData);
  const crossedOverTo = String(formData.get("crossedOverTo") || "").trim();
  let graduatedOn: Date | null;
  try {
    graduatedOn = parseDateOnlyString(String(formData.get("graduatedOn") || "").trim());
  } catch (error) {
    if (error instanceof InvalidDateError) return { error: "Enter a valid crossover date." };
    throw error;
  }
  if (!graduatedOn) return { error: "Enter the crossover date." };
  if (String(formData.get("graduatedOn")) > todayDateOnlyString()) return { error: "The crossover date can't be in the future." };
  if (crossedOverTo.length > MAX_TROOP_NAME) return { error: `Keep the troop name under ${MAX_TROOP_NAME} characters.` };
  if (scoutIds.length === 0) return { error: "Tick at least one scout to graduate." };

  const den = await prisma.den.findUnique({ where: { id: denId } });
  if (!den) return { error: "Den not found." };
  if (den.rank !== "AOL") return { error: "Only an Arrow of Light den can graduate." };

  class GraduateError extends Error {}
  let graduated: { id: string; firstName: string; lastName: string }[];
  try {
    graduated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Scout" WHERE id IN (${Prisma.join(scoutIds)}) ORDER BY id FOR UPDATE`;
      const scouts = await tx.scout.findMany({
        where: { id: { in: scoutIds }, denId: den.id, active: true },
        select: { id: true, firstName: true, lastName: true },
      });
      if (scouts.length !== scoutIds.length) {
        throw new GraduateError("One or more of those scouts is no longer an active member of this den. Reload the page and try again.");
      }
      await tx.scout.updateMany({
        where: { id: { in: scoutIds } },
        data: { active: false, graduatedOn, crossedOverTo: crossedOverTo || null },
      });
      return scouts;
    });
  } catch (error) {
    if (error instanceof GraduateError) return { error: error.message };
    throw error;
  }

  const denName = denDisplayName(den.rank, den.scoutingYear, den.label);
  await recordAudit(session, {
    action: "den.graduate",
    summary: `Graduated ${graduated.length} scout${graduated.length === 1 ? "" : "s"} from ${denName}${crossedOverTo ? ` to ${crossedOverTo}` : ""}`,
    entityType: "Den",
    entityId: den.id,
    denId: den.id,
    details: [
      { label: "Scouts", from: "—", to: graduated.map((s) => `${s.firstName} ${s.lastName}`).sort().join(", ") },
      { label: "Crossover date", from: "—", to: auditDate(graduatedOn) },
      ...(crossedOverTo ? [{ label: "Crossed over to", from: "—", to: crossedOverTo }] : []),
    ],
  });

  revalidatePath("/portal", "layout");
  return { graduated: graduated.length };
}
