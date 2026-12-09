import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_HOMEPAGE_CAMPING_TILE,
  campingTileLines,
  normalizeCampingTileBody,
} from "@/lib/homepageCampingTile";

describe("homepage camping tile lines", () => {
  it("turns CRLF and lone CR into separate lines", () => {
    assert.deepEqual(campingTileLines("A\r\nB\rC\nD"), ["A", "B", "C", "D"]);
    assert.equal(normalizeCampingTileBody("A\r\nB\r\n"), "A\nB");
  });

  it("drops blank and whitespace-only lines", () => {
    assert.deepEqual(campingTileLines("\n\nA\n   \n\t\nB\n\n"), ["A", "B"]);
  });

  it("trims whitespace around each line", () => {
    assert.equal(normalizeCampingTileBody("  Camp Pouch — Mar 19–21  \n\tCamp Alpine  "), "Camp Pouch — Mar 19–21\nCamp Alpine");
  });

  it("gives nothing for empty or missing input", () => {
    for (const raw of ["", "   ", "\r\n\r\n", null, undefined]) {
      assert.deepEqual(campingTileLines(raw), []);
      assert.equal(normalizeCampingTileBody(raw), "");
    }
  });

  it("leaves already-clean text unchanged", () => {
    assert.equal(normalizeCampingTileBody(DEFAULT_HOMEPAGE_CAMPING_TILE.body), DEFAULT_HOMEPAGE_CAMPING_TILE.body);
  });
});

describe("DEFAULT_HOMEPAGE_CAMPING_TILE", () => {
  it("matches the text that was hardcoded on the homepage", () => {
    assert.equal(DEFAULT_HOMEPAGE_CAMPING_TILE.badge, "Camping Trips");
    assert.equal(DEFAULT_HOMEPAGE_CAMPING_TILE.title, "2026–2027 Campouts");
    assert.equal(DEFAULT_HOMEPAGE_CAMPING_TILE.visible, true);
    assert.deepEqual(campingTileLines(DEFAULT_HOMEPAGE_CAMPING_TILE.body), [
      "Camp Conron — Oct 9–12",
      "Camp Pouch — Mar 19–21",
      "Camp Alpine — May 7–9",
      "Memorial Day Camping — May 28–31",
    ]);
  });

  it("can't be changed by accident", () => {
    assert.ok(Object.isFrozen(DEFAULT_HOMEPAGE_CAMPING_TILE));
  });
});
