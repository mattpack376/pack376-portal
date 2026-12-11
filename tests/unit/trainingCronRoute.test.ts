/*
 * The weekly Training & Registration email route
 * (src/app/api/cron/training-reminders/route.ts): refused without the exact
 * CRON_SECRET bearer, and refused outright when the secret is missing or short.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

const saved = process.env.CRON_SECRET;
let GET: typeof import("@/app/api/cron/training-reminders/route").GET;

before(async () => {
  delete process.env.CRON_SECRET;
  ({ GET } = await import("@/app/api/cron/training-reminders/route"));
});
after(() => {
  if (saved === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = saved;
});

function call(authorization?: string) {
  const headers = authorization === undefined ? undefined : { authorization };
  return GET(new Request("https://portal.example.test/api/cron/training-reminders", { headers }));
}

describe("training reminders cron route", () => {
  it("refuses everyone while CRON_SECRET is unset", async () => {
    delete process.env.CRON_SECRET;
    for (const header of [undefined, "", "Bearer ", "Bearer undefined"]) {
      const response = await call(header);
      assert.equal(response.status, 401);
      assert.equal(response.headers.get("cache-control"), "no-store");
    }
  });

  it("refuses a short CRON_SECRET even when the header matches", async () => {
    process.env.CRON_SECRET = "short-secret";
    assert.equal((await call("Bearer short-secret")).status, 401);
  });

  it("refuses a wrong bearer", async () => {
    process.env.CRON_SECRET = "test-only-cron-secret-0123456789abcdef";
    assert.equal((await call("Bearer test-only-cron-secret-0123456789abcdeX")).status, 401);
    assert.equal((await call("test-only-cron-secret-0123456789abcdef")).status, 401);
  });
});
