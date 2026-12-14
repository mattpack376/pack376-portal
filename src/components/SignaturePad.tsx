"use client";

import { useEffect, useRef, useState } from "react";

/**
 * A box to sign in with a finger, stylus or mouse. The drawing goes into a
 * hidden input as a PNG data URL (blank until something is drawn), so it
 * submits with the surrounding form like any other field.
 *
 * touch-action: none keeps a finger drawing in the box from scrolling the
 * page. The canvas is sized to its box in CSS pixels times the screen's
 * density, capped at 2×, which keeps the PNG small (see
 * MAX_SIGNATURE_DATA_URL_LENGTH) while staying crisp on a phone.
 */
export default function SignaturePad({
  name,
  invalid = false,
  describedBy,
}: {
  name: string;
  invalid?: boolean;
  describedBy?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  // The one pointer drawing right now. A second finger, or a palm resting on
  // an iPad while a stylus signs, is ignored instead of drawing a jagged line
  // between the two.
  const activePointer = useRef<number | null>(null);
  const moved = useRef(false);
  const last = useRef<{ x: number; y: number } | null>(null);
  const inkRef = useRef(false);
  const [hasInk, setHasInkState] = useState(false);
  const [wasCleared, setWasCleared] = useState(false);

  function setHasInk(value: boolean) {
    inkRef.current = value;
    setHasInkState(value);
  }

  // Size the drawing surface to the box once it's on screen. A real resize
  // later (rotating a phone, a foldable opening) clears it, as any canvas
  // resize does, so the pad is emptied with it rather than keeping a
  // stretched copy — and says so. Tiny width changes (a scrollbar showing,
  // the browser's toolbar settling: 2px or less) are ignored, so they can't
  // wipe a signature, and nothing is resized in the middle of a stroke.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let fittedWidth = 0;
    const fit = () => {
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const { width, height } = canvas.getBoundingClientRect();
      fittedWidth = width;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.scale(ratio, ratio);
      ctx.lineWidth = 2.5;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.strokeStyle = "#111";
      if (inputRef.current) inputRef.current.value = "";
      if (inkRef.current) setWasCleared(true);
      setHasInk(false);
    };
    fit();
    const observer = new ResizeObserver(() => {
      const { width } = canvas.getBoundingClientRect();
      if (Math.abs(width - fittedWidth) <= 2) return;
      if (activePointer.current !== null) return; // mid-stroke: refit on the next change
      fit();
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  function point(e: React.PointerEvent<HTMLCanvasElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function start(e: React.PointerEvent<HTMLCanvasElement>) {
    if (activePointer.current !== null || !e.isPrimary) return;
    if (e.pointerType === "mouse" && e.button !== 0) return; // right/middle click
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Some browsers refuse capture for a pointer that's already gone; drawing still works.
    }
    activePointer.current = e.pointerId;
    moved.current = false;
    setWasCleared(false);
    last.current = point(e);
    // A tap leaves a dot.
    const ctx = e.currentTarget.getContext("2d");
    if (ctx && last.current) {
      ctx.beginPath();
      ctx.arc(last.current.x, last.current.y, 1.2, 0, Math.PI * 2);
      ctx.fillStyle = "#111";
      ctx.fill();
    }
  }

  function move(e: React.PointerEvent<HTMLCanvasElement>) {
    if (e.pointerId !== activePointer.current || !last.current) return;
    e.preventDefault();
    const ctx = e.currentTarget.getContext("2d");
    if (!ctx) return;
    const next = point(e);
    ctx.beginPath();
    ctx.moveTo(last.current.x, last.current.y);
    ctx.lineTo(next.x, next.y);
    ctx.stroke();
    last.current = next;
    moved.current = true;
  }

  function finish(e: React.PointerEvent<HTMLCanvasElement>, cancelled: boolean) {
    if (e.pointerId !== activePointer.current) return;
    activePointer.current = null;
    last.current = null;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Already released.
    }
    // The browser took the touch over (a scroll, a system gesture) before
    // anything was really drawn: take the stray dot back off a blank pad
    // rather than counting it as a signature.
    if (cancelled && !moved.current && !inkRef.current) {
      clear();
      return;
    }
    if (inputRef.current) inputRef.current.value = e.currentTarget.toDataURL("image/png");
    setHasInk(true);
  }
  function clear() {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.restore();
    if (inputRef.current) inputRef.current.value = "";
    setHasInk(false);
  }

  return (
    <div className="signature-pad">
      <canvas
        ref={canvasRef}
        id={`${name}-pad`}
        className={`signature-pad-canvas${invalid ? " invalid" : ""}`}
        role="img"
        aria-label="Signature box: sign here with your finger or mouse"
        aria-describedby={describedBy}
        tabIndex={0}
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={(e) => finish(e, false)}
        onPointerCancel={(e) => finish(e, true)}
        onPointerLeave={(e) => finish(e, false)}
        onContextMenu={(e) => e.preventDefault()}
      />
      <input ref={inputRef} type="hidden" name={name} defaultValue="" />
      <div className="signature-pad-row">
        <span className="form-note" style={{ margin: 0 }}>
          {hasInk
            ? "Signed above."
            : wasCleared
              ? "The screen changed size, so the box was cleared. Please sign again."
              : "Sign above with your finger (or mouse)."}
        </span>
        <button type="button" className="btn btn-quiet btn-small" onClick={clear} disabled={!hasInk}>
          Clear
        </button>
      </div>
    </div>
  );
}
