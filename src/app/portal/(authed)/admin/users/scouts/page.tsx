import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { denDisplayName, RANK_ORDER } from "@/lib/rankConfig";
import { requireAdminSession } from "@/lib/authorize";
import { registrationStatus } from "@/lib/scoutRegistration";
import type { Rank } from "@/generated/prisma/enums";
import UsersSubNav from "@/components/UsersSubNav";
import SegmentedNav from "@/components/SegmentedNav";

export default async function AdminScoutsPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string }>;
}) {
  await requireAdminSession();
  const { view } = await searchParams;
  const tab = view === "inactive" || view === "graduated" ? view : "active";
  // Graduates are inactive too (graduatedOn set); they get their own tab so the
  // Inactive list stays the scouts who might come back.
  const where =
    tab === "active"
      ? { active: true }
      : tab === "inactive"
        ? { active: false, graduatedOn: null }
        : { graduatedOn: { not: null } };

  const [scouts, inactiveCount, graduatedCount] = await Promise.all([
    prisma.scout.findMany({ where, include: { den: true } }),
    prisma.scout.count({ where: { active: false, graduatedOn: null } }),
    prisma.scout.count({ where: { graduatedOn: { not: null } } }),
  ]);
  scouts.sort((a, b) => {
    if (a.den.scoutingYear !== b.den.scoutingYear) return b.den.scoutingYear.localeCompare(a.den.scoutingYear);
    const rankDiff = RANK_ORDER.indexOf(a.den.rank as Rank) - RANK_ORDER.indexOf(b.den.rank as Rank);
    if (rankDiff !== 0) return rankDiff;
    return a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName);
  });
  const now = new Date();

  return (
    <>
      <div className="section-head">
        <div className="eyebrow">Admin</div>
        <h2>Accounts</h2>
        <p>
          {tab === "inactive"
            ? "Scouts marked inactive. They're hidden from rosters, advancement and attendance, but everything on file is kept — open one to make them active again."
            : tab === "graduated"
              ? "Arrow of Light scouts who graduated and crossed over. Their advancement record is kept for good — open one to see or export it."
              : "Every scout on the roster. Add or remove scouts from a den's page — edit their details here."}
        </p>
      </div>

      <UsersSubNav active="scouts" />

      <SegmentedNav
        active={tab}
        noPrint
        items={[
          { key: "active", href: "/portal/admin/users/scouts", label: "Active" },
          { key: "inactive", href: "/portal/admin/users/scouts?view=inactive", label: `Inactive (${inactiveCount})` },
          { key: "graduated", href: "/portal/admin/users/scouts?view=graduated", label: `Graduated (${graduatedCount})` },
        ]}
      />

      <div className="table-scroll">
        <table className="data-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Den</th>
              <th>Registration Expires</th>
              <th>Scouter ID#</th>
              <th>Registration</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {scouts.length === 0 && (
              <tr>
                <td colSpan={6}>
                  {tab === "inactive"
                    ? "No inactive scouts."
                    : tab === "graduated"
                      ? "No graduated scouts yet."
                      : "No scouts yet — add one from a den's page."}
                </td>
              </tr>
            )}
            {scouts.map((scout) => {
              const status = registrationStatus(scout.registrationExpiresOn, now);
              return (
                <tr key={scout.id}>
                  <td>{scout.firstName} {scout.lastName}</td>
                  <td className="nowrap-cell" data-label="Den">{denDisplayName(scout.den.rank, scout.den.scoutingYear, scout.den.label)}</td>
                  <td data-label="Registration Expires">
                    {scout.registrationExpiresOn
                      ? scout.registrationExpiresOn.toLocaleDateString("en-US", { timeZone: "UTC" })
                      : "—"}
                  </td>
                  <td data-label="Scouter ID#">{scout.scouterId || "—"}</td>
                  <td data-label="Registration"><span className={`badge-pill ${status.cls}`}>{status.label}</span></td>
                  <td className="actions">
                    <Link
                      className="btn btn-quiet btn-small"
                      href={`/portal/admin/users/scouts/${scout.id}`}
                    >
                      Manage
                    </Link>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
