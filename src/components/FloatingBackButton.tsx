"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";
import {
  backArea,
  backPixelsToPosition,
  backPositionToPixels,
  canGoBackInPortal,
  clampBackPixels,
  fallbackBackHref,
  nextBackStack,
  parseBackPosition,
  parseBackStack,
  showsBackButton,
} from "@/lib/backNav";

const STACK_KEY = "pack376-portal-back-stack";
/** Where the person dragged the button: per device, kept across visits. */
const POSITION_KEY = "pack376-portal-back-position";
/** How far a press has to move before it's a drag rather than a tap. */
const DRAG_THRESHOLD = 6;

function readStack(): string[] {
  try {
    return parseBackStack(window.sessionStorage.getItem(STACK_KEY));
  } catch {
    return []; // storage blocked (private mode, site data off) — Back uses the fallback
  }
}

function writeStack(stack: string[]) {
  try {
    window.sessionStorage.setItem(STACK_KEY, JSON.stringify(stack));
  } catch {
    // Same as above: without storage, Back still works through its fallback link.
  }
}

/**
 * How this page load began. A fresh arrival from outside the portal (a
 * bookmark, an email link, the public site) starts the tab's portal history
 * over, so Back never walks out of the portal to wherever the person was
 * before; a reload keeps it; a full-page load from another portal page (a
 * filter form's GET) or the browser's back/forward carries on from it.
 */
function startsFresh(): boolean {
  try {
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    if (nav?.type === "reload" || nav?.type === "back_forward") return false;
    if (!document.referrer) return true;
    const from = new URL(document.referrer);
    return from.origin !== window.location.origin || !from.pathname.startsWith("/portal");
  } catch {
    return true;
  }
}

/** The space the button can be dragged in, from the live viewport and header. */
function currentArea(el: HTMLElement) {
  const rect = el.getBoundingClientRect();
  // The pinned header's live bottom edge (not --portal-header-h, which its own
  // effect may not have published yet on the first paint).
  const header = document.querySelector(".portal-header")?.getBoundingClientRect().bottom ?? 0;
  return backArea({ width: document.documentElement.clientWidth, height: window.innerHeight }, rect, header);
}

function placeAt(el: HTMLElement, left: number, top: number) {
  el.style.left = `${left}px`;
  el.style.top = `${top}px`;
  el.style.bottom = "auto";
}

/**
 * A floating "Back" pill on portal sub-pages (a scout, a den, an event, a
 * transcript…). Translucent until touched, and draggable: press and drag it
 * out of the way, and it stays there on this device (positions are stored as
 * a fraction of the screen, so they survive rotating a phone).
 *
 * Tapping it goes back a step in the tab's history when the page before was a
 * portal page — so the list comes back with its filters and scroll position —
 * and otherwise follows its link to the page above this one (see
 * fallbackBackHref). It's a real link, so the unsaved-changes guards
 * (SaveButton, Pending Awards) see the tap like any other and can keep the
 * person on the page. A drag never counts as a tap: its click is swallowed at
 * the window, before those guards or the link see it.
 */
export default function FloatingBackButton({ home }: { home: string }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const loaded = useRef(false);
  const ref = useRef<HTMLAnchorElement>(null);
  const drag = useRef<{ id: number; startX: number; startY: number; left: number; top: number; moved: boolean } | null>(null);
  const swallowClick = useRef(false);
  const query = searchParams.toString();
  const shown = showsBackButton(pathname);

  useEffect(() => {
    const url = query ? `${pathname}?${query}` : pathname;
    const first = !loaded.current;
    loaded.current = true;
    const stack = first && startsFresh() ? [] : readStack();
    writeStack(nextBackStack(stack, url));
  }, [pathname, query]);

  // Put the button where it was last dragged, and keep it on screen as the
  // window resizes or the phone turns. Styles go straight onto the element so
  // the server-rendered markup (default corner) and the first client render match.
  useEffect(() => {
    const el = ref.current;
    if (!shown || !el) return;
    const apply = () => {
      if (drag.current?.moved) return;
      let saved = null;
      try {
        saved = parseBackPosition(window.localStorage.getItem(POSITION_KEY));
      } catch {
        // storage blocked: stay in the default corner
      }
      if (!saved) return;
      const { left, top } = backPositionToPixels(saved, currentArea(el));
      placeAt(el, left, top);
    };
    apply();
    window.addEventListener("resize", apply);
    // The header's box changes with the screen width (a phone turning) and
    // when it settles after first paint; follow both, as resize alone can lag.
    const header = document.querySelector(".portal-header");
    const observer = header ? new ResizeObserver(apply) : null;
    if (header) observer?.observe(header);
    const onClick = (event: MouseEvent) => {
      if (!swallowClick.current || !el.contains(event.target as Node)) return;
      swallowClick.current = false;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    window.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("resize", apply);
      observer?.disconnect();
      window.removeEventListener("click", onClick, true);
    };
  }, [shown]);

  if (!shown) return null;

  function goBack(event: React.MouseEvent<HTMLAnchorElement>) {
    // A guard that the person answered "stay" to has already cancelled the click.
    if (event.defaultPrevented) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return; // new tab: follow the link
    if (!canGoBackInPortal(readStack())) return; // nothing behind this page: the link goes up a level
    event.preventDefault();
    router.back();
  }

  // A press on the button starts watching the pointer on the whole window, so
  // a quick flick that leaves the button before it moves still drags it.
  function onPointerDown(event: React.PointerEvent<HTMLAnchorElement>) {
    if (event.button !== 0 || drag.current) return;
    const el = event.currentTarget;
    const rect = el.getBoundingClientRect();
    const d = { id: event.pointerId, startX: event.clientX, startY: event.clientY, left: rect.left, top: rect.top, moved: false };
    drag.current = d;

    const onMove = (e: PointerEvent) => {
      if (e.pointerId !== d.id) return;
      const dx = e.clientX - d.startX;
      const dy = e.clientY - d.startY;
      if (!d.moved) {
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
        d.moved = true;
        el.classList.add("is-dragging");
      }
      e.preventDefault();
      const { left, top } = clampBackPixels(d.left + dx, d.top + dy, currentArea(el));
      placeAt(el, left, top);
    };
    const onEnd = (e: PointerEvent) => {
      if (e.pointerId !== d.id) return;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
      drag.current = null;
      if (!d.moved) return;
      el.classList.remove("is-dragging");
      const box = el.getBoundingClientRect();
      try {
        window.localStorage.setItem(POSITION_KEY, JSON.stringify(backPixelsToPosition(box.left, box.top, currentArea(el))));
      } catch {
        // storage blocked: it stays put for this page only
      }
      // The click that follows a drag's release isn't a tap on Back. Browsers
      // fire it straight after pointerup, if at all, so a short window is enough.
      swallowClick.current = true;
      window.setTimeout(() => {
        swallowClick.current = false;
      }, 400);
    };
    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
  }

  return (
    <Link
      ref={ref}
      className="floating-back no-print"
      href={fallbackBackHref(pathname, home)}
      onClick={goBack}
      onPointerDown={onPointerDown}
      onDragStart={(event) => event.preventDefault()}
      draggable={false}
      aria-label="Go back"
      title="Go back (drag to move)"
    >
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M19 12H5M12 19l-7-7 7-7" />
      </svg>
      <span>Back</span>
    </Link>
  );
}
