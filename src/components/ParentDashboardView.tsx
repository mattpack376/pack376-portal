import Link from "next/link";
import ConfirmSubmitButton from "@/components/ConfirmSubmitButton";
import { activeScoutIdsOf, getParentDashboardData } from "@/lib/parentDashboardData";
import { getScoutsAdvancementByIds } from "@/lib/denData";
import { formatCents } from "@/lib/duesData";
import { RANK_ORDER, denDisplayName } from "@/lib/rankConfig";
import { DEADLINE_CATEGORY_LABELS, DEADLINE_CATEGORY_ICONS, formatDueDate } from "@/lib/deadlineCategories";
import { getPublicBaseUrl } from "@/lib/appUrl";
import ScoutChecklist from "@/components/ScoutChecklist";
import AdvancementHistory from "@/components/AdvancementHistory";
import CollapsibleGroup from "@/components/CollapsibleGroup";
import NextMeetingCard from "@/components/NextMeetingCard";
import PaymentInstructionsCard from "@/components/PaymentInstructionsCard";
import UpcomingEventsSection from "@/components/UpcomingEventsSection";
import ConsentStatusBadge from "@/components/ConsentStatusBadge";
import { RELATIONSHIP_LABELS } from "@/lib/photoConsentLabels";
import { formatLongDate } from "@/lib/dateOnly";
import ActionForm from "@/components/ActionForm";
import SubmitButton from "@/components/SubmitButton";
import GuestSelfRegistrationForm from "@/components/GuestSelfRegistrationForm";
import { registerMyScoutsForEventAction, removeMyGuestGroupAction } from "@/lib/actions/events";
import { openMyPermissionSlipAction } from "@/lib/actions/permissionSlips";
import { getFamilySlips } from "@/lib/permissionSlipData";
import { SLIP_RELATIONSHIP_LABELS } from "@/lib/permissionSlipRules";
import type { Rank } from "@/generated/prisma/enums";
import { owedStatus, paymentRowClass } from "@/lib/paymentStatus";

/**
 * The Parent Dashboard, rendered for an explicit set of scouts rather than
 * for whoever is signed in — so an admin can preview a family's view from
 * Family View without signing in as them.
 *
 * `readOnly` hides the three self-registration forms. Everything a parent can
 * read stays visible; only what would write is withheld — used both for an
 * admin previewing a family (a submit would run as the admin, not the family)
 * and for a staff account viewing its own linked child, where the write
 * actions are still PARENT-only.
 *
 * `hideConsentToken` additionally withholds the live photo-consent link for
 * any unsigned form. That link's token is a capability: /consent/<token> is a
 * public page and submitting it needs no session at all, so rendering it into
 * a staff preview of someone else's family hands over the ability to sign
 * that family's consent form, not just the ability to read its status. The
 * status badge stays either way. Set it wherever the viewer isn't the
 * family — /portal/my-family is a staff member's own child and doesn't.
 *
 * `hideDues` and `hideEventPayments` withhold what a family owes from a staff
 * preview by someone whose role can't see that money (Den Leaders see
 * neither; Committee Members see dues but not event balances).
 */
export default async function ParentDashboardView({
  scoutIds,
  userId,
  displayName,
  readOnly = false,
  hideConsentToken = false,
  hideDues = false,
  hideEventPayments = false,
  transcriptLinks = false,
}: {
  scoutIds: string[];
  userId: string;
  displayName: string;
  readOnly?: boolean;
  hideConsentToken?: boolean;
  hideDues?: boolean;
  hideEventPayments?: boolean;
  /** Link each child to their full advancement record — only where the viewer may open it. */
  transcriptLinks?: boolean;
}) {
  // A scout marked inactive drops off the family's dashboard (balances,
  // advancement, sign-ups) until they're made active again.
  const activeScoutIds = await activeScoutIdsOf(scoutIds);

  const [
    {
      scouts,
      nextMeeting,
      announcements,
      deadlines,
      volunteerNeeds,
      eventBalances,
      guestGroupBalances,
      openEvents,
      upcomingItems,
    },
    advancement,
    slipsByScout,
  ] = await Promise.all([
    getParentDashboardData(activeScoutIds, userId),
    getScoutsAdvancementByIds(activeScoutIds),
    getFamilySlips(activeScoutIds),
  ]);

  const scoutNames = scouts.map((s) => s.firstName).join(" & ") || null;

  // Event -> Den -> scouts, plus that event's guest groups — one card per
  // event instead of a flat list mixing every scout and guest together,
  // same layout as the admin/den leader Family View.
  type Den = (typeof scouts)[number]["den"];
  type ScoutBalance = (typeof eventBalances)[number];
  type GuestGroupBalance = (typeof guestGroupBalances)[number];
  const scoutInfoById = new Map(scouts.map((s) => [s.id, s]));

  const eventGroupsById = new Map<
    string,
    { event: ScoutBalance["event"]; denGroups: Map<string, { den: Den | null; regs: ScoutBalance[] }>; guestGroups: GuestGroupBalance[] }
  >();
  for (const reg of eventBalances) {
    if (!eventGroupsById.has(reg.event.id)) {
      eventGroupsById.set(reg.event.id, { event: reg.event, denGroups: new Map(), guestGroups: [] });
    }
    const entry = eventGroupsById.get(reg.event.id)!;
    const scout = scoutInfoById.get(reg.scoutId);
    const denKey = scout?.den?.id ?? "none";
    if (!entry.denGroups.has(denKey)) entry.denGroups.set(denKey, { den: scout?.den ?? null, regs: [] });
    entry.denGroups.get(denKey)!.regs.push(reg);
  }
  for (const group of guestGroupBalances) {
    if (!eventGroupsById.has(group.event.id)) {
      eventGroupsById.set(group.event.id, { event: group.event, denGroups: new Map(), guestGroups: [] });
    }
    eventGroupsById.get(group.event.id)!.guestGroups.push(group);
  }

  const eventPaymentGroups = Array.from(eventGroupsById.values())
    .sort((a, b) => a.event.eventDate.getTime() - b.event.eventDate.getTime())
    .map((group) => {
      const denGroups = Array.from(group.denGroups.values()).sort((a, b) => {
        if (!a.den) return 1;
        if (!b.den) return -1;
        if (a.den.scoutingYear !== b.den.scoutingYear) return b.den.scoutingYear.localeCompare(a.den.scoutingYear);
        return RANK_ORDER.indexOf(a.den.rank as Rank) - RANK_ORDER.indexOf(b.den.rank as Rank);
      });
      for (const denGroup of denGroups) {
        denGroup.regs.sort((a, b) => a.scoutFirstName.localeCompare(b.scoutFirstName));
      }
      return { event: group.event, denGroups, guestGroups: group.guestGroups };
    });

  return (
    <>
      <div className="section-head">
        <div className="eyebrow">Parent Dashboard</div>
        <h2>Welcome, {displayName}</h2>
        <p>
          {scouts.length === 0
            ? "No active scouts are linked to your account — contact an admin if that doesn't look right."
            : `Following ${scoutNames} — ${scouts
                .map((s) => denDisplayName(s.den.rank, s.den.scoutingYear, s.den.label))
                .join(", ")}.`}
        </p>
      </div>

      {/*
        Next Meeting runs the full row on its own — it's the one fact every
        parent opens this page for — then Announcements and How to Pay share
        the row below it. All three stack at 900px.
      */}
      <div className="two-col" style={{ marginBottom: 32 }}>
        <NextMeetingCard nextMeeting={nextMeeting} wide />

        <div className="info-card">
          <h3>📣 Announcements</h3>
          {announcements.length === 0 ? (
            <p>No announcements right now — check back soon.</p>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {announcements.map((a) => (
                <div key={a.id}>
                  <p style={{ marginBottom: 2, fontWeight: 700, color: "var(--scout-blue-dark)" }}>
                    {a.pinned && "📌 "}
                    {a.title}
                  </p>
                  <p style={{ marginBottom: 0, fontSize: 14 }}>{a.body}</p>
                </div>
              ))}
            </div>
          )}
        </div>

        <PaymentInstructionsCard />
      </div>

      <UpcomingEventsSection items={upcomingItems} />

      {/* Two short lists that read as a pair — side by side on desktop, stacked below 900px. */}
      <div className="two-col" style={{ marginBottom: 32 }}>
        <div className="two-col-section">
          <div className="section-head">
            <div className="eyebrow">Lend a Hand</div>
            <h2>Volunteer Needs</h2>
          </div>
          {volunteerNeeds.length === 0 ? (
            <div className="info-card">
              <p>No open volunteer needs posted right now.</p>
            </div>
          ) : (
            <div className="resource-grid">
              {volunteerNeeds.map((need) => (
                <div className="resource-card rc-head" key={need.id}>
                  <div className="icon-badge">🙋</div>
                  <div>
                    <h3>{need.title}</h3>
                    {need.description && <p>{need.description}</p>}
                    <a href={`${getPublicBaseUrl()}/contact`} target="_blank" rel="noopener noreferrer" className="link">Contact Us to Help →</a>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="two-col-section">
          <div className="section-head">
            <div className="eyebrow">Mark Your Calendar</div>
            <h2>Upcoming Deadlines</h2>
          </div>
          {deadlines.length === 0 ? (
            <div className="info-card">
              <p>Nothing on the calendar right now — check Parent Resources for the full pack calendar.</p>
            </div>
          ) : (
            <div className="resource-grid">
              {deadlines.map((d) => (
                <div className="resource-card rc-head" key={d.id}>
                  <div className="icon-badge">{DEADLINE_CATEGORY_ICONS[d.category]}</div>
                  <div>
                    <p className="form-note" style={{ marginBottom: 4 }}>{DEADLINE_CATEGORY_LABELS[d.category].toUpperCase()}</p>
                    <h3>{d.title}</h3>
                    <p style={{ marginBottom: d.description ? 6 : 0, fontWeight: 700, color: "var(--carnival-red)" }}>
                      Due {formatDueDate(d.dueDate)}
                    </p>
                    {d.description && <p style={{ marginBottom: 0 }}>{d.description}</p>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="section-head">
        <div className="eyebrow">Per Scout</div>
        <h2>{hideDues ? "Forms" : <>Forms &amp; Dues</>}</h2>
      </div>
      {scouts.length === 0 ? (
        <div className="info-card" style={{ marginBottom: 32 }}>
          <p>Nothing to show until a scout is linked to your account.</p>
        </div>
      ) : (
        <div className="pd-scout-grid">
        {scouts.map((scout) => (
          <div className="info-card" key={scout.id} style={{ marginBottom: 20 }}>
            <h3>{scout.firstName} {scout.lastName}</h3>

            <p className="form-note" style={{ marginBottom: 6 }}>FORMS</p>
            {scout.photoConsent === null ? (
              <p>No forms pending — your den leader will send a link if one is needed.</p>
            ) : scout.photoConsent.needsSignature ? (
              <p className="pill-lead">
                <span className="badge-pill badge-pending" style={{ marginRight: 8 }}>Action Needed</span>
                {hideConsentToken ? (
                  <span>
                    Photo consent form not signed yet — the parent sees a link to fill it out here. Send or resend
                    that link from Photo Consent.
                  </span>
                ) : (
                  <Link href={`/consent/${scout.photoConsent.token}`} className="link" style={{ fontWeight: 700 }}>
                    Fill Out Photo Consent Form →
                  </Link>
                )}
              </p>
            ) : (
              <>
                <p className="pill-lead" style={{ marginBottom: 8 }}>
                  <span className="badge-pill badge-consent" style={{ marginRight: 8 }}>Complete</span>
                  Photo consent form on file — here&apos;s what you told us:
                </p>
                <div className="consent-pills" style={{ marginBottom: 8 }}>
                  <ConsentStatusBadge label="Instagram/Facebook" status={scout.photoConsent.facebook} />
                  <ConsentStatusBadge label="Website" status={scout.photoConsent.website} />
                  <ConsentStatusBadge label="Fliers" status={scout.photoConsent.fliers} />
                </div>
                {scout.photoConsent.signedByName && (
                  <p style={{ marginBottom: 8 }}>
                    Signed by <strong>{scout.photoConsent.signedByName}</strong>
                    {scout.photoConsent.signedRelationship &&
                      ` (${RELATIONSHIP_LABELS[scout.photoConsent.signedRelationship]})`}
                    {scout.photoConsent.signedDate && ` on ${formatLongDate(scout.photoConsent.signedDate)}`}
                    .
                  </p>
                )}
                <p className="form-note" style={{ marginBottom: 0 }}>
                  To change any of these, ask your den leader to send you a new consent form link.
                </p>
              </>
            )}

            {(slipsByScout.get(scout.id) ?? []).length > 0 && (
              <>
                <p className="form-note" style={{ marginTop: 14, marginBottom: 6 }}>TRIP PERMISSION SLIPS</p>
                {(slipsByScout.get(scout.id) ?? []).map((slip) => (
                  <div key={slip.registrationId} className="pill-lead" style={{ marginBottom: 8 }}>
                    {slip.signedAt ? (
                      <p style={{ marginBottom: 0 }}>
                        <span className="badge-pill badge-consent" style={{ marginRight: 8 }}>Signed</span>
                        <strong>{slip.eventTitle}</strong> ({formatLongDate(slip.eventDate)}) — signed by{" "}
                        {slip.signedByName}
                        {slip.signedRelationship && ` (${SLIP_RELATIONSHIP_LABELS[slip.signedRelationship]})`}.
                      </p>
                    ) : (
                      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                        <span className="badge-pill badge-pending">Action Needed</span>
                        <span>
                          <strong>{slip.eventTitle}</strong> ({formatLongDate(slip.eventDate)}) needs a permission slip.
                        </span>
                        {readOnly ? (
                          <span className="form-note" style={{ margin: 0 }}>
                            The parent signs it from here; Admins can also email the link from the event page.
                          </span>
                        ) : (
                          <form action={openMyPermissionSlipAction}>
                            <input type="hidden" name="registrationId" value={slip.registrationId} />
                            <SubmitButton className="btn btn-primary btn-small" pendingLabel="Opening…">
                              Sign Permission Slip
                            </SubmitButton>
                          </form>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </>
            )}

            {!hideDues && (
            <>
            <p className="form-note" style={{ marginTop: 14, marginBottom: 6 }}>ANNUAL DUES</p>
            {!scout.dues || scout.dues.amountCents === null ? (
              <p style={{ marginBottom: 0 }}>Dues amount for this scouting year hasn&apos;t been set yet.</p>
            ) : scout.dues.remainingCents !== null && scout.dues.remainingCents <= 0 ? (
              <p style={{ marginBottom: 0 }}>
                <span className="badge-pill badge-paid" style={{ marginRight: 8 }}>Nothing Owed</span>
              </p>
            ) : (
              <p className="pill-lead" style={{ marginBottom: 0 }}>
                <span className="badge-pill badge-pending" style={{ marginRight: 8 }}>
                  {formatCents(scout.dues.remainingCents ?? 0)} Due
                </span>
                See the Committee Treasurer or Committee Chair to make a payment.
              </p>
            )}
            </>
            )}
          </div>
        ))}
        </div>
      )}

      <div className="section-head">
        <div className="eyebrow">Sign Up</div>
        <h2>🎪 Register for Events</h2>
      </div>
      {openEvents.length === 0 ? (
        <div className="info-card" style={{ marginBottom: 32 }}>
          <p>No upcoming events open for registration right now.</p>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 12, marginBottom: 32 }}>
          {openEvents.map((event) => {
            const unregisteredScouts = scouts.filter((s) => !event.registeredScoutIds.includes(s.id));
            const registeredScouts = scouts.filter((s) => event.registeredScoutIds.includes(s.id));
            const showGuestForm = event.adultFeeCents !== null || event.guestChildFeeCents !== null;
            return (
              <div className="info-card" key={event.id} style={{ marginBottom: 0 }}>
                <p className="form-note" style={{ marginBottom: 4 }}>
                  {DEADLINE_CATEGORY_LABELS[event.category].toUpperCase()} · {formatDueDate(event.eventDate)}
                  {event.feeCents !== null && ` · ${formatCents(event.feeCents)} per scout`}
                  {event.adultFeeCents !== null && ` · ${formatCents(event.adultFeeCents)} per adult`}
                  {event.guestChildFeeCents !== null && ` · ${formatCents(event.guestChildFeeCents)} per guest child`}
                </p>
                <p style={{ marginBottom: event.description ? 6 : 10, fontWeight: 700, color: "var(--scout-blue-dark)" }}>{event.title}</p>
                {event.description && <p style={{ marginBottom: 10 }}>{event.description}</p>}

                {registeredScouts.length > 0 && (
                  <p style={{ marginBottom: 10 }}>
                    <span className="badge-pill badge-attendance" style={{ marginRight: 8 }}>Registered</span>
                    {registeredScouts.map((s) => s.firstName).join(", ")}
                  </p>
                )}
                {!readOnly && event.feeCents !== null && unregisteredScouts.length > 0 && (
                  <ActionForm action={registerMyScoutsForEventAction} style={{ marginBottom: showGuestForm ? 14 : 0 }}>
                    <input type="hidden" name="eventId" value={event.id} />
                    <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 10 }}>
                      {unregisteredScouts.map((s) => (
                        <label key={s.id} className="scout-check-row" style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 15 }}>
                          <input type="checkbox" name="scoutId" value={s.id} defaultChecked={unregisteredScouts.length === 1} />
                          {s.firstName} {s.lastName}
                        </label>
                      ))}
                    </div>
                    <SubmitButton className="btn btn-primary btn-small" pendingLabel="Registering…">
                      Register Scout(s)
                    </SubmitButton>
                  </ActionForm>
                )}

                {showGuestForm && (
                  <div>
                    {event.myGuestGroups.length > 0 && (
                      <div style={{ marginBottom: 10, display: "flex", flexDirection: "column", gap: 6 }}>
                        {event.myGuestGroups.map((g) => (
                          <div key={g.id} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 15, flexWrap: "wrap" }}>
                            <span className="badge-pill badge-attendance">Registered</span>
                            <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>
                              {g.familyName} — {g.adultCount} adult{g.adultCount === 1 ? "" : "s"}, {g.childCount} kid{g.childCount === 1 ? "" : "s"}
                            </span>
                            {/* Once the pack has recorded money for a group, cancelling it means
                                sorting out a refund, so only an Admin can remove it
                                (removeMyGuestGroupAction refuses it too). */}
                            {!readOnly && g.paidCents > 0 && (
                              <span className="form-note" style={{ marginTop: 0 }}>Contact the pack to cancel</span>
                            )}
                            {!readOnly && g.paidCents === 0 && <form action={removeMyGuestGroupAction}>
                              <input type="hidden" name="guestGroupId" value={g.id} />
                              <ConfirmSubmitButton
                                className="btn btn-danger btn-small"
                                pendingLabel="Removing…"
                                message={`Cancel the guest registration for ${g.familyName} at “${event.title}”?`}
                              >
                                Remove
                              </ConfirmSubmitButton>
                            </form>}
                          </div>
                        ))}
                      </div>
                    )}
                    {!readOnly && (
                      <GuestSelfRegistrationForm
                        eventId={event.id}
                        nameLabel="Family Name / Guest Name (guests attending)"
                        defaultName={displayName}
                        adults={event.adultFeeCents !== null}
                        kids={event.guestChildFeeCents !== null}
                        submitLabel="Add Guests"
                        submitClassName="btn btn-quiet btn-small"
                        groupsSignedUp={event.myGuestGroups.length}
                      />
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {!hideEventPayments && (
      <>
      <div className="section-head">
        <div className="eyebrow">Per Event</div>
        <h2>💳 Event Payments</h2>
      </div>
      {eventPaymentGroups.length === 0 ? (
        <div className="info-card" style={{ marginBottom: 32 }}>
          <p>No events with a balance for your scout(s) or any guests you&apos;ve registered right now.</p>
        </div>
      ) : (
        <>
          <div style={{ marginBottom: 12 }}>
            {eventPaymentGroups.map(({ event, denGroups, guestGroups }) => (
              <div className="info-card" key={event.id} style={{ marginBottom: 20 }}>
                <p className="form-note" style={{ marginBottom: 4 }}>
                  {DEADLINE_CATEGORY_LABELS[event.category].toUpperCase()} · {formatDueDate(event.eventDate)}
                </p>
                <h3 style={{ marginBottom: 14 }}>{event.title}</h3>

                {denGroups.map(({ den, regs }) => (
                  <CollapsibleGroup
                    key={den?.id ?? "none"}
                    label={`${den ? denDisplayName(den.rank, den.scoutingYear, den.label) : "No Den Assigned"} (${regs.length})`}
                  >
                    <div className="table-scroll">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Scout</th>
                          <th>Amount Owed</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {regs.map((reg) => {
                          const status = owedStatus(reg.remainingCents);
                          return (
                            <tr key={reg.id} className={paymentRowClass(reg.remainingCents, reg.paidCents)}>
                              <td>{reg.scoutFirstName}</td>
                              <td data-label="Amount Owed">{formatCents(Math.max(reg.remainingCents, 0))}</td>
                              <td data-label="Status"><span className={`badge-pill ${status.cls}`}>{status.label}</span></td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    </div>
                  </CollapsibleGroup>
                ))}

                {guestGroups.length > 0 && (
                  <div>
                    <p className="form-note" style={{ marginBottom: 6 }}>GUEST GROUPS</p>
                    <div className="table-scroll">
                    <table className="data-table cards-md">
                      <thead>
                        <tr>
                          <th>Family Name / Guest Name</th>
                          <th>Adults</th>
                          <th>Kids</th>
                          <th>Amount Owed</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {guestGroups.map((group) => {
                          const status = owedStatus(group.remainingCents);
                          return (
                            <tr key={group.id} className={paymentRowClass(group.remainingCents, group.paidCents)}>
                              <td>{group.familyName}</td>
                              <td data-label="Adults">{group.adultCount}</td>
                              <td data-label="Kids">{group.childCount}</td>
                              <td data-label="Amount Owed">{formatCents(Math.max(group.remainingCents, 0))}</td>
                              <td data-label="Status"><span className={`badge-pill ${status.cls}`}>{status.label}</span></td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
          <p className="form-note" style={{ marginBottom: 32 }}>
            See the Committee Treasurer or Committee Chair to make a payment on any balance above.
          </p>
        </>
      )}
      </>
      )}

      <div className="section-head">
        <div className="eyebrow">Per Scout</div>
        <h2>🏅 Advancement Progress</h2>
      </div>
      {advancement.length === 0 ? (
        <div className="info-card">
          <p>Nothing to show until a scout is linked to your account.</p>
        </div>
      ) : (
        <ScoutChecklist scouts={advancement} editable={false} />
      )}
      {/* All linked children, not just active ones: a graduate's record lives here once they've crossed over. */}
      <AdvancementHistory scoutIds={scoutIds} links={transcriptLinks} />
    </>
  );
}
