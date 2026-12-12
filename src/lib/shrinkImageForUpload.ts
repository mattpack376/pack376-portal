import { UPLOAD_SHRINK_SIDE } from "@/lib/albumPhotoRules";

/**
 * Largest file sent as it is when the browser can't shrink it. The hosting
 * platform turns away requests over about 4.5MB before the server sees them,
 * which would only show up as a confusing connection error (or, for a form
 * action, a blank page).
 */
export const MAX_UNSHRUNK_BYTES = 4 * 1024 * 1024;

/**
 * Shrinks a photo in the browser before it's sent: phone photos are often
 * 4–10MB, more than the hosting platform accepts in one request. Drawing it
 * onto a canvas also turns it upright and leaves its metadata (GPS position
 * and the rest) behind; the server cleans it again either way. If the browser
 * can't open the file (an iPhone HEIC photo on a non-Apple browser, say, or
 * outside a browser altogether), the original goes up as it is when it's small
 * enough, and the server explains what to do; null when it's too big to send
 * at all. Used by the event-photo uploader and the album cover photo.
 */
export async function shrinkImageForUpload(file: File): Promise<File | null> {
  const shrunk = await tryShrink(file);
  if (shrunk) return shrunk;
  return file.size <= MAX_UNSHRUNK_BYTES ? file : null;
}

async function tryShrink(file: File): Promise<File | null> {
  try {
    if (typeof createImageBitmap !== "function" || typeof document === "undefined") return null;
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, UPLOAD_SHRINK_SIDE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) {
      bitmap.close();
      return null;
    }
    // A see-through PNG gets a white background rather than black.
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
    if (!blob) return null;
    const name = file.name.replace(/\.[^.]*$/, "") || "photo";
    return new File([blob], `${name}.jpg`, { type: "image/jpeg" });
  } catch {
    return null;
  }
}
