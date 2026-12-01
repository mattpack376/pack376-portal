import { NextResponse } from "next/server";
import { RANK_INFO, RANK_ORDER } from "@/lib/rankConfig";
import { getAdventuresByRank } from "@/lib/rankRequirementsData";
import type { RequirementNode } from "@/lib/requirementProgress";

// Changes only with a release or a database migration.
export const revalidate = 3600;

type AppRequirement = { code: string; text: string; pick: number | null; children: AppRequirement[] };

const requirement = (node: RequirementNode): AppRequirement => ({
  code: node.code,
  text: node.text,
  pick: node.pick !== null && node.pick < node.children.length ? node.pick : null,
  children: node.children.map(requirement),
});

/** Every rank's adventures and official requirements for the iPhone app: what the public Rank Requirements page shows. */
export async function GET() {
  const byRank = await getAdventuresByRank();
  return NextResponse.json({
    ranks: RANK_ORDER.map((rank) => ({
      rank,
      name: RANK_INFO[rank].label,
      grade: RANK_INFO[rank].grade,
      adventures: (byRank.get(rank) ?? []).map((a) => ({
        id: a.id,
        name: a.name,
        required: a.type === "REQUIRED",
        notes: [a.note, a.requirementsNote].filter((n): n is string => !!n),
        pick: a.requirementsPick !== null && a.requirementsPick < a.requirements.length ? a.requirementsPick : null,
        requirements: a.requirements.map(requirement),
      })),
    })),
  });
}
