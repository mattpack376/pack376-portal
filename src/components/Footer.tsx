import Link from "next/link";
import Image from "next/image";
import BackToTopButton from "@/components/BackToTopButton";
import SiteCopyright from "@/components/SiteCopyright";
import { isPushConfigured } from "@/lib/webPush";

function SiteLink({ origin, href, children, ...rest }: { origin?: string; href: string; children: React.ReactNode; target?: string; rel?: string }) {
  return origin ? (
    <a href={`${origin}${href}`} {...rest}>
      {children}
    </a>
  ) : (
    <Link href={href} {...rest}>
      {children}
    </Link>
  );
}

/**
 * `mainSiteOrigin` works like Header's: on a trip's own subdomain
 * (conron.pack376nyc.org, cyclones.pack376nyc.org) root-relative links would
 * stay on that subdomain ("Home" would just reload the trip page), so every
 * link points at the real site instead.
 */
export default function Footer({ mainSiteOrigin }: { mainSiteOrigin?: string } = {}) {
  const year = new Date().getFullYear();

  // The back-to-top button lives here so every public page gets it from the one
  // shared footer. It only appears once a visitor has scrolled down, so a short
  // page that never scrolls that far never shows it.
  return (
    <>
    <footer className="site-footer">
      <div className="footer-stripe" />
      <div className="footer-grid">
        <div>
          <div className="footer-brand">
            <Image src="/cub-scout-emblem.png" alt="Pack 376 Cub Scouts emblem" width={40} height={40} />
            <span className="pack-name">Pack 376</span>
          </div>
          <p>
            Cub Scout Pack 376, chartered by Our Lady of Grace in Gravesend, Brooklyn, NY. We
            welcome all families from Bath Beach, Bensonhurst, Brighton Beach, Coney Island,
            Gravesend, Homecrest, Madison, Manhattan Beach, Mapleton, Midwood, Seagate &amp;
            Sheepshead Bay. Boys and girls, K–5.
          </p>
          <a className="footer-instagram" href="https://instagram.com/pack.376" target="_blank" rel="noopener">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">
              <path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838a6.162 6.162 0 100 12.324 6.162 6.162 0 000-12.324zm0 10.162a4 4 0 110-8 4 4 0 010 8zm6.406-11.845a1.44 1.44 0 100 2.881 1.44 1.44 0 000-2.881z" />
            </svg>
            <span>@pack.376 on Instagram</span>
          </a>
        </div>
        <div>
          <h4>Explore</h4>
          <ul>
            <li><SiteLink origin={mainSiteOrigin} href="/">Home</SiteLink></li>
            <li><SiteLink origin={mainSiteOrigin} href="/intro-to-scouting">Intro to Scouting</SiteLink></li>
            <li><SiteLink origin={mainSiteOrigin} href="/activities">Activities</SiteLink></li>
            <li><SiteLink origin={mainSiteOrigin} href="/calendar">Calendar</SiteLink></li>
            {isPushConfigured() && <li><SiteLink origin={mainSiteOrigin} href="/alerts">Pack Alerts</SiteLink></li>}
            <li><SiteLink origin={mainSiteOrigin} href="/parent-resources">Parent Resources</SiteLink></li>
            <li><SiteLink origin={mainSiteOrigin} href="/den-leaders-corner">Den Leaders&apos; Corner</SiteLink></li>
            <li><SiteLink origin={mainSiteOrigin} href="/rank-requirements">Rank Requirements</SiteLink></li>
            <li><SiteLink origin={mainSiteOrigin} href="/gallery">Photo Albums</SiteLink></li>
            <li><SiteLink origin={mainSiteOrigin} href="/contact">Contact Us</SiteLink></li>
            <li><SiteLink origin={mainSiteOrigin} href="/privacy">Privacy Policy</SiteLink></li>
            <li>
              <SiteLink origin={mainSiteOrigin} href="/portal/login" target="_blank" rel="noopener">
                Den Leader Login
              </SiteLink>
            </li>
          </ul>
        </div>
        <div>
          <h4>Find Us</h4>
          <p>
            Veltri Hall, Our Lady of Grace
            <br />
            430 Avenue W
            <br />
            Gravesend, Brooklyn, NY 11223
          </p>
        </div>
      </div>
      <div className="footer-bottom">
        © {year} Cub Scout Pack 376 · Brooklyn, NY · Registration fees apply
        <SiteCopyright />
      </div>
    </footer>
    <BackToTopButton />
    </>
  );
}
