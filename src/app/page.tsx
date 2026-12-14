import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { Fragment } from "react";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import { getHomepageCampingTile, getUpcomingHomepageEvents } from "@/lib/homepageEventsData";
import { campingTileLines } from "@/lib/homepageCampingTile";
import SiteBanner from "@/components/SiteBanner";

// Statically prerendered (see next.config.ts), but the banner and events list
// have time-based expiry (SiteBanner.startAt/endAt, HomepageEvent.sortDate)
// that isn't tied to any admin action — revalidatePath only fires on edits,
// so without this the page would stay stuck on whatever was active at the
// last build or admin change and never notice a window closing on its own.
export const revalidate = 300;

const JOIN_URL = "https://my.scouting.org/VES/OnlineReg/1.0.0/?tu=UF-MB-640paa3376";

const NEARBY_NEIGHBORHOODS = [
  "Bath Beach",
  "Bensonhurst",
  "Brighton Beach",
  "Coney Island",
  "Gravesend",
  "Homecrest",
  "Madison",
  "Manhattan Beach",
  "Mapleton",
  "Midwood",
  "Seagate",
  "Sheepshead Bay",
];

const OTHER_NEIGHBORHOODS = NEARBY_NEIGHBORHOODS.filter((n) => n !== "Gravesend");
const NEIGHBORHOOD_ROWS = [OTHER_NEIGHBORHOODS.slice(0, 5), OTHER_NEIGHBORHOODS.slice(5)];

const HOMEPAGE_TITLE = "Pack 376 — Cub Scouts in Gravesend, Brooklyn NY";
const HOMEPAGE_DESCRIPTION =
  "Pack 376 is a Cub Scout pack based in Gravesend, Brooklyn, welcoming families from Bath Beach, Bensonhurst, Brighton Beach, Coney Island, Gravesend, Homecrest, Madison, Manhattan Beach, Mapleton, Midwood, Seagate, and Sheepshead Bay. All families welcome — boys and girls, kindergarten through 5th grade.";

export const metadata: Metadata = {
  title: HOMEPAGE_TITLE,
  description: HOMEPAGE_DESCRIPTION,
  alternates: {
    canonical: "/",
  },
  openGraph: {
    title: HOMEPAGE_TITLE,
    description: HOMEPAGE_DESCRIPTION,
    url: "/",
    type: "website",
    siteName: "Pack 376",
    images: [
      {
        url: "/cub-scout-emblem.png",
        width: 700,
        height: 700,
        alt: "Cub Scout Pack 376 — join us in Gravesend, Brooklyn",
      },
    ],
  },
  twitter: {
    card: "summary",
    title: HOMEPAGE_TITLE,
    description: HOMEPAGE_DESCRIPTION,
    images: ["/cub-scout-emblem.png"],
  },
};

const localOrgJsonLd = {
  "@context": "https://schema.org",
  "@type": "Organization",
  name: "Cub Scout Pack 376",
  url: "https://pack376nyc.org",
  logo: "https://pack376nyc.org/cub-scout-emblem.png",
  description:
    "Cub Scout Pack 376 is based in Gravesend, Brooklyn, NY, welcoming Cub Scout families from Bath Beach, Bensonhurst, Brighton Beach, Coney Island, Gravesend, Homecrest, Madison, Manhattan Beach, Mapleton, Midwood, Seagate, and Sheepshead Bay.",
  address: {
    "@type": "PostalAddress",
    streetAddress: "430 Avenue W",
    addressLocality: "Brooklyn",
    addressRegion: "NY",
    postalCode: "11223",
    addressCountry: "US",
  },
  areaServed: NEARBY_NEIGHBORHOODS.map((name) => ({
    "@type": "Place",
    name: `${name}, Brooklyn`,
  })),
  sameAs: ["https://instagram.com/pack.376"],
};

export default async function HomePage() {
  const [homepageEvents, campingTile] = await Promise.all([getUpcomingHomepageEvents(), getHomepageCampingTile()]);
  const campingLines = campingTile.visible ? campingTileLines(campingTile.body) : [];

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(localOrgJsonLd) }}
      />
      <Header />
      <SiteBanner />

      <section className="hero">
        <div className="hero-grid">
          <div>
            <Image
              className="hero-logo"
              src="/cub-scout-emblem.png"
              alt="Cub Scouts rank emblem — Bobcat, Tiger Cub, Wolf, Bear, and Webelos"
              width={116}
              height={116}
            />
            <div className="hero-ticket">
              🎟️ Admit One Family — Boys and Girls
              <small>Open House Anytime</small>
            </div>
            <h1>
              <span className="hi">You Belong In Scouts</span>
              <br />
              Cub Scouts in Gravesend <span className="hi">&amp; Southern Brooklyn</span>
            </h1>
            <p className="lead">
              Pack 376 brings the boardwalk to Cub Scouting — real adventures, lifelong
              skills, and a pack family that feels like Brooklyn. We welcome scouts from
              Sheepshead Bay, Coney Island, Brighton Beach, Bensonhurst, and all over
              southern Brooklyn. All families welcome —
              boys and girls, kindergarten through 5th grade.
            </p>
            <div className="hero-actions">
              <a className="btn btn-primary" href={JOIN_URL} target="_blank" rel="noopener">Join Pack 376</a>
              <Link className="btn btn-outline" href="/rank-requirements">See Rank Requirements</Link>
            </div>
          </div>
          <div className="hero-art">
            <svg viewBox="0 0 380 380" xmlns="http://www.w3.org/2000/svg">
              <circle cx="190" cy="190" r="150" fill="none" stroke="rgba(255,255,255,0.25)" strokeWidth="10" />
              <circle cx="190" cy="190" r="150" fill="none" stroke="var(--scout-gold)" strokeWidth="4" strokeDasharray="4 10" />
              <g stroke="rgba(255,255,255,0.4)" strokeWidth="3">
                <line x1="190" y1="190" x2="190" y2="40" />
                <line x1="190" y1="190" x2="190" y2="340" />
                <line x1="190" y1="190" x2="40" y2="190" />
                <line x1="190" y1="190" x2="340" y2="190" />
                <line x1="190" y1="190" x2="84" y2="84" />
                <line x1="190" y1="190" x2="296" y2="84" />
                <line x1="190" y1="190" x2="84" y2="296" />
                <line x1="190" y1="190" x2="296" y2="296" />
              </g>
              <circle cx="190" cy="190" r="20" fill="var(--scout-gold)" />
              <path d="M190 178 L194 187 L204 188 L196.5 194.5 L199 204 L190 199 L181 204 L183.5 194.5 L176 188 L186 187 Z" fill="var(--scout-blue-dark)" />
              <g>
                <circle cx="190" cy="40" r="16" fill="var(--carnival-red)" />
                <circle cx="190" cy="340" r="16" fill="var(--teal)" />
                <circle cx="40" cy="190" r="16" fill="var(--scout-gold)" />
                <circle cx="340" cy="190" r="16" fill="var(--carnival-red)" />
                <circle cx="84" cy="84" r="16" fill="var(--teal)" />
                <circle cx="296" cy="84" r="16" fill="var(--scout-gold)" />
                <circle cx="84" cy="296" r="16" fill="var(--carnival-red)" />
                <circle cx="296" cy="296" r="16" fill="var(--teal)" />
              </g>
              <rect x="176" y="330" width="28" height="40" rx="4" fill="rgba(255,255,255,0.3)" />
            </svg>
          </div>
        </div>
        <div className="wave-divider">
          <svg viewBox="0 0 1200 70" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M0,40 C150,90 350,0 600,30 C850,60 1050,0 1200,40 L1200,70 L0,70 Z" fill="var(--cream)" />
          </svg>
        </div>
      </section>

      <div className="fact-bar-wrap">
        <div className="fact-bar">
          <span>📍 Veltri Hall, Our Lady of Grace — 430 Avenue W, Gravesend, Brooklyn</span>
          <span className="dot">•</span>
          <span>🗓️ Weekly Meetings — Fridays, 7:30–9:30 PM</span>
          <span className="dot">•</span>
          <span>👦👧 All Families Welcome — Boys &amp; Girls</span>
        </div>
      </div>

      <section className="section-tight">
        <div className="container">
          <div className="section-head center">
            <div className="eyebrow">Cub Scouts Near You</div>
            <h2>Proudly Based in Gravesend, Brooklyn</h2>
            <p>We welcome all families from Gravesend and nearby neighborhoods:</p>
          </div>
          <div className="neighborhood-chips">
            {NEIGHBORHOOD_ROWS.map((row, i) => (
              <div className="neighborhood-row" key={i}>
                {row.map((neighborhood) => (
                  <span className="neighborhood-chip" key={neighborhood}>
                    {neighborhood}
                  </span>
                ))}
              </div>
            ))}
          </div>
        </div>
      </section>

      <section>
        <div className="container">
          <div className="section-head center">
            <div className="eyebrow">Step Right Up</div>
            <h2>What Pack 376 Is All About</h2>
          </div>
          <div className="card-grid">
            <div className="booth-card">
              <div className="icon-badge">🎢</div>
              <h3>What We Do</h3>
              <ul>
                <li>Real adventures &amp; campouts</li>
                <li>Pack nights every month</li>
                <li>Field trips &amp; holiday events</li>
              </ul>
            </div>
            <div className="booth-card">
              <div className="icon-badge">🧭</div>
              <h3>What You Learn</h3>
              <ul>
                <li>Skills for life</li>
                <li>Fundraising &amp; teamwork</li>
                <li>Community service projects</li>
              </ul>
            </div>
            <div className="booth-card">
              <div className="icon-badge">🌟</div>
              <h3>Who You Become</h3>
              <ul>
                <li>Confident, outdoors-ready</li>
                <li>A friend to nature &amp; neighbors</li>
                <li>Part of a lifelong pack family</li>
              </ul>
            </div>
          </div>
        </div>
      </section>

      <section style={{ background: "var(--white)" }}>
        <div className="container">
          <div className="section-head center">
            <div className="eyebrow">The Ride Line-Up</div>
            <h2>Ranks, Kindergarten to 5th Grade</h2>
            <p>Every scout climbs the ladder one rank at a time. Tap Rank Requirements for the full breakdown.</p>
          </div>
          <div className="rank-ladder">
            <Link className="rank-badge-card" href="/rank-requirements">
              <div className="rank-star rk-lion">LION</div>
              <div className="rank-name">Lion</div>
              <div className="rank-grade">Kindergarten</div>
            </Link>
            <Link className="rank-badge-card" href="/rank-requirements">
              <div className="rank-star rk-tiger">TIGER</div>
              <div className="rank-name">Tiger</div>
              <div className="rank-grade">1st Grade</div>
            </Link>
            <Link className="rank-badge-card" href="/rank-requirements">
              <div className="rank-star rk-wolf">WOLF</div>
              <div className="rank-name">Wolf</div>
              <div className="rank-grade">2nd Grade</div>
            </Link>
            <Link className="rank-badge-card" href="/rank-requirements">
              <div className="rank-star rk-bear">BEAR</div>
              <div className="rank-name">Bear</div>
              <div className="rank-grade">3rd Grade</div>
            </Link>
            <Link className="rank-badge-card" href="/rank-requirements">
              <div className="rank-star rk-webelos">WEB</div>
              <div className="rank-name">Webelos</div>
              <div className="rank-grade">4th Grade</div>
            </Link>
            <Link className="rank-badge-card" href="/rank-requirements">
              <div className="rank-star rk-aol">AOL</div>
              <div className="rank-name">Arrow of Light</div>
              <div className="rank-grade">5th Grade</div>
            </Link>
          </div>
        </div>
      </section>

      <section>
        <div className="container">
          <div className="section-head center">
            <div className="eyebrow">Save the Date</div>
            <h2>Upcoming Attractions</h2>
            <p>A few highlights from our 2026–2027 calendar — see the full schedule in the calendar on the main menu.</p>
          </div>
          <div className="event-list">
            {homepageEvents.map((event) => (
              <div className="event-ticket" key={event.id}>
                <span className="event-date">{event.dateLabel}</span>
                <div className="event-body">
                  <h4>{event.title}</h4>
                  {event.description && <p>{event.description}</p>}
                </div>
              </div>
            ))}
            {campingLines.length > 0 && (
              <div className="event-ticket event-ticket--camping">
                <span className="event-date">{campingTile.badge}</span>
                <div className="event-body">
                  <h4>{campingTile.title}</h4>
                  <p>
                    {campingLines.map((line, i) => (
                      <Fragment key={i}>
                        {i > 0 && <br />}
                        {line}
                      </Fragment>
                    ))}
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      <section className="instagram-home">
        <div className="container">
          <div className="instagram-home-card">
            <div className="instagram-home-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="48" height="48" fill="currentColor" aria-hidden="true">
                <path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838a6.162 6.162 0 100 12.324 6.162 6.162 0 000-12.324zm0 10.162a4 4 0 110-8 4 4 0 010 8zm6.406-11.845a1.44 1.44 0 100 2.881 1.44 1.44 0 000-2.881z" />
              </svg>
            </div>
            <div className="instagram-home-copy">
              <div className="eyebrow">Follow Our Adventures</div>
              <h2>See Pack 376 in Action</h2>
              <p>Campouts, pack nights, Pinewood Derby, service projects, and more — follow along with our Brooklyn Cub Scout adventures.</p>
              <a className="instagram-home-button" href="https://instagram.com/pack.376" target="_blank" rel="noopener">
                <svg className="instagram-mini-icon" viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">
                  <path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838a6.162 6.162 0 100 12.324 6.162 6.162 0 000-12.324zm0 10.162a4 4 0 110-8 4 4 0 010 8zm6.406-11.845a1.44 1.44 0 100 2.881 1.44 1.44 0 000-2.881z" />
                </svg>
                Follow @pack.376 on Instagram
              </a>
            </div>
          </div>
        </div>
      </section>

      <section className="cta-banner">
        <h2>We&apos;d Love to Meet You</h2>
        <p>
          Visit us at any weekly Friday meeting or monthly pack night event, join anytime.
          Open to all families — no experience needed, new scouts welcome all year long.
        </p>
        <div className="hero-actions" style={{ justifyContent: "center", marginTop: 24 }}>
          <Link className="btn btn-primary" href="/contact">Get In Touch</Link>
          <a className="btn btn-outline" href="https://instagram.com/pack.376" target="_blank" rel="noopener">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
              <path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838a6.162 6.162 0 100 12.324 6.162 6.162 0 000-12.324zm0 10.162a4 4 0 110-8 4 4 0 010 8zm6.406-11.845a1.44 1.44 0 100 2.881 1.44 1.44 0 000-2.881z" />
            </svg>
            Connect With Us on Instagram
          </a>
        </div>
      </section>

      <Footer />
    </>
  );
}
