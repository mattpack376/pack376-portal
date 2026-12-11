import "server-only";
import { prisma } from "@/lib/prisma";
import { toDateOnlyString } from "@/lib/dateOnly";
import { denDisplayName } from "@/lib/rankConfig";
import { formatPositions } from "@/lib/adultLeaderSections";
import { trainingState, yptExpiresOn, type TrainingState } from "@/lib/trainingRules";

export type TrainingLeaderRow = {
  id: string;
  name: string;
  positions: string;
  yptCompletedOn: string | null;
  yptExpiresOn: string | null;
  yptState: TrainingState;
  registrationExpiresOn: string | null;
  registrationState: TrainingState;
};

export type TrainingScoutRow = {
  id: string;
  name: string;
  den: string;
  registrationExpiresOn: string | null;
  registrationState: TrainingState;
};

/**
 * Everyone the tracker covers, with where each date stands on `today`
 * (YYYY-MM-DD in the pack's time zone): the active people on the Committee &
 * Leaders list, and the active scouts (graduated scouts are always inactive).
 */
export async function getTrainingTracker(today: string) {
  const [leaders, scouts] = await Promise.all([
    prisma.adultLeader.findMany({
      where: { active: true },
      select: { id: true, name: true, positions: true, yptCompletedOn: true, registrationExpiresOn: true },
      orderBy: { name: "asc" },
    }),
    prisma.scout.findMany({
      where: { active: true },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        registrationExpiresOn: true,
        den: { select: { rank: true, scoutingYear: true, label: true } },
      },
      orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
    }),
  ]);

  const leaderRows: TrainingLeaderRow[] = leaders.map((leader) => {
    const completed = toDateOnlyString(leader.yptCompletedOn);
    const yptExpiry = completed ? yptExpiresOn(completed) : null;
    const registration = toDateOnlyString(leader.registrationExpiresOn);
    return {
      id: leader.id,
      name: leader.name,
      positions: formatPositions(leader.positions),
      yptCompletedOn: completed,
      yptExpiresOn: yptExpiry,
      yptState: trainingState(yptExpiry, today),
      registrationExpiresOn: registration,
      registrationState: trainingState(registration, today),
    };
  });

  const scoutRows: TrainingScoutRow[] = scouts.map((scout) => {
    const registration = toDateOnlyString(scout.registrationExpiresOn);
    return {
      id: scout.id,
      name: `${scout.firstName} ${scout.lastName}`,
      den: denDisplayName(scout.den.rank, scout.den.scoutingYear, scout.den.label),
      registrationExpiresOn: registration,
      registrationState: trainingState(registration, today),
    };
  });

  return { leaders: leaderRows, scouts: scoutRows };
}

export type TrainingTracker = Awaited<ReturnType<typeof getTrainingTracker>>;
