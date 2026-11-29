"use server";

import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/auth";
import { canMarkScoutbook } from "@/lib/authorize";
import { parseDateOnlyString, todayDateOnlyString, toDateOnlyString } from "@/lib/dateOnly";
import { recordAudit, auditDate, EMPTY } from "@/lib/audit";
import type { SessionPayload } from "@/lib/session";
import { Prisma } from "@/generated/prisma/client";
import { RANK_INFO } from "@/lib/rankConfig";
import { rankBadgeName } from "@/lib/advancementAuditRules";
import { AdvancementInputError, revalidateAdvancement } from "@/lib/advancementWrite";
import {
  parseScoutbookKey,
  readScoutbookRequest,
  readScoutbookUndo,
  sameScoutbookState,
  type ScoutbookItemRef,
  type ScoutbookState,
  type ScoutbookUndoToken,
} from "@/lib/scoutbookRules";

/*
 * Scoutbook Plus Sync's bulk Mark Entered / Clear Mark, and their Undo.
 * Bookkeeping only — nothing about the advancement changes — so every write
 * is raw SQL that leaves the rows' updatedAt alone: the audit page's
 * Resolved marks and Pending Awards' Undo both depend on it. The scouts are
 * still locked (sorted, FOR UPDATE) so a mark can't interleave with a save
 * on the scout's card. Inactive and graduated scouts can be marked: their
 * records may still need typing in.
 */

export type ScoutbookSkipReason = "not_earned" | "already_entered" | "not_marked";

export type ScoutbookMarkResult =
  | {
      ok: true;
      changed: number;
      scouts: number;
      changedKeys: string[];
      skipped: { key: string; name: string; scoutName: string; reason: ScoutbookSkipReason }[];
      undo: ScoutbookUndoToken | null;
    }
  | { ok: false; error: string };

export type ScoutbookUndoResult = { ok: true; restored: number; changedSince: number } | { ok: false; error: string };

type Row = {
  ref: ScoutbookItemRef;
  kind: "adventure" | "rank" | "special";
  id: string;
  name: string;
  earned: boolean;
  awarded: boolean;
  state: ScoutbookState;
};

async function lockScouts(tx: Prisma.TransactionClient, scoutIds: string[]) {
  await tx.$queryRaw`SELECT id FROM "Scout" WHERE id IN (${Prisma.join(scoutIds)}) ORDER BY id FOR UPDATE`;
  const scouts = await tx.scout.findMany({
    where: { id: { in: scoutIds } },
    select: { id: true, firstName: true, lastName: true, denId: true },
  });
  if (scouts.length !== scoutIds.length) {
    throw new AdvancementInputError("One or more of those scouts couldn't be found. Reload the page and try again.");
  }
  return new Map(scouts.map((s) => [s.id, s]));
}

/** Each item named, read under the locks; one that's gone or belongs to another scout fails the batch. */
async function loadRows(tx: Prisma.TransactionClient, refs: readonly ScoutbookItemRef[]): Promise<Row[]> {
  const ids = (kind: string) => refs.flatMap((r) => (parseScoutbookKey(r.key)!.kind === kind ? [parseScoutbookKey(r.key)!.id] : []));
  const [adventures, ranks, specials] = await Promise.all([
    tx.advancementRecord.findMany({
      where: { id: { in: ids("adventure") } },
      select: {
        id: true,
        scoutId: true,
        completed: true,
        awardedDate: true,
        scoutbookRecordedAt: true,
        scoutbookRecordedByUserId: true,
        scoutbookAwardRecorded: true,
        adventure: { select: { name: true } },
      },
    }),
    tx.scoutRankAward.findMany({
      where: { id: { in: ids("rank") }, origin: "PORTAL" },
      select: { id: true, scoutId: true, rank: true, scoutbookRecordedAt: true, scoutbookRecordedByUserId: true },
    }),
    tx.scoutSpecialAward.findMany({
      where: { id: { in: ids("special") } },
      select: {
        id: true,
        scoutId: true,
        name: true,
        awardedDate: true,
        scoutbookRecordedAt: true,
        scoutbookRecordedByUserId: true,
        scoutbookAwardRecorded: true,
      },
    }),
  ]);
  return refs.map((ref) => {
    const { kind, id } = parseScoutbookKey(ref.key)!;
    const found =
      kind === "adventure"
        ? adventures.find((r) => r.id === id)
        : kind === "rank"
          ? ranks.find((r) => r.id === id)
          : specials.find((r) => r.id === id);
    if (!found || found.scoutId !== ref.scoutId) {
      throw new AdvancementInputError("One or more of those items couldn't be found. Reload the page and try again.");
    }
    const recordedAt = toDateOnlyString(found.scoutbookRecordedAt);
    if (kind === "adventure") {
      const r = found as (typeof adventures)[number];
      return {
        ref,
        kind,
        id,
        name: r.adventure.name,
        earned: r.completed,
        awarded: !!r.awardedDate,
        state: { recordedAt, byUserId: r.scoutbookRecordedByUserId, awardRecorded: r.scoutbookAwardRecorded },
      };
    }
    if (kind === "rank") {
      const r = found as (typeof ranks)[number];
      // A rank row only exists once awarded, so "entered" includes its award date.
      return {
        ref,
        kind,
        id,
        name: rankBadgeName(RANK_INFO[r.rank].label),
        earned: true,
        awarded: true,
        state: { recordedAt, byUserId: r.scoutbookRecordedByUserId, awardRecorded: !!recordedAt },
      };
    }
    const r = found as (typeof specials)[number];
    return {
      ref,
      kind,
      id,
      name: r.name,
      earned: true,
      awarded: !!r.awardedDate,
      state: { recordedAt, byUserId: r.scoutbookRecordedByUserId, awardRecorded: r.scoutbookAwardRecorded },
    };
  });
}

/** Writes one item's Scoutbook fields without touching updatedAt. */
async function writeState(tx: Prisma.TransactionClient, row: Row, next: ScoutbookState) {
  if (row.kind === "adventure") {
    await tx.$executeRaw`UPDATE "AdvancementRecord" SET "scoutbookRecordedAt" = ${next.recordedAt}::date, "scoutbookRecordedByUserId" = ${next.byUserId}, "scoutbookAwardRecorded" = ${next.awardRecorded} WHERE id = ${row.id}`;
  } else if (row.kind === "rank") {
    await tx.$executeRaw`UPDATE "ScoutRankAward" SET "scoutbookRecordedAt" = ${next.recordedAt}::date, "scoutbookRecordedByUserId" = ${next.byUserId} WHERE id = ${row.id}`;
  } else {
    await tx.$executeRaw`UPDATE "ScoutSpecialAward" SET "scoutbookRecordedAt" = ${next.recordedAt}::date, "scoutbookRecordedByUserId" = ${next.byUserId}, "scoutbookAwardRecorded" = ${next.awardRecorded} WHERE id = ${row.id}`;
  }
}

function describeState(state: ScoutbookState, kind: Row["kind"]): string {
  if (!state.recordedAt) return EMPTY;
  const on = auditDate(parseDateOnlyString(state.recordedAt));
  return kind !== "rank" && state.awardRecorded ? `Entered ${on} (with award date)` : `Entered ${on}`;
}

async function auditByScout(
  session: SessionPayload,
  scouts: Map<string, { id: string; firstName: string; lastName: string; denId: string }>,
  changes: { row: Row; before: ScoutbookState; after: ScoutbookState }[],
  summary: (count: string, scoutName: string) => string,
) {
  const byScout = new Map<string, typeof changes>();
  for (const c of changes) byScout.set(c.row.ref.scoutId, [...(byScout.get(c.row.ref.scoutId) ?? []), c]);
  for (const [scoutId, list] of byScout) {
    const scout = scouts.get(scoutId)!;
    await recordAudit(session, {
      action: "advancement.scoutbook",
      summary: summary(list.length === 1 ? `“${list[0].row.name}”` : `${list.length} items`, `${scout.firstName} ${scout.lastName}`),
      entityType: "Scout",
      entityId: scoutId,
      denId: scout.denId,
      details: list.map((c) => ({ label: `${c.row.name} · Scoutbook Plus`, from: describeState(c.before, c.row.kind), to: describeState(c.after, c.row.kind) })),
    });
  }
  return byScout.size;
}

/**
 * "mark": records the items as typed into Scoutbook Plus on `date` (award date
 * included when the item has one), skipping what isn't earned or is already
 * fully entered. "clear": takes the mark off (an item unchecked since, or one
 * marked by mistake). Returns an Undo token for exactly what changed.
 */
export async function markScoutbookAction(
  items: ScoutbookItemRef[],
  mode: "mark" | "clear",
  date: string | null,
): Promise<ScoutbookMarkResult> {
  const session = await getSession();
  if (!session || !canMarkScoutbook(session)) return { ok: false, error: "Not authorized." };
  const read = readScoutbookRequest(items, mode, date, todayDateOnlyString());
  if (!read.ok) return read;
  const { request } = read;

  let saved;
  try {
    saved = await prisma.$transaction(
      async (tx) => {
        const scouts = await lockScouts(tx, request.scoutIds);
        const rows = await loadRows(tx, request.items);
        const changes: { row: Row; before: ScoutbookState; after: ScoutbookState }[] = [];
        const skipped: { key: string; name: string; scoutName: string; reason: ScoutbookSkipReason }[] = [];
        for (const row of rows) {
          const scout = scouts.get(row.ref.scoutId)!;
          const skip = (reason: ScoutbookSkipReason) =>
            skipped.push({ key: row.ref.key, name: row.name, scoutName: `${scout.firstName} ${scout.lastName}`, reason });
          let after: ScoutbookState;
          if (request.mode === "mark") {
            if (!row.earned) {
              skip("not_earned");
              continue;
            }
            if (row.state.recordedAt && (row.state.awardRecorded || !row.awarded)) {
              skip("already_entered");
              continue;
            }
            after = { recordedAt: request.date, byUserId: session.userId, awardRecorded: row.awarded };
          } else {
            if (!row.state.recordedAt) {
              skip("not_marked");
              continue;
            }
            after = { recordedAt: null, byUserId: null, awardRecorded: false };
          }
          await writeState(tx, row, after);
          changes.push({ row, before: row.state, after });
        }
        return { scouts, changes, skipped };
      },
      { timeout: 20_000, maxWait: 10_000 },
    );
  } catch (error) {
    if (error instanceof AdvancementInputError) return { ok: false, error: error.message };
    throw error;
  }

  const { scouts, changes, skipped } = saved;
  const on = request.date ? auditDate(parseDateOnlyString(request.date)) : "";
  const scoutCount = await auditByScout(session, scouts, changes, (count, name) =>
    request.mode === "mark"
      ? `Marked ${count} entered in Scoutbook Plus for ${name} (${on})`
      : `Cleared the Scoutbook Plus mark on ${count} for ${name}`,
  );
  if (changes.length > 0) revalidateAdvancement(scouts.values());
  return {
    ok: true,
    changed: changes.length,
    scouts: scoutCount,
    changedKeys: changes.map((c) => c.row.ref.key),
    skipped,
    undo:
      changes.length === 0
        ? null
        : { items: changes.map((c) => ({ scoutId: c.row.ref.scoutId, key: c.row.ref.key, before: c.before, after: c.after })) },
  };
}

/**
 * Puts back exactly what one Mark/Clear batch changed: each item still as the
 * batch left it goes back to how it was; anything changed since is left alone
 * and counted.
 */
export async function undoScoutbookAction(token: ScoutbookUndoToken): Promise<ScoutbookUndoResult> {
  const session = await getSession();
  if (!session || !canMarkScoutbook(session)) return { ok: false, error: "Not authorized." };
  const read = readScoutbookUndo(token);
  if (!read.ok) return read;

  let saved;
  try {
    saved = await prisma.$transaction(
      async (tx) => {
        const scouts = await lockScouts(tx, read.scoutIds);
        const rows = await loadRows(tx, read.items.map((i) => ({ scoutId: i.scoutId, key: i.key })));
        const changes: { row: Row; before: ScoutbookState; after: ScoutbookState }[] = [];
        for (const row of rows) {
          const item = read.items.find((i) => i.key === row.ref.key)!;
          // Only what this login's batch did: a mark it made, or a mark it cleared.
          const madeByThisLogin = item.after.byUserId === session.userId || item.after.recordedAt === null;
          if (!madeByThisLogin || !sameScoutbookState(row.state, item.after)) continue;
          await writeState(tx, row, item.before);
          changes.push({ row, before: row.state, after: item.before });
        }
        return { scouts, changes };
      },
      { timeout: 20_000, maxWait: 10_000 },
    );
  } catch (error) {
    if (error instanceof AdvancementInputError) return { ok: false, error: error.message };
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      return { ok: false, error: "That undo couldn't be applied. Reload the page and check the list." };
    }
    throw error;
  }

  const { scouts, changes } = saved;
  await auditByScout(session, scouts, changes, (count, name) => `Undid the Scoutbook Plus change on ${count} for ${name}`);
  if (changes.length > 0) revalidateAdvancement(scouts.values());
  return { ok: true, restored: changes.length, changedSince: read.items.length - changes.length };
}
