import type { Metadata } from "next";
import Link from "next/link";
import Header from "@/components/Header";
import SiteBanner from "@/components/SiteBanner";
import Footer from "@/components/Footer";
import { AUDIT_RETENTION_MONTHS, ADVANCEMENT_AUDIT_RETENTION_MONTHS } from "@/lib/audit";

// For the top banner, as on the other public pages.
export const revalidate = 300;

export const metadata: Metadata = {
  title: "Privacy Policy — Pack 376",
  description: "What information the Pack 376 website and app keep, why, and how to have it corrected or removed.",
  alternates: { canonical: "/privacy" },
};

const EMAIL = "pack376.brooklyn@gmail.com";

export default function PrivacyPage() {
  return (
    <>
      <Header />
      <SiteBanner />
      <section className="page-hero">
        <h1>Privacy Policy</h1>
        <p>What our website and app keep, why we keep it, and how to have it corrected or removed.</p>
      </section>

      <section style={{ paddingTop: 32 }}>
        <div className="container privacy-page">
          <p>
            <strong>Effective December 1, 2026.</strong> This policy covers pack376nyc.org, our event pages and portal,
            and the Pack 376 NYC app for iPhone, iPad and Android. The app is published on the App Store and Google Play by
            Bouncer Promos LLC for Pack 376 in Brooklyn, NY.
          </p>

          <div className="info-card">
            <h2>The short version</h2>
            <ul>
              <li>You can use the calendar, requirements and alerts without an account and without giving us your name.</li>
              <li>We don&apos;t sell information, show advertising, or track you across other apps and websites.</li>
              <li>Family and scout records are used only to run the pack.</li>
              <li>You can ask us to correct or remove your information at any time.</li>
            </ul>
          </div>

          <div className="info-card">
            <h2>Without signing in</h2>
            <ul>
              <li>
                <strong>Pack Alerts.</strong> If you turn alerts on, we keep the delivery address that Apple, Google or
                your browser gives your device, when you turned alerts on and when one last reached it, and, for a browser, the
                kind of device and browser. We use this only to send and manage alerts. It isn&apos;t connected to your name
                or account. It is deleted when you turn alerts off, when a pack leader removes the device, or when we learn
                the device no longer accepts them. If a leader removes a device that uses the app, we keep a scrambled code
                for it so it stays off; turning alerts off in the app deletes that too. On Android, alerts come through
                Google&apos;s Firebase Cloud Messaging, which gives each install its own ID and receives basic details such as
                the device model and app version.
              </li>
              <li>
                <strong>Visits.</strong> We count page views with Vercel Web Analytics, which records things like the
                page, the type of device and an approximate location. It doesn&apos;t use cookies or identify you. Our
                hosting company also keeps ordinary technical records, such as internet addresses, for security.
              </li>
              <li>
                <strong>Event and trip sign-ups.</strong> If you sign up on one of our event pages, we keep the family
                name, email, phone number, number of people and payments for that event.
              </li>
              <li>
                <strong>Photo consent.</strong> If you answer a photo consent form, we keep your choices, your name and
                relationship to the scout, and the date.
              </li>
            </ul>
          </div>

          <div className="info-card">
            <h2>With a portal account</h2>
            <p>
              The portal is part of our website, not the app. Accounts are made by pack leaders for parents and adult
              volunteers; children don&apos;t have accounts. Depending on your role, the portal keeps:
            </p>
            <ul>
              <li>Parents&apos; and leaders&apos; names, email addresses, phone numbers and sign-in details. Passwords are stored in scrambled form.</li>
              <li>Scouts&apos; names, dens, registration and member ID details, attendance, advancement and awards, and any notes leaders add to those records.</li>
              <li>Dues, event, fundraiser and donation payments we have recorded, and receipts. We don&apos;t take card or bank account numbers.</li>
              <li>Photos and flyers that leaders upload.</li>
              <li>
                A security record of sign-ins and changes, including the internet address, type of device and
                approximate city it came from.
              </li>
            </ul>
            <p>One cookie keeps you signed in. It is removed when you sign out, and ends after two days without use.</p>
          </div>

          <div className="info-card">
            <h2>What the app can use on your device</h2>
            <p>
              The app has no sign-in. It asks before sending notifications, and adds an event to your calendar only when
              you choose to. It doesn&apos;t use your location, contacts, camera or photos, and contains no advertising or
              tracking code. Links to our website open in your browser.
            </p>
          </div>

          <div className="info-card">
            <h2>Who can see it</h2>
            <ul>
              <li>
                Parents see their own family&apos;s records. Leaders and committee members see what their role in the pack
                calls for.
              </li>
              <li>
                Event photos appear on our public <Link href="/gallery">Photo Albums</Link> page. Parents record their
                choices about photos on our consent form, and can ask us to take a photo down.
              </li>
              <li>We share what Scouting America and our local council need for registration, advancement and activities.</li>
              <li>
                Companies that run our services handle information for us: Vercel (hosting, files and visit counts), our
                database host, Resend (email), Google (email, the map on our contact page, pack
                records and delivering alerts), and Apple and browser makers (delivering alerts).
              </li>
              <li>We may share information when the law requires it, or to protect someone&apos;s safety.</li>
            </ul>
          </div>

          <div className="info-card">
            <h2>How long we keep it</h2>
            <p>
              We keep scout and family records while a family is part of the pack, and afterward when we need them for
              advancement history, payments or the pack&apos;s records. Security records are kept about{" "}
              {AUDIT_RETENTION_MONTHS} months; the history of advancement changes is kept about{" "}
              {ADVANCEMENT_AUDIT_RETENTION_MONTHS / 12} years, without the device and location details.
            </p>
          </div>

          <div className="info-card">
            <h2>Your choices</h2>
            <p>
              Email <a href={`mailto:${EMAIL}`}>{EMAIL}</a> to see, correct or delete your information or your
              child&apos;s, to close your portal account, or to ask for a photo to be removed. We will confirm who you are
              first, and will tell you if there is something we have to keep, such as a payment record. You can turn alerts
              off in the app, on the <Link href="/alerts">Pack Alerts</Link> page, or in your device&apos;s settings.
            </p>
          </div>

          <div className="info-card">
            <h2>Children</h2>
            <p>
              The website and app are for parents, guardians and adult leaders. We don&apos;t ask children for information;
              what we keep about scouts comes from their families and leaders. If you think a child has given us
              information, tell us and we will remove it.
            </p>
          </div>

          <div className="info-card">
            <h2>Security and changes</h2>
            <p>
              Connections are encrypted, and access to records is limited by role. No system is perfectly
              secure, so please tell us right away about anything that looks wrong. If this policy changes, we will post
              the new version here with a new date.
            </p>
            <p>
              Questions: <a href={`mailto:${EMAIL}`}>{EMAIL}</a>
              <br />
              Pack 376, Veltri Hall, Our Lady of Grace, 430 Avenue W, Brooklyn, NY 11223
            </p>
          </div>
        </div>
      </section>
      <Footer />
    </>
  );
}
