import Link from "next/link";
import { requireAdminSession } from "@/lib/authorize";
import CalendarEventForm from "@/components/CalendarEventForm";
import { createCalendarEventAction } from "@/lib/actions/calendar";

export default async function NewCalendarEventPage() {
  await requireAdminSession();

  return (
    <>
      <div className="section-head">
        <div className="eyebrow">
          <Link href="/portal/admin/calendar">← Calendar</Link>
        </div>
        <h2>Add an Event</h2>
      </div>
      <div className="info-card card-wide">
        <form action={createCalendarEventAction}>
          <CalendarEventForm idPrefix="new" />
          <button type="submit" className="btn btn-primary">
            Add Event
          </button>
        </form>
      </div>
    </>
  );
}
