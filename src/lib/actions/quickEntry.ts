"use server";

import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/auth";
import { parseDateOnlyString, todayDateOnlyString, toDateOnlyString } from "@/lib/dateOnly";
import { recordAudit, EMPTY, type AuditDetail } from "@/lib/audit";
import {
  AdvancementInputError,
  canEditDen,
  describeAdventureState,
  describeRequirementState,
  lockScoutsForAdvancement,
  precheckScouts,
  revalidateAdvancement,
} from "@/lib/advancementWrite";
import { buildRequirementTree, checkableRequirements, latestDate, requirementProgress } from "@/lib/requirementProgress";
import { readQuickEntryRequest, type QuickEntryInput, type QuickEntrySkipReason } from "@/lib/quickEntryRules";

export type QuickEntryResult =
  | {
      ok: true;
      /** Scouts something was saved for. */
      scouts: number;
      adventuresCompleted: number;
      requirementsLogged: number;
      /** Scouts whose ticked requirements finished the adventure, which was then marked complete. */
      finished: string[];
      skipped: { scoutId: string; scoutName: string; reason: QuickEntrySkipReason }[];
    }
  | { ok: false; error: string };

/**
 * Den Quick Entry: logs one adventure — or some of its requirements — for
 * many scouts in a den on one date. The same rules as Apply Changes on each
 * scout's card: the whole request is checked before anything is read, the
 * scouts are locked (sorted, FOR UPDATE) and re-checked inside the
 * transaction, every scout must be an active member of this den now, the
 * adventure must be this den's rank, and the batch saves all or nothing.
 *
 * It never overwrites: an adventure already complete keeps its earlier date
 * (the scout is skipped and listed back), a requirement already logged keeps
 * its date, and a note is only written where the record has none. With
 * `completeAdventure`, a scout whose requirements are now all met has the
 * adventure checked off too — dated the later of this entry and their last
 * requirement, so the audit page has nothing to flag. One "advancement.update"
 * audit entry per scout, in the card's own format.
 */
export async function quickEntryAction(input: QuickEntryInput): Promise<QuickEntryResult> {
  const session = await getSession();
  if (!session) return { ok: false, error: "Not authorized." };
  const read = readQuickEntryRequest(input, todayDateOnlyString());
  if (!read.ok) return read;
  const { request } = read;
  if (!canEditDen(session, request.denId)) return { ok: false, error: "Not authorized for this den." };
  const refusal = await precheckScouts(session, request.scoutIds);
  if (refusal) return { ok: false, error: refusal };
  const entryDate = parseDateOnlyString(request.date) as Date;

  let saved;
  try {
    saved = await prisma.$transaction(
      async (tx) => {
        const scouts = await lockScoutsForAdvancement(tx, session, request.scoutIds);
        const den = await tx.den.findUnique({ where: { id: request.denId }, select: { id: true, rank: true } });
        if (!den) throw new AdvancementInputError("That den couldn't be found. Reload the page and try again.");
        for (const scout of scouts.values()) {
          if (scout.denId !== den.id) {
            throw new AdvancementInputError(
              `${scout.firstName} ${scout.lastName} isn't in this den any more. Reload the page and try again — nothing was saved.`,
            );
          }
        }

        const adventure = await tx.adventure.findFirst({
          where: { id: request.adventureId, rank: den.rank },
          select: {
            id: true,
            name: true,
            requirementsPick: true,
            requirements: {
              select: { id: true, parentId: true, code: true, text: true, pick: true, isGroup: true, sortOrder: true },
            },
          },
        });
        if (!adventure) {
          throw new AdvancementInputError("That adventure isn't part of this den's rank. Reload the page and try again.");
        }
        const tree = buildRequirementTree(adventure.requirements);
        const checkable = new Set(checkableRequirements(tree).map((r) => r.id));
        const codeOf = new Map(adventure.requirements.map((r) => [r.id, r.code]));
        if (request.requirementIds && request.requirementIds.some((id) => !checkable.has(id))) {
          throw new AdvancementInputError(
            "One or more of those requirements isn't part of this adventure. Reload the page and try again.",
          );
        }

        const scoutIds = [...scouts.keys()];
        const records = await tx.advancementRecord.findMany({
          where: { scoutId: { in: scoutIds }, adventureId: adventure.id },
          select: { scoutId: true, completed: true, completedDate: true, awardedDate: true, note: true },
        });
        const recordOf = new Map(records.map((r) => [r.scoutId, r]));
        const checks = request.requirementIds
          ? await tx.requirementRecord.findMany({
              where: { scoutId: { in: scoutIds }, requirementId: { in: [...checkable] } },
              select: { scoutId: true, requirementId: true, completed: true, completedDate: true },
            })
          : [];

        const skipped: { scoutId: string; scoutName: string; reason: QuickEntrySkipReason }[] = [];
        const finished: string[] = [];
        const audits: { scoutId: string; denId: string; scoutName: string; details: AuditDetail[] }[] = [];
        let adventuresCompleted = 0;
        let requirementsLogged = 0;

        for (const scoutId of scoutIds) {
          const scout = scouts.get(scoutId)!;
          const scoutName = `${scout.firstName} ${scout.lastName}`;
          const record = recordOf.get(scoutId);
          const details: AuditDetail[] = [];
          let completeOn: Date | null = null;

          if (!request.requirementIds) {
            if (record?.completed) {
              skipped.push({ scoutId, scoutName, reason: "already_complete" });
              continue;
            }
            completeOn = entryDate;
          } else {
            const mine = checks.filter((c) => c.scoutId === scoutId);
            const done = new Map(mine.filter((c) => c.completed).map((c) => [c.requirementId, c.completedDate]));
            const fresh = request.requirementIds.filter((id) => !done.has(id));
            for (const requirementId of fresh) {
              await tx.requirementRecord.upsert({
                where: { scoutId_requirementId: { scoutId, requirementId } },
                update: { completed: true, completedDate: entryDate, updatedByUserId: session.userId },
                create: { scoutId, requirementId, completed: true, completedDate: entryDate, updatedByUserId: session.userId },
              });
              done.set(requirementId, entryDate);
              details.push({
                label: `${adventure.name} · requirement ${codeOf.get(requirementId)}`,
                from: EMPTY,
                to: describeRequirementState(true, entryDate),
              });
            }
            requirementsLogged += fresh.length;
            const met = requirementProgress(tree, adventure.requirementsPick, new Set(done.keys())).allMet;
            if (request.completeAdventure && met && !record?.completed) {
              const last = latestDate([...done.values()].map((d) => toDateOnlyString(d)));
              completeOn = last && last > request.date ? (parseDateOnlyString(last) as Date) : entryDate;
              finished.push(scoutName);
            }
            if (fresh.length === 0 && !completeOn) {
              skipped.push({ scoutId, scoutName, reason: "requirements_already_done" });
              continue;
            }
          }

          const addNote = !!request.note && !record?.note;
          if (completeOn) {
            await tx.advancementRecord.upsert({
              where: { scoutId_adventureId: { scoutId, adventureId: adventure.id } },
              update: {
                completed: true,
                completedDate: completeOn,
                completedByUserId: session.userId,
                updatedByUserId: session.userId,
                ...(addNote ? { note: request.note } : {}),
              },
              create: {
                scoutId,
                adventureId: adventure.id,
                completed: true,
                completedDate: completeOn,
                completedByUserId: session.userId,
                updatedByUserId: session.userId,
                note: request.note,
              },
            });
            adventuresCompleted += 1;
            details.unshift({
              label: adventure.name,
              from: describeAdventureState(false, null, null),
              to: describeAdventureState(true, completeOn, record?.awardedDate ?? null),
            });
          } else if (addNote) {
            // Requirements only: the note waits on the (still unchecked) adventure's record.
            await tx.advancementRecord.upsert({
              where: { scoutId_adventureId: { scoutId, adventureId: adventure.id } },
              update: { note: request.note, updatedByUserId: session.userId },
              create: { scoutId, adventureId: adventure.id, completed: false, note: request.note, updatedByUserId: session.userId },
            });
          }
          if (addNote) details.push({ label: `${adventure.name} · note`, from: EMPTY, to: request.note as string });
          audits.push({ scoutId, denId: scout.denId, scoutName, details });
        }
        return { scouts, adventure, skipped, finished, audits, adventuresCompleted, requirementsLogged };
      },
      { timeout: 20_000, maxWait: 10_000 },
    );
  } catch (error) {
    if (error instanceof AdvancementInputError) return { ok: false, error: error.message };
    throw error;
  }

  const { scouts, adventure, skipped, finished, audits, adventuresCompleted, requirementsLogged } = saved;
  for (const entry of audits) {
    const completed = entry.details.some((d) => d.label === adventure.name);
    const reqs = entry.details.filter((d) => d.label.startsWith(`${adventure.name} · requirement `)).length;
    const what = [
      completed ? `completed “${adventure.name}”` : null,
      reqs > 0 ? `${reqs} requirement${reqs === 1 ? "" : "s"}${completed ? "" : ` of “${adventure.name}”`}` : null,
    ]
      .filter(Boolean)
      .join(" and ");
    await recordAudit(session, {
      action: "advancement.update",
      summary: `Quick Entry: ${what || `note on “${adventure.name}”`} for ${entry.scoutName}`,
      entityType: "Scout",
      entityId: entry.scoutId,
      denId: entry.denId,
      details: entry.details,
    });
  }
  if (audits.length > 0) revalidateAdvancement(scouts.values());
  return { ok: true, scouts: audits.length, adventuresCompleted, requirementsLogged, finished, skipped };
}
