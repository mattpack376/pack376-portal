# Security operations — Pack 376 portal

For whoever runs the site (pack376nyc.org, portal.pack376nyc.org and the trip
sites). The code can't check any of this by itself: it lives in Vercel, the
database provider, GitHub and the photo library. Work through section 1 after
every release, section 2 once now and then each scouting year, and keep the
decisions in sections 4–6 up to date.

Last reviewed: October 27, 2026 (security review of the same date).

---

## 1. After every release

Try a release on a preview deployment first when it touches sign-in, money,
uploads or the database. Previews never migrate a database by themselves, so
for a release that adds migrations (new folders under `prisma/migrations`),
first bring the **preview's own** database up to date from your computer:

```bash
MIGRATION_DATABASE_URL='<the preview database URL>' npm run db:migrate:deploy
```

Never point that at the production database. A preview whose database is
behind the code fails at sign-in and on other pages ("column … does not
exist"); that says nothing about production, which migrates as it deploys.
Then, on production:

### 1.1 The right code on the right runtime

- [ ] Vercel → Deployments → the current production deployment shows the
      commit you meant to ship (same short SHA as the top of `main`).
- [ ] Its build log has a line like `[vercel-build] Node v24.22.1; VERCEL_ENV=production`.
      The Node version must be **24.22.1 or newer** (October 21, 2026 security
      release). Vercel picks only the major version (24.x, set by `engines` in
      package.json) and rolls out patch releases itself. A
      `WARNING: Node … predates …` line means its rollout hasn't reached this
      project yet: redeploy a day later, and if it persists, check Vercel's
      status page or ask Vercel support.
- [ ] The build log shows `prisma migrate deploy` ran and finished (production
      only; previews never migrate).
- [ ] The build log says `[schema guards] all … guarded database checks are in
      place.` A few migrations add a database check only if no existing row
      breaks it, and otherwise skip it quietly (the app still enforces the
      same rule). A `[schema guards] WARNING` line names the skipped ones: find
      the rows that break the rule (the migration file of that name explains
      it), fix them, then re-run that migration's `DO $$ … $$` block in the
      database console and confirm with
      `MIGRATION_DATABASE_URL='…' node scripts/check-schema-guards.mjs`.
- [ ] Versions on that commit (`npm ls next react react-dom sharp undici @vercel/blob prisma`):
      next 16.4.3, react / react-dom 19.2.9, sharp 0.35.5, undici 6.29.1
      (under @vercel/blob 2.7.0), prisma / @prisma/client 7.10.0 — or newer
      patch releases. Never "fix" a version with `npm audit fix --force`.
- [ ] Photo processing works in production: upload a cover to a test album
      (then delete it). Audit log → the "Created the photo album" entry should
      say **Uploaded (photo details removed)**, and Vercel → Logs should have
      no `[upload] the image library (sharp) couldn't be loaded` line. If it
      does, JPEG and PNG covers are still cleaned by a fallback, but WEBP/GIF
      covers are refused until it's fixed.

### 1.2 Rate limiting (Vercel Firewall)

The sign-in form, the set-your-password (reset/invite link) form and the
public trip registration form all check **one** Vercel Firewall rule, ID
`portal-login`. The Hobby plan allows only one rate-limit rule, so the three
share it (`src/lib/rateLimit.ts`), but each form keeps its own count per IP
address: sign-in uses the rule's own per-IP count, the reset form counts as
`reset:<ip>` and trip registration as `trip-registration:<ip>`. A family that
has just registered for a trip can still sign in.

As of 2026-10-28 the rule ("Login Limit") is a fixed window of 6 requests per
60 seconds, keys "API controlled", then 429. Those numbers apply to all three
forms at once. Trip registration is the one to watch: at a pack meeting many
families sign up from the same school Wi-Fi, which is one IP address, so more
than 6 sign-ups in one minute from there would be told to wait. If that
happens, raise the rule's limit (around 10–20 per minute is still fine for
sign-in, which also has account lockout).

- [ ] Vercel → Firewall → the `@vercel/firewall` rule with rate limit ID
      `portal-login` exists and is enabled. Don't rename it without changing
      `RATE_LIMIT_RULE_ID` in `src/lib/rateLimit.ts` in the same release.
- [ ] Vercel → Logs, search for `[rate limit] no "` — there should be no hits.
- [ ] If the account moves to Pro, separate rules with their own numbers become
      possible; that needs a code change in `rateLimit.ts` as well as the rules.

**The app fails open on purpose.** If a rule is missing or misnamed, the SDK
reports "not found", the app logs `[rate limit] no "portal-login" rule in the
Vercel Firewall (checked by reset)` (or `login` / `trip-registration`) and
carries on without a limit — a
Firewall mistake must not lock every leader out. What still protects the site
then:

- **Sign-in:** account lockout — 5 wrong passwords lock that account for 15
  minutes. It stops guessing one account's password; it does not stop someone
  trying many usernames, and it is not a limit on server load.
- **Reset/invite links:** a link is a 43-character random token, checked
  cheaply before any password hashing, so guessing links costs the server
  almost nothing; there is no per-account lockout here.
- **Trip registration:** at most 10 registrations per email address per trip,
  plus the duplicate-submission check. A bot that changes email address each
  time is not slowed down.

So a missing rule is worth knowing about quickly:

- [ ] Set up an alert on the log text `[rate limit] no "` (Vercel → Observability
      → Alerts, or a log drain to a service that emails you). The Hobby plan
      has neither, and keeps runtime logs for **one hour** only, so a weekly
      search finds nothing older than that hour. On Hobby, check instead that
      the rule is still listed under Vercel → Firewall after anyone changes
      Firewall settings, and search the logs right after each release.
- [ ] After creating or changing a rule, test it on a preview: sign in wrongly
      ~15 times in a minute from one device and confirm "Too many login
      attempts. Try again in a few minutes." appears. (Use a test account — the
      lockout counts those attempts too.)

### 1.3 Rolling back

Vercel's Instant Rollback switches the code but never the database. Since the
October 27 fixes, reset and invite links carry a credential version: if you
roll back past that release and then forward again, any reset or invite link
issued while the older code was live shows as invalid. Re-send those with
**Reset Password** (the audit log's `user.resetPassword` / `user.create`
entries show who got one). Every migration in that release only adds optional
columns, tables and checks, so the older code still runs on the newer
database; the new checks only refuse values that code shouldn't write anyway
(an over-long username, a negative amount).

### 1.4 Response headers to spot-check

From any computer: `curl -sI https://pack376nyc.org/` and
`curl -sI https://portal.pack376nyc.org/login`. Expect:

- `strict-transport-security: max-age=63072000; includeSubDomains; preload`
- `x-content-type-options: nosniff`
- `x-frame-options: DENY`
- `referrer-policy: strict-origin-when-cross-origin` — and `no-referrer` on a
  `/reset/…` or `/consent/…` link
- `content-security-policy:` with `img-src 'self' https://jyclzu7uphezevn7.public.blob.vercel-storage.com data:`
  and `frame-ancestors 'none'`

Signed in as an Admin, download one CSV and one PDF export with the browser's
developer tools open (Network tab). Both should show
`cache-control: private, no-store` and `content-disposition: attachment`.

### 1.5 Private exports

Every CSV and PDF export (parents, leaders, attendance, photo consent, event
guests, raffles, trip registrations and expenses) is sent `private, no-store`
so no browser or shared cache keeps a copy, and each export checks who is
asking. A test (`tests/unit/exportRoutes.test.ts`) fails if a new export forgets
either. That can't recall a file someone has saved: keep exports in a shared
drive with restricted sharing, delete them from family or library computers,
and don't email whole-pack contact lists around.

---

## 2. Environments, database and access (check now, then each scouting year)

### 2.1 Keep preview and production apart

In Vercel → Settings → Environment Variables, compare the Production and
Preview values:

- [ ] `DATABASE_URL` / `DATABASE_URL_UNPOOLED` for **Preview** point at a
      separate database or a database branch, never the production one. A
      preview with production's database lets anyone with the preview URL act
      on real families' records.
- [ ] `AUTH_SECRET` is different in Production and Preview (so a preview
      session can't be used on production).
- [ ] `BLOB_READ_WRITE_TOKEN` for Preview belongs to a separate Blob store if
      possible. A preview holding production's token can delete production
      photos and flyers.
- [ ] `RESEND_API_KEY` for Preview is a test key, or unset, so previews can't
      email families.
- [ ] Vercel → Settings → Deployment Protection: previews require Vercel
      Authentication (not public).
- [ ] The Ledger's Google variables (§2.7) are set for **Production only**.
      Previews and local copies use only `GOOGLE_LEDGER_TEST_SPREADSHEET_ID`
      (a throwaway spreadsheet) and ignore the real spreadsheet ID even if it
      is set, but the service-account key itself shouldn't be in Preview
      either.

### 2.2 Least-privilege database logins

The running site only needs to read and write rows; only a migration needs to
change tables. `MIGRATION_DATABASE_URL` exists for that split
(`prisma.config.ts`, `scripts/vercel-build.mjs`):

1. In the database provider, create a login for the site (e.g. `pack376_app`)
   with `SELECT, INSERT, UPDATE, DELETE` on all tables in `public` (and
   `USAGE` on the schema). The app's row locks and advisory locks need nothing
   more.
2. Set Production `DATABASE_URL` / `DATABASE_URL_UNPOOLED` to that login.
3. Set Production `MIGRATION_DATABASE_URL` to the owner login. Don't set it in
   Preview.
4. After each migration that adds a table, grant the site login access to it
   (or set default privileges once, as the owner:
   `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO pack376_app;`).
   The Ledger (migration `20261102120000_ledger`) added four:
   `LedgerCategory`, `LedgerEntry`, `LedgerImportBatch` and `LedgerSettings`.

### 2.3 Encrypted database connections

- [ ] Every database URL in Vercel ends with `sslmode=require` (or
      `sslmode=verify-full`). Neon and Vercel Postgres URLs include it by
      default; check it wasn't dropped when a URL was pasted.

### 2.4 Backups — prove you can restore

Nightly encrypted copies also go to Google Drive (docs/database-backups.md);
include its restore drill here.

Twice a year (e.g. September and February):

1. In the provider, restore production to a new branch/database as of
   yesterday (point-in-time restore).
2. Point a local checkout at the restored copy (never at production) and open
   the portal, or count rows: scouts, dues payments, event and trip payments,
   raffle payments.
3. Compare with production; then delete the restored copy.
4. Note the date and anything that went wrong here: _____________________

### 2.5 Who can deploy or change things

Pushing to `main` deploys to production **and runs database migrations**.

- [ ] GitHub → repository → Settings → Collaborators: only people who should
      deploy. Branch protection on `main` (require the CI check to pass).
- [ ] Vercel team members and their roles; database provider, Resend and
      domain registrar accounts. Remove anyone who has stepped down.
- [ ] Two-factor authentication on every one of those accounts, and on the
      email accounts that receive Admin password-reset links — including the
      Google account that owns the pack's ledger Sheet and the Google Cloud
      project holding the Ledger's service account (§2.7).

### 2.6 Secrets

`AUTH_SECRET` signs every session: changing it signs everyone out (a quick way
to end all sessions after a suspected compromise). Rotate the Resend key and
Blob token if a laptop or account that held them is lost.

The Ledger's Google service-account key (`GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY`)
can edit the whole ledger spreadsheet, not just the portal's tab. Rotate it
once a year (each September), and at once if a laptop or account that held it
is lost:

1. Google Cloud console → IAM & Admin → Service Accounts → the ledger sync
   account → Keys → Add key → JSON. Save the file **outside** the repository
   folder (`.gitignore` also refuses common key file names, but don't rely on
   it).
2. Paste its `private_key` into Vercel's Production
   `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` (quotes and `\n` are fine; the portal
   cleans them up), redeploy, and click **Sync now** on the Ledger page.
3. Back on Keys, **delete the old key**, then delete the downloaded file.

If the key may have leaked, do step 3 first: deleting the key in Google Cloud
stops it working within minutes, before anything else. (Removing the service
account from the Sheet's Share list also cuts it off.) `CRON_SECRET` only
starts a sync; change it (`openssl rand -hex 32`) if it is ever exposed.

### 2.7 Google Sheet copy of the Ledger

The portal writes a copy of the Ledger to one tab, **Portal Ledger**, in the
treasurer's Google Sheet. It signs in as a Google service account and only
ever writes the tab it created (marked with developer metadata
`pack376-portal-ledger`); it refuses a hand-made tab of that name. With the
variables unset the copy is simply off, and the Ledger works without it.

Vercel → Settings → Environment Variables, **Production only**, each marked
Sensitive (never put any of these values in the repository: it is public):

| Variable | Value |
|---|---|
| `GOOGLE_SERVICE_ACCOUNT_EMAIL` | the key file's `client_email` |
| `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` | the key file's `private_key` |
| `GOOGLE_LEDGER_SPREADSHEET_ID` | the long ID in the Sheet's address, between `/d/` and `/edit` (`<spreadsheet-id>`) |
| `CRON_SECRET` | `openssl rand -hex 32` (at least 32 characters, or the daily run is refused) |

For trying the sync on a preview or locally, set
`GOOGLE_LEDGER_TEST_SPREADSHEET_ID` to a **throwaway** spreadsheet shared with
the same service account. Outside production the real ID is never used.

Checks:

- [ ] Google Cloud → APIs & Services: the **Google Sheets API is enabled**
      in the service account's project. If it isn't, the Ledger page says
      "Turn on the Google Sheets API for the service account's project".
- [ ] The ledger Sheet's Share → General access is **Restricted** (not
      "Anyone with the link"): it holds family names and amounts. Shared with
      the service account as Editor, Notify unchecked.
- [ ] Vercel → Settings → Functions: **Fluid compute is on**. The sync runs
      after the page answers and needs the ledger pages' 60-second limit; with
      it off, Hobby cuts functions off at 10 seconds.
- [ ] Vercel → Settings → Cron Jobs lists `/api/cron/ledger-sync` (daily,
      around 10:00 UTC; Hobby runs it once a day at an imprecise time within
      the hour).
- [ ] The Ledger page shows "last updated" within the last day and no error.
      Its messages are kept short on purpose: "Share the Sheet with … as
      Editor" (not shared), "Spreadsheet not found" (wrong ID),
      "Service account key or server clock is wrong" (key deleted or pasted
      wrong), "Google is busy; will retry" (quota; it retries by itself).
- [ ] To stop the portal writing to the Sheet without a redeploy (while the
      Sheet is being rearranged, say): Ledger → Import & Settings → Turn the
      Sheet Copy Off.

### 2.8 Pack Alerts (push notifications)

Off until `VAPID_PRIVATE_KEY` is set in Vercel → Settings → Environment
Variables, **Production only**, marked Sensitive. Make one with

```bash
node -e 'const e=require("crypto").createECDH("prime256v1");e.generateKeys();const k=e.getPrivateKey();process.stdout.write(Buffer.concat([Buffer.alloc(32-k.length),k]).toString("base64url"))' | pbcopy
```

(it goes to the clipboard, not the screen), paste it in, and redeploy. The
public half is worked out from it; there is nothing else to set.

- Changing it disconnects every device: each family has to open
  pack376nyc.org/alerts and turn alerts on again. Change it only if it leaks.
  Whoever has it **and** the device table could send alerts as the pack.
- Devices are anonymous rows (`PushDevice`): a push address and its
  keys. Everyone gets the same alerts. The address is private to the device; it
  is never shown or logged, and the server only ever contacts Apple, Google, Mozilla and
  Microsoft push services (`isPushEndpoint` in `src/lib/alertRules.ts`).
- No sign-in is involved, and nothing ties a device to an account. The portal
  added to a Home Screen signs up separately, at portal.pack376nyc.org/alerts,
  which is open like the public page; `PushDevice.portal` only says which address
  a tapped alert opens.
- Admins see the list at Pack Alerts → View Devices (Admin only): what kind of
  device (fixed labels, never the raw browser header), where and when it signed
  up, and when an alert last reached it. No names, addresses, IPs or locations.
  Remove and Allow Again are in the audit log under Pack Alerts. A removed
  app device is remembered as a one-way hash (`RemovedAppDevice`), because the apps
  sign themselves up again each time they open; its owner turning alerts off in the
  app, or an Admin's Allow Again, clears it.
- Turning alerts on is limited by the shared `portal-login` rule, counted as
  `pack-alerts:<ip>`: more than 6 sign-ups a minute from one Wi-Fi are told to
  wait (see 1.2).

**The iPhone app** gets the same alerts through Apple, once these are set
(Production, the key marked Sensitive):

| Variable | Value |
|---|---|
| `APNS_KEY_ID` | the key's 10-character ID |
| `APNS_TEAM_ID` | the Apple developer Team ID |
| `APNS_PRIVATE_KEY` | the text of the downloaded `.p8` file |

Make the key at developer.apple.com → Certificates, Identifiers & Profiles →
Keys, with Apple Push Notifications service. Apple lets you download it once.
If it leaks, revoke it there first, then make and set a new one; devices stay
signed up. The apps' settings calls (`/api/app/device`) refuse any request that
carries an Origin header, which every browser sends.

**The Android app** gets them through Google's Firebase Cloud Messaging, once
`FCM_SERVICE_ACCOUNT` is set (Production only, Sensitive): the whole text of a
service-account key file for the pack's Firebase project. Give that account only
the "Firebase Cloud Messaging API Admin" role, so a leaked key can send alerts
and nothing else. If it leaks, delete the key in Google Cloud → IAM & Admin →
Service Accounts first, then make and set a new one; devices stay signed up.
Moving to a different Firebase project does disconnect every Android device.

---

## 3. Photos, flyers and external sharing

### 3.1 What uploads are accepted

Flyers (events, trips) may be JPEG, PNG, WEBP, GIF or PDF; album covers JPEG,
PNG, WEBP or GIF. Up to 8 MB by the app's own check — but on Vercel a request
body over 4.5 MB is turned away before it reaches the app (Vercel's own
"payload too large" error, not this page's message), so in practice tell
people to keep files under about 4 MB. 12,000 pixels on a side and 50
megapixels. An
animation may have 16 megapixels a frame (about twice a 4K frame), up to 300
frames, and 200 megapixels across all of them: 171 frames at 1080 × 1080, 96
at 1920 × 1080. Its frames have the lower limit because re-saving an animated
WEBP holds several whole frames in memory: a file of a few hundred bytes with
four 49-megapixel frames took the upload past a Vercel function's default
2 GB. The file's own bytes decide what it is, not its name or the type
the browser reports: a file that really is an accepted kind is taken under any
name and stored as what it is (a PNG saved as .jpg is stored as a PNG; a PDF
flyer named like an image as a PDF). SVG drawings, web pages, iPhone HEIC and
AVIF photos, anything else, and a PDF chosen as an album cover are refused
with a message saying what to do. Images are re-saved, which removes EXIF
(including GPS position), comments and anything hidden in the file; covers
are also scaled to 3,000 pixels. A long animated GIF can take several seconds
to re-save. PDFs are stored as uploaded after a check for scripts, launch
actions and attachments; that check can't see inside compressed parts of a
PDF, so it is a filter, not a guarantee. Uploaded files are served from the
Blob storage domain, never from the portal's own domain.

When the image library fails on a file, the admin is told it "couldn't be
read — the file may be damaged", and Vercel → Logs gets an
`[upload] the image library couldn't re-save …` line with the kind of file,
its size and the library's error (never the file's contents). The odd line is
a damaged file; many in a row, for files that open fine, mean the library is
failing on the server — redeploy, and check the versions in §1.1.

### 3.2 What Show, Hide and Delete do to an album

| Action                     | Public gallery          | Cover photo's direct link                         | External photo album link |
| -------------------------- | ----------------------- | ------------------------------------------------- | ------------------------- |
| Show                       | listed                  | works                                             | works                     |
| Hide                       | not listed (in seconds) | **still works** for anyone who has it             | **still works**           |
| Replace the cover          | listed with new cover   | old photo deleted from storage                    | unchanged                 |
| Delete album (Admin only)  | gone                    | deleted from storage; caches may show it a while  | **unchanged**             |

- Hiding is not taking down. The cover is a public, unlisted file, not a
  private one.
- A deletion that fails because storage is down is retried automatically (see
  3.4). Browser, CDN and image caches can keep serving a deleted photo for
  minutes to hours.
- The portal never touches the photo library itself.

### 3.3 Taking a child's photo down

1. Portal: an event photo — open the album's Edit page and press Remove on
   it (Admin or Photographer); both stored copies are deleted. A cover —
   upload a different one. The whole album — Hide it at once, then delete it
   (Admin only). Event photos are never kept by the CDN, so Hide and Remove
   stop them loading straight away; a visitor's own browser may keep one it
   already showed for up to five minutes.
2. Any outside photo library an old album link points to: remove the photo
   there too, or revoke that album's share link.
3. If the photo must disappear from caches quickly: purge the project's CDN
   cache in Vercel (Project → Settings → Caches, where your plan offers it).
   The gallery's resized copies are cached too, and go with it.
4. Check the family's photo consent answer in the portal, so the photo isn't
   used again.

### 3.4 The deletion retry queue

Failed deletions wait in the `PendingBlobDeletion` table and are retried a
few at a time whenever someone uploads or deletes a photo or flyer, waiting
longer after each failure (2 minutes up to a day). An object any album, event
or trip still uses is never deleted. To see what's waiting:

```sql
SELECT url, reason, attempts, "lastError", "nextAttemptAt" FROM "PendingBlobDeletion" ORDER BY "createdAt";
```

A row that keeps failing for days: delete the file by hand (Vercel → Storage
→ Blob → find the path), then delete the row.

### 3.5 External photo-album sharing (review each season)

Each album's link is a share link into the photo library: anyone with it can
see the whole album, whatever the portal shows.

- [ ] List the active share links in the photo library; expire last season's.
- [ ] Shared albums don't offer download of originals (originals carry GPS).
- [ ] Scouts whose families answered **No** to photo consent aren't in shared
      albums.
- [ ] The photo library's admin login has a strong password and 2FA, and you
      know who holds it.

---

## 4. Plan: MFA and recent sign-in for Admins

Today: password sign-in with account lockout; sessions end after 2 days idle
and 45 days at most; changing a password, role or dens signs that account out
everywhere. There is no second factor. Phased plan (nothing below is built
yet):

**Phase 0 — now, no code.** Admins use long, unique passwords from a password
manager. 2FA on the email accounts that receive reset links (email is the
recovery path) and on GitHub, Vercel, the database provider and Resend.

**Phase 1 — confirm the password again for the riskiest actions.** Ask for the
password if the last sign-in was more than ~10 minutes ago before: creating,
promoting or demoting an Admin; resetting someone else's password; deleting a
user; Start a Fresh Year; deleting anything with money attached (payments,
events or trip registrations with payments, scouts with dues or event
payments, raffles, receipts); whole-pack contact exports. Build it as one
server-side check every such Server Action calls (a short-lived "confirmed at"
stamp in the session), not as a dialog alone.

**Phase 2 — second factor for Admin, Junior Admin and the master account.**
Prefer passkeys (they can't be phished); offer an authenticator app (TOTP) as
the alternative. One-time recovery codes, stored hashed. Required for the
master account first, then all Admins. Only the master can reset another
Admin's second factor, and that is audit-logged.

**Phase 3 — tighten staff sessions.** Consider a shorter idle limit for Admin
sessions (e.g. 12 hours) and an email to the Admin when their account signs in
from a new device.

Each phase: test on a preview with a test Admin; keep a documented way back in
if the master loses their second factor.

---

## 5. The all-den test login

`src/lib/denTestAccounts.ts` lists Den Leader logins (currently `denmatt`)
that see **every den** — advancement, attendance, parent names, emails and
phone numbers, Family View and photo consent — without being assigned to any
den. Because it has no den assignments it never appears as a leader anywhere,
so it is easy to forget it exists.

**Decision (2026-10-28):** `denmatt` stays active in production for future
beta testing. Check each season:

- [ ] Still wanted for beta testing? If that ever changes: Users → mark it
      inactive (it can't sign in), then remove the name from
      `ALL_DENS_TEST_USERNAMES` in a later release.
- [ ] Who knows its password? It should be one person, with a unique password.
- [ ] Audit log → Sign-ins, filter for it: any sign-in you can't explain?
- [ ] It only applies while the account's level is Den Leader. Note: deleting
      the account doesn't retire the name — an account created later with the
      same username gets all-den access again. Remove the name from the list
      when you delete the account.

Long term, replace it with an explicit, audit-logged per-person permission
(like Raffle Helper) or with test data that lives only on preview/local
databases.

---

## 6. Policy records

### 6.1 Calendar "No Meeting" does not close attendance (decided; F9)

**The rule today.** Only the attendance page's **No Meeting** toggle cancels a
meeting for attendance (dens can't record it). A calendar event marked "No
Meeting" only takes the regular Friday meeting off the public calendar and the
Parent Dashboard; attendance for that date stays open. The other direction is
linked: a meeting cancelled on the attendance page also disappears from the
public calendar.

**Why.** On the Camp Conron weekend the calendar says No Meeting — there's no
regular Friday meeting — but leaders still take attendance for the trip.
Scout Sundays and special events work the same way. Making the calendar close
attendance would lose those records.

**What to do.** To cancel a meeting outright (weather, holiday), set both: the
calendar event with No Meeting (for families) and the attendance No Meeting
toggle (for dens).

**Revisit if** a cancelled meeting gets attendance recorded by mistake more
than once a season, or the calendar gains a separate "cancelled" vs "replaced
by an event" choice — then plain cancellations could close attendance
automatically while trips and events don't.

### 6.2 Deleting records with money attached (decided 2026-10-28)

**Decision:** payment records and refunds must be kept, and anyone deleting
something with payments attached is warned first. Deleting is still allowed.

How it works:

- Every Delete/Remove button for something with payments attached (a scout,
  Start a Fresh Year, an event, a registration, a guest group, a trip
  registration, a raffle) says in its confirm prompt how many payments and
  how much money are attached, and that the records will be kept. So does
  deleting a single payment or trip expense.
- Before the delete, in the same database transaction, each payment is copied
  into **Admin → Payment Records** (`PaymentRecord`): who paid, how much, when,
  what for, the note, who recorded it, and who deleted it and why
  (`src/lib/paymentRecords.ts`). Trip registrations keep the family's email
  and phone, so a refund can be arranged.
- On that page an Admin records what happened to the money: **Refunded**
  (amount and date), **Kept by the pack**, or **Entered by mistake**. New
  records start as **Needs decision**. Trip expenses and already-voided
  raffle payments are marked **Not applicable**. There is a CSV download.
- Safety net: BEFORE DELETE triggers on every payment table (migration
  `20261028120000_payment_records`) copy any payment a delete path forgot
  to keep. Those rows say "saved by safety net" and have less detail.
- Payment Records are never deleted by the app.

If production ever moves to a restricted database login (section 2.2), that
login needs `INSERT` on `PaymentRecord` too, or every delete with payments
fails.

Still open for leadership: how long payment history must be kept, and
whether only the master Admin (after re-entering the password, section 4)
should be able to delete things with payments.
