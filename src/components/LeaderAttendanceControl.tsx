"use client";

import { useState, useTransition } from "react";
import { setAdultLeaderAttendanceAction } from "@/lib/actions/adultLeaders";
import { formatAuditTooltip } from "@/lib/auditTooltip";
import { formatPositions } from "@/lib/adultLeaderSections";

/** AttendanceControl's twin for a leader or committee member — see that component. */
export default function LeaderAttendanceControl({
  adultLeaderId,
  meetingDateId,
  name,
  positions,
  active,
  initialPresent,
  updatedAt,
  updatedByUsername,
  locked = false,
}: {
  adultLeaderId: string;
  meetingDateId: string;
  name: string;
  positions: string[];
  /** False for someone since taken off the list — still shown on meetings they were marked for. */
  active: boolean;
  initialPresent: boolean | null;
  updatedAt?: Date | null;
  updatedByUsername?: string | null;
  /** Past the lock and not an Admin: shown, but not editable. */
  locked?: boolean;
}) {
  const [present, setPresent] = useState<boolean | null>(initialPresent);
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function handleSet(value: boolean) {
    const prev = present;
    setPresent(value);
    setError(null);
    startTransition(async () => {
      const result = await setAdultLeaderAttendanceAction(adultLeaderId, meetingDateId, value);
      if (!result.ok) {
        setPresent(prev);
        // e.g. the lock arrived while this page was open — say so rather than
        // silently undoing the click. Shown in the row, not window.alert(),
        // which the iPhone Home Screen app can skip without showing.
        setError("error" in result && result.error ? result.error : "That didn't save. Try again.");
      }
    });
  }

  const tooltip = updatedAt
    ? formatAuditTooltip(
        present === true ? "Marked present" : present === false ? "Marked absent" : "Marked",
        updatedAt,
        updatedByUsername ?? null
      )
    : null;

  return (
    <div className="attendance-row audit-hover" data-audit={tooltip ?? undefined}>
      <div>
        <span className="attendance-name">{name}</span>
        {!active && (
          <span className="badge-pill badge-pending" style={{ marginLeft: 8 }}>
            Inactive
          </span>
        )}
        {positions.length > 0 && <span className="attendance-detail">{formatPositions(positions)}</span>}
      </div>
      <div className={`attendance-buttons${locked ? " att-locked" : ""}`}>
        <button
          type="button"
          className={`att-btn att-present${present === true ? " active" : ""}`}
          onClick={() => handleSet(true)}
          disabled={isPending || locked}
        >
          Present
        </button>
        <button
          type="button"
          className={`att-btn att-absent${present === false ? " active" : ""}`}
          onClick={() => handleSet(false)}
          disabled={isPending || locked}
        >
          Absent
        </button>
        {present === null && <span className="attendance-unmarked">Not yet marked</span>}
      </div>
      {error && (
        <p className="form-error attendance-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
