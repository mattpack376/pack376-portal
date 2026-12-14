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
 * at all. Used by the event-photo uploader, the album cover photo and the
 * event/trip flyer fields.
 */
export async function shrinkImageForUpload(file: File): Promise<File | null> {
  const shrunk = await tryShrink(file);
  if (shrunk) return shrunk;
  return file.size <= MAX_UNSHRUNK_BYTES ? file : null;
}

/** A decoded picture to draw, and how to let go of it. */
type Decoded = { source: CanvasImageSource; width: number; height: number; close: () => void };

async function fromBitmap(file: File, options?: ImageBitmapOptions): Promise<Decoded | null> {
  try {
    const bitmap = options ? await createImageBitmap(file, options) : await createImageBitmap(file);
    return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
  } catch {
    return null;
  }
}

/** Older Safari (15–16) without createImageBitmap for some files: an <img> decodes it instead. */
async function fromImageElement(file: File): Promise<Decoded | null> {
  if (typeof Image === "undefined" || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return null;
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    if (!img.naturalWidth || !img.naturalHeight) {
      URL.revokeObjectURL(url);
      return null;
    }
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => URL.revokeObjectURL(url) };
  } catch {
    URL.revokeObjectURL(url);
    return null;
  }
}

/**
 * Opens the file: upright from its EXIF orientation where the browser takes
 * that option, otherwise without it (Safari before 17 throws on it), and as a
 * last resort through an <img>, which modern browsers turn upright anyway.
 */
async function decode(file: File): Promise<Decoded | null> {
  if (typeof createImageBitmap === "function") {
    const upright = await fromBitmap(file, { imageOrientation: "from-image" });
    if (upright) return upright;
    const plain = await fromBitmap(file);
    if (plain) return plain;
  }
  return fromImageElement(file);
}

async function tryShrink(file: File): Promise<File | null> {
  if (typeof document === "undefined") return null;
  let decoded: Decoded | null = null;
  let canvas: HTMLCanvasElement | null = null;
  try {
    decoded = await decode(file);
    if (!decoded) return null;
    const scale = Math.min(1, UPLOAD_SHRINK_SIDE / Math.max(decoded.width, decoded.height));
    const width = Math.max(1, Math.round(decoded.width * scale));
    const height = Math.max(1, Math.round(decoded.height * scale));
    canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return null;
    // A see-through PNG gets a white background rather than black.
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
    context.drawImage(decoded.source, 0, 0, width, height);
    decoded.close();
    decoded = null;
    const target = canvas;
    const blob = await new Promise<Blob | null>((resolve) => target.toBlob(resolve, "image/jpeg", 0.9));
    if (!blob) return null;
    const name = file.name.replace(/\.[^.]*$/, "") || "photo";
    return new File([blob], `${name}.jpg`, { type: "image/jpeg" });
  } catch {
    return null;
  } finally {
    decoded?.close();
    // iOS Safari keeps a canvas's memory until it's sized to nothing, and a
    // few big canvases in a row (a multi-photo upload) exhaust it: later
    // photos then fail to draw.
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
}
