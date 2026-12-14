"use client";

import { useState } from "react";
import { MAX_UNSHRUNK_BYTES, shrinkImageForUpload } from "@/lib/shrinkImageForUpload";

/** Photos at or under this go up untouched (a crisp PNG flyer stays a PNG). */
const SEND_AS_IS_BYTES = 1.5 * 1024 * 1024;

const ACCEPT = "image/jpeg,image/png,image/webp,image/gif,application/pdf";

/**
 * The event and trip flyer field. A flyer photographed on a phone is often
 * 4–10MB, but the hosting platform turns away any request over about 4.5MB
 * before the server sees it (a blank page or a connection error). So a big
 * photo is shrunk in the browser as soon as it's picked and swapped into the
 * field; a PDF or GIF (which can't be shrunk here) that's too big is turned
 * down with a message instead of failing on Save.
 */
export default function FlyerFileInput({ id, name = "flyer" }: { id: string; name?: string }) {
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleChange(event: React.ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    setNote(null);
    setError(null);
    if (!file) return;

    const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
    if (isPdf || file.type === "image/gif") {
      if (file.size > MAX_UNSHRUNK_BYTES) {
        input.value = "";
        setError(
          isPdf
            ? "That PDF is over 4MB, too big to upload. Save a smaller copy (or upload a photo or screenshot of the flyer) and pick that."
            : "That GIF is over 4MB, too big to upload. Pick a smaller file or a JPEG/PNG.",
        );
      }
      return;
    }
    if (file.size <= SEND_AS_IS_BYTES) return;

    setNote("Preparing the photo…");
    const shrunk = await shrinkImageForUpload(file);
    if (input.files?.[0] !== file) return; // a different file was picked meanwhile
    if (!shrunk) {
      input.value = "";
      setNote(null);
      setError("That photo is too big to upload and couldn't be shrunk here. Try a JPEG or PNG, or a screenshot of it.");
      return;
    }
    if (shrunk !== file && typeof DataTransfer === "function") {
      try {
        const transfer = new DataTransfer();
        transfer.items.add(shrunk);
        input.files = transfer.files;
      } catch {
        // Can't swap the file in this browser: the original goes if it's small enough.
        if (file.size > MAX_UNSHRUNK_BYTES) {
          input.value = "";
          setNote(null);
          setError("That photo is too big to upload from this browser. Try a smaller copy or a screenshot of it.");
          return;
        }
      }
    }
    setNote(null);
  }

  return (
    <>
      <input id={id} name={name} type="file" accept={ACCEPT} onChange={handleChange} aria-describedby={error ? `${id}-error` : undefined} />
      {note && (
        <p className="form-note" role="status">
          {note}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="form-error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
