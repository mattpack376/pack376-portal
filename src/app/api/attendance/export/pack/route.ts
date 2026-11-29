import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/auth";
import { assertAttendanceAccess } from "@/lib/authorize";
import { meetingDatesForYear } from "@/lib/attendanceSchedule";
import { buildAttendanceCsv, type AttendanceCsvRow } from "@/lib/attendanceCsv";
import { csvFileBody } from "@/lib/csv";

export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session) return new NextResponse("Not authorized.", { status: 401, headers: { "Cache-Control": "private, no-store" } });
  try {
    assertAttendanceAccess(session);
  } catch {
    return new NextResponse("Not authorized.", { status: 403, headers: { "Cache-Control": "private, no-store" } });
  }

  const scoutingYear = request.nextUrl.searchParams.get("scoutingYear");
  if (!scoutingYear) return new NextResponse("Missing scoutingYear query param.", { status: 400 });

  const dates = await meetingDatesForYear(scoutingYear, { scheduledOnly: true });

  // Each den lists everyone enrolled in it that year, including scouts since promoted.
  const denRows = await prisma.den.findMany({
    where: { scoutingYear },
    include: {
      enrollments: {
        // Inactive scouts stay in the export only if they were marked on one of these dates.
        where: {
          scout: { OR: [{ active: true }, { attendances: { some: { meetingDateId: { in: dates.map((d) => d.id) } } } }] },
        },
        include: { scout: { include: { attendances: { where: { meetingDateId: { in: dates.map((d) => d.id) } } } } } },
      },
    },
  });
  const byName = (a: { firstName: string; lastName: string }, b: { firstName: string; lastName: string }) =>
    a.lastName.localeCompare(b.lastName, "en", { sensitivity: "base" }) ||
    a.firstName.localeCompare(b.firstName, "en", { sensitivity: "base" });
  const dens = denRows.map(({ enrollments, ...den }) => ({ ...den, scouts: enrollments.map((e) => e.scout).sort(byName) }));

  const rows: AttendanceCsvRow[] = [];
  for (const den of dens) {
    for (const scout of den.scouts) {
      const byDate = new Map(scout.attendances.map((a) => [a.meetingDateId, a.present]));
      for (const meeting of dates) {
        rows.push({
          scoutingYear: den.scoutingYear,
          rank: den.rank,
          label: den.label,
          firstName: scout.firstName,
          lastName: scout.lastName,
          date: meeting.date,
          eventLabel: meeting.label,
          present: byDate.get(meeting.id) ?? null,
        });
      }
    }
  }

  const csv = buildAttendanceCsv(rows);
  const filename = `pack376-attendance-all-${scoutingYear}.csv`;

  return new NextResponse(csvFileBody(csv), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
