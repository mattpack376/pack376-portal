"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import PortalNav from "@/components/PortalNav";
import LogoutButton from "@/components/LogoutButton";
import { ROLE_LABELS, ROLE_BADGE_CLASSES } from "@/lib/roleLabels";
import type { Role } from "@/generated/prisma/enums";


export default function PortalHeaderNav({
  role,
  displayName,
  hasLinkedScouts = false,
  isMasterAdmin = false,
  isLedgerUser = false,
  isRaffleHelper = false,
}: {
  role: Role;
  displayName: string;
  hasLinkedScouts?: boolean;
  isMasterAdmin?: boolean;
  isLedgerUser?: boolean;
  isRaffleHelper?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const collapsibleRef = useRef<HTMLDivElement>(null);

  // Publish the pinned header's real height as --portal-header-h, so sticky
  // section headings and #anchor jumps sit just below it. It varies with the
  // role's nav (it wraps on narrower desktops), the badge size and the iPhone
  // safe area; offsetHeight includes that safe-area padding. The open phone
  // menu is absolutely positioned, so opening it doesn't change the height.
  useEffect(() => {
    const header = collapsibleRef.current?.closest<HTMLElement>(".portal-header");
    if (!header) return;
    const root = document.documentElement;
    const publish = () => root.style.setProperty("--portal-header-h", `${header.offsetHeight}px`);
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(header);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--portal-header-h");
    };
  }, []);

  // Close the menu when the header switches to its wide, inline layout (an
  // iPhone Duo unfolded, a phone or iPad rotated, an iPad window widened),
  // so it doesn't reappear already open the next time the hamburger shows.
  // The toggle's own visibility is the test, so this follows the CSS
  // breakpoints without repeating them here.
  const toggleRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const closeIfInline = () => {
      const toggle = toggleRef.current;
      if (toggle && getComputedStyle(toggle).display === "none") setOpen(false);
    };
    window.addEventListener("resize", closeIfInline);
    return () => window.removeEventListener("resize", closeIfInline);
  }, [open]);

  // Close the menu whenever the page changes, however that happened: a menu
  // link, the floating Back button, a link in the page or the browser's own
  // back. On iPads and Android tablets the menu is a side panel with the page
  // still showing beside it, so a page change could otherwise leave it open.
  const pathname = usePathname();
  const [menuPath, setMenuPath] = useState(pathname);
  if (menuPath !== pathname) {
    setMenuPath(pathname);
    if (open) setOpen(false);
  }

  // While open, a tap anywhere outside the menu (or the button that opens it)
  // closes it, and so does Escape on a keyboard.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (collapsibleRef.current?.contains(target) || toggleRef.current?.contains(target)) return;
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

  return (
    <>
      <button
        ref={toggleRef}
        className="portal-nav-toggle"
        aria-label="Toggle menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        &#9776;
      </button>
      <div ref={collapsibleRef} className={`portal-collapsible${open ? " open" : ""}`}>
        <PortalNav
          role={role}
          hasLinkedScouts={hasLinkedScouts}
          isMasterAdmin={isMasterAdmin}
          isLedgerUser={isLedgerUser}
          isRaffleHelper={isRaffleHelper}
          onNavigate={() => setOpen(false)}
        />
        <div className="portal-user">
          <span className={`badge-pill ${ROLE_BADGE_CLASSES[role]}`}>{ROLE_LABELS[role]}</span>
          <span>{displayName}</span>
          <LogoutButton />
        </div>
      </div>
    </>
  );
}
