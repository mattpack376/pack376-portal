/*
 * shrinkImageForUpload: falls back when Safari 15–16 refuses the
 * imageOrientation option, frees each canvas (iOS Safari's canvas memory),
 * and sends a small original as-is when the browser can't open it.
 * Browser APIs are stood in for on globalThis; each test puts them back.
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { MAX_UNSHRUNK_BYTES, shrinkImageForUpload } from "@/lib/shrinkImageForUpload";

type FakeCanvas = { width: number; height: number; drawn: unknown[]; getContext: () => unknown; toBlob: (cb: (b: Blob | null) => void) => void };

const g = globalThis as Record<string, unknown>;
const saved: Record<string, unknown> = {};
let canvases: FakeCanvas[] = [];
let closed = 0;

function fakeBitmap(width: number, height: number) {
  return { width, height, close: () => (closed += 1) };
}

beforeEach(() => {
  for (const key of ["document", "createImageBitmap", "Image"]) saved[key] = g[key];
  canvases = [];
  closed = 0;
  g.document = {
    createElement: () => {
      const canvas: FakeCanvas = {
        width: 0,
        height: 0,
        drawn: [],
        getContext: () => ({
          fillStyle: "",
          fillRect: () => {},
          drawImage: (source: unknown, _x: number, _y: number, w: number, h: number) => canvas.drawn.push({ source, w, h }),
        }),
        toBlob: (cb) => cb(new Blob(["jpeg"], { type: "image/jpeg" })),
      };
      canvases.push(canvas);
      return canvas;
    },
  };
});

afterEach(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete g[key];
    else g[key] = value;
  }
});

describe("shrinkImageForUpload", () => {
  it("shrinks to a JPEG and frees the canvas afterwards", async () => {
    g.createImageBitmap = async () => fakeBitmap(4800, 3600);
    const out = await shrinkImageForUpload(new File([new Uint8Array(10)], "camp.heic", { type: "image/heic" }));
    assert.ok(out);
    assert.equal(out.name, "camp.jpg");
    assert.equal(out.type, "image/jpeg");
    assert.equal(canvases.length, 1);
    assert.deepEqual((canvases[0].drawn[0] as { w: number; h: number }).w, 2400);
    assert.equal(canvases[0].width, 0, "canvas width reset");
    assert.equal(canvases[0].height, 0, "canvas height reset");
    assert.equal(closed, 1, "bitmap closed once");
  });

  it("retries without imageOrientation when the browser refuses it (Safari 15–16)", async () => {
    const calls: unknown[] = [];
    g.createImageBitmap = async (_file: File, options?: unknown) => {
      calls.push(options);
      if (options) throw new TypeError("options not supported");
      return fakeBitmap(1000, 800);
    };
    const out = await shrinkImageForUpload(new File([new Uint8Array(10)], "flyer.png", { type: "image/png" }));
    assert.ok(out);
    assert.equal(out.type, "image/jpeg");
    assert.equal(calls.length, 2);
    assert.equal(calls[1], undefined);
  });

  it("frees the canvas even when the drawing fails", async () => {
    g.createImageBitmap = async () => fakeBitmap(1000, 800);
    (g.document as { createElement: () => FakeCanvas }).createElement = () => {
      const canvas: FakeCanvas = { width: 0, height: 0, drawn: [], getContext: () => null, toBlob: () => {} };
      canvases.push(canvas);
      return canvas;
    };
    const small = new File([new Uint8Array(10)], "x.png", { type: "image/png" });
    const out = await shrinkImageForUpload(small);
    assert.equal(out, small, "small original sent as-is");
    assert.equal(canvases[0].width, 0);
    assert.equal(closed, 1, "bitmap still closed");
  });

  it("sends a small file it can't open as-is, and refuses a big one", async () => {
    g.createImageBitmap = async () => {
      throw new Error("can't decode");
    };
    delete g.Image;
    const small = new File([new Uint8Array(10)], "a.heic");
    assert.equal(await shrinkImageForUpload(small), small);
    const big = new File([new Uint8Array(MAX_UNSHRUNK_BYTES + 1)], "b.heic");
    assert.equal(await shrinkImageForUpload(big), null);
    assert.equal(canvases.length, 0);
  });
});
