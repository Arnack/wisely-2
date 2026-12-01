#!/bin/sh
# Runs the SQL tests against a throwaway local Postgres: a fresh cluster in a
# temp directory, every migration applied in order, then each *.test.sql inside
# a transaction that is rolled back. Needs initdb, pg_ctl and psql on PATH
# (Homebrew: brew install postgresql@15). Touches no real database.
set -eu

here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
port=54329
trap 'pg_ctl -D "$work/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$work"' EXIT

initdb -D "$work/data" -U postgres -A trust --locale=C -E UTF8 >/dev/null
pg_ctl -D "$work/data" -o "-c listen_addresses='' -c unix_socket_directories=$work -p $port" -l "$work/log" -w start >/dev/null

run() { psql -h "$work" -p "$port" -U postgres -d postgres -v ON_ERROR_STOP=1 -q "$@"; }

run -f "$here/prelude.sql"
for migration in "$here"/../migrations/*.sql; do
  run --single-transaction -f "$migration"
done

for test in "$here"/*.test.sql; do
  { echo "begin;"; cat "$test"; echo "rollback;"; } | run -o /dev/null -f -
  echo "passed: $(basename "$test")"
done
