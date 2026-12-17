import { attendanceLockLabel, type AttendanceLockRule } from "@/lib/attendanceLock";

/**
 * Tells the viewer where a meeting stands against the attendance lock (see
 * attendanceLock.ts). `locked` is the viewer's own answer — a locked meeting
 * an Admin can still edit is passed locked={false}, with `lockedForOthers` set
 * so they know why everyone else is read-only.
 */
export default function AttendanceLockNotice({
  meetingDate,
  lockRule,
  locked,
  lockedForOthers,
}: {
  meetingDate: Date;
  /** When attendance locks — getAttendanceLockRule(). */
  lockRule: AttendanceLockRule;
  /** True when this viewer can't edit because the meeting has locked. */
  locked: boolean;
  /** True when the meeting has locked but this viewer (an Admin) is still allowed to edit it. */
  lockedForOthers: boolean;
}) {
  if (locked) {
    return (
      <div className="info-card">
        Attendance locked at {attendanceLockLabel(meetingDate, lockRule)} — Admins can still edit.
      </div>
    );
  }
  if (lockedForOthers) {
    return (
      <div className="info-card">
        Attendance locked at {attendanceLockLabel(meetingDate, lockRule)} — Admins can still edit.
      </div>
    );
  }
  return (
    <p className="form-note">
      Locks for non-Admins on {attendanceLockLabel(meetingDate, lockRule)}.
    </p>
  );
}
