"use client";

import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

const NAV_ITEMS = [
  { href: "/", label: "Home" },
  { href: "/intro-to-scouting", label: "Intro to Scouting" },
  { href: "/activities", label: "Activities" },
  { href: "/calendar", label: "Calendar" },
  { href: "/rank-requirements", label: "Rank Requirements" },
  { href: "/parent-resources", label: "Parent Resources" },
  { href: "/den-leaders-corner", label: "Den Leaders' Corner" },
  { href: "/gallery", label: "Photo Albums" },
  { href: "https://www.troop376nyc.org", label: "Troop 376", external: true },
  { href: "/contact", label: "Contact Us" },
  { href: "https://portal.pack376nyc.org", label: "Sign In", external: true },
];

/**
 * `mainSiteOrigin` is for a page rendered on a different subdomain (the Camp
 * Conron trip micro-site on conron.pack376nyc.org). There, root-relative links
 * like "/activities" would keep the visitor on that subdomain, and "Home"
 * would just reload the micro-site's own root — so every same-site link is
 * pointed at the real site instead. Every other page renders <Header /> with
 * no prop and gets normal same-app links.
 */
export default function Header({ mainSiteOrigin }: { mainSiteOrigin?: string }) {
  // The homepage is a cached page rebuilt every 5 minutes, and Next renders
  // that rebuild with the path "/index" instead of "/". Without this, the
  // server-sent HTML never highlights Home, and it only lights up after an
  // in-app navigation — so the menu looked different on a fresh load.
  const rawPathname = usePathname();
  const pathname = rawPathname === "/index" ? "/" : rawPathname;
  const [open, setOpen] = useState(false);
  const navLinksRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const close = () => setOpen(false);

  // Close the menu when the page changes however that happened (a link, the
  // browser's own back), so the iPad/Android tablet side panel never stays
  // open over the new page.
  const [menuPath, setMenuPath] = useState(pathname);
  if (menuPath !== pathname) {
    setMenuPath(pathname);
    if (open) setOpen(false);
  }

  // Close it when the header switches to its wide, inline layout (a phone or
  // iPad rotated, a foldable opened, a window widened). The toggle's own
  // visibility is the test, so this follows the CSS breakpoints.
  useEffect(() => {
    if (!open) return;
    const closeIfInline = () => {
      const toggle = toggleRef.current;
      if (toggle && getComputedStyle(toggle).display === "none") setOpen(false);
    };
    window.addEventListener("resize", closeIfInline);
    return () => window.removeEventListener("resize", closeIfInline);
  }, [open]);

  // While open, a tap anywhere outside the menu (or its button) closes it, and
  // so does Escape on a keyboard — same as the portal's menu (PortalHeaderNav).
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (navLinksRef.current?.contains(target) || toggleRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      toggleRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  // Belt-and-suspenders against the mobile dropdown opening pre-scrolled to
  // its last item instead of the first (a scroll-anchoring quirk some mobile
  // browsers apply when a display:none -> flex element's overflow container
  // first gets real height) — force it back to the top every time it opens.
  useEffect(() => {
    if (open && navLinksRef.current) {
      navLinksRef.current.scrollTop = 0;
    }
  }, [open]);

  return (
    <header className="site-header">
      <nav className="nav-row">
        <div className="brand">
          <Image
            className="brand-badge"
            src="/cub-scout-emblem.png"
            alt="Pack 376 Cub Scouts emblem"
            width={60}
            height={60}
          />
          <span className="brand-text">
            <span className="pack-name">Pack 376</span>
            <span className="pack-sub">Cub Scouts · Brooklyn</span>
          </span>
        </div>
        <button
          ref={toggleRef}
          className="nav-toggle"
          aria-label="Toggle menu"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          &#9776;
        </button>
        <div ref={navLinksRef} className={`nav-links${open ? " open" : ""}`}>
          {NAV_ITEMS.map((link) => {
            if (mainSiteOrigin && !link.external) {
              return (
                <a key={link.href} href={`${mainSiteOrigin}${link.href}`} onClick={close}>
                  {link.label}
                </a>
              );
            }
            return link.external ? (
              <a key={link.href} href={link.href} target="_blank" rel="noopener noreferrer" onClick={close}>
                {link.label}
              </a>
            ) : (
              <Link
                key={link.href}
                href={link.href}
                className={pathname === link.href ? "active" : ""}
                onClick={close}
              >
                {link.label}
              </Link>
            );
          })}
        </div>
      </nav>
      <div className="string-lights" />
    </header>
  );
}
