import Link from "next/link";
import SaveButton from "@/components/SaveButton";
import { isDenScopedRole, requireParentContactsSession } from "@/lib/authorize";
import { prisma } from "@/lib/prisma";
import { RANK_ORDER, denDisplayName } from "@/lib/rankConfig";
import type { Rank } from "@/generated/prisma/enums";
import { addParentAction, updateParentAction } from "@/lib/actions/parents";
import { formatPhoneNumber } from "@/lib/phone";
import EmailAllButton from "@/components/EmailAllButton";
import PrintButton from "@/components/PrintButton";
import FileExportButton from "@/components/FileExportButton";
import InviteParentPortalButton from "@/components/InviteParentPortalButton";
import RevokeParentPortalButton from "@/components/RevokeParentPortalButton";
import RemoveParentButton from "@/components/RemoveParentButton";

const inputStyle = {
  padding: "8px 12px",
  borderRadius: 8,
  border: "2px solid var(--cream-dark)",
  background: "var(--white)",
  fontSize: 16,
};

const buttonStyle = { fontSize: 15 };

export default async function ParentContactsPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string }>;
}) {
  const session = await requireParentContactsSession();
  const { view } = await searchParams;
  const isAdmin = session.role === "ADMIN";
  const printView = isAdmin && view === "print";
  const canEdit = isAdmin && !printView;

  // Den Leaders, and Committee Members who lead a den, see only their den(s).
  const isDenScoped = isDenScopedRole(session.role);
  if (isDenScoped && session.denIds.length === 0) {
    return <div className="info-card">You don&apos;t have a den assigned yet. Contact an admin.</div>;
  }

  const dens = await prisma.den.findMany({
    where: isDenScoped ? { id: { in: session.denIds } } : undefined,
    include: {
      scouts: {
        where: { active: true },
        orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
        include: {
          parents: { orderBy: { createdAt: "asc" } },
          household: { include: { scouts: { include: { den: true } } } },
        },
      },
    },
  });
  dens.sort((a, b) => {
    if (a.scoutingYear !== b.scoutingYear) return b.scoutingYear.localeCompare(a.scoutingYear);
    return RANK_ORDER.indexOf(a.rank as Rank) - RANK_ORDER.indexOf(b.rank as Rank);
  });
  const years = Array.from(new Set(dens.map((d) => d.scoutingYear)));

  return (
    <>
      <div className="section-head">
        <div className="eyebrow no-print">
          {printView ? (
            <Link href="/portal/roster/parents">← Exit Printable View</Link>
          ) : (
            <Link href="/portal/roster">← Roster</Link>
          )}
        </div>
        <h2>Cub&apos;s Parents&apos; Contact Information</h2>
        {printView ? (
          <p style={{ fontSize: 17 }}>
            Printable roster · generated {new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })}
          </p>
        ) : (
          <p style={{ fontSize: 17 }}>Parent/guardian name, email, and phone for each scout.</p>
        )}
        <p style={{ fontSize: 15, display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
          {printView && <PrintButton />}
          {printView && (
            <FileExportButton href="/api/parents/export/pdf" label="Download PDF" className="btn btn-quiet no-print" />
          )}
          {isAdmin && !printView && (
            <Link
              href="/portal/roster/parents?view=print"
              className="btn btn-quiet btn-small no-print"
            >
              Printable View
            </Link>
          )}
          {(session.role === "ADMIN" || session.role === "JUNIOR_ADMIN") && !printView && (
            <>
              <FileExportButton
                href="/api/parents/export"
                label="Export All Parent Contacts (CSV)"
                className="btn btn-quiet btn-small no-print"
              />
              <FileExportButton
                href="/api/parents/export/pdf"
                label="Export All Parent Contacts (PDF)"
                className="btn btn-quiet btn-small no-print"
              />
            </>
          )}
        </p>
      </div>

      {dens.length === 0 && <div className="info-card" style={{ fontSize: 16 }}>No dens yet.</div>}

      {printView ? (
        // Dens are already in year/rank order and each title carries its year,
        // so there are no separate year headings to strand at a page bottom.
        dens
          .filter((den) => den.scouts.length > 0)
          .map((den) => (
            <div className="table-scroll" key={den.id}>
              <table className="print-roster-table">
                <colgroup>
                  <col style={{ width: "24%" }} />
                  <col style={{ width: "24%" }} />
                  <col style={{ width: "34%" }} />
                  <col style={{ width: "18%" }} />
                </colgroup>
                <thead>
                  <tr>
                    <th colSpan={4} className="print-den-title">
                      {denDisplayName(den.rank, den.scoutingYear, den.label)}
                      <span className="print-den-count">
                        {den.scouts.length} scout{den.scouts.length === 1 ? "" : "s"}
                      </span>
                    </th>
                  </tr>
                  <tr>
                    <th>Scout</th>
                    <th>Parent / Guardian</th>
                    <th>Email</th>
                    <th>Phone</th>
                  </tr>
                </thead>
                {den.scouts.map((scout) => (
                  <tbody key={scout.id}>
                    {scout.parents.length === 0 ? (
                      <tr>
                        <td>{scout.firstName} {scout.lastName}</td>
                        <td colSpan={3} className="print-empty">No contacts on file</td>
                      </tr>
                    ) : (
                      scout.parents.map((parent, i) => (
                        <tr key={parent.id}>
                          <td>{i === 0 ? `${scout.firstName} ${scout.lastName}` : ""}</td>
                          <td>{parent.name}</td>
                          <td>{parent.email || "—"}</td>
                          <td>{parent.phone ? formatPhoneNumber(parent.phone) : "—"}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                ))}
              </table>
            </div>
          ))
      ) : (
        years.map((year) => (
        <div key={year} style={{ marginBottom: 32 }}>
          <h3 style={{ fontSize: 19, marginBottom: 14 }}>{year}</h3>
          {dens
            .filter((d) => d.scoutingYear === year)
            .map((den) => (
              <div className="info-card" key={den.id} style={{ marginBottom: 20 }}>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "flex-start",
                    flexWrap: "wrap",
                    gap: 12,
                    marginBottom: 8,
                  }}
                >
                  <h3 style={{ fontSize: 19 }}>{denDisplayName(den.rank, den.scoutingYear, den.label)}</h3>
                  {!printView && (
                    <div className="no-print" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                      <FileExportButton
                        href={`/api/parents/export/den/${den.id}`}
                        label="Export CSV"
                        className="btn btn-quiet btn-small"
                      />
                      <FileExportButton
                        href={`/api/parents/export/den/${den.id}/pdf`}
                        label="Export PDF"
                        className="btn btn-quiet btn-small"
                      />
                      <EmailAllButton
                        label="Email This Den's Parents"
                        emails={den.scouts.flatMap((scout) => scout.parents.map((parent) => parent.email))}
                      />
                    </div>
                  )}
                </div>
                {den.scouts.length === 0 ? (
                  <p style={{ marginBottom: 0, fontSize: 16 }}>No scouts yet.</p>
                ) : (
                  den.scouts.map((scout) => (
                    <div
                      key={scout.id}
                      style={{ marginBottom: 18, paddingBottom: 18, borderBottom: "1px solid var(--cream-dark)" }}
                    >
                      <h4 style={{ marginBottom: 8, fontSize: 18 }}>{scout.firstName} {scout.lastName}</h4>

                      {scout.household && scout.household.scouts.length > 1 && (
                        <p style={{ fontSize: 14, color: "var(--ink-soft)", marginBottom: 8 }}>
                          🔗 Also in {scout.household.name || "this household"}:{" "}
                          {scout.household.scouts
                            .filter((sib) => sib.id !== scout.id)
                            .map((sib) => `${sib.firstName} ${sib.lastName} (${denDisplayName(sib.den.rank, sib.den.scoutingYear, sib.den.label)})`)
                            .join(", ")}
                        </p>
                      )}

                      {scout.parents.length === 0 && (
                        <p style={{ fontSize: 16, marginBottom: 8 }}>No parent contacts on file.</p>
                      )}

                      {scout.parents.map((parent) => (
                        <div
                          key={parent.id}
                          style={{
                            background: "var(--cream)",
                            padding: "8px 12px",
                            borderRadius: 8,
                            marginBottom: 8,
                          }}
                        >
                          <div className="parent-row-main" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                            {canEdit ? (
                              <>
                                <form
                                  action={updateParentAction}
                                  className="parent-edit-form"
                                  style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", flex: 1 }}
                                >
                                  <input type="hidden" name="parentId" value={parent.id} />
                                  <input name="name" defaultValue={parent.name} required className="parent-input" style={inputStyle} placeholder="Name" />
                                  <input
                                    name="email"
                                    type="email"
                                    autoCapitalize="none"
                                    autoCorrect="off"
                                    spellCheck={false}
                                    defaultValue={parent.email ?? ""}
                                    className="parent-input"
                                    style={inputStyle}
                                    placeholder="Email"
                                  />
                                  <input
                                    name="phone"
                                    type="tel"
                                    defaultValue={parent.phone ?? ""}
                                    className="parent-input"
                                    style={inputStyle}
                                    placeholder="Phone"
                                  />
                                  <SaveButton className="btn btn-quiet btn-small" style={buttonStyle}>Save</SaveButton>
                                </form>
                                <RemoveParentButton
                                  parentId={parent.id}
                                  parentName={parent.name}
                                  scoutName={`${scout.firstName} ${scout.lastName}`}
                                  hasPortalAccess={!!parent.userId}
                                />
                              </>
                            ) : (
                              <span style={{ fontSize: 16 }}>
                                <strong>{parent.name}</strong>
                                {parent.email && ` · ${parent.email}`}
                                {parent.phone && ` · ${formatPhoneNumber(parent.phone)}`}
                              </span>
                            )}
                          </div>

                          {canEdit && (
                            <div style={{ marginTop: 8, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                              {parent.userId ? (
                                <>
                                  <span className="badge-pill badge-parent">Portal Account Active</span>
                                  <RevokeParentPortalButton parentId={parent.id} />
                                </>
                              ) : (
                                <InviteParentPortalButton parentId={parent.id} hasEmail={!!parent.email} />
                              )}
                            </div>
                          )}
                        </div>
                      ))}

                      {canEdit && (
                        <form
                          action={addParentAction}
                          className="parent-add-form"
                          style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginTop: 4 }}
                        >
                          <input type="hidden" name="scoutId" value={scout.id} />
                          <input name="name" required placeholder="Parent name" className="parent-input" style={inputStyle} />
                          <input name="email" type="email" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="Email" className="parent-input" style={inputStyle} />
                          <input name="phone" type="tel" placeholder="Phone" className="parent-input" style={inputStyle} />
                          <button type="submit" className="btn btn-primary btn-small" style={buttonStyle}>Add Parent</button>
                        </form>
                      )}
                    </div>
                  ))
                )}
              </div>
            ))}
        </div>
        ))
      )}
    </>
  );
}
