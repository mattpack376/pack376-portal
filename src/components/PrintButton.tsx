"use client";

import { useState, useSyncExternalStore } from "react";

const noSubscription = () => () => {};

/**
 * True in the portal saved to an iPhone/iPad Home Screen, where Safari's
 * window.print() does nothing at all — the button would look broken.
 */
function isIosHomeScreenApp() {
  return (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

export default function PrintButton() {
  // False on the server and in the first render, so the page hydrates cleanly.
  const cantPrint = useSyncExternalStore(noSubscription, isIosHomeScreenApp, () => false);
  const [showHint, setShowHint] = useState(false);

  return (
    <span className="print-button-wrap no-print">
      <button
        type="button"
        onClick={() => (cantPrint ? setShowHint(true) : window.print())}
        className="btn btn-primary no-print"
        aria-describedby={showHint ? "print-hint" : undefined}
      >
        Print
      </button>
      {showHint && (
        <span id="print-hint" className="form-note" role="status">
          Printing doesn&apos;t work in the Home Screen app. Use Download PDF and print that, or open this page in
          Safari.
        </span>
      )}
    </span>
  );
}
