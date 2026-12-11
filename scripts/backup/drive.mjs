#!/usr/bin/env node
/*
 * Google Drive side of the database backups (docs/database-backups.md).
 *
 *   node scripts/backup/drive.mjs upload <file>         upload one encrypted backup
 *   node scripts/backup/drive.mjs prune [--dry-run]     trash backups past retention
 *   node scripts/backup/drive.mjs list                  list backups, newest first
 *   node scripts/backup/drive.mjs download <name|latest> <dir>
 *
 * Signs in as a personal Google account with an OAuth refresh token limited
 * to the `drive.file` scope: it can only see and change files and folders it
 * created itself, never the rest of that Drive. (A service account can't be
 * used: it has no storage of its own in an ordinary Gmail My Drive.)
 *
 * Environment: GDRIVE_CLIENT_ID, GDRIVE_CLIENT_SECRET, GDRIVE_REFRESH_TOKEN,
 * optional GDRIVE_FOLDER_NAME (default "Pack 376 Portal Backups").
 *
 * Plain `node`, no npm packages: the backup job holds the production database
 * login, so it installs nothing from npm.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { planRetention } from "./retention.mjs";

export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
export const DEFAULT_FOLDER_NAME = "Pack 376 Portal Backups";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API = "https://www.googleapis.com/drive/v3";
const UPLOAD_API = "https://www.googleapis.com/upload/drive/v3";
const FOLDER_MIME = "application/vnd.google-apps.folder";
/** appProperties markers: how this script recognizes its own folder and files. */
const FOLDER_MARK = "pack376BackupFolder";
const FILE_MARK = "pack376Backup";

/** Backup file names look like pack376-portal-2026-12-11T0717Z.dump.gpg. */
export const BACKUP_NAME = /^pack376-portal-(\d{4})-(\d{2})-(\d{2})T(\d{2})(\d{2})Z\.dump\.gpg$/;

/** @param {string} name */
export function backupDateFromName(name) {
  const m = BACKUP_NAME.exec(name);
  if (!m) return null;
  const [, y, mo, d, h, mi] = m;
  return `${y}-${mo}-${d}T${h}:${mi}:00.000Z`;
}

/** @param {string} value */
function q(value) {
  return value.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

/**
 * @param {typeof fetch} fetchImpl
 * @param {string} url
 * @param {RequestInit} init
 */
async function fetchWithRetry(fetchImpl, url, init, attempts = 4) {
  let lastError;
  for (let i = 0; i < attempts; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, 500 * 2 ** i));
    try {
      const res = await fetchImpl(url, init);
      if (res.status !== 429 && res.status < 500) return res;
      lastError = new Error(`HTTP ${res.status}`);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

/** @param {Response} res @param {string} what */
async function ensureOk(res, what) {
  if (res.ok) return res;
  // Google's error bodies describe the request, never file contents; keep them short.
  let detail = "";
  try {
    const body = await res.json();
    detail = body?.error?.message || body?.error_description || body?.error || "";
  } catch {}
  throw new Error(`${what} failed: HTTP ${res.status}${detail ? ` (${String(detail).slice(0, 200)})` : ""}`);
}

export class DriveClient {
  /**
   * @param {{ clientId: string, clientSecret: string, refreshToken: string,
   *           folderName?: string, fetch?: typeof fetch }} options
   */
  constructor({ clientId, clientSecret, refreshToken, folderName, fetch: fetchImpl }) {
    if (!clientId || !clientSecret || !refreshToken) {
      throw new Error("GDRIVE_CLIENT_ID, GDRIVE_CLIENT_SECRET and GDRIVE_REFRESH_TOKEN must all be set.");
    }
    this.clientId = clientId;
    this.clientSecret = clientSecret;
    this.refreshToken = refreshToken;
    this.folderName = folderName || DEFAULT_FOLDER_NAME;
    this.fetch = fetchImpl || globalThis.fetch;
    /** @type {string | null} */
    this.accessToken = null;
  }

  static fromEnv(env = process.env) {
    return new DriveClient({
      clientId: env.GDRIVE_CLIENT_ID ?? "",
      clientSecret: env.GDRIVE_CLIENT_SECRET ?? "",
      refreshToken: env.GDRIVE_REFRESH_TOKEN ?? "",
      folderName: env.GDRIVE_FOLDER_NAME,
    });
  }

  async token() {
    if (this.accessToken) return this.accessToken;
    const res = await fetchWithRetry(this.fetch, TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: this.clientId,
        client_secret: this.clientSecret,
        refresh_token: this.refreshToken,
        grant_type: "refresh_token",
      }),
    });
    if (!res.ok) {
      let code = "";
      try {
        code = (await res.json())?.error ?? "";
      } catch {}
      throw new Error(
        `Google sign-in failed (HTTP ${res.status}${code ? `, ${code}` : ""}). ` +
          (code === "invalid_grant"
            ? "The refresh token was revoked or expired: run scripts/backup/google-drive-auth.mjs again and replace GDRIVE_REFRESH_TOKEN (docs/database-backups.md)."
            : "Check GDRIVE_CLIENT_ID / GDRIVE_CLIENT_SECRET."),
      );
    }
    const body = await res.json();
    this.accessToken = body.access_token;
    return this.accessToken;
  }

  /** @param {string} url @param {RequestInit} [init] */
  async api(url, init = {}) {
    const token = await this.token();
    return fetchWithRetry(this.fetch, url, {
      ...init,
      headers: { ...(init.headers || {}), Authorization: `Bearer ${token}` },
    });
  }

  /** The backup folder this app created, made on first use. */
  async folderId() {
    const query =
      `mimeType='${FOLDER_MIME}' and trashed=false and ` +
      `appProperties has { key='${FOLDER_MARK}' and value='1' }`;
    const url = `${API}/files?${new URLSearchParams({
      q: query,
      fields: "files(id,name,createdTime)",
      orderBy: "createdTime",
      pageSize: "10",
      spaces: "drive",
    })}`;
    const res = await ensureOk(await this.api(url), "Finding the backup folder");
    const { files } = await res.json();
    if (files?.length) return files[0].id;

    const created = await ensureOk(
      await this.api(`${API}/files?fields=id`, {
        method: "POST",
        headers: { "Content-Type": "application/json; charset=UTF-8" },
        body: JSON.stringify({ name: this.folderName, mimeType: FOLDER_MIME, appProperties: { [FOLDER_MARK]: "1" } }),
      }),
      "Creating the backup folder",
    );
    return (await created.json()).id;
  }

  /** @returns {Promise<{ id: string, name: string, size?: string, backupAt: string | null, md5Checksum?: string }[]>} newest first */
  async listBackups() {
    const folder = await this.folderId();
    const out = [];
    let pageToken = "";
    do {
      const params = new URLSearchParams({
        q: `'${q(folder)}' in parents and trashed=false and appProperties has { key='${FILE_MARK}' and value='1' }`,
        fields: "nextPageToken,files(id,name,size,createdTime,md5Checksum,appProperties)",
        pageSize: "1000",
        spaces: "drive",
      });
      if (pageToken) params.set("pageToken", pageToken);
      const res = await ensureOk(await this.api(`${API}/files?${params}`), "Listing backups");
      const body = await res.json();
      for (const f of body.files ?? []) {
        out.push({
          id: f.id,
          name: f.name,
          size: f.size,
          md5Checksum: f.md5Checksum,
          backupAt: f.appProperties?.backupAt || backupDateFromName(f.name) || null,
        });
      }
      pageToken = body.nextPageToken ?? "";
    } while (pageToken);
    return out.sort((a, b) => String(b.backupAt).localeCompare(String(a.backupAt)));
  }

  /** @param {string} filePath */
  async upload(filePath) {
    const name = path.basename(filePath);
    const backupAt = backupDateFromName(name);
    if (!backupAt) throw new Error(`Not a backup file name: ${name}`);
    const data = await readFile(filePath);
    if (data.length === 0) throw new Error("Refusing to upload an empty file.");
    const md5 = createHash("md5").update(data).digest("hex");
    const sha256 = createHash("sha256").update(data).digest("hex");
    const folder = await this.folderId();

    const start = await ensureOk(
      await this.api(`${UPLOAD_API}/files?uploadType=resumable&fields=id,name,size,md5Checksum`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json; charset=UTF-8",
          "X-Upload-Content-Type": "application/octet-stream",
          "X-Upload-Content-Length": String(data.length),
        },
        body: JSON.stringify({
          name,
          parents: [folder],
          mimeType: "application/octet-stream",
          description: `Pack 376 portal database backup (pg_dump custom format, GPG AES-256). SHA-256: ${sha256}`,
          appProperties: { [FILE_MARK]: "1", backupAt, sha256 },
        }),
      }),
      "Starting the upload",
    );
    const location = start.headers.get("location");
    if (!location) throw new Error("Google Drive returned no upload URL.");

    const token = await this.token();
    const put = await ensureOk(
      await fetchWithRetry(this.fetch, location, {
        method: "PUT",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/octet-stream" },
        body: data,
      }),
      "Uploading the backup",
    );
    const file = await put.json();
    if (file.md5Checksum && file.md5Checksum !== md5) {
      throw new Error(`Upload checksum mismatch for ${name}: Drive has ${file.md5Checksum}, local is ${md5}.`);
    }
    if (file.size && Number(file.size) !== data.length) {
      throw new Error(`Upload size mismatch for ${name}: Drive has ${file.size} bytes, local is ${data.length}.`);
    }
    return { id: file.id, name: file.name, size: data.length, sha256 };
  }

  /** @param {{ dryRun?: boolean, now?: Date }} [options] */
  async prune({ dryRun = false, now = new Date() } = {}) {
    const files = await this.listBackups();
    const { trash } = planRetention(files, now);
    const byId = new Map(files.map((f) => [f.id, f]));
    for (const id of trash) {
      if (!dryRun) {
        // Trash, not permanent delete: Drive empties the trash itself after 30 days.
        await ensureOk(
          await this.api(`${API}/files/${encodeURIComponent(id)}?fields=id`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json; charset=UTF-8" },
            body: JSON.stringify({ trashed: true }),
          }),
          `Trashing ${byId.get(id)?.name}`,
        );
      }
    }
    return { total: files.length, trashed: trash.map((id) => byId.get(id)?.name ?? id) };
  }

  /** @param {string} which file name, or "latest" @param {string} dir */
  async download(which, dir) {
    const files = await this.listBackups();
    const file = which === "latest" ? files[0] : files.find((f) => f.name === which);
    if (!file) throw new Error(which === "latest" ? "No backups in the folder yet." : `No backup named ${which}.`);
    const res = await ensureOk(
      await this.api(`${API}/files/${encodeURIComponent(file.id)}?alt=media`),
      `Downloading ${file.name}`,
    );
    const data = Buffer.from(await res.arrayBuffer());
    if (file.md5Checksum && createHash("md5").update(data).digest("hex") !== file.md5Checksum) {
      throw new Error(`Downloaded ${file.name} does not match Drive's checksum.`);
    }
    await mkdir(dir, { recursive: true });
    const dest = path.join(dir, file.name);
    await writeFile(`${dest}.part`, data);
    await rename(`${dest}.part`, dest);
    return dest;
  }
}

/** @param {number} bytes */
function size(bytes) {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`;
}

async function main(argv) {
  const [command, ...args] = argv;
  const drive = DriveClient.fromEnv();
  switch (command) {
    case "upload": {
      if (!args[0]) throw new Error("usage: drive.mjs upload <file>");
      const r = await drive.upload(args[0]);
      console.log(`Uploaded ${r.name} (${size(r.size)}) to Google Drive folder "${drive.folderName}".`);
      console.log(`SHA-256 ${r.sha256}`);
      break;
    }
    case "prune": {
      const dryRun = args.includes("--dry-run");
      const r = await drive.prune({ dryRun });
      console.log(`${r.total} backups in Drive; ${dryRun ? "would trash" : "trashed"} ${r.trashed.length}.`);
      for (const name of r.trashed) console.log(`  - ${name}`);
      break;
    }
    case "list": {
      for (const f of await drive.listBackups()) console.log(`${f.name}  ${f.size ? size(Number(f.size)) : ""}`);
      break;
    }
    case "download": {
      if (!args[0] || !args[1]) throw new Error("usage: drive.mjs download <name|latest> <dir>");
      console.log(await drive.download(args[0], args[1]));
      break;
    }
    default:
      throw new Error("usage: drive.mjs upload <file> | prune [--dry-run] | list | download <name|latest> <dir>");
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`Error: ${error instanceof Error ? error.message : error}`);
    process.exit(1);
  });
}
