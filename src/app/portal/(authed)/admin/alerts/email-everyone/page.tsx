import Link from "next/link";
import { requireAdminSession } from "@/lib/authorize";
import { getEveryoneEmails } from "@/lib/everyoneEmails";
import EmailAllButton from "@/components/EmailAllButton";

/** Admin only: the Dashboard's Email Everyone card on a page of its own, reached from Alerts & Notifications. */
export default async function EmailEveryonePage() {
  await requireAdminSession();
  const emails = await getEveryoneEmails();

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">Alerts &amp; Notifications</div>
          <h2>Email Everyone</h2>
        </div>
      </div>

      <div className="info-card">
        <h3>Everyone on file right now</h3>
        <p style={{ marginBottom: 12 }}>
          Includes active parents, staff logins, and active{" "}
          <Link href="/portal/admin/attendance/leaders/manage">leaders</Link> with an email on file. Opens your email
          app with Pack 376 CC&apos;d — nothing sends from the portal.
        </p>
        <EmailAllButton label="Email All Parents & Leaders" emails={emails} />
      </div>
    </>
  );
}
