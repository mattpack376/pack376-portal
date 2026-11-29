import "server-only";
import { prisma } from "@/lib/prisma";
import type { SessionPayload } from "@/lib/session";
import type { AdventureType, Rank } from "@/generated/prisma/enums";
import { canViewScoutTranscript, isTranscriptRole, transcriptAccessIsOwnChildOnly } from "@/lib/authorize";
import { RANK_INFO, RANK_ORDER, denDisplayName } from "@/lib/rankConfig";
import { toDateOnlyString } from "@/lib/dateOnly";
import { rankProgress } from "@/lib/advancementAuditRules";
import { scoutStatus, type ScoutLifecycleStatus } from "@/lib/scoutEnrollment";

/*
 * A scout's permanent Pack 376 advancement record: every rank from Lion to
 * Arrow of Light on their one Scout row — its den(s), the badge's award, and
 * every completed adventure with its dates, who checked it off, who recorded
 * the award, and its requirement dates. Shown on the transcript page, the
 * admin scout page, and exported as CSV and PDF.
 */

export type TranscriptRequirement = { code: string; text: string; completedDate: string };

export type TranscriptAdventure = {
  name: string;
  type: AdventureType;
  completedDate: string | null;
  awardedDate: string | null;
  completedBy: string | null;
  awardedBy: string | null;
  requirements: TranscriptRequirement[];
};

export type TranscriptRank = {
  rank: Rank;
  rankLabel: string;
  /** "Lion 2025-2026" — usually one; two when the scout repeated the rank. */
  dens: string[];
  earned: boolean;
  earnedDate: string | null;
  award: {
    id: string;
    awardedDate: string;
    priorOrTransfer: boolean;
    note: string | null;
    by: string | null;
  } | null;
  adventures: TranscriptAdventure[];
};

export type ScoutTranscript = {
  scout: {
    id: string;
    firstName: string;
    lastName: string;
    scouterId: string | null;
    status: ScoutLifecycleStatus;
    graduatedOn: string | null;
    crossedOverTo: string | null;
    currentDen: string;
    /** The current (or, for a graduate, last) den's rank. */
    currentRank: Rank;
  };
  ranks: TranscriptRank[];
};

/** The scout's transcript, or null when there's no such scout. Says nothing about who may see it — see loadTranscriptFor. */
export async function loadScoutTranscript(scoutId: string): Promise<ScoutTranscript | null> {
  const scout = await prisma.scout.findUnique({
    where: { id: scoutId },
    include: {
      den: true,
      enrollments: { include: { den: true } },
      records: {
        include: {
          adventure: { select: { id: true, rank: true, name: true, type: true, sortOrder: true } },
          completedByUser: { select: { displayName: true } },
          awardedByUser: { select: { displayName: true } },
        },
      },
      requirementRecords: {
        where: { completed: true },
        include: { requirement: { select: { adventureId: true, code: true, text: true, sortOrder: true } } },
      },
      rankAwards: { include: { updatedByUser: { select: { displayName: true } } } },
    },
  });
  if (!scout) return null;

  const densByRank = new Map<Rank, { name: string; year: string }[]>();
  const dens = [scout.den, ...scout.enrollments.map((e) => e.den)];
  const seenDen = new Set<string>();
  for (const den of dens) {
    if (seenDen.has(den.id)) continue;
    seenDen.add(den.id);
    densByRank.set(den.rank, [
      ...(densByRank.get(den.rank) ?? []),
      { name: denDisplayName(den.rank, den.scoutingYear, den.label), year: den.scoutingYear },
    ]);
  }

  const ranks = RANK_ORDER.filter(
    (rank) =>
      densByRank.has(rank) || scout.rankAwards.some((a) => a.rank === rank) || scout.records.some((r) => r.adventure.rank === rank),
  );
  const adventureLists = await prisma.adventure.findMany({
    where: { rank: { in: ranks } },
    select: { id: true, rank: true, type: true },
  });

  const requirementsByAdventure = new Map<string, (typeof scout.requirementRecords)[number][]>();
  for (const r of scout.requirementRecords) {
    requirementsByAdventure.set(r.requirement.adventureId, [...(requirementsByAdventure.get(r.requirement.adventureId) ?? []), r]);
  }

  return {
    scout: {
      id: scout.id,
      firstName: scout.firstName,
      lastName: scout.lastName,
      scouterId: scout.scouterId,
      status: scoutStatus(scout),
      graduatedOn: toDateOnlyString(scout.graduatedOn),
      crossedOverTo: scout.crossedOverTo,
      currentDen: denDisplayName(scout.den.rank, scout.den.scoutingYear, scout.den.label),
      currentRank: scout.den.rank,
    },
    ranks: ranks.map((rank) => {
      const records = scout.records.filter((r) => r.adventure.rank === rank);
      const progress = rankProgress(
        adventureLists.filter((a) => a.rank === rank),
        records.map((r) => ({ adventureId: r.adventureId, completed: r.completed, completedDate: toDateOnlyString(r.completedDate) })),
      );
      const award = scout.rankAwards.find((a) => a.rank === rank) ?? null;
      return {
        rank,
        rankLabel: RANK_INFO[rank].label,
        dens: (densByRank.get(rank) ?? []).sort((a, b) => a.year.localeCompare(b.year)).map((d) => d.name),
        earned: progress.earned,
        earnedDate: progress.earnedDate,
        award: award
          ? {
              id: award.id,
              awardedDate: toDateOnlyString(award.awardedDate),
              priorOrTransfer: award.origin === "PRIOR_OR_TRANSFER",
              note: award.note,
              by: award.updatedByUser?.displayName ?? null,
            }
          : null,
        adventures: records
          .filter((r) => r.completed)
          .sort((a, b) => a.adventure.sortOrder - b.adventure.sortOrder)
          .map((r) => ({
            name: r.adventure.name,
            type: r.adventure.type,
            completedDate: toDateOnlyString(r.completedDate),
            awardedDate: toDateOnlyString(r.awardedDate),
            completedBy: r.completedByUser?.displayName ?? null,
            awardedBy: r.awardedDate ? (r.awardedByUser?.displayName ?? null) : null,
            requirements: (requirementsByAdventure.get(r.adventureId) ?? [])
              .sort((a, b) => a.requirement.sortOrder - b.requirement.sortOrder)
              .flatMap((q) =>
                q.completedDate
                  ? [{ code: q.requirement.code, text: q.requirement.text, completedDate: toDateOnlyString(q.completedDate) }]
                  : [],
              ),
          })),
      };
    }),
  };
}

/**
 * The transcript, if this session may see it: 404 for a scout that doesn't
 * exist, 403 for one it may not (see canViewScoutTranscript). A parent's
 * session is re-checked against the database, so a contact removed since
 * sign-in no longer opens the record.
 */
export async function loadTranscriptFor(
  session: SessionPayload,
  scoutId: string,
): Promise<{ status: 403 | 404 } | { transcript: ScoutTranscript }> {
  if (!isTranscriptRole(session.role)) return { status: 403 };
  if (typeof scoutId !== "string" || !scoutId || scoutId.length > 64) return { status: 404 };
  const scout = await prisma.scout.findUnique({
    where: { id: scoutId },
    select: { id: true, denId: true, enrollments: { select: { denId: true } } },
  });
  if (!scout) return { status: 404 };
  const target = { id: scout.id, denIds: [scout.denId, ...scout.enrollments.map((e) => e.denId)] };
  if (!canViewScoutTranscript(session, target)) return { status: 403 };
  if (transcriptAccessIsOwnChildOnly(session, target)) {
    const link = await prisma.parent.findFirst({ where: { scoutId, userId: session.userId }, select: { id: true } });
    if (!link) return { status: 403 };
  }
  const transcript = await loadScoutTranscript(scoutId);
  return transcript ? { transcript } : { status: 404 };
}
