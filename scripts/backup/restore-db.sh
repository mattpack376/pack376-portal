#!/usr/bin/env bash
# Decrypt a backup and load it into an EMPTY Postgres database
# (docs/database-backups.md, "Restoring"). Used by
# .github/workflows/db-restore.yml and by CI.
#
#   RESTORE_DATABASE_URL=... BACKUP_GPG_PASSPHRASE=... scripts/backup/restore-db.sh <file.dump.gpg>
#
# Needs: bash, docker, gpg. Refuses to touch a database that already has
# tables in its public schema, so it can never overwrite the live site.

source "$(dirname "$0")/lib.sh"

FILE="${1:-}"
[[ -n "$FILE" && -f "$FILE" ]] || die "usage: restore-db.sh <backup .dump.gpg file>"
[[ -n "${RESTORE_DATABASE_URL:-}" ]] || die "RESTORE_DATABASE_URL is not set."
[[ -n "${BACKUP_GPG_PASSPHRASE:-}" ]] || die "BACKUP_GPG_PASSPHRASE is not set."
command -v docker >/dev/null || die "docker is required."
command -v gpg >/dev/null || die "gpg is required."

umask 077
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

gpg --batch --no-symkey-cache --quiet --pinentry-mode loopback --passphrase-fd 3 \
  --output "$WORK/db.dump" --decrypt "$FILE" 3<<<"$BACKUP_GPG_PASSPHRASE" ||
  die "could not decrypt $(basename "$FILE") (wrong passphrase, or the file is damaged)."
echo "Decrypted $(basename "$FILE")."

MAJOR="$(server_major RESTORE_DATABASE_URL)"
EXISTING="$(pgtool "$MAJOR" RESTORE_DATABASE_URL \
  "psql \"\$DBURL\" -XAtq -v ON_ERROR_STOP=1 -c \"SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'\"")"
[[ "$EXISTING" == "0" ]] ||
  die "the target database already has $EXISTING table(s). Restore only into a new, empty database."

PGTOOL_DOCKER_ARGS=(-v "$WORK:/work:ro")
set +e
# --single-transaction: all or nothing. stderr is reduced to a count on purpose
# (pg_restore's errors can quote row data, and Actions logs are public).
pgtool "$MAJOR" RESTORE_DATABASE_URL \
  'pg_restore --dbname="$DBURL" --no-owner --no-privileges --single-transaction --exit-on-error /work/db.dump 2>&1 | grep -c "^pg_restore: error:"' \
  >"$WORK/restore.errors"
set -e
PGTOOL_DOCKER_ARGS=()
ERRORS="$(tr -d ' \n' <"$WORK/restore.errors")"
[[ "${ERRORS:-0}" == "0" ]] ||
  die "pg_restore failed ($ERRORS error); nothing was loaded. Run it by hand to see why (docs/database-backups.md)."

table_counts "$MAJOR" RESTORE_DATABASE_URL >"$WORK/restored.counts"
TABLES="$(wc -l <"$WORK/restored.counts" | tr -d ' ')"
ROWS="$(awk -F'\t' '{s += $2} END {print s + 0}' "$WORK/restored.counts")"
[[ "$TABLES" -gt 0 && "$ROWS" -gt 0 ]] || die "the restore produced no data."
echo "Restored $TABLES tables, $ROWS rows in total."
if [[ -n "${RESTORE_COUNTS_OUT:-}" ]]; then cp "$WORK/restored.counts" "$RESTORE_COUNTS_OUT"; fi
