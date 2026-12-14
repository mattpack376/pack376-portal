"use client";

import { useRef, useState, useSyncExternalStore } from "react";
import { isAndroid, saveBlob, shareFileOnly, sharesOnTap } from "@/lib/saveFile";

const noSubscription = () => () => {};

/*
 * "Download PDF" for a PDF built on demand (the receipts). On a phone it
 * opens the share sheet with the PDF and nothing else (see shareFileOnly in
 * saveFile.ts for why); anywhere else it downloads. Android's share sheet
 * has no plain "save to Downloads", so there a "Save to phone instead" link
 * sits under the button, as with FileExportButton.
 *
 * `getFile` builds the PDF (and whatever else the caller does with it, such as
 * saving it to the history); it resolves to null after reporting its own
 * error, including a call to the server that got no answer.
 */

type Status = "idle" | "preparing" | "ready";

export default function PdfDownloadButton({
  getFile,
  className,
  disabled,
}: {
  getFile: (mode: "share" | "download") => Promise<File | null>;
  className?: string;
  disabled?: boolean;
}) {
  const [status, setStatus] = useState<Status>("idle");
  // The PDF once built, so a second tap can share it straight away.
  const fileRef = useRef<File | null>(null);
  const [saveStatus, setSaveStatus] = useState<"idle" | "loading">("idle");
  // False on the server and in the first render, so the page hydrates cleanly.
  const offerSave = useSyncExternalStore(noSubscription, () => isAndroid() && sharesOnTap("application/pdf"), () => false);

  async function handleSave(event: React.MouseEvent<HTMLButtonElement>) {
    event.preventDefault();
    if (saveStatus === "loading" || status === "preparing") return;
    // Reuse a PDF already built for the share sheet rather than building
    // (and recording) it twice.
    const built = fileRef.current;
    if (built) {
      saveBlob(built, built.name);
      return;
    }
    setSaveStatus("loading");
    try {
      const file = await getFile("download");
      if (file) saveBlob(file, file.name);
    } catch (error) {
      console.error("Save PDF failed:", error);
    } finally {
      setSaveStatus("idle");
    }
  }

  async function handleClick() {
    if (status === "preparing") return;

    // Second tap: the PDF is built, share it within this tap.
    if (status === "ready" && fileRef.current) {
      const file = fileRef.current;
      if ((await shareFileOnly(file)) === "needs-tap") saveBlob(file, file.name);
      setStatus("idle");
      return;
    }

    const mode = sharesOnTap("application/pdf") ? "share" : "download";
    setStatus("preparing");
    try {
      const file = await getFile(mode);
      if (!file) return setStatus("idle");

      if (mode === "download") {
        saveBlob(file, file.name);
        return setStatus("idle");
      }
      fileRef.current = file;
      setStatus((await shareFileOnly(file)) === "needs-tap" ? "ready" : "idle");
    } catch (error) {
      // getFile reports its own errors and resolves null, so this is
      // something unexpected (the share sheet failing in a way it doesn't
      // handle). The button goes back to Download PDF rather than sticking on
      // "Preparing…" with no way to try again.
      console.error("Download PDF failed:", error);
      setStatus("idle");
    }
  }

  const button = (
    <button
      type="button"
      className={className}
      disabled={disabled || status === "preparing"}
      onClick={handleClick}
      aria-live="polite"
    >
      {status === "preparing" ? "Preparing…" : status === "ready" ? "Tap to Share PDF" : "Download PDF"}
    </button>
  );
  if (!offerSave) return button;
  return (
    <span className="export-save-wrap">
      {button}
      <button
        type="button"
        className="export-save-link no-print"
        onClick={handleSave}
        disabled={disabled || saveStatus === "loading"}
        aria-busy={saveStatus === "loading"}
        aria-live="polite"
      >
        {saveStatus === "loading" ? "Saving…" : "Save to phone instead"}
      </button>
    </span>
  );
}
