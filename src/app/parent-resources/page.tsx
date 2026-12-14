import type { Metadata } from "next";
import Link from "next/link";
import Header from "@/components/Header";
import SiteBanner from "@/components/SiteBanner";
import Footer from "@/components/Footer";
import FileExportButton from "@/components/FileExportButton";

// For the top banner: it goes up and comes down on a schedule, which no admin
// edit fires, so the page has to check again by itself. Same reasoning as the
// homepage.
export const revalidate = 300;

export const metadata: Metadata = {
  title: "Parent Resources — Pack 376",
  description: "Pack 376 calendars, parent guides, and family resources for Cub Scout families in Brooklyn, NY.",
};

const PARENT_GUIDES = [
  { grade: "Kindergarten", name: "Lion", icon: "🦁", file: "lion-parent-guide-2026-2027.pdf", blurb: "For our youngest Scouts — a parent or adult partner joins every den meeting and outing." },
  { grade: "1st Grade", name: "Tiger", icon: "🐯", file: "tiger-parent-guide-2026-2027.pdf", blurb: "Teamwork, outdoor basics, healthy habits, and family participation throughout the year." },
  { grade: "2nd Grade", name: "Wolf", icon: "🐺", file: "wolf-parent-guide-2026-2027.pdf", blurb: "More independence, outdoor skills, citizenship, safety, and items completed at home." },
  { grade: "3rd Grade", name: "Bear", icon: "🐻", file: "bear-parent-guide-2026-2027.pdf", blurb: "Longer walks, increased responsibility, practical skills, citizenship, and an optional Whittling elective (required before using a knife)." },
  { grade: "4th Grade", name: "Webelos", icon: "🧭", file: "webelos-parent-guide-2026-2027.pdf", blurb: "A more independent year featuring a two-mile walk, first aid, and real-world citizenship." },
  { grade: "5th Grade", name: "Arrow of Light", icon: "🏹", file: "arrow-of-light-parent-guide-2026-2027.pdf", blurb: "The final Cub Scout year: an overnight campout, service, first aid, and prep for Scouts BSA." },
];

export default function ParentResourcesPage() {
  return (
    <>
      <Header />
      <SiteBanner />

      <section className="page-hero">
        <div className="eyebrow" style={{ background: "rgba(255,255,255,0.15)", color: "var(--scout-gold)" }}>
          For Pack Families
        </div>
        <h1>Parent Resources</h1>
        <p>
          Quick access to the pack calendar and grade-specific guides
          that explain what your scout will work on throughout the year.
        </p>
      </section>
      <div className="wave-divider" style={{ marginTop: -1 }}>
        <svg viewBox="0 0 1200 70" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">
          <path
            d="M0,40 C150,90 350,0 600,30 C850,60 1050,0 1200,40 L1200,70 L0,70 Z"
            fill="var(--cream)"
            style={{ transform: "scaleY(-1)", transformOrigin: "center" }}
          />
        </svg>
      </div>

      <section style={{ paddingTop: 16 }}>
        <div className="container">
          <div className="info-card" style={{ borderLeft: "8px solid var(--scout-gold)", marginBottom: 40 }}>
            <div className="eyebrow">Start Here</div>
            <h2 style={{ marginBottom: 8 }}>Calendar of Events</h2>
            <p>
              Every campout, pack night, Scout Sunday, and meeting date for the scouting year — kept
              up to date by the pack leaders as plans change.
            </p>
            <Link className="btn btn-primary" href="/calendar">
              Open Live Calendar
            </Link>
          </div>

          <div className="section-head">
            <div className="eyebrow">Know What to Expect</div>
            <h2>Den Parent Guides by Rank</h2>
            <p>
              Each guide explains required adventures, electives, parent involvement, at-home items,
              and major commitments for the 2026–2027 scouting year.
            </p>
          </div>
          <div className="resource-grid">
            {PARENT_GUIDES.map((guide) => (
              <div className="resource-card" key={guide.name}>
                <div className="icon-badge">{guide.icon}</div>
                <div>
                  <h3>{guide.name} Parent Guide</h3>
                  <p className="form-note" style={{ marginBottom: 6 }}>{guide.grade.toUpperCase()}</p>
                  <p>{guide.blurb}</p>
                  {/* Opens in the phone's PDF viewer (iPhone/Android) or downloads
                      on a computer, instead of a new tab, which in the installed
                      web app takes over the window with no way back. */}
                  <FileExportButton
                    className="link"
                    href={`/parent-resources/${guide.file}`}
                    viewerOnPhone
                    label={`Open ${guide.name} Guide →`}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <Footer />
    </>
  );
}
