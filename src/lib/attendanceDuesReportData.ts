import "server-only";
import { prisma } from "@/lib/prisma";
import { meetingDatesForYear } from "@/lib/attendanceSchedule";
import { getDuesOverview } from "@/lib/duesData";
import { duesDenName } from "@/lib/duesExportModel";
import { ADULT_LEADER_SECTIONS, ADULT_LEADER_SECTION_LABELS } from "@/lib/adultLeaderSections";
import { todayDateOnly } from "@/lib/dateOnly";
import { buildAttendanceDuesReport, reportMeetings } from "@/lib/attendanceDuesReport";

/**
 * Loads one scouting year's Attendance & Dues report. Read-only: unlike the
 * attendance pages it doesn't create missing meeting dates, since a Friday
 * nobody has opened yet has no marks to show anyway. The caller checks the
 * session first (requireAdminSession on the page).
 */
export async function getAttendanceDuesReport(scoutingYear: string) {
  const today = todayDateOnly();
  const [scheduled, overview] = await Promise.all([
    meetingDatesForYear(scoutingYear, { scheduledOnly: true }),
    getDuesOverview(scoutingYear),
  ]);
  const meetings = reportMeetings(
    scheduled.map((m) => ({ id: m.id, date: m.date, label: m.label })),
    today
  );
  const meetingDateIds = meetings.map((m) => m.id);
  const scoutIds = overview.dens.flatMap((den) => den.scouts.map((s) => s.id));

  const [attendances, leaders] = await Promise.all([
    prisma.attendance.findMany({
      where: { scoutId: { in: scoutIds }, meetingDateId: { in: meetingDateIds } },
      select: { scoutId: true, meetingDateId: true, present: true },
    }),
    prisma.adultLeader.findMany({
      where: { active: true },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: {
        id: true,
        name: true,
        positions: true,
        section: true,
        attendances: { where: { meetingDateId: { in: meetingDateIds } }, select: { meetingDateId: true, present: true } },
      },
    }),
  ]);

  const marksByScout = new Map<string, { meetingDateId: string; present: boolean }[]>();
  for (const a of attendances) {
    const marks = marksByScout.get(a.scoutId) ?? [];
    marks.push({ meetingDateId: a.meetingDateId, present: a.present });
    marksByScout.set(a.scoutId, marks);
  }

  return buildAttendanceDuesReport({
    today,
    amountCents: overview.amountCents,
    meetings,
    dens: overview.dens.map((den) => ({
      id: den.id,
      name: duesDenName(den.rank, den.label),
      scouts: den.scouts.map((s) => ({ ...s, marks: marksByScout.get(s.id) ?? [] })),
    })),
    leaderSections: ADULT_LEADER_SECTIONS.map((section) => ({
      key: section,
      label: ADULT_LEADER_SECTION_LABELS[section],
      leaders: leaders
        .filter((l) => l.section === section)
        .map((l) => ({ id: l.id, name: l.name, positions: l.positions, marks: l.attendances })),
    })),
  });
}
