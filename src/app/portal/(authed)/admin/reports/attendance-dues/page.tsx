import Link from "next/link";
import FileExportButton from "@/components/FileExportButton";
import { requireAdminSession } from "@/lib/authorize";
import { getAdminScoutingYears } from "@/lib/attendanceData";
import { getAttendanceDuesReport } from "@/lib/attendanceDuesReportData";
import type { ReportCell, ReportColumn } from "@/lib/attendanceDuesReport";
import { formatPositions } from "@/lib/adultLeaderSections";
import { formatCents } from "@/lib/duesData";
import { paymentStatus } from "@/lib/paymentStatus";

const shortDate = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" });

function Mark({ cell }: { cell: ReportCell }) {
  if (cell === null) {
    return <span className="adr-mark adr-none" role="img" aria-label="Attendance not taken">–</span>;
  }
  return cell ? (
    <span className="adr-mark adr-yes" role="img" aria-label="Present">✓</span>
  ) : (
    <span className="adr-mark adr-no" role="img" aria-label="Not present">✕</span>
  );
}

function DateHeaders({ columns }: { columns: ReportColumn[] }) {
  return (
    <>
      {columns.map((c) => (
        <th key={c.id} scope="col" className="adr-date">
          {shortDate.format(c.date)}
          {c.label && <small>{c.label}</small>}
        </th>
      ))}
    </>
  );
}

function PresentRow({ columns, extraCells }: { columns: ReportColumn[]; extraCells: number }) {
  return (
    <tr className="adr-totals">
      <th scope="row">Present</th>
      {columns.map((c) => (
        <td key={c.id}>{c.taken ? <>{c.presentCount}<i>/{c.listedCount}</i></> : <i>–</i>}</td>
      ))}
      {Array.from({ length: extraCells }, (_, i) => (
        <td key={i} />
      ))}
    </tr>
  );
}

/** Admin only: every scout's Friday attendance beside their dues, then the committee and leaders. */
export default async function AttendanceDuesReportPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string }>;
}) {
  // Checked here as well as in the layout, which isn't re-run on every navigation.
  await requireAdminSession();
  const years = await getAdminScoutingYears();
  const { year: requestedYear } = await searchParams;
  const scoutingYear = requestedYear && years.includes(requestedYear) ? requestedYear : years[0];

  if (!scoutingYear) {
    return <div className="info-card">No dens exist yet — create one from the Dashboard first.</div>;
  }

  const { scouts, leaders, dues } = await getAttendanceDuesReport(scoutingYear);
  const percentCollected =
    dues.totalDueCents && dues.totalDueCents > 0
      ? Math.min(100, Math.round((dues.collectedCents / dues.totalDueCents) * 100))
      : 0;

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">Reports</div>
          <h2>Attendance &amp; Dues</h2>
        </div>
        <form style={{ display: "flex", gap: 10, alignItems: "flex-end" }}>
          <div className="form-field" style={{ marginBottom: 0 }}>
            <label htmlFor="year">Scouting Year</label>
            <select id="year" name="year" defaultValue={scoutingYear}>
              {years.map((y) => (
                <option key={y} value={y}>{y}</option>
              ))}
            </select>
          </div>
          <button type="submit" className="btn btn-quiet">
            Go
          </button>
        </form>
      </div>

      {/* Admin only, like this page; the routes check it too. */}
      <p className="adr-exports">
        <FileExportButton
          href={`/api/reports/attendance-dues/export/pdf?year=${encodeURIComponent(scoutingYear)}`}
          label="Export PDF"
          className="btn btn-quiet btn-small"
        />
        <FileExportButton
          href={`/api/reports/attendance-dues/export?year=${encodeURIComponent(scoutingYear)}`}
          label="Export CSV"
          className="btn btn-quiet btn-small"
        />
      </p>

      <p className="adr-key">
        <span><Mark cell={true} /> Present</span>
        <span><Mark cell={false} /> Not present</span>
        <span><Mark cell={null} /> Attendance not taken</span>
      </p>

      <h3 className="adr-heading">Scouts</h3>
      <div className="adr-dues">
        <div
          className="adr-bar"
          role="img"
          aria-label={dues.totalDueCents === null ? "Season fee not set" : `${percentCollected}% of dues collected`}
        >
          <span style={{ width: `${percentCollected}%` }} />
        </div>
        <p>
          {dues.totalDueCents === null ? (
            <>
              <b>{formatCents(dues.collectedCents)}</b> collected · season fee not set
            </>
          ) : (
            <>
              <b>{formatCents(dues.collectedCents)}</b> collected of {formatCents(dues.totalDueCents)} ·{" "}
              <b>{formatCents(dues.remainingCents ?? 0)}</b> still owed · {dues.paidScoutCount} of{" "}
              {dues.activeScoutCount} active scouts paid
            </>
          )}
        </p>
      </div>

      {scouts.rowCount === 0 ? (
        <div className="info-card">No scouts in this scouting year yet.</div>
      ) : (
        <div className="adr-scroll">
          <table className="adr-table">
            <thead>
              <tr>
                <th scope="col" className="adr-name">Scout</th>
                <DateHeaders columns={scouts.columns} />
                <th scope="col" className="adr-total">Total</th>
                <th scope="col" className="adr-money">Dues</th>
                <th scope="col" className="adr-status">Status</th>
              </tr>
            </thead>
            <tbody>
              {scouts.dens.map((den) => (
                <DenRows key={den.id} den={den} columnCount={scouts.columns.length} scoutingYear={scoutingYear} />
              ))}
            </tbody>
            <tfoot>
              <PresentRow columns={scouts.columns} extraCells={3} />
            </tfoot>
          </table>
        </div>
      )}

      <h3 className="adr-heading">Leaders &amp; Committee</h3>
      {leaders.rowCount === 0 ? (
        <div className="info-card">Nobody is on the Committee &amp; Leaders list yet.</div>
      ) : (
        <div className="adr-scroll">
          <table className="adr-table">
            <thead>
              <tr>
                <th scope="col" className="adr-name">Leader</th>
                <DateHeaders columns={leaders.columns} />
                <th scope="col" className="adr-total">Total</th>
              </tr>
            </thead>
            <tbody>
              {leaders.sections.map((section) => (
                <SectionRows key={section.key} section={section} columnCount={leaders.columns.length} />
              ))}
            </tbody>
            <tfoot>
              <PresentRow columns={leaders.columns} extraCells={1} />
            </tfoot>
          </table>
        </div>
      )}

      <p className="form-note">
        Fridays so far this scouting year; Scout Sundays and No Meeting days are left out. On a night attendance was
        taken, anyone without a mark counts as not present. Totals are nights present out of nights taken. Dues match
        the Dues Tracking page. Leaders are the people on the Committee &amp; Leaders list now.
      </p>
    </>
  );
}

type Scouts = Awaited<ReturnType<typeof getAttendanceDuesReport>>["scouts"];
type Leaders = Awaited<ReturnType<typeof getAttendanceDuesReport>>["leaders"];

function DenRows({
  den,
  columnCount,
  scoutingYear,
}: {
  den: Scouts["dens"][number];
  columnCount: number;
  scoutingYear: string;
}) {
  return (
    <>
      <tr className="adr-group">
        <th scope="colgroup" colSpan={columnCount + 4}>
          <span>
            {den.name} <em>{den.rows.length} scout{den.rows.length === 1 ? "" : "s"}</em>
          </span>
        </th>
      </tr>
      {den.rows.map((scout) => {
        const status = paymentStatus(scout.remainingCents, scout.paidCents);
        return (
          <tr key={scout.id}>
            <th scope="row" className="adr-name">
              <Link href={`/portal/admin/dues/${scout.id}?year=${encodeURIComponent(scoutingYear)}`}>
                {scout.firstName} <b>{scout.lastName}</b>
              </Link>
            </th>
            {scout.cells.map((cell, i) => (
              <td key={i}><Mark cell={cell} /></td>
            ))}
            <td className="adr-total">{scout.presentCount}<i>/{scout.takenCount}</i></td>
            <td className="adr-money">
              {scout.dueCents === null ? "—" : formatCents(scout.dueCents)}
              {scout.isOverridden && <small>custom rate</small>}
            </td>
            <td className="adr-status">
              {!scout.active ? (
                <span className="badge-pill badge-pending">Inactive</span>
              ) : (
                <>
                  <span className={`badge-pill ${status.cls}`}>{status.label}</span>
                  {scout.remainingCents !== null && scout.remainingCents > 0 ? (
                    <small>owes {formatCents(scout.remainingCents)}</small>
                  ) : (
                    scout.lastPaidOn && <small>{shortDate.format(scout.lastPaidOn)}</small>
                  )}
                </>
              )}
            </td>
          </tr>
        );
      })}
    </>
  );
}

function SectionRows({ section, columnCount }: { section: Leaders["sections"][number]; columnCount: number }) {
  return (
    <>
      <tr className="adr-group">
        <th scope="colgroup" colSpan={columnCount + 2}>
          <span>
            {section.label} <em>{section.rows.length}</em>
          </span>
        </th>
      </tr>
      {section.rows.map((leader) => (
        <tr key={leader.id}>
          <th scope="row" className="adr-name">
            <b>{leader.name}</b>
            {leader.positions.length > 0 && <small>{formatPositions(leader.positions)}</small>}
          </th>
          {leader.cells.map((cell, i) => (
            <td key={i}><Mark cell={cell} /></td>
          ))}
          <td className="adr-total">{leader.presentCount}<i>/{leader.takenCount}</i></td>
        </tr>
      ))}
    </>
  );
}
