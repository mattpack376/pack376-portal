"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/auth";
import { assertTrainingAccess } from "@/lib/authorize";
import { toDateOnlyString } from "@/lib/dateOnly";
import { parseCsv } from "@/lib/csvParse";
import { recordAuditInTransaction, type AuditDetail } from "@/lib/audit";
import { formatDateOnly } from "@/lib/dateOnly";
import { parseRosterGrid, planRosterUpdate, type RosterPlan } from "@/lib/rosterImport";

/*
 * The Training & Registration tracker's "Update from Roster File": the
 * roster CSV (copied from my.scouting.org) fills in every matched scout's
 * registration expiry and every matched leader's registration expiry and
 * Youth Protection date. Preview shows the plan; Apply reads the SAME file
 * again (the browser sends it back) and works the plan out again from the
 * database as it is then, so nothing the browser says can skip a check.
 * Only the dates are saved — the file's emails and phones are used to find
 * leaders, never stored.
 */

const MAX_CSV_BYTES = 256 * 1024;
const TRAINING_PATH = "/portal/admin/training";

export type RosterPreviewResult = { error?: string; plan?: RosterPlan; problems?: string[]; fileName?: string };
export type RosterApplyResult = { error?: string; applied?: number; people?: number };

async function trainingSession() {
  const session = await getSession();
  if (!session) throw new Error("Not authorized.");
  assertTrainingAccess(session);
  return session;
}

async function readPlan(formData: FormData) {
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose the roster CSV file first." };
  if (file.size > MAX_CSV_BYTES) return { error: "That file is too large to be the roster (the limit is 256 KB)." };
  const parsed = parseCsv(await file.text());
  if (!parsed.ok) return { error: `That file couldn't be read as a CSV: ${parsed.error}` };
  const { rows, problems } = parseRosterGrid(parsed.rows);
  if (rows.length === 0) return { error: problems[0] ?? "No people were found in that file." };

  const [scouts, leaders] = await Promise.all([
    // Graduated scouts are inactive and kept out: a roster never lists them.
    prisma.scout.findMany({
      where: { graduatedOn: null },
      select: { id: true, firstName: true, lastName: true, scouterId: true, registrationExpiresOn: true, active: true },
    }),
    prisma.adultLeader.findMany({
      select: { id: true, name: true, email: true, yptCompletedOn: true, registrationExpiresOn: true, active: true },
    }),
  ]);
  const plan = planRosterUpdate(rows, {
    scouts: scouts.map((s) => ({ ...s, registrationExpiresOn: toDateOnlyString(s.registrationExpiresOn) })),
    leaders: leaders.map((l) => ({
      ...l,
      yptCompletedOn: toDateOnlyString(l.yptCompletedOn),
      registrationExpiresOn: toDateOnlyString(l.registrationExpiresOn),
    })),
    activeScoutIds: new Set(scouts.filter((s) => s.active).map((s) => s.id)),
    activeLeaderIds: new Set(leaders.filter((l) => l.active).map((l) => l.id)),
  });
  const fileName = (file.name || "roster.csv").replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 120);
  return { plan, problems, fileName };
}

export async function previewRosterUpdateAction(formData: FormData): Promise<RosterPreviewResult> {
  await trainingSession();
  return readPlan(formData);
}

export async function applyRosterUpdateAction(formData: FormData): Promise<RosterApplyResult> {
  const session = await trainingSession();
  const result = await readPlan(formData);
  if (!result.plan) return { error: result.error };

  const changed = result.plan.matches.filter((m) => m.match && m.changes.length > 0);
  if (changed.length === 0) return { applied: 0, people: 0 };

  const day = (iso: string | null) => (iso ? new Date(`${iso}T00:00:00.000Z`) : null);
  const show = (iso: string | null) => (iso ? formatDateOnly(iso) : "(none)");
  const details: AuditDetail[] = [];
  let applied = 0;

  await prisma.$transaction(async (tx) => {
    for (const m of changed) {
      const id = m.match!.id;
      const data: Record<string, Date | null> = {};
      for (const change of m.changes) {
        const label =
          change.field === "ypt" ? "Youth Protection completed" : "Registration expires";
        data[change.field === "ypt" ? "yptCompletedOn" : "registrationExpiresOn"] = day(change.to);
        details.push({ label: `${m.match!.name} — ${label}`, from: show(change.from), to: show(change.to) });
        applied += 1;
      }
      if (m.row.kind === "scout") await tx.scout.update({ where: { id }, data });
      else await tx.adultLeader.update({ where: { id }, data });
    }
    await recordAuditInTransaction(tx, session, {
      action: "training.roster.import",
      summary: `Updated ${applied} training & registration date${applied === 1 ? "" : "s"} for ${changed.length} ${
        changed.length === 1 ? "person" : "people"
      } from the roster file`,
      entityType: "Training",
      details,
    });
  });

  revalidatePath(TRAINING_PATH);
  revalidatePath("/portal/admin/users/scouts");
  return { applied, people: changed.length };
}
