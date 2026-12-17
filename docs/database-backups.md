# Database backups to Google Drive

Every night a GitHub Actions job copies the live portal database to a Google
Drive folder, so the pack's records don't depend on one hosting company.

> **Paused (2026-12-17):** the nightly schedule is switched off until the
> setup below is finished. *Run workflow* still works by hand. To turn the
> nightly run back on, uncomment the `schedule:` block at the top of
> `.github/workflows/db-backup.yml`.

| | |
|---|---|
| **When** | Nightly at 2:17 AM EST / 3:17 AM EDT (`.github/workflows/db-backup.yml`), or any time from Actions → *Database backup* → *Run workflow* |
| **What** | A full `pg_dump` of the database (every table, including the migration history), encrypted with GPG AES-256 |
| **Where** | The **Pack 376 Portal Backups** folder in the Google Drive of the account you sign in with in step 3 below |
| **Kept** | Every backup from the last 30 days, plus the first backup of each month for 12 months (about 42 files). Older ones go to Drive's trash, which empties itself after 30 days. The newest 7 are never removed. |
| **Checked** | Before uploading, each night's dump is loaded into a throwaway Postgres and every table's row count is compared with the live database. The file is then decrypted again and compared with the original. CI runs the same backup → restore round trip on every push. |

The live database is Postgres on **Neon**, connected through Vercel
(`DATABASE_URL` / `DATABASE_URL_UNPOOLED`). Neon has its own point-in-time
restore, but only for a short window (hours on the Free plan, days on paid
plans: Neon console → your project → Settings). It also lives with the same
provider as the data. These Drive backups cover the cases Neon can't: a mistake
noticed weeks later, or losing the Neon account itself.

> **The repository is public, and so are its Actions logs.** The backup
> scripts print only file names, sizes and counts. Never add a step that
> prints a connection string, the passphrase or table data, and never commit a
> backup file.

---

## One-time setup

You need about 30 minutes. Do it on your own computer. **Never paste any of
these values into a chat, an email, an issue or a commit.**

### 1. Choose the encryption passphrase

1. In your password manager, generate a passphrase of **at least 6 random
   words or 32 random characters**. Save it as "Pack 376 portal backup
   passphrase".
2. Store a **second copy somewhere separate**, for example printed and kept
   with the pack's important papers, or in a second leader's password manager.

Without this passphrase **no backup can ever be opened, by anyone,
including you.** If it is lost, the old backups are useless (the nightly job
keeps working once a new passphrase is set).

### 2. Get the database connection string

**Simple way:** Vercel → *pack376-portal* → Settings → Environment Variables →
`DATABASE_URL_UNPOOLED` (Production) → reveal → copy. This is the direct,
unpooled connection. `pg_dump` doesn't work through the pooled one.

**Better way (recommended): a read-only login just for backups**, so the backup
job could never change data even if its secret leaked:

1. Neon console → your project → **SQL Editor** (on the production branch and
   database). Run the following, with your own password (letters and digits
   only, 32+ characters, from your password manager):
   ```sql
   CREATE ROLE backup_reader WITH LOGIN PASSWORD 'paste-a-new-password-here';
   GRANT pg_read_all_data TO backup_reader;
   ```
2. Take the `DATABASE_URL_UNPOOLED` value from Vercel and swap its user name
   and password for `backup_reader` and the new password. It looks like
   `postgresql://backup_reader:PASSWORD@ep-…….neon.tech/DBNAME?sslmode=require`.
   Keep everything after the `@` exactly as it was.

### 3. Let the backup job use Google Drive

Sign in to Google as **the Gmail account that should own the backups** for
all of the following.

1. Go to <https://console.cloud.google.com/>. At the top, pick the existing
   project (the one with the Ledger's service account, if there is one) or
   choose **New project** and call it "Pack 376 Portal".
2. **APIs & Services → Library** → search for **Google Drive API** → **Enable**.
3. **Google Auth Platform** (also called *OAuth consent screen*) → **Get started**:
   - App name: `Pack 376 Portal Backups`; User support email: your address.
   - Audience: **External**.
   - Contact email: your address → agree → **Create**.
4. **Audience** → **Publish app** → confirm, so the status says **In
   production**. *This matters:* while it says "Testing", Google cancels the
   sign-in after 7 days and the backups stop. The app only asks for the
   `drive.file` permission, so Google doesn't need to review it.
5. **Clients** → **Create client** → Application type **Desktop app** → name
   `backup job` → **Create**. Keep that window open: it shows the **Client
   ID** and **Client secret**.
6. On your Mac, open Terminal and run:
   ```bash
   cd ~/Documents/Pack376/pack376-portal && node scripts/backup/google-drive-auth.mjs
   ```
   Paste the Client ID and then the Client secret when asked. Your browser
   opens Google's sign-in page:
   - Choose the account that should own the backups.
   - If Google says *"Google hasn't verified this app"*, click **Advanced** →
     **Go to Pack 376 Portal Backups**. It's your own app.
   - Allow access. The permission reads *"See, edit, create and delete only
     the specific Google Drive files you use with this app"*. That means it
     can't see anything else in your Drive.
7. The Terminal says the **Pack 376 Portal Backups** folder is ready and prints
   a long **refresh token**. Copy it for the next step, then clear the window
   (Cmd+K). Check in Google Drive that the folder is there (still empty).

### 4. Add the secrets to GitHub

1. GitHub → **mattpack376/pack376-portal** → **Settings** → **Environments** →
   **New environment** → name it exactly `db-backup` → **Configure
   environment**.
2. Under **Deployment branches and tags**, choose **Selected branches and
   tags** → **Add deployment branch or tag rule** → `main` → **Add rule**.
   This means only code already on `main` can ever read these secrets.
3. Under **Environment secrets**, click **Add environment secret** five times:

   | Name | Value |
   |---|---|
   | `BACKUP_DATABASE_URL` | the connection string from step 2 |
   | `BACKUP_GPG_PASSPHRASE` | the passphrase from step 1 |
   | `GDRIVE_CLIENT_ID` | the Client ID from step 3.5 |
   | `GDRIVE_CLIENT_SECRET` | the Client secret from step 3.5 |
   | `GDRIVE_REFRESH_TOKEN` | the refresh token from step 3.7 |

   Put them in the `db-backup` **environment**, not in the repository-wide
   secrets.

### 5. Run the first backup

1. GitHub → **Actions** → **Database backup** (left side) → **Run workflow** →
   **Run workflow**.
2. After 1–3 minutes it should show a green check. Open it: the *Dump,
   test-restore and encrypt* step ends with "Checked: all NN tables have the
   same row counts…", and *Upload to Google Drive* says "Uploaded
   pack376-portal-….dump.gpg".
3. Open the **Pack 376 Portal Backups** folder in Google Drive: the file is
   there.

From then on it runs every night by itself.

---

## If a nightly backup fails

GitHub emails the account that last changed the workflow file (normally
`mattpack376`). Open the failed run in Actions and look at the step that
failed:

| Message | Fix |
|---|---|
| `Missing secrets in the db-backup environment: …` | Add the named secret (setup step 4). |
| `could not connect to the database` | `BACKUP_DATABASE_URL` is wrong, or its password was changed. Redo setup step 2 and update the secret. |
| `Google sign-in failed … invalid_grant` | The Google permission was removed, or the app was left in "Testing". Check setup step 3.4, run `google-drive-auth.mjs` again (step 3.6) and replace `GDRIVE_REFRESH_TOKEN`. |
| `… came back empty in the test restore` or `different tables` | The dump didn't restore cleanly. Don't ignore this: run *Database restore* into a scratch database (below) to see whether the backups are usable. |
| `Warning: N tables have different row counts` | Usually harmless: someone used the site while the backup ran. If it shows every night, look into it. |

Also: GitHub turns off scheduled workflows in a public repository after **60
days without any commits**, and emails a warning first. If that happens,
re-enable it under Actions → Database backup.

---

## Restoring

The scripts only ever restore into a **new, empty** database. They refuse
any database that already has tables, so they can't overwrite the live site
by accident.

### Option A: through GitHub (nothing to install)

1. Make an empty database. In the Neon console → your project → **Databases**
   → **New database** (e.g. `restore_2026_12`), or create a whole new Neon
   project if the old one is gone. Copy its **direct** connection string
   (Connect → turn **Connection pooling** off).
2. GitHub → Settings → Environments → `db-backup` → add the secret
   `RESTORE_DATABASE_URL` = that connection string.
3. Actions → **Database restore** → **Run workflow**. *backup*: `latest`, or
   an exact file name from the Drive folder. *confirm*: `RESTORE`.
4. When it finishes it prints "Restored NN tables, NNNN rows in total".
5. **Delete the `RESTORE_DATABASE_URL` secret** afterwards.

**To put the site back on the restored copy** (only if the live database is
lost or damaged): in Vercel → Settings → Environment Variables (Production),
set `DATABASE_URL` and `DATABASE_URL_UNPOOLED` to the restored database's
pooled and direct connection strings, then redeploy. The backup includes
Prisma's migration history, so the deploy's `prisma migrate deploy` only
applies migrations newer than the backup. If the site uses a separate
least-privilege login, grant it access again (docs/security-operations.md
§2.2). Point the backup job at the new database too (`BACKUP_DATABASE_URL`).

### Option B: by hand on a Mac

1. Install **Postgres.app** (<https://postgresapp.com>, includes `pg_restore`
   and `psql`) and **GnuPG** (<https://gpgtools.org> or `brew install gnupg`).
   The Postgres version must be at least the live database's version.
2. Download a backup file from the Drive folder.
3. Decrypt it (asks for the passphrase):
   ```bash
   gpg --output pack376.dump --decrypt pack376-portal-2026-12-11T0717Z.dump.gpg
   ```
4. Load it into a new, empty database:
   ```bash
   createdb pack376_restore
   ```
   ```bash
   pg_restore --no-owner --no-privileges --dbname=pack376_restore pack376.dump
   ```
5. Look around with `psql pack376_restore` (e.g. `SELECT count(*) FROM "Scout";`),
   or point a local checkout's `.env` at it, never at production.
6. **Delete `pack376.dump` when done.** It's the unencrypted data, including
   family contact details and medical notes.

### Restore drill

Twice a year (with docs/security-operations.md §2.4), run Option A into a
scratch database, check the counts look right, then drop that database and
delete the `RESTORE_DATABASE_URL` secret.

---

## How it works (for maintainers)

- `scripts/backup/backup-db.sh`: `pg_dump --format=custom --no-owner
  --no-privileges` using the `postgres:<server major>` Docker image, a test
  restore into a throwaway container with per-table row counts compared,
  then GPG symmetric encryption (AES-256, SHA-512 S2K, integrity-protected)
  and a decrypt check.
- `scripts/backup/restore-db.sh`: decrypts and restores into an empty
  database in one transaction.
- `scripts/backup/drive.mjs`: Drive upload (resumable, MD5-checked), list,
  download and prune. It uses no npm packages, so the job that holds the
  database login installs nothing from npm.
- `scripts/backup/retention.mjs`: the keep/trash rule
  (tests/unit/backupRetention.test.ts).
- `scripts/backup/google-drive-auth.mjs`: the one-time sign-in helper. The
  `drive.file` scope can only reach files and folders the app made. A Google
  service account can't be used here: it has no storage in an ordinary Gmail
  My Drive.
- pg_restore's error output is never printed (its COPY errors quote rows);
  only the number of errors is.
