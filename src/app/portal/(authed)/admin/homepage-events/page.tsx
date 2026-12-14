import { requireHomepageContentSession } from "@/lib/authorize";
import SaveButton from "@/components/SaveButton";
import ConfirmSubmitButton from "@/components/ConfirmSubmitButton";
import { getAllHomepageEvents, getHomepageCampingTile } from "@/lib/homepageEventsData";
import { CAMPING_TILE_BADGE_MAX, CAMPING_TILE_BODY_MAX, CAMPING_TILE_TITLE_MAX } from "@/lib/homepageCampingTile";
import { getAllSiteBanners, getActiveSiteBanner } from "@/lib/siteBannerData";
import { groupEventsByMonth } from "@/lib/groupEventsByMonth";
import { toPackDateTimeLocalValue, formatPackDateTime } from "@/lib/bannerSchedule";
import { toDateOnlyString } from "@/lib/dateOnly";
import CollapsibleGroup from "@/components/CollapsibleGroup";
import {
  createHomepageEventAction,
  updateHomepageEventAction,
  toggleHomepageEventVisibilityAction,
  deleteHomepageEventAction,
  updateHomepageCampingTileAction,
  toggleHomepageCampingTileVisibilityAction,
} from "@/lib/actions/homepageEvents";
import {
  createSiteBannerAction,
  updateSiteBannerAction,
  toggleSiteBannerAction,
  deleteSiteBannerAction,
} from "@/lib/actions/siteBanner";
import EditPopover from "@/components/EditPopover";

function bannerStatus(
  banner: { active: boolean; startAt: Date | null; endAt: Date | null },
  now: Date,
  isShowingNow: boolean,
) {
  const isDefault = !banner.startAt && !banner.endAt;
  const notYetStarted = !!banner.startAt && banner.startAt > now;
  const expired = !!banner.endAt && banner.endAt < now;

  if (!banner.active) return { label: "Off", live: false };
  if (notYetStarted) return { label: "Scheduled", live: false };
  if (expired) return { label: "Expired", live: false };
  if (isDefault) return { label: isShowingNow ? "Default — showing now" : "Default", live: isShowingNow };
  return { label: "Live now", live: true };
}

export default async function HomepageEventsAdminPage() {
  const session = await requireHomepageContentSession();
  // Junior Admin posts, edits and switches off the top banner and nothing
  // else here: no deleting, no homepage events and no Camping Trips tile.
  const isFullAdmin = session.role === "ADMIN";
  const canDelete = isFullAdmin;
  const [events, campingTile, banners, currentBanner] = await Promise.all([
    isFullAdmin ? getAllHomepageEvents() : Promise.resolve([]),
    isFullAdmin ? getHomepageCampingTile() : Promise.resolve(null),
    getAllSiteBanners(),
    getActiveSiteBanner(),
  ]);
  const eventsByMonth = groupEventsByMonth(events);
  const now = new Date();

  return (
    <>
      <div className="section-head">
        <div className="eyebrow">Admin</div>
        <h2>{isFullAdmin ? "Homepage Content" : "Top Banner"}</h2>
        <p>
          {isFullAdmin ? (
            <>
              Manage what shows on the public homepage — the top banner, the &quot;Upcoming Attractions&quot;
              ticket list, and its Camping Trips tile.
            </>
          ) : (
            "Post an urgent notice across the top of every page of the public website and the portal."
          )}
        </p>
      </div>

      <div className="info-card card-narrow" style={{ marginBottom: 20 }}>
        <h3>Top Banner</h3>
        <p className="form-note" style={{ marginTop: 0, marginBottom: 16 }}>
          A short, urgent notice in a black bar with yellow text, shown just below the header on every page of the
          public website and the portal. Give a banner a start
          and/or end time to pre-schedule it — it goes up and comes down automatically. Leave both blank to make it a
          default banner that shows whenever no scheduled banner is currently live.
        </p>
        <form action={createSiteBannerAction} style={{ marginBottom: banners.length > 0 ? 20 : 0 }}>
          <div className="form-field">
            <label htmlFor="new-banner-message">Message</label>
            <input id="new-banner-message" name="message" required placeholder="e.g. Meeting cancelled this Friday due to weather" />
          </div>
          <div className="form-row">
            <div className="form-field" style={{ flex: 1, minWidth: 200 }}>
              <label htmlFor="new-banner-startAt">Starts (optional)</label>
              <input id="new-banner-startAt" name="startAt" type="datetime-local" />
            </div>
            <div className="form-field" style={{ flex: 1, minWidth: 200 }}>
              <label htmlFor="new-banner-endAt">Ends (optional)</label>
              <input id="new-banner-endAt" name="endAt" type="datetime-local" />
            </div>
          </div>
          <p className="form-note" style={{ marginTop: -8, marginBottom: 16 }}>Times are Eastern (pack local time).</p>
          <button type="submit" className="btn btn-primary">Post Banner</button>
        </form>

        {banners.map((banner) => {
          const status = bannerStatus(banner, now, currentBanner?.id === banner.id);
          return (
            <div
              key={banner.id}
              style={{ background: "var(--cream)", borderRadius: 8, padding: "10px 14px", marginBottom: 8 }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "flex-start", flexWrap: "wrap" }}>
                <div style={{ flex: "1 1 240px", minWidth: 0 }}>
                  <p style={{ marginBottom: 2, fontWeight: 700 }}>
                    {banner.message}{" "}
                    <span className={`badge-pill ${status.live ? "badge-attendance" : "badge-pending"}`}>
                      {status.label}
                    </span>
                  </p>
                  {(banner.startAt || banner.endAt) && (
                    <p className="form-note" style={{ marginBottom: 0 }}>
                      {banner.startAt && `Starts ${formatPackDateTime(banner.startAt)}`}
                      {banner.startAt && banner.endAt && " · "}
                      {banner.endAt && `Ends ${formatPackDateTime(banner.endAt)}`}
                    </p>
                  )}
                </div>
                <div style={{ display: "flex", gap: 8, flexShrink: 0, flexWrap: "wrap" }}>
                  <EditPopover action={updateSiteBannerAction}>
                    <input type="hidden" name="id" value={banner.id} />
                    <div className="form-field">
                      <label htmlFor={`banner-message-${banner.id}`}>Message</label>
                      <input id={`banner-message-${banner.id}`} name="message" defaultValue={banner.message} required />
                    </div>
                    <div className="form-field">
                      <label htmlFor={`banner-startAt-${banner.id}`}>Starts (optional)</label>
                      <input
                        id={`banner-startAt-${banner.id}`}
                        name="startAt"
                        type="datetime-local"
                        defaultValue={banner.startAt ? toPackDateTimeLocalValue(banner.startAt) : ""}
                      />
                    </div>
                    <div className="form-field">
                      <label htmlFor={`banner-endAt-${banner.id}`}>Ends (optional)</label>
                      <input
                        id={`banner-endAt-${banner.id}`}
                        name="endAt"
                        type="datetime-local"
                        defaultValue={banner.endAt ? toPackDateTimeLocalValue(banner.endAt) : ""}
                      />
                    </div>
                    <p className="form-note" style={{ marginTop: -8, marginBottom: 12 }}>Times are Eastern (pack local time).</p>
                    <SaveButton className="btn btn-primary btn-small">Save Changes</SaveButton>
                  </EditPopover>
                  <form action={toggleSiteBannerAction}>
                    <input type="hidden" name="id" value={banner.id} />
                    <input type="hidden" name="active" value={String(banner.active)} />
                    <button type="submit" className="btn btn-quiet btn-small">
                      Turn {banner.active ? "Off" : "On"}
                    </button>
                  </form>
                  {canDelete && (
                    <form action={deleteSiteBannerAction}>
                      <input type="hidden" name="id" value={banner.id} />
                      <ConfirmSubmitButton
                        className="btn btn-danger btn-small"
                        pendingLabel="Deleting…"
                        message={`Delete the banner “${banner.message}”? This can't be undone.`}
                      >
                        Delete
                      </ConfirmSubmitButton>
                    </form>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {isFullAdmin && (
      <>
      <div className="section-head">
        <div className="eyebrow">Upcoming Attractions</div>
        <h2>Homepage Events</h2>
        <p>Events drop off on their own once their sort date has passed — no need to delete old ones.</p>
      </div>

      {campingTile && (
        <div className="info-card card-narrow" style={{ marginBottom: 24 }}>
          <h3>Camping Trips Tile</h3>
          <span
            className={`badge-pill ${campingTile.visible ? "badge-attendance" : "badge-pending"}`}
            style={{ marginBottom: 12, display: "inline-block" }}
          >
            {campingTile.visible ? "Visible on site" : "Hidden from site"}
          </span>
          <p className="form-note" style={{ marginTop: 0, marginBottom: 16 }}>
            The wide Camping Trips card at the end of &quot;Upcoming Attractions&quot; on the public homepage. Each
            line in the Trips box shows on its own line on the card.
          </p>
          <form action={updateHomepageCampingTileAction}>
            <div className="form-field">
              <label htmlFor="camping-badge">Badge Label</label>
              <input
                id="camping-badge"
                name="badge"
                required
                maxLength={CAMPING_TILE_BADGE_MAX}
                defaultValue={campingTile.badge}
              />
            </div>
            <div className="form-field">
              <label htmlFor="camping-title">Heading</label>
              <input
                id="camping-title"
                name="title"
                required
                maxLength={CAMPING_TILE_TITLE_MAX}
                defaultValue={campingTile.title}
              />
            </div>
            <div className="form-field">
              <label htmlFor="camping-body">Trips (one per line)</label>
              <textarea
                id="camping-body"
                name="body"
                required
                rows={5}
                maxLength={CAMPING_TILE_BODY_MAX}
                defaultValue={campingTile.body}
              />
            </div>
            <SaveButton className="btn btn-primary btn-small">Save Changes</SaveButton>
          </form>
          <form action={toggleHomepageCampingTileVisibilityAction} style={{ marginTop: 10 }}>
            <button type="submit" className="btn btn-quiet btn-small">
              {campingTile.visible ? "Hide from Site" : "Show on Site"}
            </button>
          </form>
        </div>
      )}

      <div className="info-card card-narrow" style={{ marginBottom: 24 }}>
        <h3>Add an Event</h3>
        <form action={createHomepageEventAction}>
          <div className="form-field">
            <label htmlFor="new-title">Title</label>
            <input id="new-title" name="title" required placeholder="e.g. Halloween Pack Night" />
          </div>
          <div className="form-row">
            <div className="form-field">
              <label htmlFor="new-dateLabel">Date Label</label>
              <input id="new-dateLabel" name="dateLabel" required placeholder="e.g. Oct 30 or Oct 9–12" />
            </div>
            <div className="form-field">
              <label htmlFor="new-sortDate">Sort Date</label>
              <input id="new-sortDate" name="sortDate" type="date" required />
            </div>
          </div>
          <p className="form-note" style={{ marginTop: -8, marginBottom: 16 }}>
            The date label is what visitors see (it can be a range or &quot;or&quot; phrasing) — sort date is
            only used to order the list and to drop the event off the homepage once it&apos;s past. For a
            multi-day range, use the first day.
          </p>
          <div className="form-field">
            <label htmlFor="new-description">Description (optional)</label>
            <textarea id="new-description" name="description" rows={2} />
          </div>
          <button type="submit" className="btn btn-primary">Add Event</button>
        </form>
      </div>

      {events.length === 0 ? (
        <div className="info-card">
          <p>No homepage events yet — add one above.</p>
        </div>
      ) : (
        eventsByMonth.map((group) => (
          <div className="event-month-group" key={group.key}>
            <CollapsibleGroup label={`${group.label} (${group.events.length})`}>
              <div className="two-col" style={{ marginBottom: 20 }}>
              {group.events.map((event) => (
                <div className="info-card" key={event.id}>
                  <span
                    className={`badge-pill ${event.visible ? "badge-attendance" : "badge-pending"}`}
                    style={{ marginBottom: 12, display: "inline-block" }}
                  >
                    {event.visible ? "Visible on site" : "Hidden from site"}
                  </span>
                  <form action={updateHomepageEventAction}>
                    <input type="hidden" name="id" value={event.id} />
                    <div className="form-field">
                      <label htmlFor={`title-${event.id}`}>Title</label>
                      <input id={`title-${event.id}`} name="title" required defaultValue={event.title} />
                    </div>
                    <div className="form-row">
                      <div className="form-field">
                        <label htmlFor={`dateLabel-${event.id}`}>Date Label</label>
                        <input id={`dateLabel-${event.id}`} name="dateLabel" required defaultValue={event.dateLabel} />
                      </div>
                      <div className="form-field">
                        <label htmlFor={`sortDate-${event.id}`}>Sort Date</label>
                        <input
                          id={`sortDate-${event.id}`}
                          name="sortDate"
                          type="date"
                          required
                          defaultValue={toDateOnlyString(event.sortDate)}
                        />
                      </div>
                    </div>
                    <div className="form-field">
                      <label htmlFor={`description-${event.id}`}>Description (optional)</label>
                      <textarea
                        id={`description-${event.id}`}
                        name="description"
                        rows={2}
                        defaultValue={event.description ?? ""}
                      />
                    </div>
                    <div style={{ display: "flex", gap: 10 }}>
                      <SaveButton className="btn btn-primary btn-small">Save</SaveButton>
                    </div>
                  </form>
                  <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
                    <form action={toggleHomepageEventVisibilityAction}>
                      <input type="hidden" name="id" value={event.id} />
                      <input type="hidden" name="visible" value={String(event.visible)} />
                      <button
                        type="submit"
                        className="btn btn-quiet btn-small"
                      >
                        {event.visible ? "Hide from Site" : "Show on Site"}
                      </button>
                    </form>
                    {canDelete && (
                      <form action={deleteHomepageEventAction}>
                        <input type="hidden" name="id" value={event.id} />
                        <ConfirmSubmitButton
                          className="btn btn-danger btn-small"
                          pendingLabel="Deleting…"
                          message={`Delete the homepage event “${event.title}”? This can't be undone.`}
                        >
                          Delete
                        </ConfirmSubmitButton>
                      </form>
                    )}
                  </div>
                </div>
              ))}
              </div>
            </CollapsibleGroup>
          </div>
        ))
      )}
      </>
      )}
    </>
  );
}
