"use client";

import { useState } from "react";
import DenQuickEntry from "@/components/DenQuickEntry";
import ScoutChecklist from "@/components/ScoutChecklist";
import type { ChecklistScout, QuickEntryMeeting } from "@/lib/denData";

/**
 * A den page's advancement: Quick Entry above the scouts' cards. The cards
 * keep their own saved/draft state from the props they mounted with, so after
 * a Quick Entry save (whose revalidation has already brought the new props)
 * they're remounted to pick up what it wrote.
 */
export default function DenAdvancementSection({
  denId,
  scouts,
  meetings,
  collapsible = false,
}: {
  denId: string;
  scouts: ChecklistScout[];
  meetings: QuickEntryMeeting[];
  collapsible?: boolean;
}) {
  const [version, setVersion] = useState(0);
  return (
    <>
      <DenQuickEntry
        denId={denId}
        scouts={scouts.filter((s) => s.canEdit)}
        meetings={meetings}
        onSaved={() => setVersion((v) => v + 1)}
      />
      <ScoutChecklist key={version} scouts={scouts} editable collapsible={collapsible} />
    </>
  );
}
