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
  const drawing = useRef(false);
  const last = useRef<{ x: number; y: number } | null>(null);
  const [hasInk, setHasInk] = useState(false);

  // Size the drawing surface to the box once it's on screen. Resizing later
  // (rotating a phone) clears it, as any canvas resize does, so the pad is
  // emptied with it rather than keeping a stretched copy.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const fit = () => {
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const { width, height } = canvas.getBoundingClientRect();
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
      setHasInk(false);
    };
    fit();
    const observer = new ResizeObserver(() => {
      const { width } = canvas.getBoundingClientRect();
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      if (Math.round(width * ratio) !== canvas.width) fit();
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  function point(e: React.PointerEvent<HTMLCanvasElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function start(e: React.PointerEvent<HTMLCanvasElement>) {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drawing.current = true;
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
    if (!drawing.current || !last.current) return;
    e.preventDefault();
    const ctx = e.currentTarget.getContext("2d");
    if (!ctx) return;
    const next = point(e);
    ctx.beginPath();
    ctx.moveTo(last.current.x, last.current.y);
    ctx.lineTo(next.x, next.y);
    ctx.stroke();
    last.current = next;
  }

  function end(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawing.current) return;
    drawing.current = false;
    last.current = null;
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
        onPointerUp={end}
        onPointerCancel={end}
        onPointerLeave={end}
      />
      <input ref={inputRef} type="hidden" name={name} defaultValue="" />
      <div className="signature-pad-row">
        <span className="form-note" style={{ margin: 0 }}>
          {hasInk ? "Signed above." : "Sign above with your finger (or mouse)."}
        </span>
        <button type="button" className="btn btn-quiet btn-small" onClick={clear} disabled={!hasInk}>
          Clear
        </button>
      </div>
    </div>
  );
}
