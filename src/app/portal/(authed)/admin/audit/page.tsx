import Link from "next/link";
import { requireMasterAdminSession } from "@/lib/authorize";
import { ROLE_LABELS, ROLE_BADGE_CLASSES } from "@/lib/roleLabels";
import {
  AUDIT_TABS,
  AUDIT_PAGE_SIZES,
  DEFAULT_AUDIT_PAGE_SIZE,
  NO_ACCOUNT_ROLE,
  auditCategoryLabel,
  getAuditLogPage,
  isAuditTab,
  parseAuditDetails,
  parseAuditPageSize,
  parseAuditRoleFilter,
  type AuditTab,
} from "@/lib/auditLogData";
import { OWN_ACCOUNT_USERNAMES, parseOwnAccountsView, type OwnAccountsView } from "@/lib/ownAccounts";
import SegmentedNav from "@/components/SegmentedNav";
import { ADVANCEMENT_AUDIT_RETENTION_MONTHS, AUDIT_RETENTION_MONTHS } from "@/lib/audit";

/** The own-accounts control, in order. See src/lib/ownAccounts.ts. */
const MINE_LABELS: Record<OwnAccountsView, string> = {
  hide: "Hide my accounts",
  show: "Show everyone",
  only: "Only my accounts",
};

/**
 * The full history of changes made through the portal, split into tabs by
 * type — Main, Sign-ins, Failed Sign-ins, Security, Attendance, Dues & Payments,
 * Trips (Camp Conron, Cyclones Overnight), 50/50 Raffles, plus an "All activity" list (see AUDIT_TABS in
 * src/lib/auditLogData.ts). Entries by the master admin's own accounts are
 * hidden on every tab until asked for (`mine`), except failed and blocked
 * sign-ins on them; nothing about what is recorded changes.
 *
 * Master admins only (requireMasterAdminSession), matching the Danger Zone
 * reset page: a log that the people it records can edit their own way out of
 * isn't worth much, and regular admins are themselves subjects of it.
 * Deliberately read-only — there is no UI anywhere that edits or deletes an
 * AuditLog row. The only deletion is the age-based retention sweep in
 * src/lib/audit.ts, which nobody can aim at a particular entry.
 */
export default async function AuditLogPage({
  searchParams,
}: {
  searchParams: Promise<{
    view?: string;
    role?: string;
    actor?: string;
    category?: string;
    denId?: string;
    ip?: string;
    page?: string;
    per?: string;
    mine?: string;
  }>;
}) {
  await requireMasterAdminSession();
  const params = await searchParams;

  const view: AuditTab = isAuditTab(params.view) ? params.view : "main";
  const role = parseAuditRoleFilter(params.role);
  const pageSize = parseAuditPageSize(params.per);
  const mine = parseOwnAccountsView(params.mine);
  const pageParam = Number(params.page);
  const requestedPage = Number.isInteger(pageParam) && pageParam > 0 ? pageParam : 1;

  const { entries, total, hiddenCount, page, pageCount, actors, categories, dens, roles } = await getAuditLogPage({
    tab: view,
    role,
    actorUserId: params.actor || undefined,
    category: params.category || undefined,
    denId: params.denId || undefined,
    ipAddress: params.ip || undefined,
    mine,
    page: requestedPage,
    pageSize,
  });

  /** Page size and whose entries to show are how you like to read the log, not
   *  filters, so unlike the filters they follow you across tabs, through Clear,
   *  and onto an address. */
  const auditHref = (query: URLSearchParams, size: number = pageSize, whose: OwnAccountsView = mine) => {
    if (whose !== "hide") query.set("mine", whose);
    if (size !== DEFAULT_AUDIT_PAGE_SIZE) query.set("per", String(size));
    return `/portal/admin/audit?${query.toString()}`;
  };

  // Filters are scoped to the tab, so carrying them across tabs would usually
  // land on an empty table (the Sign-ins tab has no "Advancement" entries).
  const tabs = (Object.keys(AUDIT_TABS) as AuditTab[]).map((key) => ({
    key,
    href: auditHref(new URLSearchParams({ view: key })),
    label: AUDIT_TABS[key].label,
  }));

  /** The current tab and filters at another page — or, from the Per page and
   *  own-accounts links, at another page size or showing other people's
   *  entries (back to page 1, since the old page number means something
   *  different there). */
  const pageHref = (targetPage: number, size: number = pageSize, whose: OwnAccountsView = mine) => {
    const query = new URLSearchParams({ view });
    if (role) query.set("role", role);
    if (params.actor) query.set("actor", params.actor);
    if (params.category) query.set("category", params.category);
    if (params.denId) query.set("denId", params.denId);
    if (params.ip) query.set("ip", params.ip);
    if (targetPage > 1) query.set("page", String(targetPage));
    return auditHref(query, size, whose);
  };

  const firstOnPage = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const lastOnPage = Math.min(page * pageSize, total);
  const hasFilters = !!(role || params.actor || params.category || params.denId || params.ip);

  const nothingButHidden = total === 0 && hiddenCount > 0;
  let emptyMessage: string;
  if (nothingButHidden) {
    emptyMessage = hasFilters
      ? "Every entry that matches these filters is from your accounts, which are hidden."
      : "Every entry on this tab is from your accounts, which are hidden.";
  } else if (mine === "only") {
    emptyMessage = hasFilters
      ? "No entries from your accounts match these filters."
      : "No entries from your accounts on this tab.";
  } else if (hasFilters) {
    emptyMessage = "No entries match these filters.";
  } else {
    emptyMessage = `Nothing recorded yet. Entries appear here as soon as someone changes something in the portal, and are kept for ${AUDIT_RETENTION_MONTHS} months (advancement changes for ${ADVANCEMENT_AUDIT_RETENTION_MONTHS / 12} years).`;
  }

  /** Filtering by address is reached by clicking one in the table, so the GET
   *  form has to carry it forward as a hidden field or Apply would drop it.
   *  It always opens "All activity": the question an address raises is
   *  everything it did — sign-ins and changes together — not just the kind of
   *  entry it happened to be clicked from. */
  const ipFilterHref = (ip: string) => auditHref(new URLSearchParams({ view: "all", ip }));

  return (
    <>
      <div className="section-head">
        <div className="eyebrow">Admin</div>
        <h2>Audit Log</h2>
        <p>
          Every change made through the portal, plus every sign-in and failed sign-in attempt, newest first — who did
          it, what it was, and the values before and after — sorted into tabs by type. Entries are never edited, and no one can delete a
          particular one; they age out on their own after {AUDIT_RETENTION_MONTHS} months ({ADVANCEMENT_AUDIT_RETENTION_MONTHS / 12} years
          for advancement changes, so a scout&apos;s whole Lion-to-Arrow-of-Light history is kept — without the device and location details after {AUDIT_RETENTION_MONTHS} months). Only the master admin
          accounts can read this page. Entries by your own accounts ({OWN_ACCOUNT_USERNAMES.join(", ")}) start out
          hidden, apart from failed and blocked sign-ins.
        </p>
      </div>

      <SegmentedNav
        noPrint
        active="log"
        items={[
          { key: "advancement", href: "/portal/audits/advancement", label: "Advancement" },
          { key: "log", href: "/portal/admin/audit", label: "Audit Log" },
        ]}
      />

      <SegmentedNav items={tabs} active={view} noPrint />

      <p className="form-note" style={{ marginTop: -12, marginBottom: 20 }}>
        {AUDIT_TABS[view].description}
      </p>

      {/*
        A plain GET form: the page is a Server Component and every filter is a
        search param, so this needs no client JavaScript. Resetting to page 1
        on a new filter happens for free, since `page` isn't a field here.
      */}
      <form method="get" className="info-card no-print" style={{ marginBottom: 24, padding: 20 }}>
        <input type="hidden" name="view" value={view} />
        {params.ip && <input type="hidden" name="ip" value={params.ip} />}
        {mine !== "hide" && <input type="hidden" name="mine" value={mine} />}
        {pageSize !== DEFAULT_AUDIT_PAGE_SIZE && <input type="hidden" name="per" value={pageSize} />}
        <div className="form-row" style={{ marginBottom: 12, alignItems: "flex-end" }}>
          <div className="form-field">
            <label htmlFor="audit-role">Role</label>
            <select id="audit-role" name="role" defaultValue={role ?? ""}>
              <option value="">Any role</option>
              {roles.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.value === NO_ACCOUNT_ROLE ? "No account" : ROLE_LABELS[option.value] ?? option.value} —{" "}
                  {option.count}
                </option>
              ))}
            </select>
          </div>
          <div className="form-field">
            <label htmlFor="audit-actor">Who</label>
            <select id="audit-actor" name="actor" defaultValue={params.actor ?? ""}>
              <option value="">Anyone</option>
              {actors.map((actor) => (
                <option key={actor.id} value={actor.id}>
                  {actor.displayName} ({actor.username}) — {actor.count}
                </option>
              ))}
            </select>
          </div>
          {/* Sign-ins, Failed Sign-ins, Attendance and Dues are one area each, where this
              would only ever offer the one choice. */}
          {(categories.length > 1 || params.category) && (
            <div className="form-field">
              <label htmlFor="audit-category">What</label>
              <select id="audit-category" name="category" defaultValue={params.category ?? ""}>
                <option value="">Anything</option>
                {categories.map((category) => (
                  <option key={category.value} value={category.value}>
                    {category.label} — {category.count}
                  </option>
                ))}
              </select>
            </div>
          )}
          {dens.length > 0 && (
            <div className="form-field">
              <label htmlFor="audit-den">Den</label>
              <select id="audit-den" name="denId" defaultValue={params.denId ?? ""}>
                <option value="">Any den</option>
                {dens.map((den) => (
                  <option key={den.id} value={den.id}>
                    {den.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="form-field form-field-auto">
            <button className="btn btn-primary btn-small" type="submit">
              Apply
            </button>
          </div>
          {hasFilters && (
            <div className="form-field form-field-auto">
              <Link className="btn btn-quiet btn-small" href={auditHref(new URLSearchParams({ view }))}>
                Clear
              </Link>
            </div>
          )}
        </div>
        <SegmentedNav
          active={mine}
          items={(Object.keys(MINE_LABELS) as OwnAccountsView[]).map((key) => ({
            key,
            href: pageHref(1, pageSize, key),
            label: MINE_LABELS[key],
          }))}
        />
        {params.ip && (
          <p className="form-note" style={{ marginTop: 0, marginBottom: 8 }}>
            Showing only activity from <strong style={{ fontWeight: 700 }}>{params.ip}</strong>.
          </p>
        )}
        <div className="segmented" style={{ marginBottom: 0, alignItems: "center", justifyContent: "space-between" }}>
          <p className="form-note" style={{ margin: 0 }}>
            {total === 0
              ? nothingButHidden
                ? "No entries to show."
                : "No entries match."
              : `Showing ${firstOnPage}–${lastOnPage} of ${total} ${total === 1 ? "entry" : "entries"}.`}
            {hiddenCount > 0 && (
              <>
                {" "}
                {hiddenCount} {hiddenCount === 1 ? "entry" : "entries"} from your accounts{" "}
                {hiddenCount === 1 ? "is" : "are"} hidden.{" "}
                <Link className="btn-link" href={pageHref(1, pageSize, "show")} scroll={false}>
                  Show them
                </Link>
              </>
            )}
          </p>
          {/* Links rather than a select, so a new size applies on click —
              the page has no client JavaScript to submit a select with. */}
          <div className="segmented" style={{ marginBottom: 0, alignItems: "center" }}>
            <span className="form-note" style={{ marginTop: 0 }}>
              Per page
            </span>
            {AUDIT_PAGE_SIZES.map((size) => (
              <Link
                key={size}
                href={pageHref(1, size)}
                scroll={false}
                aria-current={size === pageSize ? "true" : undefined}
                className={`btn btn-small ${size === pageSize ? "btn-primary" : "btn-quiet"}`}
              >
                {size}
              </Link>
            ))}
          </div>
        </div>
      </form>

      <div className="table-scroll">
        <table className="data-table">
          <thead>
            <tr>
              <th>When</th>
              <th>Who</th>
              <th>What changed</th>
              <th style={{ whiteSpace: "nowrap" }}>Area</th>
            </tr>
          </thead>
          <tbody>
            {entries.length === 0 && (
              <tr>
                <td colSpan={4}>{emptyMessage}</td>
              </tr>
            )}
            {entries.map((entry) => {
              const details = parseAuditDetails(entry.details);
              return (
                <tr key={entry.id}>
                  {/*
                    Date and time on separate lines rather than one nowrap
                    string: on a phone the single line was wide enough to push
                    "What changed" — the column you actually came for — off the
                    side of the scroll container.
                  */}
                  <td style={{ fontVariantNumeric: "tabular-nums" }}>
                    <div>
                      {entry.createdAt.toLocaleDateString("en-US", {
                        timeZone: "America/New_York",
                        month: "short",
                        day: "numeric",
                        year: "numeric",
                      })}
                    </div>
                    <div className="form-note" style={{ marginTop: 0 }}>
                      {entry.createdAt.toLocaleTimeString("en-US", {
                        timeZone: "America/New_York",
                        hour: "numeric",
                        minute: "2-digit",
                      })}
                    </div>
                  </td>
                  <td data-label="Who" className="cell-block">
                    <div style={{ display: "flex", flexDirection: "column", gap: 4, alignItems: "flex-start" }}>
                      <span style={{ fontWeight: 700 }}>{entry.actorDisplayName}</span>
                      <span className="form-note" style={{ marginTop: 0 }}>
                        {entry.actorUsername}
                      </span>
                      {/* No role at all means no account behind the entry — a
                          failed sign-in for a username that doesn't exist. */}
                      <span
                        className={`badge-pill ${
                          entry.actorRole ? ROLE_BADGE_CLASSES[entry.actorRole] ?? "badge-pending" : "badge-pending"
                        }`}
                      >
                        {entry.actorRole ? ROLE_LABELS[entry.actorRole] ?? entry.actorRole : "No account"}
                      </span>
                      {/* Clicking it pivots to everything from that address —
                          the question a run of failed sign-ins raises, and the
                          one worth asking of an unexpected change too. */}
                      {entry.ipAddress && (
                        <Link
                          className="form-note"
                          style={{ marginTop: 0, fontVariantNumeric: "tabular-nums" }}
                          href={ipFilterHref(entry.ipAddress)}
                          title={`Show everything from ${entry.ipAddress}`}
                        >
                          {entry.ipAddress}
                        </Link>
                      )}
                      {/* Entries from before these were recorded have
                          neither, so the lines are simply absent. The place is
                          where the address resolves, which a VPN or a phone
                          carrier can put in the wrong city. */}
                      {entry.deviceInfo && (
                        <span className="form-note" style={{ marginTop: 0 }}>
                          {entry.deviceInfo}
                        </span>
                      )}
                      {entry.location && (
                        <span
                          className="form-note"
                          style={{ marginTop: 0 }}
                          title="Approximate — worked out from the IP address, so a VPN or mobile carrier can show a different city"
                        >
                          {entry.location}
                        </span>
                      )}
                    </div>
                  </td>
                  <td data-label="What changed" className="cell-block">
                    <div>{entry.summary}</div>
                    {details.length > 0 && (
                      <ul
                        className="form-note"
                        style={{ marginTop: 6, marginBottom: 0, paddingLeft: 16, listStyle: "disc" }}
                      >
                        {details.map((detail, index) => (
                          <li key={`${detail.label}-${index}`} style={{ marginBottom: 2 }}>
                            <strong style={{ fontWeight: 700 }}>{detail.label}:</strong>{" "}
                            <span title={detail.from}>{truncate(detail.from)}</span> → <span title={detail.to}>{truncate(detail.to)}</span>
                            {/* The whole text, for touch screens too (they never show a title tooltip). */}
                            {(detail.from.length > TRUNCATE_AT || detail.to.length > TRUNCATE_AT) && (
                              <details style={{ marginTop: 2 }}>
                                <summary className="den-toggle">Show full text</summary>
                                <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", marginTop: 4 }}>
                                  <strong style={{ fontWeight: 700 }}>Before:</strong> {detail.from}
                                </div>
                                <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", marginTop: 4 }}>
                                  <strong style={{ fontWeight: 700 }}>After:</strong> {detail.to}
                                </div>
                              </details>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </td>
                  <td data-label="Area" style={{ whiteSpace: "nowrap" }}>{auditCategoryLabel(entry.category)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {pageCount > 1 && (
        <div className="segmented no-print" style={{ marginTop: 20, alignItems: "center" }}>
          {page > 1 ? (
            <Link className="btn btn-quiet btn-small" href={pageHref(page - 1)}>
              ← Newer
            </Link>
          ) : (
            <span className="btn btn-quiet btn-small" aria-disabled="true" style={{ opacity: 0.45 }}>
              ← Newer
            </span>
          )}
          <span className="form-note" style={{ marginTop: 0, alignSelf: "center" }}>
            Page {page} of {pageCount}
          </span>
          {page < pageCount ? (
            <Link className="btn btn-quiet btn-small" href={pageHref(page + 1)}>
              Older →
            </Link>
          ) : (
            <span className="btn btn-quiet btn-small" aria-disabled="true" style={{ opacity: 0.45 }}>
              Older →
            </span>
          )}
        </div>
      )}
    </>
  );
}

/**
 * Details hold whole descriptions and pasted HTML, which would otherwise
 * stretch a row well past the table. The untruncated value stays available as
 * the cell's title attribute.
 */
const TRUNCATE_AT = 120;

function truncate(value: string, max = TRUNCATE_AT) {
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`;
}
