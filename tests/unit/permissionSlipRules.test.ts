/*
 * Trip permission slip rules (src/lib/permissionSlipRules.ts): what counts as
 * a signature, phone and text clean-up, and the starting wording.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MAX_SIGNATURE_DATA_URL_LENGTH,
  defaultPermissionSlipText,
  isSignatureDataUrl,
  isSlipRelationship,
  isUsablePhone,
  multiLineField,
  oneLineField,
  slipState,
} from "@/lib/permissionSlipRules";

// A real 1×1 transparent PNG, padded out past the minimum length the check wants.
const PNG_1X1 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const png = (base64: string) => `data:image/png;base64,${base64}`;

describe("isSignatureDataUrl", () => {
  it("accepts a PNG from the signing pad", () => {
    assert.equal(isSignatureDataUrl(png(PNG_1X1)), true);
  });

  it("refuses other image types, SVG and non-PNG bytes behind a PNG label", () => {
    assert.equal(isSignatureDataUrl(`data:image/jpeg;base64,${PNG_1X1}`), false);
    assert.equal(isSignatureDataUrl(`data:image/svg+xml;base64,${btoa("<svg onload=alert(1)>".repeat(10))}`), false);
    assert.equal(isSignatureDataUrl(png(btoa("GIF89a".repeat(30)))), false);
    assert.equal(isSignatureDataUrl(png("not base64 at all!".repeat(10))), false);
    assert.equal(isSignatureDataUrl(""), false);
  });

  it("refuses one past the size cap", () => {
    const big = png(PNG_1X1 + "A".repeat(MAX_SIGNATURE_DATA_URL_LENGTH));
    assert.equal(isSignatureDataUrl(big), false);
  });
});

describe("slip fields", () => {
  it("knows the three relationships", () => {
    assert.ok(["FATHER", "MOTHER", "GUARDIAN"].every(isSlipRelationship));
    assert.equal(isSlipRelationship("PARENT"), false);
  });

  it("wants a 10-digit phone", () => {
    assert.equal(isUsablePhone("(718)555-0123"), true);
    assert.equal(isUsablePhone("555-0123"), false);
  });

  it("tidies typed text, keeping line breaks only where they belong", () => {
    assert.equal(oneLineField("  Jane\u0000 \n Smith "), "Jane Smith");
    assert.equal(multiLineField("Peanuts\r\nEpiPen\u0000 in bag"), "Peanuts\nEpiPen  in bag");
  });

  it("fills the event into the starting text", () => {
    const text = defaultPermissionSlipText("Camp Alpine", "May 7, 2027");
    assert.match(text, /attend Camp Alpine with Cub Scout Pack 376 on May 7, 2027/);
  });

  it("treats a missing slip as unsigned", () => {
    assert.equal(slipState(null), "unsigned");
    assert.equal(slipState({ signedAt: null }), "unsigned");
    assert.equal(slipState({ signedAt: new Date() }), "signed");
  });
});
