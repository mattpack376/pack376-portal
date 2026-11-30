import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { OWN_ACCOUNT_USERNAMES, isOwnAccountUsername, parseOwnAccountsView } from "@/lib/ownAccounts";

describe("isOwnAccountUsername", () => {
  it("lists the three accounts, in lower case and without an email address", () => {
    assert.deepEqual(OWN_ACCOUNT_USERNAMES, ["mattrosen", "denmatt", "mattbouncer"]);
    for (const name of OWN_ACCOUNT_USERNAMES) assert.match(name, /^[a-z0-9]+$/);
  });

  for (const username of [
    "mattrosen",
    "denmatt",
    "mattbouncer",
    "MattRosen",
    "DENMATT",
    "mattbouncer@example.com",
    "MattBouncer@Example.com",
  ]) {
    it(`matches ${username}`, () => assert.equal(isOwnAccountUsername(username), true));
  }

  for (const username of [
    "mattrosen2",
    "denmatthew",
    "xmattrosen",
    "matt",
    "mattbouncer.other@example.com",
    "xmattbouncer@example.com",
    "someone@mattbouncer",
    "Matt Rosen",
    "(unknown username)",
    "(deleted account)",
    "",
  ]) {
    it(`doesn't match “${username}”`, () => assert.equal(isOwnAccountUsername(username), false));
  }
});

describe("parseOwnAccountsView", () => {
  it("takes show and only", () => {
    assert.equal(parseOwnAccountsView("show"), "show");
    assert.equal(parseOwnAccountsView("only"), "only");
  });

  for (const value of [undefined, "", "hide", "SHOW", "only ", "all", "constructor", ["show", "only"], ["show"]]) {
    it(`falls back to hidden for ${JSON.stringify(value)}`, () => assert.equal(parseOwnAccountsView(value), "hide"));
  }
});
