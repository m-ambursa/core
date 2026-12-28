#!/usr/bin/env bash
# Copies the whole database from OLD_DATABASE_URL to NEW_DATABASE_URL.
#   bash scripts/move-database.sh <file holding both variables>
# The old database is only read. Needs Docker. Connection strings are never printed.
set -euo pipefail

file="${1:?Give the path of the file holding OLD_DATABASE_URL and NEW_DATABASE_URL}"
set -a
# shellcheck disable=SC1090
. <(tr -d '\r' <"$file")
set +a
: "${OLD_DATABASE_URL:?missing from the file}" "${NEW_DATABASE_URL:?missing from the file}"
[ "$OLD_DATABASE_URL" != "$NEW_DATABASE_URL" ] || { echo "Old and new are the same database."; exit 1; }

image="${PG_IMAGE:-postgres:18-alpine}"
pg() { docker run --rm -i -e OLD_DATABASE_URL -e NEW_DATABASE_URL "$image" sh -c "$1"; }

# One line per table: name and exact row count.
counts="SELECT table_name || ' ' || (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I', table_schema, table_name), false, true, '')))[1]::text FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name"

has_users=$(pg "psql \"\$NEW_DATABASE_URL\" -tAc \"SELECT to_regclass('public.\\\"User\\\"') IS NOT NULL\"")
if [ "$has_users" = "t" ]; then
  n=$(pg "psql \"\$NEW_DATABASE_URL\" -tAc 'SELECT count(*) FROM \"User\"'")
  [ "$n" = "0" ] || { echo "The new database already has $n user(s). Nothing was changed."; exit 1; }
fi

echo "Copying..."
pg 'set -e
  pg_dump --clean --if-exists --no-owner --no-privileges -f /tmp/copy.sql "$OLD_DATABASE_URL"
  psql -q -v ON_ERROR_STOP=1 --single-transaction -f /tmp/copy.sql "$NEW_DATABASE_URL" >/dev/null'

old=$(printf '%s' "$counts" | pg 'psql "$OLD_DATABASE_URL" -tA')
new=$(printf '%s' "$counts" | pg 'psql "$NEW_DATABASE_URL" -tA')
if [ "$old" = "$new" ]; then
  echo "Done. All $(printf '%s\n' "$old" | wc -l | tr -d ' ') tables have the same number of rows."
else
  echo "Row counts differ (old < > new):"
  diff <(printf '%s\n' "$old") <(printf '%s\n' "$new") || true
  exit 1
fi
