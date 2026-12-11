import type { ReactNode } from "react";
import Link from "next/link";
import SaveButton from "@/components/SaveButton";
import EditPopover from "@/components/EditPopover";
import SegmentedNav from "@/components/SegmentedNav";
import RosterUpdateFlow from "@/components/RosterUpdateFlow";
import TrainingDigestTestButton from "@/components/TrainingDigestTestButton";
import { isMasterAdminSession, requireTrainingSession } from "@/lib/authorize";
import { formatDateOnly, todayDateOnlyString } from "@/lib/dateOnly";
import { getTrainingTracker } from "@/lib/trainingData";
import {
  EXPIRING_SOON_DAYS,
  TRAINING_STATE_BADGE,
  TRAINING_STATE_LABELS,
  YPT_VALID_YEARS,
  needsAttention,
  type TrainingState,
} from "@/lib/trainingRules";
import { updateLeaderTrainingAction, updateScoutRegistrationAction } from "@/lib/actions/training";

function StateBadge({ state }: { state: TrainingState }) {
  return <span className={`badge-pill ${TRAINING_STATE_BADGE[state]}`}>{TRAINING_STATE_LABELS[state]}</span>;
}

/**
 * A badge with its dates underneath, as one block — on phones the table cell
 * becomes a label/value row, and a badge beside the dates gets squeezed.
 */
function StateCell({ state, children }: { state: TrainingState; children?: ReactNode }) {
  return (
    <div className="training-cell">
      <StateBadge state={state} />
      {children}
    </div>
  );
}

function DateText({ iso }: { iso: string | null }) {
  return <>{iso ? formatDateOnly(iso) : "—"}</>;
}

export default async function TrainingTrackerPage({
  searchParams,
}: {
  searchParams: Promise<{ show?: string }>;
}) {
  const { show } = await searchParams;
  const session = await requireTrainingSession();
  const view = show === "all" ? "all" : "attention";
  const today = todayDateOnlyString();
  const tracker = await getTrainingTracker(today);

  const leaderStates = tracker.leaders.flatMap((l) => [l.yptState, l.registrationState]);
  const scoutStates = tracker.scouts.map((s) => s.registrationState);
  const allStates = [...leaderStates, ...scoutStates];
  const count = (state: TrainingState) => allStates.filter((s) => s === state).length;

  const leaders =
    view === "all"
      ? tracker.leaders
      : tracker.leaders.filter((l) => needsAttention(l.yptState) || needsAttention(l.registrationState));
  const scouts = view === "all" ? tracker.scouts : tracker.scouts.filter((s) => needsAttention(s.registrationState));
  const attentionTotal = tracker.leaders.filter(
    (l) => needsAttention(l.yptState) || needsAttention(l.registrationState),
  ).length + tracker.scouts.filter((s) => needsAttention(s.registrationState)).length;

  const canTestEmail = await isMasterAdminSession(session);

  return (
    <>
      <div className="section-head page-head">
        <div className="eyebrow">People</div>
        <h2>Training &amp; Registration</h2>
        <p>
          Youth Protection training and BSA registration for everyone on the{" "}
          {session.role === "ADMIN" ? (
            <Link href="/portal/admin/attendance/leaders/manage">Committee &amp; Leaders</Link>
          ) : (
            <Link href="/portal/roster/leaders">Committee &amp; Leaders</Link>
          )}{" "}
          list, and registration for every active scout. Copy the dates from my.scouting.org. Youth Protection lasts{" "}
          {YPT_VALID_YEARS} years from the day it was completed; anything running out within {EXPIRING_SOON_DAYS} days
          shows as Expires Soon.
        </p>
        <p className="form-note">
          Every Monday morning, Admins get one email listing what has expired or expires in the next{" "}
          {EXPIRING_SOON_DAYS} days. No email goes out in a week with nothing to report.
        </p>
        {canTestEmail && <TrainingDigestTestButton />}
      </div>

      <div className="info-card" style={{ marginBottom: 20 }}>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
          <span className={`badge-pill ${TRAINING_STATE_BADGE.expired}`}>{count("expired")} Expired</span>
          <span className={`badge-pill ${TRAINING_STATE_BADGE.soon}`}>{count("soon")} Expiring Soon</span>
          <span className={`badge-pill ${TRAINING_STATE_BADGE.notSet}`}>{count("notSet")} Not Set</span>
          <span className={`badge-pill ${TRAINING_STATE_BADGE.current}`}>{count("current")} Current</span>
        </div>
      </div>

      <details className="den-group" style={{ marginBottom: 20 }}>
        <summary className="den-toggle">Update from Roster File</summary>
        <p className="form-note">
          Upload the pack roster saved as a CSV (Reg Expiration, Last Name, First Name, Grade, ID Number, YPT
          Expiration columns). Scouts&apos; and leaders&apos; registration dates and leaders&apos; Youth Protection
          are filled in for everyone who matches. You&apos;ll see every match and change first; nothing is saved until
          you click Apply. Only the dates are kept — not the file&apos;s emails or phone numbers.
        </p>
        <RosterUpdateFlow />
      </details>

      <SegmentedNav
        active={view}
        noPrint
        items={[
          { key: "attention", href: "/portal/admin/training", label: `Needs Attention (${attentionTotal})` },
          { key: "all", href: "/portal/admin/training?show=all", label: "Everyone" },
        ]}
      />

      <div className="attendance-group">
        <div className="attendance-group-head">
          <h3 style={{ marginBottom: 0 }}>Committee &amp; Leaders</h3>
          <span className="progress-pill">
            {leaders.length} {leaders.length === 1 ? "person" : "people"}
          </span>
        </div>
        {leaders.length === 0 ? (
          <div className="attendance-card">
            <p style={{ padding: "12px 0" }}>
              {view === "all" ? "Nobody on the Committee & Leaders list yet." : "Everyone's training and registration are current."}
            </p>
          </div>
        ) : (
          // No .table-scroll wrapper, and has-popovers: both would otherwise
          // clip each row's Edit popover to the table.
          <table className="data-table has-popovers" style={{ marginBottom: 0 }}>
            <thead>
              <tr>
                <th>Name</th>
                <th>Youth Protection</th>
                <th>Registration</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {leaders.map((leader) => (
                <tr key={leader.id}>
                  <td>
                    <span className="attendance-name">{leader.name}</span>
                    {leader.positions && <span className="attendance-detail">{leader.positions}</span>}
                  </td>
                  <td data-label="Youth Protection">
                    <StateCell state={leader.yptState}>
                      {leader.yptCompletedOn && (
                        <span className="attendance-detail">
                          Completed <DateText iso={leader.yptCompletedOn} /> · expires{" "}
                          <DateText iso={leader.yptExpiresOn} />
                        </span>
                      )}
                    </StateCell>
                  </td>
                  <td data-label="Registration">
                    <StateCell state={leader.registrationState}>
                      {leader.registrationExpiresOn && (
                        <span className="attendance-detail">
                          Expires <DateText iso={leader.registrationExpiresOn} />
                        </span>
                      )}
                    </StateCell>
                  </td>
                  <td className="actions">
                    <EditPopover action={updateLeaderTrainingAction}>
                      <input type="hidden" name="id" value={leader.id} />
                      <div className="form-field">
                        <label htmlFor={`ypt-${leader.id}`}>Youth Protection completed</label>
                        <input
                          id={`ypt-${leader.id}`}
                          name="yptCompletedOn"
                          type="date"
                          defaultValue={leader.yptCompletedOn ?? ""}
                        />
                        <p className="form-note">The completion date, not the expiration. Leave blank if unknown.</p>
                      </div>
                      <div className="form-field">
                        <label htmlFor={`reg-${leader.id}`}>Registration expires</label>
                        <input
                          id={`reg-${leader.id}`}
                          name="registrationExpiresOn"
                          type="date"
                          defaultValue={leader.registrationExpiresOn ?? ""}
                        />
                      </div>
                      <SaveButton className="btn btn-primary btn-small">Save Dates</SaveButton>
                    </EditPopover>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="attendance-group">
        <div className="attendance-group-head">
          <h3 style={{ marginBottom: 0 }}>Scouts</h3>
          <span className="progress-pill">
            {scouts.length} {scouts.length === 1 ? "scout" : "scouts"}
          </span>
        </div>
        {scouts.length === 0 ? (
          <div className="attendance-card">
            <p style={{ padding: "12px 0" }}>
              {view === "all" ? "No active scouts yet." : "Every scout's registration is current."}
            </p>
          </div>
        ) : (
          <table className="data-table has-popovers" style={{ marginBottom: 0 }}>
            <thead>
              <tr>
                <th>Name</th>
                <th>Den</th>
                <th>Registration</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {scouts.map((scout) => (
                <tr key={scout.id}>
                  <td>
                    <span className="attendance-name">{scout.name}</span>
                  </td>
                  <td className="nowrap-cell" data-label="Den">
                    {scout.den}
                  </td>
                  <td data-label="Registration">
                    <StateCell state={scout.registrationState}>
                      {scout.registrationExpiresOn && (
                        <span className="attendance-detail">
                          Expires <DateText iso={scout.registrationExpiresOn} />
                        </span>
                      )}
                    </StateCell>
                  </td>
                  <td className="actions">
                    <EditPopover action={updateScoutRegistrationAction}>
                      <input type="hidden" name="id" value={scout.id} />
                      <div className="form-field">
                        <label htmlFor={`scout-reg-${scout.id}`}>Registration expires</label>
                        <input
                          id={`scout-reg-${scout.id}`}
                          name="registrationExpiresOn"
                          type="date"
                          defaultValue={scout.registrationExpiresOn ?? ""}
                        />
                      </div>
                      <SaveButton className="btn btn-primary btn-small">Save Date</SaveButton>
                    </EditPopover>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
