import FileExportButton from "@/components/FileExportButton";
import { isLedgerSession, requireYearEndReportSession } from "@/lib/authorize";
import { getYearEndReport, getYearEndScoutingYears } from "@/lib/yearEndReportData";
import type { YearEndStat, YearEndTable } from "@/lib/yearEndReport";

function Stats({ stats, highlights }: { stats: YearEndStat[]; highlights?: boolean }) {
  return (
    <dl className={highlights ? "yer-stats yer-highlights" : "yer-stats"}>
      {stats.map((stat) => (
        <div key={stat.label} className="yer-stat">
          <dt>{stat.label}</dt>
          <dd>
            <b>{stat.value}</b>
            {stat.detail && <small>{stat.detail}</small>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Table({ table }: { table: YearEndTable }) {
  const align = (i: number) => (table.numeric[i] ? "yer-num" : undefined);
  return (
    <div className="yer-block">
      <h4>{table.title}</h4>
      {table.rows.length === 0 ? (
        <p className="form-note">{table.empty}</p>
      ) : (
        <div className="table-scroll">
          <table className="data-table yer-table">
            <thead>
              <tr>
                {table.columns.map((c, i) => (
                  <th key={c} scope="col" className={align(i)}>{c}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((row, r) => (
                <tr key={r}>
                  {row.map((cell, i) => (
                    <td key={i} data-label={i === 0 ? undefined : table.columns[i]} className={align(i)}>{cell}</td>
                  ))}
                </tr>
              ))}
              {/* A last body row, not a tfoot: on phones each row becomes a card, and a tfoot wouldn't. */}
              {table.total && (
                <tr className="yer-total">
                  {table.total.map((cell, i) => (
                    <td key={i} data-label={i === 0 ? undefined : table.columns[i]} className={align(i)}>
                      {i === 0 ? cell || "Total" : cell}
                    </td>
                  ))}
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** Admin and Junior Admin: one scouting year summed up for the chartered organization and the committee. */
export default async function YearEndReportPage({ searchParams }: { searchParams: Promise<{ year?: string }> }) {
  const { year: requestedYear } = await searchParams;
  const session = await requireYearEndReportSession();
  const years = await getYearEndScoutingYears();
  const scoutingYear = requestedYear && years.includes(requestedYear) ? requestedYear : years[0];

  if (!scoutingYear) {
    return <div className="info-card">No dens exist yet, so there is no scouting year to report on.</div>;
  }

  const report = await getYearEndReport(scoutingYear, { includeLedger: await isLedgerSession(session) });
  const query = `?year=${encodeURIComponent(scoutingYear)}`;

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">Reports</div>
          <h2>Year-End Report</h2>
        </div>
        <form className="yer-year">
          <div className="form-field">
            <label htmlFor="year">Scouting Year</label>
            <select id="year" name="year" defaultValue={scoutingYear}>
              {years.map((y) => (
                <option key={y} value={y}>{y}</option>
              ))}
            </select>
          </div>
          <button type="submit" className="btn btn-quiet">Go</button>
        </form>
      </div>

      <p className="form-note">
        For the chartered organization and the pack committee: {report.periodLabel}.{" "}
        {report.inProgress ? (
          <b>This scouting year isn&apos;t over yet — figures run through {report.throughLabel}.</b>
        ) : (
          "The whole scouting year."
        )}
      </p>

      <p className="yer-exports">
        <FileExportButton href={`/api/reports/year-end/export/pdf${query}`} label="Export PDF" className="btn btn-quiet btn-small" />
        <FileExportButton href={`/api/reports/year-end/export${query}`} label="Export CSV" className="btn btn-quiet btn-small" />
      </p>

      <Stats stats={report.highlights} highlights />

      {report.sections.map((section) => (
        <section key={section.key} className="yer-section" aria-labelledby={`yer-${section.key}`}>
          <h3 id={`yer-${section.key}`}>{section.title}</h3>
          {section.note && <p className="form-note">{section.note}</p>}
          {section.blocks.map((block, i) =>
            block.kind === "stats" ? (
              <div key={i} className="yer-block">
                {block.title && <h4>{block.title}</h4>}
                <Stats stats={block.stats} />
              </div>
            ) : (
              <Table key={i} table={block} />
            ),
          )}
        </section>
      ))}
    </>
  );
}
