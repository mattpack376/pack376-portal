#!/usr/bin/env bash
# Dump the database, prove the dump restores, and encrypt it
# (docs/database-backups.md). Used by .github/workflows/db-backup.yml nightly
# and by CI against a throwaway database.
#
# Needs: bash, docker, gpg.
# Environment:
#   BACKUP_DATABASE_URL     database to dump (a direct, unpooled connection)
#   BACKUP_GPG_PASSPHRASE   passphrase for GPG symmetric AES-256
#   BACKUP_OUT_DIR          where the encrypted file goes (default ./backup-out)
#   BACKUP_VERIFY_RESTORE   1 (default) restores into a throwaway Postgres
#                           container and compares every table's row count
#
# Writes BACKUP_OUT_DIR/pack376-portal-YYYY-MM-DDTHHMMZ.dump.gpg and, under
# GitHub Actions, sets the step output `file`. The unencrypted dump only ever
# exists in a private temp folder and is deleted on exit.

source "$(dirname "$0")/lib.sh"

[[ -n "${BACKUP_DATABASE_URL:-}" ]] || die "BACKUP_DATABASE_URL is not set."
[[ -n "${BACKUP_GPG_PASSPHRASE:-}" ]] || die "BACKUP_GPG_PASSPHRASE is not set."
[[ "${#BACKUP_GPG_PASSPHRASE}" -ge 20 ]] || die "BACKUP_GPG_PASSPHRASE is too short (use 20+ characters)."
command -v docker >/dev/null || die "docker is required."
command -v gpg >/dev/null || die "gpg is required."

OUT_DIR="${BACKUP_OUT_DIR:-./backup-out}"
VERIFY="${BACKUP_VERIFY_RESTORE:-1}"
STAMP="$(date -u +%Y-%m-%dT%H%MZ)"
NAME="pack376-portal-${STAMP}.dump.gpg"

umask 077
WORK="$(mktemp -d)"
CHECK_CONTAINER=""
cleanup() {
  [[ -n "$CHECK_CONTAINER" ]] && docker rm -f "$CHECK_CONTAINER" >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT
mkdir -p "$OUT_DIR"

MAJOR="$(server_major BACKUP_DATABASE_URL)"
echo "Database server is Postgres $MAJOR; using postgres:$MAJOR tools."
docker pull -q "postgres:${MAJOR}" >/dev/null

# 1. Dump. Custom format is compressed and restores with pg_restore.
# --no-owner/--no-privileges: a restore must work as any login on any server.
pgtool "$MAJOR" BACKUP_DATABASE_URL \
  'exec pg_dump --dbname="$DBURL" --format=custom --compress=9 --no-owner --no-privileges' \
  >"$WORK/db.dump"
DUMP_BYTES="$(wc -c <"$WORK/db.dump" | tr -d ' ')"
[[ "$DUMP_BYTES" -gt 1024 ]] || die "the dump is suspiciously small ($DUMP_BYTES bytes)."
echo "Dumped $((DUMP_BYTES / 1024)) KB."

table_counts "$MAJOR" BACKUP_DATABASE_URL >"$WORK/live.counts"

# 2. Prove the dump restores: load it into an empty throwaway Postgres of the
# same major version and compare every table's row count with the source.
if [[ "$VERIFY" == "1" ]]; then
  CHECK_CONTAINER="pack376-restore-check-$$"
  CHECK_PASSWORD="$(openssl rand -hex 16)"
  docker run -d --name "$CHECK_CONTAINER" -e POSTGRES_PASSWORD="$CHECK_PASSWORD" \
    -p 127.0.0.1:55432:5432 "postgres:${MAJOR}" >/dev/null
  for _ in $(seq 1 60); do
    # -h 127.0.0.1: the image's first-boot setup server doesn't listen on TCP.
    if docker exec "$CHECK_CONTAINER" pg_isready -q -h 127.0.0.1 -U postgres 2>/dev/null; then break; fi
    sleep 1
  done
  docker exec "$CHECK_CONTAINER" pg_isready -q -h 127.0.0.1 -U postgres || die "the throwaway Postgres didn't start."
  export CHECK_URL="postgresql://postgres:${CHECK_PASSWORD}@127.0.0.1:55432/postgres"

  PGTOOL_DOCKER_ARGS=(-v "$WORK:/work:ro")
  set +e
  # stderr is discarded on purpose: pg_restore's errors can quote row data.
  pgtool "$MAJOR" CHECK_URL \
    'pg_restore --dbname="$DBURL" --no-owner --no-privileges /work/db.dump 2>&1 | grep -c "^pg_restore: error:"' \
    >"$WORK/restore.errors"
  set -e
  PGTOOL_DOCKER_ARGS=()
  RESTORE_ERRORS="$(tr -d ' \n' <"$WORK/restore.errors")"
  if [[ "${RESTORE_ERRORS:-0}" != "0" ]]; then
    echo "Warning: pg_restore reported $RESTORE_ERRORS error(s) loading into a fresh database (details hidden: they can quote data)." >&2
  fi

  table_counts "$MAJOR" CHECK_URL >"$WORK/restored.counts"
  compare_counts "the live database" "$WORK/live.counts" "the test restore" "$WORK/restored.counts"
  docker rm -f "$CHECK_CONTAINER" >/dev/null
  CHECK_CONTAINER=""
fi

# 3. Encrypt (GPG symmetric, AES-256, integrity-protected), then decrypt it
# again and check it matches before the plain dump is deleted.
gpg --batch --no-symkey-cache --yes --quiet --pinentry-mode loopback --passphrase-fd 3 \
  --symmetric --cipher-algo AES256 --s2k-mode 3 --s2k-digest-algo SHA512 --s2k-count 65011712 \
  --compress-algo none --output "$WORK/$NAME" "$WORK/db.dump" 3<<<"$BACKUP_GPG_PASSPHRASE"

PLAIN_SHA="$(sha256sum "$WORK/db.dump" | cut -d' ' -f1)"
ROUND_SHA="$(gpg --batch --no-symkey-cache --quiet --pinentry-mode loopback --passphrase-fd 3 --decrypt "$WORK/$NAME" 3<<<"$BACKUP_GPG_PASSPHRASE" | sha256sum | cut -d' ' -f1)"
[[ "$PLAIN_SHA" == "$ROUND_SHA" ]] || die "the encrypted file didn't decrypt back to the dump."

mv "$WORK/$NAME" "$OUT_DIR/$NAME"
echo "Encrypted backup: $OUT_DIR/$NAME ($(($(wc -c <"$OUT_DIR/$NAME") / 1024)) KB)."
if [[ -n "${GITHUB_OUTPUT:-}" ]]; then
  echo "file=$OUT_DIR/$NAME" >>"$GITHUB_OUTPUT"
fi
