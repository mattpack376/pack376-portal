/*
 * The Google Drive client the nightly database backup uses
 * (scripts/backup/drive.mjs), against a fake Drive: it signs in with the
 * refresh token, keeps to its own folder, checks the upload's checksum, and
 * trashes (never deletes) only what retention allows.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { backupDateFromName, DriveClient } from "../../scripts/backup/drive.mjs";

type Call = { method: string; url: string; body?: unknown; headers: Record<string, string> };

function fakeDrive(opts: { files?: { id: string; name: string; backupAt?: string }[]; corruptMd5?: boolean; tokenError?: string } = {}) {
  const calls: Call[] = [];
  const folders: { id: string }[] = [];
  const files = (opts.files ?? []).map((f) => ({ ...f, trashed: false, data: Buffer.from(`data of ${f.name}`) }));
  let pending: { name: string; backupAt: string } | null = null;

  const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });

  const fetchImpl = async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    const method = init.method ?? "GET";
    const headers = Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>));
    calls.push({ method, url, body: init.body, headers });

    if (url === "https://oauth2.googleapis.com/token") {
      if (opts.tokenError) return json({ error: opts.tokenError }, 400);
      const form = new URLSearchParams(String(init.body));
      assert.equal(form.get("grant_type"), "refresh_token");
      assert.equal(form.get("refresh_token"), "refresh-1");
      return json({ access_token: "access-1" });
    }
    assert.equal(headers.Authorization, "Bearer access-1");
    const u = new URL(url);

    if (u.pathname === "/drive/v3/files" && method === "GET") {
      const query = u.searchParams.get("q") ?? "";
      if (query.includes("pack376BackupFolder")) return json({ files: folders });
      assert.ok(query.includes("'folder-1' in parents"), "lists only its own folder");
      return json({
        files: files
          .filter((f) => !f.trashed)
          .map((f) => ({
            id: f.id,
            name: f.name,
            size: String(f.data.length),
            md5Checksum: createHash("md5").update(f.data).digest("hex"),
            appProperties: f.backupAt ? { pack376Backup: "1", backupAt: f.backupAt } : { pack376Backup: "1" },
          })),
      });
    }
    if (u.pathname === "/drive/v3/files" && method === "POST") {
      folders.push({ id: "folder-1" });
      return json({ id: "folder-1" });
    }
    if (u.pathname === "/upload/drive/v3/files" && method === "POST") {
      const meta = JSON.parse(String(init.body));
      assert.deepEqual(meta.parents, ["folder-1"]);
      assert.equal(meta.appProperties.pack376Backup, "1");
      pending = { name: meta.name, backupAt: meta.appProperties.backupAt };
      return json({}, 200, { Location: "https://www.googleapis.com/upload/session-1" });
    }
    if (url === "https://www.googleapis.com/upload/session-1" && method === "PUT") {
      const data = Buffer.from(init.body as Uint8Array);
      const id = `new-${files.length}`;
      files.push({ id, name: pending!.name, backupAt: pending!.backupAt, trashed: false, data });
      const md5 = opts.corruptMd5 ? "0".repeat(32) : createHash("md5").update(data).digest("hex");
      return json({ id, name: pending!.name, size: String(data.length), md5Checksum: md5 });
    }
    const one = /^\/drive\/v3\/files\/([^/]+)$/.exec(u.pathname);
    if (one && method === "PATCH") {
      assert.deepEqual(JSON.parse(String(init.body)), { trashed: true });
      files.find((f) => f.id === decodeURIComponent(one[1]))!.trashed = true;
      return json({ id: one[1] });
    }
    if (one && method === "GET" && u.searchParams.get("alt") === "media") {
      return new Response(files.find((f) => f.id === decodeURIComponent(one[1]))!.data);
    }
    if (one && method === "DELETE") throw new Error("must never permanently delete");
    throw new Error(`unexpected ${method} ${url}`);
  };

  const client = new DriveClient({
    clientId: "client-1",
    clientSecret: "secret-1",
    refreshToken: "refresh-1",
    fetch: fetchImpl as typeof fetch,
  });
  return { client, calls, files, folders };
}

const dir = mkdtempSync(path.join(tmpdir(), "backup-drive-test-"));
after(() => rmSync(dir, { recursive: true, force: true }));

describe("backupDateFromName", () => {
  it("reads the UTC time from a backup file name", () => {
    assert.equal(backupDateFromName("pack376-portal-2026-12-11T0717Z.dump.gpg"), "2026-12-11T07:17:00.000Z");
    assert.equal(backupDateFromName("pack376-portal-2026-12-11T0717Z.dump"), null);
    assert.equal(backupDateFromName("../pack376-portal-2026-12-11T0717Z.dump.gpg"), null);
  });
});

describe("DriveClient", () => {
  it("refuses to start without all three credentials", () => {
    assert.throws(() => new DriveClient({ clientId: "a", clientSecret: "", refreshToken: "c" }), /must all be set/);
  });

  it("creates its folder once, uploads into it and checks the checksum", async () => {
    const { client, folders, files } = fakeDrive();
    const file = path.join(dir, "pack376-portal-2026-12-11T0717Z.dump.gpg");
    writeFileSync(file, "encrypted bytes");
    const result = await client.upload(file);
    assert.equal(result.name, "pack376-portal-2026-12-11T0717Z.dump.gpg");
    assert.equal(result.sha256, createHash("sha256").update("encrypted bytes").digest("hex"));
    assert.equal(folders.length, 1);
    assert.equal(files[0].backupAt, "2026-12-11T07:17:00.000Z");

    await client.upload(file);
    assert.equal(folders.length, 1, "reuses the existing folder");
  });

  it("fails when Drive's checksum doesn't match the file", async () => {
    const { client } = fakeDrive({ corruptMd5: true });
    const file = path.join(dir, "pack376-portal-2026-12-10T0717Z.dump.gpg");
    writeFileSync(file, "encrypted bytes");
    await assert.rejects(client.upload(file), /checksum mismatch/);
  });

  it("refuses files that aren't named like a backup, and empty files", async () => {
    const { client } = fakeDrive();
    const odd = path.join(dir, "notes.txt");
    writeFileSync(odd, "x");
    await assert.rejects(client.upload(odd), /Not a backup file name/);
    const empty = path.join(dir, "pack376-portal-2026-12-09T0717Z.dump.gpg");
    writeFileSync(empty, "");
    await assert.rejects(client.upload(empty), /empty/);
  });

  it("explains a revoked refresh token", async () => {
    const { client } = fakeDrive({ tokenError: "invalid_grant" });
    await assert.rejects(client.listBackups(), /google-drive-auth\.mjs/);
  });

  it("prune trashes only backups past retention, and dry-run trashes nothing", async () => {
    const names = Array.from({ length: 40 }, (_, i) => {
      const d = new Date(Date.UTC(2026, 11, 11 - i, 7, 17));
      return `pack376-portal-${d.toISOString().slice(0, 10)}T0717Z.dump.gpg`;
    });
    const { client, files, calls } = fakeDrive({
      files: names.map((name, i) => ({ id: `f${i}`, name })),
    });

    const now = new Date("2026-12-11T12:00:00Z");
    const dry = await client.prune({ dryRun: true, now });
    assert.equal(dry.total, 40);
    assert.equal(files.filter((f) => f.trashed).length, 0);
    assert.ok(!calls.some((c) => c.method === "PATCH"));

    const real = await client.prune({ now });
    // Nov 2 – Dec 11: the last 30 days kept, plus Nov 2 (November's first backup).
    assert.equal(real.trashed.length, 40 - 31);
    assert.ok(!real.trashed.includes("pack376-portal-2026-11-02T0717Z.dump.gpg"));
    assert.equal(files.filter((f) => !f.trashed).length, 31);
  });

  it("downloads the latest backup and checks it against Drive's checksum", async () => {
    const { client } = fakeDrive({
      files: [
        { id: "a", name: "pack376-portal-2026-12-10T0717Z.dump.gpg" },
        { id: "b", name: "pack376-portal-2026-12-11T0717Z.dump.gpg" },
      ],
    });
    const dest = await client.download("latest", path.join(dir, "dl"));
    assert.equal(path.basename(dest), "pack376-portal-2026-12-11T0717Z.dump.gpg");
    assert.equal(readFileSync(dest, "utf8"), "data of pack376-portal-2026-12-11T0717Z.dump.gpg");
    await assert.rejects(client.download("nope.dump.gpg", dir), /No backup named/);
  });
});
