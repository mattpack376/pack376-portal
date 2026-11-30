/*
 * The Audit Log's own-accounts view (getAuditLogPage's `mine`): what the
 * master admin's own logins did is hidden by default, shown with "show" and
 * singled out with "only" — except failed and blocked sign-ins on them, which
 * are always listed. Entries from before and after a login is deleted count
 * the same, since the match is on the username stored with each entry.
 */
import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { withTestDatabase } from "../support/db";
import { runAs, type SessionUser } from "../support/context";
import type { AuditFilters } from "@/lib/auditLogData";

const db = withTestDatabase("audit_own_accounts");
let data: typeof import("@/lib/auditLogData");
let page: typeof import("@/app/portal/(authed)/admin/audit/page");

type Who = { id: string | null; username: string; displayName: string; role: SessionUser["role"] | null };
let master: Who;
let denTest: Who;
let parentTest: Who;
let other: Who;
let denId: string;

/** One entry; the summary names it in the assertions below. */
async function entry(who: Who, action: string, summary: string, extra: { ipAddress?: string; denId?: string } = {}) {
  await db.prisma.auditLog.create({
    data: {
      actorUserId: who.id,
      actorUsername: who.username,
      actorDisplayName: who.displayName,
      actorRole: who.role,
      action,
      category: action.split(".")[0],
      summary,
      ...extra,
    },
  });
}

before(async () => {
  await db.ready;
  data = await import("@/lib/auditLogData");
  page = await import("@/app/portal/(authed)/admin/audit/page");

  const make = async (username: string, role: SessionUser["role"], displayName: string): Promise<Who> => {
    const user = await db.prisma.user.create({ data: { username, passwordHash: "x", role, displayName } });
    return { id: user.id, username, displayName, role };
  };
  // Everyone is called the same: only the username may decide.
  master = await make("mattrosen", "ADMIN", "Same Name");
  denTest = await make("denmatt", "DEN", "Same Name");
  parentTest = await make("mattbouncer@example.com", "PARENT", "Same Name");
  other = await make("mattrosen2", "ADMIN", "Same Name");
  const deleted: Who = { ...denTest, id: null, username: "DenMatt" };
  const unknown: Who = { id: null, username: "(unknown username)", displayName: "Unknown", role: null };

  const den = await db.prisma.den.findFirst();
  denId = den?.id ?? (await db.prisma.den.create({ data: { rank: "WOLF", scoutingYear: "2198-2199" } })).id;

  // Main
  await entry(master, "banner.update", "main mattrosen", { ipAddress: "192.0.2.1" });
  await entry(deleted, "advancement.mark", "main deleted denmatt", { denId });
  await entry(other, "banner.update", "main other", { ipAddress: "192.0.2.1" });
  // Sign-ins
  await entry(master, "auth.signIn", "signin mattrosen");
  await entry(denTest, "auth.signIn", "signin denmatt");
  await entry(parentTest, "auth.signIn", "signin mattbouncer");
  await entry(other, "auth.signIn", "signin other");
  // Failed Sign-ins
  await entry(master, "auth.failed", "failed mattrosen");
  await entry(denTest, "auth.blocked", "blocked denmatt");
  await entry(other, "auth.failed", "failed other");
  await entry(unknown, "auth.failed", "failed unknown");
  // Security: another admin's change to one of the accounts
  await entry(other, "user.resetPassword", "security other reset denmatt");
  await entry(master, "user.create", "security mattrosen");
  // Attendance: nothing but own entries
  await entry(denTest, "attendance.mark", "attendance denmatt", { denId });
});

const load = (filters: Partial<AuditFilters> & Pick<AuditFilters, "tab">) =>
  data.getAuditLogPage({ page: 1, pageSize: 100, ...filters });
const summaries = (result: Awaited<ReturnType<typeof load>>) => result.entries.map((e) => e.summary).sort();

const MAIN_OWN = ["main deleted denmatt", "main mattrosen"];
const SIGNIN_OWN = ["signin denmatt", "signin mattbouncer", "signin mattrosen"];
const FAILED_OWN = ["blocked denmatt", "failed mattrosen"];
const FAILED_ALL = ["blocked denmatt", "failed mattrosen", "failed other", "failed unknown"];
const OTHERS = ["failed other", "failed unknown", "main other", "security other reset denmatt", "signin other"];
const HIDDEN_ALL = [...MAIN_OWN, ...SIGNIN_OWN, "security mattrosen", "attendance denmatt"];

describe("own accounts on each tab", () => {
  const cases: { tab: AuditFilters["tab"]; hide: string[]; show: string[]; only: string[]; hidden: number }[] = [
    { tab: "main", hide: ["main other"], show: [...MAIN_OWN, "main other"], only: MAIN_OWN, hidden: 2 },
    { tab: "signins", hide: ["signin other"], show: [...SIGNIN_OWN, "signin other"], only: SIGNIN_OWN, hidden: 3 },
    { tab: "failedSignins", hide: FAILED_ALL, show: FAILED_ALL, only: FAILED_OWN, hidden: 0 },
    {
      tab: "security",
      hide: ["security other reset denmatt"],
      show: ["security mattrosen", "security other reset denmatt"],
      only: ["security mattrosen"],
      hidden: 1,
    },
    { tab: "attendance", hide: [], show: ["attendance denmatt"], only: ["attendance denmatt"], hidden: 1 },
    {
      tab: "all",
      hide: [...OTHERS, ...FAILED_OWN],
      show: [...OTHERS, ...FAILED_OWN, ...HIDDEN_ALL],
      only: [...FAILED_OWN, ...HIDDEN_ALL],
      hidden: 7,
    },
  ];

  for (const { tab, hide, show, only, hidden } of cases) {
    it(`${tab}: default, show and only`, async () => {
      // No `mine` at all is what existing callers pass.
      const byDefault = await load({ tab });
      assert.deepEqual(summaries(byDefault), [...hide].sort());
      assert.equal(byDefault.total, hide.length);
      assert.equal(byDefault.hiddenCount, hidden);
      assert.deepEqual(summaries(await load({ tab, mine: "hide" })), [...hide].sort());

      const shown = await load({ tab, mine: "show" });
      assert.deepEqual(summaries(shown), [...show].sort());
      assert.equal(shown.total, show.length);
      assert.equal(shown.hiddenCount, 0);

      const onlyMine = await load({ tab, mine: "only" });
      assert.deepEqual(summaries(onlyMine), [...only].sort());
      assert.equal(onlyMine.total, only.length);
      assert.equal(onlyMine.hiddenCount, 0);
    });
  }
});

describe("own accounts with filters", () => {
  it("counts what is hidden under the current filters only", async () => {
    const byIp = await load({ tab: "all", ipAddress: "192.0.2.1" });
    assert.deepEqual(summaries(byIp), ["main other"]);
    assert.equal(byIp.hiddenCount, 1);

    const byRole = await load({ tab: "all", role: "PARENT" });
    assert.equal(byRole.total, 0);
    assert.equal(byRole.hiddenCount, 1);

    const byCategory = await load({ tab: "all", category: "auth" });
    assert.equal(byCategory.hiddenCount, 3, "failed and blocked sign-ins are listed, so not counted as hidden");

    const byDen = await load({ tab: "all", denId });
    assert.equal(byDen.total, 0);
    assert.equal(byDen.hiddenCount, 2);

    const noAccount = await load({ tab: "all", role: data.NO_ACCOUNT_ROLE });
    assert.deepEqual(summaries(noAccount), ["failed unknown"]);
    assert.equal(noAccount.hiddenCount, 0);
  });

  it("the Who filter shows an own account's entries in the default view", async () => {
    const picked = await load({ tab: "all", actorUserId: master.id! });
    assert.deepEqual(summaries(picked), ["failed mattrosen", "main mattrosen", "security mattrosen", "signin mattrosen"]);
    assert.equal(picked.hiddenCount, 0);

    const onMain = await load({ tab: "main", actorUserId: master.id! });
    assert.deepEqual(summaries(onMain), ["main mattrosen"], "still only Main's entries");

    const someoneElse = await load({ tab: "main", actorUserId: other.id! });
    assert.deepEqual(summaries(someoneElse), ["main other"]);
    assert.equal(someoneElse.hiddenCount, 0);
    assert.equal(
      someoneElse.roles.reduce((sum, r) => sum + r.count, 0),
      1,
      "picking someone else doesn't bring the hidden entries back into the dropdowns",
    );
  });

  it("page count follows what is shown", async () => {
    assert.equal((await load({ tab: "all", pageSize: 10 })).pageCount, 1);
    assert.equal((await load({ tab: "all", pageSize: 10, mine: "show" })).pageCount, 2);
  });
});

describe("dropdowns", () => {
  it("Role, What and Den match what is shown; Who always covers the whole tab", async () => {
    const hide = await load({ tab: "all" });
    const show = await load({ tab: "all", mine: "show" });
    const only = await load({ tab: "all", mine: "only" });
    const count = (result: Awaited<ReturnType<typeof load>>) => ({
      roles: Object.fromEntries(result.roles.map((r) => [r.value, r.count])),
      categories: Object.fromEntries(result.categories.map((c) => [c.value, c.count])),
      dens: result.dens.map((d) => d.id),
    });
    assert.deepEqual(count(hide), {
      roles: { ADMIN: 5, DEN: 1, none: 1 },
      categories: { auth: 5, banner: 1, user: 1 },
      dens: [],
    });
    assert.deepEqual(count(show), {
      roles: { ADMIN: 8, DEN: 4, PARENT: 1, none: 1 },
      categories: { advancement: 1, attendance: 1, auth: 8, banner: 2, user: 2 },
      dens: [denId],
    });
    assert.deepEqual(count(only), {
      roles: { ADMIN: 4, DEN: 4, PARENT: 1 },
      categories: { advancement: 1, attendance: 1, auth: 5, banner: 1, user: 1 },
      dens: [denId],
    });

    const who = (result: Awaited<ReturnType<typeof load>>) =>
      Object.fromEntries(result.actors.map((a) => [a.username, a.count]));
    const everyone = { mattrosen: 4, denmatt: 3, "mattbouncer@example.com": 1, mattrosen2: 4 };
    assert.deepEqual(who(hide), everyone);
    assert.deepEqual(who(show), everyone);
    assert.deepEqual(who(only), everyone);
  });
});

describe("a filter hiding empties out", () => {
  it("stays listed in its dropdown, so the form shows what is applied", async () => {
    const byRole = await load({ tab: "all", role: "PARENT" });
    assert.equal(byRole.roles.find((r) => r.value === "PARENT")?.count, 0);
    const byCategory = await load({ tab: "all", category: "advancement" });
    assert.equal(byCategory.categories.find((c) => c.value === "advancement")?.count, 0);
    const byDen = await load({ tab: "all", denId });
    assert.deepEqual(byDen.dens.map((d) => d.id), [denId]);
  });
});

describe("the page", () => {
  /** Every href and hidden field on the rendered page, plus its text. */
  async function render(params: Record<string, string | undefined>) {
    const { renderToStaticMarkup } = await import("react-dom/server");
    const user: SessionUser = { id: master.id!, role: "ADMIN", sessionVersion: 0, displayName: master.displayName };
    const html = await runAs(user, async () =>
      renderToStaticMarkup(await page.default({ searchParams: Promise.resolve(params) })),
    );
    const hrefs = [...html.matchAll(/<a[^>]*href="([^"]*)"[^>]*>([^<]*)<\/a>/g)].map(([, href, text]) => ({
      text,
      query: new URLSearchParams(href.replaceAll("&amp;", "&").split("?")[1] ?? ""),
      path: href.split("?")[0],
    }));
    return { html, text: html.replace(/<[^>]+>/g, "").replaceAll("&#x27;", "'"), hrefs };
  }

  it("says how many are hidden, and links to them on page 1", async () => {
    const { text, hrefs } = await render({ view: "signins" });
    assert.match(text, /3 entries from your accounts are hidden\. Show them/);
    const link = hrefs.find((h) => h.text === "Show them")!;
    assert.equal(link.query.get("mine"), "show");
    assert.equal(link.query.get("view"), "signins");

    assert.match((await render({ view: "security" })).text, /1 entry from your accounts is hidden\./);
    for (const params of [
      { view: "failedSignins" },
      { view: "signins", mine: "show" },
      { view: "signins", mine: "only" },
      { view: "signins", actor: master.id! },
    ]) {
      assert.doesNotMatch((await render(params)).text, /are hidden\.|is hidden\./, JSON.stringify(params));
    }
  });

  it("says so when hiding is why the table is empty", async () => {
    const attendance = await render({ view: "attendance" });
    assert.match(attendance.text, /Every entry on this tab is from your accounts, which are hidden\./);
    const filtered = await render({ view: "all", role: "PARENT" });
    assert.match(filtered.text, /Every entry that matches these filters is from your accounts, which are hidden\./);
    for (const { text } of [attendance, filtered]) assert.doesNotMatch(text, /Nothing recorded yet|No entries match/);
    assert.match((await render({ view: "dues" })).text, /Nothing recorded yet/);
    assert.match((await render({ view: "dues", mine: "only" })).text, /No entries from your accounts on this tab\./);
  });

  it("carries the choice on every link and through Apply, and treats anything else as hidden", async () => {
    for (const mine of ["show", "only"] as const) {
      const { html, hrefs } = await render({ view: "all", mine, ip: "192.0.2.1", per: "25", page: "1" });
      assert.ok(html.includes(`<input type="hidden" name="mine" value="${mine}"/>`));
      const log = hrefs.filter((h) => h.path === "/portal/admin/audit" && h.query.size > 0);
      assert.ok(log.some((h) => h.text === "Clear") && log.some((h) => h.text === "192.0.2.1"));
      const choices: Record<string, string | null> = {
        "Hide my accounts": null,
        "Show everyone": "show",
        "Only my accounts": "only",
      };
      for (const h of log) {
        assert.equal(h.query.get("mine"), h.text in choices ? choices[h.text] : mine, h.text);
        if (h.text in choices) {
          assert.equal(h.query.get("page"), null);
          assert.equal(h.query.get("ip"), "192.0.2.1", "the filters stay");
          assert.equal(h.query.get("per"), "25");
        }
      }
      assert.equal(Object.keys(choices).filter((text) => log.some((h) => h.text === text)).length, 3);
    }

    // Page links: 14 entries, 10 to a page.
    const first = await render({ view: "all", mine: "show" });
    const older = first.hrefs.find((h) => h.text === "Older →")!;
    assert.equal(older.query.get("mine"), "show");
    assert.equal(older.query.get("page"), "2");

    for (const params of [{ view: "all" }, { view: "all", mine: "everything" }]) {
      const { html, hrefs } = await render(params);
      assert.ok(!html.includes('name="mine"'));
      assert.deepEqual(
        hrefs.filter((h) => h.query.has("mine")).map((h) => h.text),
        ["Show everyone", "Only my accounts", "Show them"],
      );
    }
  });
});
