/*
 * The files a phone fetches to install an app or receive alerts must be
 * reachable without signing in, on both the public and the portal address.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { proxy } from "@/proxy";
import { NextRequest } from "next/server";

const layout = readFileSync(join(process.cwd(), "src/app/portal/layout.tsx"), "utf8");
const portalManifest = /manifest: "([^"]+)"/.exec(layout)?.[1] ?? "";

describe("app files need no sign-in", () => {
  it("the portal's manifest exists and is valid JSON", () => {
    const path = join(process.cwd(), "public", portalManifest);
    assert.ok(portalManifest && existsSync(path));
    assert.equal(JSON.parse(readFileSync(path, "utf8")).start_url, "/portal");
  });

  for (const host of ["pack376nyc.org", "portal.pack376nyc.org"]) {
    for (const file of [portalManifest, "/manifest.webmanifest", "/sw.js", "/icon-192.png", "/icon-maskable-512.png", "/badge-96.png", "/api/alerts/resubscribe"]) {
      it(`${host}${file}`, async () => {
        const response = await proxy(new NextRequest(`https://${host}${file}`, { headers: { host } }));
        assert.equal(response.headers.get("location"), null);
        assert.equal(response.headers.get("x-middleware-rewrite"), null);
      });
    }
  }

  for (const [url, host] of [
    ["https://portal.pack376nyc.org/alerts", "portal.pack376nyc.org"],
    ["https://portal.pack376nyc.org/portal/alerts", "portal.pack376nyc.org"],
    ["https://pack376nyc.org/portal/alerts", "pack376nyc.org"],
  ]) {
    it(`${url}, where a tapped alert lands`, async () => {
      const response = await proxy(new NextRequest(url, { headers: { host } }));
      assert.equal(response.headers.get("location"), null);
    });
  }

  it("but nothing under or beside it", async () => {
    for (const path of ["/portal/alerts/x", "/portal/alertsx", "/portal/admin/alerts"]) {
      const response = await proxy(new NextRequest(`https://pack376nyc.org${path}`, { headers: { host: "pack376nyc.org" } }));
      assert.match(response.headers.get("location") ?? "", /\/portal\/login$/, path);
    }
  });

  it("a portal page still does (so the checks above mean something)", async () => {
    const response = await proxy(new NextRequest("https://portal.pack376nyc.org/admin/alerts", { headers: { host: "portal.pack376nyc.org" } }));
    assert.match(response.headers.get("location") ?? "", /\/login$/);
  });
});
