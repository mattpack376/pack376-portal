/*
 * The Attendance & Dues downloads (/api/reports/attendance-dues/export and
 * .../pdf) against the real database: Admin gets the files, carrying the same
 * report the page shows; every other role gets 403, no session 401, and a
 * year the page doesn't offer 404.
 */
import assert from "node:assert/strict";
import { before, beforeEach, describe, it } from "node:test";
import { withTestDatabase } from "../support/db";
import { asAnonymous, resetTestState, runAs, type SessionUser } from "../support/context";
import { packFixtures } from "./fixtures/pack";

const db = withTestDatabase("attendance_dues_export");
let fx: ReturnType<typeof packFixtures>;
let admin: SessionUser;

// The fixture dens are 2026-2027; "today" is pinned inside that season.
const NOW = new Date("2026-10-01T15:00:00Z");
const d = (ymd: string) => new Date(`${ymd}T00:00:00Z`);

const CSV = "/api/reports/attendance-dues/export";
const PDF = "/api/reports/attendance-dues/export/pdf";

async function get(user: SessionUser | null, path: string, query = "") {
  const route = path.endsWith("/pdf")
    ? await import("@/app/api/reports/attendance-dues/export/pdf/route")
    : await import("@/app/api/reports/attendance-dues/export/route");
  const { NextRequest } = await import("next/server");
  const request = new NextRequest(`https://portal.pack376nyc.org${path}${query}`);
  return user ? runAs(user, () => route.GET(request)) : (await asAnonymous(() => route.GET(request))).result;
}

before(async () => {
  await db.ready;
  fx = packFixtures(db.prisma);
  admin = await fx.user("ADMIN");

  const den = await fx.den("WOLF");
  const ann = await fx.scout(den.id, { firstName: "Ann" });
  const ben = await fx.scout(den.id, { firstName: "=Ben" });
  await db.prisma.duesSettings.create({ data: { scoutingYear: "2026-2027", amountCents: 10000 } });
  await db.prisma.duesPayment.create({ data: { scoutId: ann.id, scoutingYear: "2026-2027", amountCents: 10000, paidOn: d("2026-09-12") } });

  const sep11 = await db.prisma.meetingDate.create({ data: { date: d("2026-09-11") } });
  const sep18 = await db.prisma.meetingDate.create({ data: { date: d("2026-09-18"), label: "Camp Conron" } });
  await db.prisma.attendance.createMany({
    data: [
      { scoutId: ann.id, meetingDateId: sep11.id, present: true },
      { scoutId: ben.id, meetingDateId: sep11.id, present: false },
      { scoutId: ann.id, meetingDateId: sep18.id, present: true },
    ],
  });
  const chair = await db.prisma.adultLeader.create({
    data: { name: "Pat Chair", positions: ["Committee Chair"], section: "COMMITTEE" },
  });
  await db.prisma.adultLeaderAttendance.create({ data: { adultLeaderId: chair.id, meetingDateId: sep11.id, present: true } });
});

beforeEach(() => resetTestState());

describe("attendance & dues downloads", () => {
  it("gives Admin the CSV the page's report builds, privately", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: NOW });
    const res = await get(admin, CSV, "?year=2026-2027");
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Cache-Control"), "private, no-store");
    assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff");
    assert.match(res.headers.get("Content-Disposition") ?? "", /filename="pack376-attendance-dues-2026-2027\.csv"/);

    const lines = (await res.text()).replace(/^﻿/, "").split("\n");
    assert.match(lines[1], /,2026-09-11,2026-09-18 Camp Conron,Present,Nights Taken,/);
    const ann = lines.find((l) => l.includes(",Ann,"))!;
    assert.match(ann, /,Present,Present,2,2,100\.00,,100\.00,0\.00,Paid in Full,2026-09-12$/);
    const ben = lines.find((l) => l.includes(",'=Ben,"))!;
    assert.match(ben, /,Absent,Absent,0,2,100\.00,,0\.00,100\.00,Unpaid,$/);
    assert.ok(lines.includes("2026-2027,All dens,Dues Total,1 of 2 active scouts paid,,,,,,200.00,,100.00,100.00,,"));
    assert.ok(lines.some((l) => l.startsWith("2026-2027,Committee,Pat Chair,Committee Chair,Present,Not Taken,1,1")));
  });

  it("gives Admin the PDF, and the newest year when none is asked for", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: NOW });
    const res = await get(admin, PDF);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Content-Type"), "application/pdf");
    assert.equal(res.headers.get("Cache-Control"), "private, no-store");
    assert.match(res.headers.get("Content-Disposition") ?? "", /filename="pack376-attendance-dues-2026-2027\.pdf"/);
    assert.equal(Buffer.from(await res.arrayBuffer()).subarray(0, 5).toString(), "%PDF-");
  });

  it("turns away every other role with 403 and no session with 401", async () => {
    for (const role of ["JUNIOR_ADMIN", "COMMITTEE", "DEN", "ATTENDANCE_ADMIN", "PHOTOGRAPHER", "PARENT", "TRIP_VIEWER"] as const) {
      const user = await fx.user(role);
      assert.equal((await get(user, CSV)).status, 403, `${role} CSV`);
      assert.equal((await get(user, PDF)).status, 403, `${role} PDF`);
    }
    assert.equal((await get(null, CSV)).status, 401);
    assert.equal((await get(null, PDF)).status, 401);
  });

  it("answers 404 for a year the page doesn't offer", async () => {
    for (const year of ["1999-2000", "2026-2027%27", "../x"]) {
      assert.equal((await get(admin, CSV, `?year=${year}`)).status, 404, year);
      assert.equal((await get(admin, PDF, `?year=${year}`)).status, 404, year);
    }
  });
});
