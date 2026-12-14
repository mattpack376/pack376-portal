import SaveButton from "@/components/SaveButton";
import SubmitButton from "@/components/SubmitButton";
import ConfirmSubmitButton from "@/components/ConfirmSubmitButton";
import { FlyerLink } from "@/components/EventFlyer";
import TripAdminForm from "@/components/TripAdminForm";
import {
  getOrCreateTripPage,
  getTripMeals,
  getTripDutySlots,
  getTripActivities,
  getTripRegistrations,
  getTripExpenses,
  tripExpenseTotals,
  currentTripPriceCents,
  isPaidInFull,
  tripPaymentStatus,
  tripPaymentRowClass,
  tripRemainingText,
  tripBalanceLine,
  none,
  DAY_LABELS,
  MEAL_TYPE_LABELS,
  TRIP_DAY_ORDER,
} from "@/lib/tripPageData";
import { tripPricingVersion, tripRegistrationEditVersion } from "@/lib/tripEditVersion";
import { describeHeadcountWithTotal, type TripSite } from "@/lib/tripSites";
import type { Role } from "@/generated/prisma/enums";
import { formatCents } from "@/lib/duesData";
import { paymentDeletionWarning } from "@/lib/paymentRecords";
import { toDateOnlyString, todayDateOnlyString } from "@/lib/dateOnly";
import { formatAuditTooltip } from "@/lib/auditTooltip";
import CollapsibleGroup from "@/components/CollapsibleGroup";
import EditPopover from "@/components/EditPopover";
import TripExpenseList, { tripExpenseGroupLabel } from "@/components/TripExpenseList";
import TripAffiliationSummary from "@/components/TripAffiliationSummary";
import CopyAddressesButton from "@/components/CopyAddressesButton";
import {
  updateTripDetailsAction,
  updateTripPricingAction,
  settleWaitingTripRegistrationsAction,
  updateTripPaymentInstructionsAction,
  updateTripMealsAction,
  createDutySlotAction,
  updateDutySlotAction,
  deleteDutySlotAction,
  createActivityAction,
  updateActivityAction,
  deleteActivityAction,
  toggleTripPublishedAction,
  addTripExpenseAction,
  updateTripExpenseAction,
  deleteTripExpenseAction,
} from "@/lib/actions/tripPage";
import {
  addTripRegistrationAction,
  updateTripRegistrationAction,
  addTripPaymentAction,
  deleteTripPaymentAction,
  deleteTripRegistrationAction,
} from "@/lib/actions/tripRegistration";
import TripRegistrationCountFields from "@/components/TripRegistrationCountFields";
import TripViewerView from "@/components/TripViewerView";
import { balanceClass } from "@/lib/paymentStatus";
import SegmentedNav from "@/components/SegmentedNav";
import FileExportButton from "@/components/FileExportButton";
import FlyerFileInput from "@/components/FlyerFileInput";

const CARD_WIDTH = 480;
// Left inset for the rows inside a closed-by-default section, so they read as
// its children rather than as more top-level rows.
const NESTED_INDENT = 16;

/**
 * The portal admin page for an event: headcount and money, expenses and
 * credits, the event's settings, and every registration with its payments.
 * The site's route file (src/app/portal/(authed)/admin/camp-conron, …/cyclones)
 * does the sign-in check — requireTripPageSession — and passes the role and
 * the ?affiliation= filter in.
 */
export default async function TripAdminView({
  site,
  role,
  affiliationParam,
}: {
  site: TripSite;
  role: Role;
  affiliationParam: string | undefined;
}) {
  const isAdmin = role === "ADMIN";
  const affiliationFilter = affiliationParam === "PACK" || affiliationParam === "TROOP" ? affiliationParam : "ALL";
  // Set-up and family groups: open while an event is being run, closed once it's over.
  const groupsOpen = site.adminGroupsOpen;

  const trip = await getOrCreateTripPage(site.slug);
  const { menu: hasMenu, dutyRoster: hasDutyRoster, schedule: hasSchedule } = site.sections;
  const [meals, dutySlots, activities, registrations, expenses] = await Promise.all([
    hasMenu || hasDutyRoster ? getTripMeals(trip.id) : none<typeof getTripMeals>(),
    hasDutyRoster ? getTripDutySlots(trip.id) : none<typeof getTripDutySlots>(),
    hasSchedule ? getTripActivities(trip.id) : none<typeof getTripActivities>(),
    getTripRegistrations(trip.id),
    getTripExpenses(trip.id),
  ]);

  // Everyone but Admin — now just TRIP_VIEWER (e.g. a shared Troop376 login),
  // since Junior Admin can't reach this page as of 2026-10-14 — gets a
  // completely separate, form-free read-only render; see TripViewerView.tsx
  // for why this isn't done as inline conditionals throughout the rest of
  // this component.
  if (!isAdmin) {
    return (
      <TripViewerView
        site={site}
        audience={role === "TRIP_VIEWER" ? "troop" : "pack"}
        trip={trip}
        meals={meals}
        dutySlots={dutySlots}
        activities={activities}
        registrations={registrations}
        expenses={role === "TRIP_VIEWER" ? null : expenses}
      />
    );
  }

  const priceCents = currentTripPriceCents(trip);
  const totalOwed = registrations.reduce((sum, r) => sum + r.amountOwedCents, 0);
  const totalPaid = registrations.reduce((sum, r) => sum + r.paidCents, 0);
  const { spentCents, creditCents, netCents: netExpenses } = tripExpenseTotals(expenses);

  const totalAdults = registrations.reduce((sum, r) => sum + r.payingCount, 0);
  const totalKids = registrations.reduce((sum, r) => sum + r.freeCount, 0);
  const paidRegistrations = registrations.filter(isPaidInFull);
  const awaitingPrice = registrations.filter((r) => r.owedPending).length;
  // Registrations still waiting although the price is posted: left behind by
  // a race before price posting and registration took the same lock. Listed
  // with what each would be charged, for the admin to review and settle.
  const stranded = trip.priceTbd ? [] : registrations.filter((r) => r.owedPending);
  const paidAdults = paidRegistrations.reduce((sum, r) => sum + r.payingCount, 0);
  const paidKids = paidRegistrations.reduce((sum, r) => sum + r.freeCount, 0);

  const visibleRegistrations =
    affiliationFilter === "ALL" ? registrations : registrations.filter((r) => r.affiliation === affiliationFilter);
  const visibleOwed = visibleRegistrations.reduce((sum, r) => sum + r.amountOwedCents, 0);
  const visiblePaid = visibleRegistrations.reduce((sum, r) => sum + r.paidCents, 0);

  return (
    <>
      <div
        className="page-head"
      >
        <div>
          <div className="eyebrow">Admin</div>
          <h2>{site.navLabel}</h2>
          <p>
            Public page at{" "}
            <a href={site.publicUrl} target="_blank" rel="noopener noreferrer" className="link">
              {site.publicUrl.replace(/^https?:\/\//, "")}
            </a>{" "}
            — no login required for families to view or register.
          </p>
          <span className={`badge-pill ${trip.published ? "badge-attendance" : "badge-pending"}`}>
            {trip.published ? "Live to the public" : "Not published yet"}
          </span>
          {trip.priceTbd && (
            <span className="badge-pill badge-pending" style={{ marginLeft: 8 }}>
              Price TBD
            </span>
          )}
        </div>
        {isAdmin && (
          <form action={toggleTripPublishedAction}>
            <input type="hidden" name="id" value={trip.id} />
            <input type="hidden" name="published" value={String(trip.published)} />
            <button
              type="submit"
              className="btn btn-quiet btn-small"
            >
              {trip.published ? "Unpublish" : "Publish"}
            </button>
          </form>
        )}
      </div>

      {stranded.length > 0 && (
        <div
          className="info-card"
          style={{ marginBottom: 24, maxWidth: CARD_WIDTH, borderLeft: "4px solid var(--carnival-red)" }}
        >
          <h3 style={{ marginTop: 0 }}>
            {stranded.length === 1
              ? "1 registration is still waiting for a price"
              : `${stranded.length} registrations are still waiting for a price`}
          </h3>
          <p>
            The price is posted, but {stranded.length === 1 ? "this one was" : "these were"} saved while it was TBD and
            never charged, so {stranded.length === 1 ? "it shows" : "they show"} $0 owed. Charging sets each amount owed
            to paying attendees × {formatCents(priceCents)}/person:
          </p>
          <ul style={{ marginTop: 0 }}>
            {stranded.map((r) => (
              <li key={r.id}>
                {`${r.familyName} — ${r.payingCount} × ${formatCents(priceCents)} = ${formatCents(r.payingCount * priceCents)}`}
              </li>
            ))}
          </ul>
          <TripAdminForm action={settleWaitingTripRegistrationsAction}>
            <input type="hidden" name="id" value={trip.id} />
            <input type="hidden" name="pricePerPersonCents" value={priceCents} />
            {/* What was listed, so a change since the page loaded is turned down rather than charged unseen. */}
            {stranded.map((r) => (
              <input key={r.id} type="hidden" name="waiting" value={`${r.id}:${r.payingCount}`} />
            ))}
            <ConfirmSubmitButton
              className="btn btn-primary btn-small"
              pendingLabel="Charging…"
              message={`Set the amount owed on ${stranded.length === 1 ? "this registration" : `these ${stranded.length} registrations`} at ${formatCents(priceCents)}/person? Each one is recorded in the audit log.`}
            >
              {`Charge ${stranded.length === 1 ? "It" : "Them"} ${formatCents(priceCents)}/Person`}
            </ConfirmSubmitButton>
          </TripAdminForm>
        </div>
      )}

      <div style={{ display: "flex", gap: 24, flexWrap: "wrap", marginBottom: 24 }}>
        <div className="info-card" style={{ flex: "1 1 320px" }}>
          <h3>Headcount</h3>
          <p style={{ marginBottom: 8 }}>
            <strong>Registered:</strong> {describeHeadcountWithTotal(site, trip.freeAgeAndUnder, totalAdults, totalKids)}
          </p>
          <p>
            <strong>Paid in Full:</strong> {describeHeadcountWithTotal(site, trip.freeAgeAndUnder, paidAdults, paidKids)}
          </p>
        </div>

        <div className="info-card" style={{ flex: "1 1 320px" }}>
          <h3>Money</h3>
          <p style={{ marginBottom: 8 }}>
            <strong>Anticipated Money to be Collected:</strong> {formatCents(totalOwed)}
          </p>
          {awaitingPrice > 0 && (
            <p className="form-note" style={{ marginTop: -4, marginBottom: 8 }}>
              {`Not counting ${awaitingPrice} registration${awaitingPrice === 1 ? "" : "s"} still awaiting the price.`}
            </p>
          )}
          <p style={{ marginBottom: 8 }}>
            <strong>Collected So Far:</strong> {formatCents(totalPaid)}
          </p>
          <p className={totalOwed - totalPaid > 0 ? "balance-negative" : undefined} style={{ marginBottom: 8 }}>
            <strong>Outstanding Payments:</strong> {formatCents(totalOwed - totalPaid)}
          </p>
          <p style={{ marginBottom: 8 }}>
            <strong>Expenses:</strong> {formatCents(spentCents)}
          </p>
          {creditCents > 0 && (
            <p className="balance-positive" style={{ marginBottom: 8 }}>
              <strong>Credits &amp; Refunds:</strong> {formatCents(creditCents)}
            </p>
          )}
          <p className={balanceClass(totalPaid - netExpenses)} style={{ marginBottom: 8 }}>
            <strong>Available to Spend (Collected So Far):</strong> {formatCents(totalPaid - netExpenses)}
          </p>
          <p className={balanceClass(totalOwed - netExpenses)}>
            <strong>Available to Spend (Everyone Paid in Full):</strong> {formatCents(totalOwed - netExpenses)}
          </p>
        </div>
      </div>

      <div style={{ marginBottom: 24 }}>
        <CollapsibleGroup label={tripExpenseGroupLabel(expenses)}>
          <div className="info-card" style={{ marginTop: 8 }}>
            {expenses.length === 0 ? (
              <p>No expenses recorded yet.</p>
            ) : (
              <div style={{ marginBottom: 16 }}>
                <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
                  <FileExportButton
                    className="btn btn-quiet btn-small"
                    href={`${site.adminPath}/export/expenses`}
                    label="Export CSV"
                  />
                  <FileExportButton
                    className="btn btn-quiet btn-small"
                    href={`${site.adminPath}/export/expenses/pdf`}
                    label="Export PDF"
                  />
                </div>
                <TripExpenseList
                  expenses={expenses}
                  actions={(e, idPrefix) => (
                    <>
                      <EditPopover action={updateTripExpenseAction}>
                        <input type="hidden" name="id" value={e.id} />
                        <div className="form-field">
                          <label htmlFor={`${idPrefix}expense-kind-${e.id}`}>Type</label>
                          <select
                            id={`${idPrefix}expense-kind-${e.id}`}
                            name="kind"
                            defaultValue={e.isCredit ? "CREDIT" : "EXPENSE"}
                          >
                            <option value="EXPENSE">Expense</option>
                            <option value="CREDIT">Credit / Refund</option>
                          </select>
                        </div>
                        <div className="form-field">
                          <label htmlFor={`${idPrefix}expense-description-${e.id}`}>Description</label>
                          <input id={`${idPrefix}expense-description-${e.id}`} name="description" required defaultValue={e.description} />
                        </div>
                        <div className="form-field">
                          <label htmlFor={`${idPrefix}expense-amount-${e.id}`}>Amount ($)</label>
                          <input
                            id={`${idPrefix}expense-amount-${e.id}`}
                            name="amount"
                            type="number"
                            inputMode="decimal"
                            min="0.01"
                            step="0.01"
                            required
                            defaultValue={(e.amountCents / 100).toFixed(2)}
                          />
                        </div>
                        <div className="form-field">
                          <label htmlFor={`${idPrefix}expense-spentOn-${e.id}`}>Date</label>
                          <input
                            id={`${idPrefix}expense-spentOn-${e.id}`}
                            name="spentOn"
                            type="date"
                            required
                            defaultValue={toDateOnlyString(e.spentOn) ?? ""}
                          />
                        </div>
                        <div className="form-field">
                          <label htmlFor={`${idPrefix}expense-paidBy-${e.id}`}>Paid / Received By (optional)</label>
                          <input id={`${idPrefix}expense-paidBy-${e.id}`} name="paidBy" defaultValue={e.paidBy ?? ""} />
                        </div>
                        <SaveButton className="btn btn-primary btn-small">Save Changes</SaveButton>
                      </EditPopover>
                      <form action={deleteTripExpenseAction}>
                        <input type="hidden" name="id" value={e.id} />
                        <ConfirmSubmitButton
                          className="btn btn-danger btn-small"
                          pendingLabel="Deleting…"
                          message={`Delete the ${e.isCredit ? "credit/refund" : "expense"} “${e.description}” (${formatCents(e.amountCents)})? It comes off this trip's totals; ⚠ a copy will be kept under Admin → Payment Records.`}
                        >
                          Delete
                        </ConfirmSubmitButton>
                      </form>
                    </>
                  )}
                />
              </div>
            )}

            {/* The two submit buttons send kind=EXPENSE or kind=CREDIT; Enter
                in a field submits the first, so a plain expense stays the default. */}
            <form
              action={addTripExpenseAction}
              className="trip-expense-form"
              style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-end" }}
            >
              <input type="hidden" name="tripPageId" value={trip.id} />
              <div className="form-field" style={{ marginBottom: 0, flex: "2 1 200px" }}>
                <label htmlFor="expense-description">Description</label>
                <input
                  id="expense-description"
                  name="description"
                  required
                  placeholder="Campsite, firewood, vendor refund…"
                />
              </div>
              <div className="form-field" style={{ marginBottom: 0, flex: "1 1 100px" }}>
                <label htmlFor="expense-amount">Amount ($)</label>
                <input id="expense-amount" name="amount" type="number" inputMode="decimal" min="0.01" step="0.01" required />
              </div>
              <div className="form-field" style={{ marginBottom: 0, flex: "1 1 140px" }}>
                <label htmlFor="expense-spentOn">Date</label>
                <input id="expense-spentOn" name="spentOn" type="date" defaultValue={todayDateOnlyString()} />
              </div>
              <div className="form-field" style={{ marginBottom: 0, flex: "1 1 160px" }}>
                <label htmlFor="expense-paidBy">Paid / Received By (optional)</label>
                <input id="expense-paidBy" name="paidBy" placeholder="Who paid or got it back" />
              </div>
              <button type="submit" name="kind" value="EXPENSE" className="btn btn-primary">
                Add Expense
              </button>
              <button type="submit" name="kind" value="CREDIT" className="btn btn-quiet">
                Add Credit / Refund
              </button>
            </form>
          </div>
        </CollapsibleGroup>
      </div>

      {/* Whether everything below the money starts closed is the site's call
          (adminGroupsOpen): Camp Conron is over and down to its expenses, so its
          set-up-once settings and the weekend's menu, duties and schedule are a
          click away; an event still being set up wants them open. */}
      <div style={{ marginBottom: 24 }}>
        <CollapsibleGroup defaultOpen={groupsOpen} label="Event Details">
          <div className="info-card" style={{ marginTop: 8, maxWidth: CARD_WIDTH }}>
            <TripAdminForm action={updateTripDetailsAction}>
              <input type="hidden" name="id" value={trip.id} />
              <div className="form-field">
                <label htmlFor="title">Title</label>
                <input id="title" name="title" required defaultValue={trip.title} />
              </div>
              <div className="form-field">
                <label htmlFor="location">Location</label>
                <input id="location" name="location" defaultValue={trip.location ?? ""} />
              </div>
              <div className="form-row">
                <div className="form-field">
                  <label htmlFor="startDate">Start Date</label>
                  <input id="startDate" name="startDate" type="date" defaultValue={toDateOnlyString(trip.startDate) ?? ""} />
                </div>
                <div className="form-field">
                  <label htmlFor="endDate">End Date</label>
                  <input id="endDate" name="endDate" type="date" defaultValue={toDateOnlyString(trip.endDate) ?? ""} />
                </div>
              </div>
              <div className="form-field" style={{ maxWidth: 260 }}>
                <label htmlFor="timeLabel">Time (optional)</label>
                <input id="timeLabel" name="timeLabel" defaultValue={trip.timeLabel ?? ""} placeholder="e.g. 6:40 PM" />
              </div>
              <div className="form-field">
                <label htmlFor="detailsHtml">Details</label>
                <textarea id="detailsHtml" name="detailsHtml" rows={3} defaultValue={trip.detailsHtml ?? ""} />
              </div>
              <div className="form-field">
                <label htmlFor="flyer">Flyer</label>
                {trip.flyerUrl && (
                  <p style={{ marginBottom: 8 }}>
                    <FlyerLink flyerUrl={trip.flyerUrl} title={trip.title} text="View current flyer" />
                  </p>
                )}
                <FlyerFileInput id="flyer" />
                <p className="form-note">Image or PDF. Big phone photos are shrunk automatically; a PDF must be under 4MB. Uploading a new file replaces the current flyer.</p>
                {trip.flyerUrl && (
                  <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 15, marginTop: 8 }}>
                    <input type="checkbox" name="removeFlyer" value="true" style={{ width: "auto" }} />
                    Remove current flyer
                  </label>
                )}
              </div>
              <SaveButton className="btn btn-primary">Save Details</SaveButton>
            </TripAdminForm>
          </div>
        </CollapsibleGroup>
        <CollapsibleGroup defaultOpen={groupsOpen} label="Price Structure">
          <div className="info-card" style={{ marginTop: 8, maxWidth: CARD_WIDTH }}>
            <p className="form-note" style={{ marginTop: 0 }}>
              {trip.priceTbd ? (
                <>
                  The public page shows <strong>{site.priceTbdMessage}</strong> instead of a price.
                </>
              ) : (
                <>
                  Current price: <strong>{formatCents(priceCents)}</strong>/person.
                </>
              )}
            </p>
            <TripAdminForm action={updateTripPricingAction}>
              <input type="hidden" name="id" value={trip.id} />
              {/* What this form was filled in with, so a save from it after someone else's is turned down rather than putting the old pricing back. */}
              <input type="hidden" name="version" value={tripPricingVersion(trip)} />
              {site.priceTbdMessage && (
                <div className="form-field">
                  <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 15 }}>
                    <input type="checkbox" name="priceTbd" value="true" defaultChecked={trip.priceTbd} style={{ width: "auto" }} />
                    Price not released yet — show “{site.priceTbdMessage}” on the public page
                  </label>
                  <p className="form-note" style={{ marginBottom: 0 }}>
                    To post the price: enter it below (it must be more than $0.00), uncheck this, and save. Registrations
                    made while it is checked have their amount owed filled in then (attendees × price), and the public
                    page switches to the price.
                  </p>
                </div>
              )}
              <div className="form-row">
                <div className="form-field">
                  <label htmlFor="regularPrice">Regular Price ($/person)</label>
                  <input
                    id="regularPrice"
                    name="regularPrice"
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.01"
                    required
                    defaultValue={(trip.regularPriceCents / 100).toFixed(2)}
                  />
                </div>
                <div className="form-field">
                  <label htmlFor="earlyBirdPrice">Early-Bird Price ($/person, optional)</label>
                  <input
                    id="earlyBirdPrice"
                    name="earlyBirdPrice"
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.01"
                    defaultValue={trip.earlyBirdPriceCents !== null ? (trip.earlyBirdPriceCents / 100).toFixed(2) : undefined}
                  />
                </div>
              </div>
              <div className="form-row">
                <div className="form-field">
                  <label htmlFor="earlyBirdDeadline">Early-Bird Deadline (paid in full by)</label>
                  <input id="earlyBirdDeadline" name="earlyBirdDeadline" type="date" defaultValue={toDateOnlyString(trip.earlyBirdDeadline) ?? ""} />
                </div>
                <div className="form-field">
                  <label htmlFor="rsvpDeadline">RSVP &amp; Payment Deadline</label>
                  <input id="rsvpDeadline" name="rsvpDeadline" type="date" defaultValue={toDateOnlyString(trip.rsvpDeadline) ?? ""} />
                </div>
              </div>
              <div className="form-field" style={{ maxWidth: 220 }}>
                <label htmlFor="freeAgeAndUnder">Free Age &amp; Under (optional)</label>
                <input
                  id="freeAgeAndUnder"
                  name="freeAgeAndUnder"
                  type="number"
                  inputMode="numeric"
                  min="0"
                  step="1"
                  defaultValue={trip.freeAgeAndUnder ?? undefined}
                />
              </div>
              <SaveButton className="btn btn-primary">Save Pricing</SaveButton>
            </TripAdminForm>
          </div>
        </CollapsibleGroup>
        <CollapsibleGroup defaultOpen={groupsOpen} label="Payment Instructions">
          <div className="info-card" style={{ marginTop: 8, maxWidth: CARD_WIDTH }}>
            <p className="form-note" style={{ marginTop: 0 }}>
              Shown to families on the public page once they pick their affiliation.
            </p>
            <form action={updateTripPaymentInstructionsAction}>
              <input type="hidden" name="id" value={trip.id} />
              <div className="form-field">
                <label htmlFor="packPaymentInstructions">Pack 376 Instructions</label>
                <textarea id="packPaymentInstructions" name="packPaymentInstructions" rows={2} defaultValue={trip.packPaymentInstructions ?? ""} />
              </div>
              <div className="form-field">
                <label htmlFor="troopPaymentInstructions">Troop 376 Instructions</label>
                <textarea id="troopPaymentInstructions" name="troopPaymentInstructions" rows={2} defaultValue={trip.troopPaymentInstructions ?? ""} />
              </div>
              <SaveButton className="btn btn-primary">Save Instructions</SaveButton>
            </form>
          </div>
        </CollapsibleGroup>
        {hasMenu && (
        <CollapsibleGroup defaultOpen={false} label="Menu">
          <div className="info-card" style={{ marginTop: 8, maxWidth: 920 }}>
            <p className="form-note" style={{ marginTop: 0 }}>
              Friday Dinner only, Saturday and Sunday all 3 meals, Monday Breakfast only.
            </p>
            <form action={updateTripMealsAction}>
              <div style={{ display: "flex", flexWrap: "wrap", columnGap: 24 }}>
                {meals.map((meal) => (
                  <div key={meal.id} className="form-field" style={{ flex: "1 1 380px" }}>
                    <label htmlFor={`menuText-${meal.id}`}>
                      {DAY_LABELS[meal.day]} {MEAL_TYPE_LABELS[meal.mealType]}
                    </label>
                    <input type="hidden" name="mealId" value={meal.id} />
                    <textarea
                      id={`menuText-${meal.id}`}
                      name={`menuText-${meal.id}`}
                      rows={2}
                      defaultValue={meal.menuText ?? ""}
                      placeholder="What's being served"
                    />
                  </div>
                ))}
              </div>
              <SaveButton className="btn btn-primary">Save Menu</SaveButton>
            </form>
          </div>
        </CollapsibleGroup>
        )}
        {hasDutyRoster && (
        <CollapsibleGroup defaultOpen={false} label={`Duty Roster (${dutySlots.length})`}>
          <p className="form-note" style={{ marginTop: 8, paddingLeft: NESTED_INDENT }}>
            Assign helpers to a meal, or add a standalone duty (setup, breakdown, etc.) with no meal attached.
          </p>
          <div style={{ display: "flex", gap: 24, flexWrap: "wrap", alignItems: "flex-start", marginTop: 8, paddingLeft: NESTED_INDENT }}>
            <div style={{ flex: "2 1 480px" }}>
              {dutySlots.length === 0 ? (
                <div className="info-card">
                  <p>No duty slots yet.</p>
                </div>
              ) : (
                <div>
                  {dutySlots.map((duty) => (
                    <CollapsibleGroup
                      key={duty.id}
                      defaultOpen={false}
                      label={`${duty.tripMeal ? `${DAY_LABELS[duty.tripMeal.day]} ${MEAL_TYPE_LABELS[duty.tripMeal.mealType]}` : "General"} — ${duty.label}${
                        duty.assignedName ? ` · ${duty.assignedName}` : ""
                      }${duty.arriveTime ? ` (${duty.arriveTime})` : ""}`}
                    >
                      <div className="info-card" style={{ marginTop: 8, maxWidth: CARD_WIDTH }}>
                        <form action={updateDutySlotAction}>
                          <input type="hidden" name="id" value={duty.id} />
                          <div className="form-field">
                            <label htmlFor={`duty-label-${duty.id}`}>Duty</label>
                            <input id={`duty-label-${duty.id}`} name="label" required defaultValue={duty.label} />
                          </div>
                          <div className="form-field">
                            <label htmlFor={`duty-meal-${duty.id}`}>Meal (optional)</label>
                            {/*
                              The key is load-bearing, not decoration. This <select> is
                              uncontrolled, and saving a duty re-sorts this list (duties
                              are ordered by their meal), so React moves the row's DOM
                              node — and the moved <select> kept the option the server
                              marked selected on first render instead of picking up the
                              new defaultValue. The box then showed the OLD meal while
                              the summary above it showed the newly saved one, which
                              looks like the save was ignored. Worse, the next save from
                              that row submitted the stale id and genuinely reverted the
                              meal. Keying on the saved value remounts the select with
                              fresh options whenever the meal actually changes, and
                              leaves an unsaved in-progress choice alone.
                            */}
                            <select
                              key={duty.tripMealId ?? "none"}
                              id={`duty-meal-${duty.id}`}
                              name="tripMealId"
                              defaultValue={duty.tripMealId ?? ""}
                            >
                              <option value="">— General duty, no meal —</option>
                              {meals.map((meal) => (
                                <option key={meal.id} value={meal.id}>
                                  {DAY_LABELS[meal.day]} {MEAL_TYPE_LABELS[meal.mealType]}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="form-row">
                            <div className="form-field">
                              <label htmlFor={`duty-assigned-${duty.id}`}>Assigned To</label>
                              <input id={`duty-assigned-${duty.id}`} name="assignedName" defaultValue={duty.assignedName ?? ""} placeholder="Name" />
                            </div>
                            <div className="form-field">
                              <label htmlFor={`duty-arrive-${duty.id}`}>Arrive</label>
                              <input
                                id={`duty-arrive-${duty.id}`}
                                name="arriveTime"
                                defaultValue={duty.arriveTime ?? ""}
                                placeholder="e.g. 4:00 PM Fri"
                              />
                            </div>
                          </div>
                          <div className="form-field">
                            <label htmlFor={`duty-notes-${duty.id}`}>Notes (optional)</label>
                            <input id={`duty-notes-${duty.id}`} name="notes" defaultValue={duty.notes ?? ""} />
                          </div>
                          <SaveButton className="btn btn-quiet btn-small">Save Changes</SaveButton>
                        </form>
                        <form action={deleteDutySlotAction} style={{ marginTop: 12 }}>
                          <input type="hidden" name="id" value={duty.id} />
                          <ConfirmSubmitButton
                            className="btn btn-danger btn-small"
                            pendingLabel="Removing…"
                            message={`Remove the duty “${duty.label}”${duty.assignedName ? ` (assigned to ${duty.assignedName})` : ""}? This can't be undone.`}
                          >
                            Remove
                          </ConfirmSubmitButton>
                        </form>
                      </div>
                    </CollapsibleGroup>
                  ))}
                </div>
              )}
            </div>

            <div className="info-card" style={{ flex: "1 1 360px" }}>
              <h3>Add a Duty Slot</h3>
              <form action={createDutySlotAction}>
                <input type="hidden" name="tripPageId" value={trip.id} />
                <div className="form-field">
                  <label htmlFor="label">Duty</label>
                  <input id="label" name="label" required placeholder="e.g. Head Cook, Setup Crew" />
                </div>
                <div className="form-field">
                  <label htmlFor="tripMealId">Meal (optional)</label>
                  <select id="tripMealId" name="tripMealId" defaultValue="">
                    <option value="">— General duty, no meal —</option>
                    {meals.map((meal) => (
                      <option key={meal.id} value={meal.id}>
                        {DAY_LABELS[meal.day]} {MEAL_TYPE_LABELS[meal.mealType]}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="form-row">
                  <div className="form-field">
                    <label htmlFor="assignedName">Assigned To</label>
                    <input id="assignedName" name="assignedName" placeholder="Name" />
                  </div>
                  <div className="form-field">
                    <label htmlFor="arriveTime">Arrive</label>
                    <input id="arriveTime" name="arriveTime" placeholder="e.g. 4:00 PM Fri" />
                  </div>
                </div>
                <div className="form-field">
                  <label htmlFor="notes">Notes (optional)</label>
                  <input id="notes" name="notes" />
                </div>
                <button type="submit" className="btn btn-primary">Add</button>
              </form>
            </div>
          </div>
        </CollapsibleGroup>
        )}
        {hasSchedule && (
        <CollapsibleGroup defaultOpen={false} label={`Activities Schedule (${activities.length})`}>
          <p className="form-note" style={{ marginTop: 8, paddingLeft: NESTED_INDENT }}>
            What&apos;s happening and when — shown to families on the public page.
          </p>
          <div style={{ display: "flex", gap: 24, flexWrap: "wrap", alignItems: "flex-start", marginTop: 8, paddingLeft: NESTED_INDENT }}>
            <div style={{ flex: "2 1 480px" }}>
              {activities.length === 0 ? (
                <div className="info-card">
                  <p>No activities scheduled yet.</p>
                </div>
              ) : (
                <div>
                  {activities.map((activity) => (
                    <CollapsibleGroup
                      key={activity.id}
                      defaultOpen={false}
                      label={`${DAY_LABELS[activity.day]}${activity.time ? ` ${activity.time}` : ""} — ${activity.title}`}
                    >
                      <div className="info-card" style={{ marginTop: 8, maxWidth: CARD_WIDTH }}>
                        <form action={updateActivityAction}>
                          <input type="hidden" name="id" value={activity.id} />
                          <div className="form-row">
                            <div className="form-field" style={{ flex: 1, minWidth: 140 }}>
                              <label htmlFor={`activity-day-${activity.id}`}>Day</label>
                              {/* Keyed for the same reason as the duty meal select above:
                                  the activity list re-sorts by day, so without this the
                                  moved row's dropdown keeps showing the old day and the
                                  next save from it puts the activity back. */}
                              <select
                                key={activity.day}
                                id={`activity-day-${activity.id}`}
                                name="day"
                                defaultValue={activity.day}
                              >
                                {TRIP_DAY_ORDER.map((day) => (
                                  <option key={day} value={day}>
                                    {DAY_LABELS[day]}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div className="form-field" style={{ flex: 1, minWidth: 140 }}>
                              <label htmlFor={`activity-time-${activity.id}`}>Time</label>
                              <input id={`activity-time-${activity.id}`} name="time" defaultValue={activity.time ?? ""} placeholder="e.g. 4:00 PM" />
                            </div>
                          </div>
                          <div className="form-field">
                            <label htmlFor={`activity-title-${activity.id}`}>Activity</label>
                            <input id={`activity-title-${activity.id}`} name="title" required defaultValue={activity.title} />
                          </div>
                          <div className="form-field">
                            <label htmlFor={`activity-description-${activity.id}`}>Description (optional)</label>
                            <textarea
                              id={`activity-description-${activity.id}`}
                              name="description"
                              rows={2}
                              defaultValue={activity.description ?? ""}
                            />
                          </div>
                          <SaveButton className="btn btn-quiet btn-small">Save Changes</SaveButton>
                        </form>
                        <form action={deleteActivityAction} style={{ marginTop: 12 }}>
                          <input type="hidden" name="id" value={activity.id} />
                          <ConfirmSubmitButton
                            className="btn btn-danger btn-small"
                            pendingLabel="Removing…"
                            message={`Remove the activity “${activity.title}”? This can't be undone.`}
                          >
                            Remove
                          </ConfirmSubmitButton>
                        </form>
                      </div>
                    </CollapsibleGroup>
                  ))}
                </div>
              )}
            </div>

            <div className="info-card" style={{ flex: "1 1 360px" }}>
              <h3>Add an Activity</h3>
              <form action={createActivityAction}>
                <input type="hidden" name="tripPageId" value={trip.id} />
                <div className="form-row">
                  <div className="form-field" style={{ flex: 1, minWidth: 140 }}>
                    <label htmlFor="activity-day">Day</label>
                    <select id="activity-day" name="day" defaultValue={TRIP_DAY_ORDER[0]}>
                      {TRIP_DAY_ORDER.map((day) => (
                        <option key={day} value={day}>
                          {DAY_LABELS[day]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="form-field" style={{ flex: 1, minWidth: 140 }}>
                    <label htmlFor="activity-time">Time</label>
                    <input id="activity-time" name="time" placeholder="e.g. 4:00 PM" />
                  </div>
                </div>
                <div className="form-field">
                  <label htmlFor="activity-title">Activity</label>
                  <input id="activity-title" name="title" required placeholder="e.g. Tent Decorating Contest" />
                </div>
                <div className="form-field">
                  <label htmlFor="activity-description">Description (optional)</label>
                  <textarea id="activity-description" name="description" rows={2} placeholder="Bring your best decorations!" />
                </div>
                <button type="submit" className="btn btn-primary">Add</button>
              </form>
            </div>
          </div>
        </CollapsibleGroup>
        )}
      </div>

      <div
        className="page-head"
      >
        <div>
          <div className="eyebrow">Registrations</div>
          <h2>Families Registered ({visibleRegistrations.length})</h2>
          <p>
            Owed {formatCents(visibleOwed)} · Paid {formatCents(visiblePaid)} · Remaining {formatCents(visibleOwed - visiblePaid)}
          </p>
        </div>
        {registrations.length > 0 && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {/* Copy Emails and Export CSV both follow the Pack/Troop filter
                below, so "Pack 376" copies/exports only Pack families. */}
            <CopyAddressesButton
              emails={visibleRegistrations.map((r) => r.contactEmail)}
              label="Copy Emails"
              showCount
            />
            <FileExportButton
              className="btn btn-quiet btn-small"
              href={`${site.adminPath}/export?affiliation=${affiliationFilter}`}
              label={`Export CSV (${affiliationFilter === "PACK" ? "Pack 376" : affiliationFilter === "TROOP" ? "Troop 376" : "All"})`}
            />
          </div>
        )}
      </div>

      {/* Both units side by side, whatever the filter below is set to. */}
      <div style={{ display: "flex", gap: 24, flexWrap: "wrap", marginBottom: 24 }}>
        <TripAffiliationSummary
          site={site}
          freeAgeAndUnder={trip.freeAgeAndUnder}
          name="Pack 376"
          registrations={registrations.filter((r) => r.affiliation === "PACK")}
          style={{ flex: "1 1 320px", maxWidth: CARD_WIDTH }}
        />
        <TripAffiliationSummary
          site={site}
          freeAgeAndUnder={trip.freeAgeAndUnder}
          name="Troop 376"
          registrations={registrations.filter((r) => r.affiliation === "TROOP")}
          style={{ flex: "1 1 320px", maxWidth: CARD_WIDTH }}
        />
      </div>

      {/* The family rows (each one an edit form and a payment entry) sit behind
          one closed group; the totals above and the unit summaries stay in view. */}
      <CollapsibleGroup defaultOpen={groupsOpen} label={`Families & Payments (${visibleRegistrations.length})`}>
        <div style={{ marginTop: 12, paddingLeft: NESTED_INDENT }}>
          {registrations.length > 0 && (
            <SegmentedNav
              active={affiliationFilter}
              items={[
                { key: "ALL", href: `${site.adminPath}?affiliation=ALL`, label: "All" },
                { key: "PACK", href: `${site.adminPath}?affiliation=PACK`, label: "Pack 376" },
                { key: "TROOP", href: `${site.adminPath}?affiliation=TROOP`, label: "Troop 376" },
              ]}
            />
          )}

          {visibleRegistrations.length === 0 ? (
            <div className="info-card" style={{ maxWidth: CARD_WIDTH }}>
              <p>{registrations.length === 0 ? "No registrations yet." : "No registrations match this filter."}</p>
            </div>
          ) : (
            <div>
              {visibleRegistrations.map((reg) => {
                const status = tripPaymentStatus(reg);
                return (
                  <CollapsibleGroup
                    key={reg.id}
                    defaultOpen={false}
                    labelClassName={tripPaymentRowClass(reg)}
                    label={`${reg.familyName} — ${reg.affiliation === "PACK" ? "Pack 376" : "Troop 376"} · Guest of ${reg.guestOfName} · ${reg.payingCount} paying${
                      reg.freeCount ? `, ${reg.freeCount} free` : ""
                    } · ${status.label} (${tripRemainingText(reg)})`}
                  >
                    <div className="info-card" style={{ marginTop: 8, maxWidth: CARD_WIDTH }}>
                      <p>{tripBalanceLine(reg)}</p>

                      {isAdmin ? (
                        <TripAdminForm action={updateTripRegistrationAction} style={{ marginBottom: 16 }}>
                          <input type="hidden" name="id" value={reg.id} />
                          {/* What this form was filled in with, so a save from it after another change to this registration is turned down rather than putting the old amount (or anything else) back. */}
                          <input type="hidden" name="version" value={tripRegistrationEditVersion(reg)} />
                          <div className="form-row">
                            <div className="form-field" style={{ flex: 1, minWidth: 180 }}>
                              <label htmlFor={`familyName-${reg.id}`}>Family / Registrant Name</label>
                              <input id={`familyName-${reg.id}`} name="familyName" required defaultValue={reg.familyName} />
                            </div>
                            <div className="form-field">
                              <label htmlFor={`affiliation-${reg.id}`}>Affiliation</label>
                              <select id={`affiliation-${reg.id}`} name="affiliation" defaultValue={reg.affiliation}>
                                <option value="PACK">Pack 376</option>
                                <option value="TROOP">Troop 376</option>
                              </select>
                            </div>
                          </div>
                          <div className="form-field">
                            <label htmlFor={`guestOfName-${reg.id}`}>Scout/Leader Guest Of</label>
                            <input id={`guestOfName-${reg.id}`} name="guestOfName" required defaultValue={reg.guestOfName} />
                          </div>
                          <div className="form-row">
                            <div className="form-field" style={{ flex: 1, minWidth: 200 }}>
                              <label htmlFor={`contactEmail-${reg.id}`}>Email</label>
                              <input id={`contactEmail-${reg.id}`} name="contactEmail" type="email" autoCapitalize="none" autoCorrect="off" spellCheck={false} required defaultValue={reg.contactEmail} />
                            </div>
                            <div className="form-field">
                              <label htmlFor={`contactPhone-${reg.id}`}>Phone</label>
                              <input
                                id={`contactPhone-${reg.id}`}
                                name="contactPhone"
                                type="tel"
                                required
                                defaultValue={reg.contactPhone ?? ""}
                                placeholder="(212)555-1234"
                              />
                            </div>
                          </div>
                          {/* Keyed by what's stored, so the fields start over from the saved
                              counts and amount when those change under them — charged by
                              posting the price or the Charge button, or saved in another tab
                              — instead of keeping the amount they first loaded with. */}
                          <TripRegistrationCountFields
                            key={`${reg.owedPending}:${reg.amountOwedCents}:${reg.payingCount}:${reg.freeCount}`}
                            idPrefix={`reg-${reg.id}`}
                            pricePerPersonCents={priceCents}
                            defaultPayingCount={reg.payingCount}
                            defaultFreeCount={reg.freeCount}
                            defaultAmountOwedCents={reg.amountOwedCents}
                            owedPending={reg.owedPending}
                            priceTbd={trip.priceTbd}
                            freeAgeAndUnder={trip.freeAgeAndUnder}
                          />
                          <p className="form-note" style={{ marginTop: -8 }}>
                            Registered {reg.createdAt.toLocaleDateString("en-US", { timeZone: "UTC" })}.
                          </p>
                          <SaveButton className="btn btn-quiet btn-small">Save Changes</SaveButton>
                        </TripAdminForm>
                      ) : (
                        <p>
                          {reg.contactEmail}
                          {reg.contactPhone ? ` · ${reg.contactPhone}` : ""} · Guest of {reg.guestOfName} · Registered{" "}
                          {reg.createdAt.toLocaleDateString("en-US", { timeZone: "UTC" })}
                        </p>
                      )}

                      {reg.payments.length > 0 && (
                        <div className="table-scroll" style={{ marginBottom: 16 }}>
                          <table className="data-table" style={{ marginBottom: 0 }}>
                            <thead>
                              <tr>
                                <th>Date</th>
                                <th>Amount</th>
                                <th>Note</th>
                                {isAdmin && <th></th>}
                              </tr>
                            </thead>
                            <tbody>
                              {reg.payments.map((p) => (
                                <tr key={p.id}>
                                  <td
                                    className="audit-hover"
                                    data-audit={formatAuditTooltip("Recorded", p.createdAt, p.recordedByUser?.username ?? null)}
                                  >
                                    {p.paidOn.toLocaleDateString("en-US", { timeZone: "UTC" })}
                                  </td>
                                  <td data-label="Amount">{formatCents(p.amountCents)}</td>
                                  <td data-label="Note">{p.note || "—"}</td>
                                  {isAdmin && (
                                    <td className="actions">
                                      <form action={deleteTripPaymentAction}>
                                        <input type="hidden" name="paymentId" value={p.id} />
                                        <ConfirmSubmitButton
                                          className="btn btn-danger btn-small"
                                          pendingLabel="Deleting…"
                                          message={`Delete the ${formatCents(p.amountCents)} payment from ${p.paidOn.toLocaleDateString("en-US", { timeZone: "UTC" })} for ${reg.familyName}? ⚠ The payment record will be kept under Admin → Payment Records, where you can mark it refunded or kept by the pack.`}
                                        >
                                          Delete
                                        </ConfirmSubmitButton>
                                      </form>
                                    </td>
                                  )}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}

                      {isAdmin && (
                        <>
                          <form
                            action={addTripPaymentAction}
                            className="trip-expense-form trip-payment-form"
                            style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-end", marginBottom: 12 }}
                          >
                            <input type="hidden" name="tripRegistrationId" value={reg.id} />
                            <div className="form-field" style={{ marginBottom: 0, flex: "1 1 100px" }}>
                              <label htmlFor={`amount-${reg.id}`}>Amount ($)</label>
                              <input id={`amount-${reg.id}`} name="amount" type="number" inputMode="decimal" min="0.01" step="0.01" required />
                            </div>
                            <div className="form-field" style={{ marginBottom: 0, flex: "1 1 140px" }}>
                              <label htmlFor={`paidOn-${reg.id}`}>Date</label>
                              <input id={`paidOn-${reg.id}`} name="paidOn" type="date" defaultValue={todayDateOnlyString()} />
                            </div>
                            <div className="form-field" style={{ marginBottom: 0, flex: "1 1 160px" }}>
                              <label htmlFor={`note-${reg.id}`}>Note (optional)</label>
                              <input id={`note-${reg.id}`} name="note" type="text" placeholder="Cash, Zelle…" />
                            </div>
                            <button type="submit" className="btn btn-primary">Add Payment</button>
                          </form>
                          <form action={deleteTripRegistrationAction}>
                            <input type="hidden" name="id" value={reg.id} />
                            <ConfirmSubmitButton
                              className="btn btn-danger btn-small"
                              pendingLabel="Removing…"
                              message={`Remove the ${reg.familyName} registration?${paymentDeletionWarning({
                                count: reg.payments.length,
                                totalCents: reg.paidCents,
                              })} This can't be undone.`}
                            >
                              Remove Registration
                            </ConfirmSubmitButton>
                          </form>
                        </>
                      )}
                    </div>
                  </CollapsibleGroup>
                );
              })}
            </div>
          )}
        </div>
      </CollapsibleGroup>

      {isAdmin && (
        <>
          <div className="section-head" style={{ marginTop: 32 }}>
            <div className="eyebrow">By Hand</div>
            <h2>Add a Registration</h2>
          </div>
          {/* Closed by default: this is the exception path — a late or phoned-in
              family — not how registrations normally arrive, so it shouldn't sit
              open at the bottom of the page every time the page is opened. */}
          <CollapsibleGroup label="Add a family by hand" defaultOpen={false}>
            <div className="info-card" style={{ marginTop: 8, maxWidth: CARD_WIDTH }}>
              <p>
                For a family who called, paid on paper, or signed up after the public form closed. The public form
                stops accepting submissions once the RSVP deadline passes; this doesn&apos;t.{" "}
                {trip.priceTbd
                  ? "The price isn't released yet, so the amount owed stays pending until you post it."
                  : "The amount owed is calculated at today's price — edit it afterwards if they were promised the early-bird rate."}
              </p>
              <TripAdminForm action={addTripRegistrationAction}>
                <input type="hidden" name="tripPageId" value={trip.id} />
                <div className="form-row">
                  <div className="form-field" style={{ flex: 1, minWidth: 180 }}>
                    <label htmlFor="add-familyName">Family / Registrant Name</label>
                    <input id="add-familyName" name="familyName" required />
                  </div>
                  <div className="form-field">
                    <label htmlFor="add-affiliation">Affiliation</label>
                    <select id="add-affiliation" name="affiliation" defaultValue="PACK">
                      <option value="PACK">Pack 376</option>
                      <option value="TROOP">Troop 376</option>
                    </select>
                  </div>
                </div>
                <div className="form-field">
                  <label htmlFor="add-guestOfName">Guest Of</label>
                  <input id="add-guestOfName" name="guestOfName" required />
                </div>
                <div className="form-row">
                  <div className="form-field" style={{ flex: 1, minWidth: 180 }}>
                    <label htmlFor="add-contactEmail">Email</label>
                    <input id="add-contactEmail" name="contactEmail" type="email" autoCapitalize="none" autoCorrect="off" spellCheck={false} required />
                  </div>
                  <div className="form-field" style={{ flex: 1, minWidth: 140 }}>
                    <label htmlFor="add-contactPhone">Phone</label>
                    <input id="add-contactPhone" name="contactPhone" type="tel" required placeholder="(212)555-1234" />
                  </div>
                </div>
                <div className="form-row">
                  <div className="form-field">
                    <label htmlFor="add-payingCount">Paying Attendees</label>
                    <input id="add-payingCount" name="payingCount" type="number" inputMode="numeric" min="0" step="1" defaultValue={1} />
                  </div>
                  {trip.freeAgeAndUnder !== null && (
                    <div className="form-field">
                      <label htmlFor="add-freeCount">Free Attendees</label>
                      <input id="add-freeCount" name="freeCount" type="number" inputMode="numeric" min="0" step="1" defaultValue={0} />
                    </div>
                  )}
                </div>
                <SubmitButton className="btn btn-primary" pendingLabel="Adding…">
                  Add Registration
                </SubmitButton>
              </TripAdminForm>
            </div>
          </CollapsibleGroup>
        </>
      )}
    </>
  );
}
