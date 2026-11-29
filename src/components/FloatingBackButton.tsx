"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { canGoBackInPortal, fallbackBackHref, nextBackStack, parseBackStack, showsBackButton } from "@/lib/backNav";
import { setBackButtonHidden, useBackButtonHidden } from "@/lib/backButtonVisibility";

const STACK_KEY = "pack376-portal-back-stack";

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

/**
 * A "Back" tab docked in the bottom-left corner of the screen on portal
 * sub-pages (a scout, a den, an event, a transcript…). Its small × hides it on
 * this device until "Show Back button" in the menu brings it back.
 *
 * Tapping it goes back a step in the tab's history when the page before was a
 * portal page — so the list comes back with its filters and scroll position —
 * and otherwise follows its link to the page above this one (see
 * fallbackBackHref). It's a real link, so the unsaved-changes guards
 * (SaveButton, Pending Awards) see the tap like any other and can keep the
 * person on the page.
 */
export default function FloatingBackButton({ home }: { home: string }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const loaded = useRef(false);
  const query = searchParams.toString();
  const hidden = useBackButtonHidden();
  const shown = showsBackButton(pathname) && !hidden;
  const [hideNotice, setHideNotice] = useState(false);

  useEffect(() => {
    const url = query ? `${pathname}?${query}` : pathname;
    const first = !loaded.current;
    loaded.current = true;
    const stack = first && startsFresh() ? [] : readStack();
    writeStack(nextBackStack(stack, url));
  }, [pathname, query]);

  const notice = hideNotice ? (
    <div className="save-toast floating-back-notice no-print" role="status">
      Back button hidden — show it again from the menu.
    </div>
  ) : null;

  if (!shown) return notice;

  function goBack(event: React.MouseEvent<HTMLAnchorElement>) {
    // A guard that the person answered "stay" to has already cancelled the click.
    if (event.defaultPrevented) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return; // new tab: follow the link
    if (!canGoBackInPortal(readStack())) return; // nothing behind this page: the link goes up a level
    event.preventDefault();
    router.back();
  }

  function hide() {
    setBackButtonHidden(true);
    setHideNotice(true);
    window.setTimeout(() => setHideNotice(false), 4000);
  }

  return (
    <>
      <div className="floating-back-wrap no-print">
        <Link className="floating-back" href={fallbackBackHref(pathname, home)} onClick={goBack} aria-label="Go back">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M19 12H5M12 19l-7-7 7-7" />
          </svg>
          <span>Back</span>
        </Link>
        <button type="button" className="floating-back-hide" onClick={hide} aria-label="Hide the Back button" title="Hide (bring it back from the menu)">
          <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>
      {notice}
    </>
  );
}
