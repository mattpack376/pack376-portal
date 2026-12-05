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
          Every scout&apos;s parent/guardian, every user account (den leaders, admins, etc.), and every committee
          member or leader on the{" "}
          <Link href="/portal/admin/attendance/leaders/manage">Leaders &amp; Committee list</Link> that has an email
          address on file. Inactive scouts&apos; families and inactive leaders are left out.
        </p>
        <p style={{ marginBottom: 12 }}>
          <strong>Copy Addresses</strong> puts every address on your clipboard, ready to paste into the To: line of
          any email. The first button opens your own email app with everyone in the To: field and
          pack376.brooklyn@gmail.com + matt.pack376@gmail.com cc&apos;d — nothing is sent from here.
        </p>
        <EmailAllButton label="Email All Parents & Leaders" emails={emails} />
      </div>
    </>
  );
}
