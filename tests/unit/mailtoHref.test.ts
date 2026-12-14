/*
 * Email Everyone / Email All buttons: the mailto: link must put the
 * recipients in the address part, so Apple Mail and phone mail apps fill To:.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mailtoHref } from "@/lib/mailtoHref";

describe("mailtoHref", () => {
  it("puts recipients in the path with plain commas, cc in the query", () => {
    assert.equal(
      mailtoHref(["a@example.com", "b@example.com"], ["c@example.com", "d@example.com"]),
      "mailto:a@example.com,b@example.com?cc=c@example.com,d@example.com",
    );
  });

  it("never uses ?to= or encoded commas", () => {
    const href = mailtoHref(["a@example.com", "b@example.com"], ["c@example.com"]);
    assert.ok(!href.includes("?to="));
    assert.ok(!href.includes("%2C"));
  });

  it("encodes characters that would break the link", () => {
    assert.equal(mailtoHref(["o'brien+pack@example.com"]), "mailto:o'brien%2Bpack@example.com");
    assert.equal(mailtoHref(["a&b@example.com"], ["x?y@example.com"]), "mailto:a%26b@example.com?cc=x%3Fy@example.com");
  });

  it("leaves off the query when there's no cc", () => {
    assert.equal(mailtoHref(["a@example.com"]), "mailto:a@example.com");
  });
});
