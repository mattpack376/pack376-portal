# Shared helpers for backup-db.sh and restore-db.sh (docs/database-backups.md).
#
# The Postgres tools run from the official postgres Docker image, at the
# database server's own major version (pg_dump must be at least as new as the
# server). Connection strings reach the container as environment variables,
# never on a command line, and are never printed.
#
# THE REPO IS PUBLIC, AND SO ARE ITS ACTIONS LOGS: nothing here may print row
# data, connection strings or pg_restore's error text (its COPY errors quote
# rows). Only counts and table names are printed.

set -euo pipefail

PG_TOOLS_DEFAULT_MAJOR=17
PGTOOL_DOCKER_ARGS=()

die() {
  echo "Error: $*" >&2
  exit 1
}

# pgtool <image-major> <env-var-name> <shell snippet using "$DBURL">
# Runs the snippet in postgres:<major> with DBURL set from the named host
# variable. Extra docker flags may be passed in PGTOOL_DOCKER_ARGS (an array).
pgtool() {
  local major="$1" var="$2" snippet="$3"
  DBURL="${!var}" docker run --rm -i --network host -e DBURL \
    "${PGTOOL_DOCKER_ARGS[@]+"${PGTOOL_DOCKER_ARGS[@]}"}" \
    "postgres:${major}" sh -c "$snippet"
}

# server_major <env-var-name>: the server's major version, e.g. 17.
server_major() {
  local num
  num="$(pgtool "$PG_TOOLS_DEFAULT_MAJOR" "$1" 'psql "$DBURL" -XAtq -v ON_ERROR_STOP=1 -c "SHOW server_version_num"')" ||
    die "could not connect to the database in \$$1."
  [[ "$num" =~ ^[0-9]{5,6}$ ]] || die "unexpected server_version_num from \$$1."
  echo $((num / 10000))
}

# Exact row count of every table in the public schema, as "table<TAB>count"
# lines sorted by name. Table names come from the public Prisma schema.
COUNT_ROWS_SQL="
SELECT t.table_name || E'\t' ||
       (xpath('/row/c/text()',
              query_to_xml(format('SELECT count(*) AS c FROM %I.%I', t.table_schema, t.table_name),
                           false, true, '')))[1]::text
FROM information_schema.tables t
WHERE t.table_schema = 'public' AND t.table_type = 'BASE TABLE'
ORDER BY t.table_name COLLATE \"C\";"

# table_counts <image-major> <env-var-name>
table_counts() {
  pgtool "$1" "$2" "psql \"\$DBURL\" -XAtq -v ON_ERROR_STOP=1 <<'SQL'
$COUNT_ROWS_SQL
SQL"
}

# compare_counts <label-a> <file-a> <label-b> <file-b>
# Fails if the table lists differ, or a table with rows in A is empty in B.
# Warns (doesn't fail) on other count differences: the live site can change
# between the dump and the count. COMPARE_STRICT=1 fails on any difference.
compare_counts() {
  local la="$1" fa="$2" lb="$3" fb="$4"
  local ta tb
  ta="$(cut -f1 "$fa")"
  tb="$(cut -f1 "$fb")"
  if [[ "$ta" != "$tb" ]]; then
    echo "Tables only in $la: $(LC_ALL=C comm -23 <(echo "$ta") <(echo "$tb") | tr '\n' ' ')" >&2
    echo "Tables only in $lb: $(LC_ALL=C comm -13 <(echo "$ta") <(echo "$tb") | tr '\n' ' ')" >&2
    die "$la and $lb have different tables."
  fi
  local tables rows_a rows_b mismatched=0 emptied=0
  tables="$(wc -l <"$fa" | tr -d ' ')"
  rows_a=0
  rows_b=0
  while IFS=$'\t' read -r name ca && IFS=$'\t' read -r _ cb <&3; do
    rows_a=$((rows_a + ca))
    rows_b=$((rows_b + cb))
    if [[ "$ca" != "$cb" ]]; then
      mismatched=$((mismatched + 1))
      if [[ "$ca" -gt 0 && "$cb" -eq 0 ]]; then
        echo "  $name: has rows in $la but none in $lb" >&2
        emptied=$((emptied + 1))
      else
        echo "  $name: row count differs ($la vs $lb)" >&2
      fi
    fi
  done <"$fa" 3<"$fb"
  [[ "$rows_a" -gt 0 ]] || die "$la has no rows at all."
  [[ "$emptied" -eq 0 ]] || die "$emptied table(s) came back empty in $lb."
  if [[ "$mismatched" -gt 0 && "${COMPARE_STRICT:-0}" == "1" ]]; then
    die "$mismatched of $tables tables have different row counts in $la and $lb."
  elif [[ "$mismatched" -gt 0 ]]; then
    echo "Warning: $mismatched of $tables tables have different row counts in $la and $lb (live changes during the backup?)." >&2
  else
    echo "Checked: all $tables tables have the same row counts in $la and $lb."
  fi
}
