import Link from "next/link";
import BalanceReminderButton from "@/components/BalanceReminderButton";
import BalanceTestButton from "@/components/BalanceTestButton";
import { isMasterAdminSession, requireAdminSession } from "@/lib/authorize";
import { formatDateOnly, formatPackDateTime, todayDateOnlyString } from "@/lib/dateOnly";
import { getFamilyBalances, lastRemindedByFamily } from "@/lib/balanceData";
import { BALANCE_KIND_LABELS, balanceTotals, nextSummaryDay, type BalanceItem } from "@/lib/balanceRules";
import { familyBalanceReminderEmail } from "@/lib/email";
import { formatCents } from "@/lib/duesData";

export const dynamic = "force-dynamic";

function ItemLine({ item }: { item: BalanceItem }) {
  return (
    <li className="balance-line">
      <span>
        {item.label}
        {item.date && <span className="balance-line-date"> ({formatDateOnly(item.date)})</span>}
      </span>
      <span className="balance-line-amount">
        <strong>{formatCents(item.remainingCents)}</strong>
        {item.paidCents > 0 && (
          <span className="balance-line-date">
            {" "}
            of {formatCents(item.owedCents)}
          </span>
        )}
      </span>
    </li>
  );
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Who owes the pack money, family by family (siblings who share a parent
 * email or a Household together), and the reminder emails to them. Admin
 * only: every family's balance and contact addresses are on this page.
 */
export default async function BalancesPage() {
  const session = await requireAdminSession();
  const today = todayDateOnlyString();
  const { scoutingYear, families } = await getFamilyBalances();
  const [lastReminded, canTestEmail] = await Promise.all([
    lastRemindedByFamily(families.map((f) => f.key)),
    isMasterAdminSession(session),
  ]);
  const totals = balanceTotals(families);
  const remindedToday = (key: string) => {
    const at = lastReminded.get(key);
    return !!at && todayDateOnlyString(at) === today;
  };
  const sendable = families.filter((f) => f.emails.length > 0 && !remindedToday(f.key));
  const emailCount = sendable.reduce((n, f) => n + f.emails.length, 0);
  const kinds = (Object.keys(BALANCE_KIND_LABELS) as (keyof typeof BALANCE_KIND_LABELS)[]).filter(
    (kind) => totals.byKind[kind] > 0,
  );

  return (
    <>
      <div className="section-head page-head">
        <div className="eyebrow">Money</div>
        <h2>Balances &amp; Reminders</h2>
        <p>
          Every family that owes the pack money: {scoutingYear ? `${scoutingYear} ` : ""}
          <Link href="/portal/admin/dues">dues</Link> (with any sibling discount),{" "}
          <Link href="/portal/admin/events">event</Link> registrations and guests, and Pack trip sign-ups. Brothers and
          sisters who share a parent email or a household are one family, with one reminder.
        </p>
        <p className="form-note">
          Every other Thursday morning, Admins get one email listing everyone below. Next one:{" "}
          {formatDateOnly(nextSummaryDay(today))}. No email goes out when nobody owes. Families are only emailed when
          an Admin presses Send here.
        </p>
        {canTestEmail && <BalanceTestButton />}
      </div>

      <div className="card-row">
        <div className="info-card">
          <h3>Families Owing</h3>
          <p className="balance-stat">{totals.families}</p>
          {totals.familiesWithoutEmail > 0 && (
            <p className="form-note" style={{ marginBottom: 0 }}>
              {plural(totals.familiesWithoutEmail, "family has", "families have")} no usable parent email on file.
            </p>
          )}
        </div>
        <div className="info-card">
          <h3>Total Owed</h3>
          <p className="balance-stat">{formatCents(totals.totalCents)}</p>
          {kinds.length > 0 && (
            <p className="form-note" style={{ marginBottom: 0 }}>
              {kinds.map((kind) => `${BALANCE_KIND_LABELS[kind]} ${formatCents(totals.byKind[kind])}`).join(" · ")}
            </p>
          )}
        </div>
      </div>

      {families.length === 0 ? (
        <div className="info-card">Nobody owes the pack anything right now.</div>
      ) : (
        <>
          <div className="info-card" style={{ marginBottom: 20 }}>
            <h3>Remind Every Family</h3>
            <p>
              Each family gets one email listing what each scout owes, the family total and the How to Pay
              instructions with the Zelle QR code. Every parent email on file for the family gets its own copy.
              Families already reminded today are skipped.
            </p>
            {sendable.length > 0 ? (
              <BalanceReminderButton
                family="all"
                primary
                label={`Email ${plural(sendable.length, "Family", "Families")}`}
                confirmMessage={`Email a balance reminder to ${plural(sendable.length, "family", "families")} (${plural(emailCount, "email", "emails")} in all)? Families already reminded today are skipped.`}
              />
            ) : (
              <p className="form-note" style={{ marginBottom: 0 }}>
                Every family with an email on file has already been reminded today.
              </p>
            )}
          </div>

          {families.map((family) => {
            const at = lastReminded.get(family.key);
            const preview = familyBalanceReminderEmail(family);
            return (
              <details key={family.key} className="den-group balance-family">
                <summary className="den-toggle">
                  <span className="balance-family-name">{family.name}</span>
                  <span className="balance-family-total">{formatCents(family.totalCents)}</span>
                  {family.emails.length === 0 ? (
                    <span className="badge-pill badge-unpaid">No Email</span>
                  ) : at ? (
                    <span className="badge-pill badge-pending">Reminded {formatDateOnly(todayDateOnlyString(at))}</span>
                  ) : null}
                </summary>
                <div className="balance-family-body">
                  <p className="form-note">
                    {family.emails.length > 0 ? (
                      <>Sends to: {family.emails.join(", ")}</>
                    ) : (
                      <>
                        No usable parent email on file — add one in{" "}
                        <Link href="/portal/roster/parents">Parent Contacts</Link>.
                      </>
                    )}
                    {at && <> · Last reminded {formatPackDateTime(at)}</>}
                  </p>
                  {family.scouts.map((scout) => (
                    <div key={scout.id}>
                      <h4 className="balance-scout">
                        {scout.firstName} {scout.lastName}
                      </h4>
                      <ul className="balance-lines">
                        {scout.items.map((item, i) => (
                          <ItemLine key={i} item={item} />
                        ))}
                      </ul>
                    </div>
                  ))}
                  {family.otherItems.length > 0 && (
                    <div>
                      <h4 className="balance-scout">Guests and trips</h4>
                      <ul className="balance-lines">
                        {family.otherItems.map((item, i) => (
                          <ItemLine key={i} item={item} />
                        ))}
                      </ul>
                    </div>
                  )}
                  <p className="balance-family-sum">
                    Family total: <strong>{formatCents(family.totalCents)}</strong>
                  </p>
                  <details className="balance-preview">
                    <summary>Preview the email</summary>
                    <p className="form-note">
                      <strong>Subject:</strong> {preview.subject}
                    </p>
                    <pre>{preview.text}</pre>
                    <p className="form-note">The email itself also shows the Zelle QR code.</p>
                  </details>
                  {family.emails.length > 0 && remindedToday(family.key) && (
                    <p className="form-note" style={{ marginBottom: 0 }}>
                      Already reminded today — you can send again tomorrow.
                    </p>
                  )}
                  {family.emails.length > 0 && !remindedToday(family.key) && (
                    <BalanceReminderButton
                      family={family.key}
                      label="Email This Family"
                      confirmMessage={`Email the ${family.name} family a balance reminder (${formatCents(family.totalCents)} due) at ${family.emails.join(", ")}?`}
                    />
                  )}
                </div>
              </details>
            );
          })}
        </>
      )}
    </>
  );
}
