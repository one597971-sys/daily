#!/usr/bin/env bash
# Spins up a throwaway PostgreSQL, applies the migrations and runs tests/db_test.sql.
set -euo pipefail
cd "$(dirname "$0")/.."
BIN=${PGBIN:-/usr/lib/postgresql/16/bin}; D=$(mktemp -d); PORT=${PGPORT_TEST:-5499}
RUN=(); if [ "$(id -u)" = 0 ]; then chown postgres "$D"; RUN=(runuser -u postgres --); fi
"${RUN[@]}" "$BIN/initdb" -D "$D/data" -U postgres -A trust >/dev/null
"${RUN[@]}" "$BIN/pg_ctl" -D "$D/data" -o "-p $PORT -k $D" -l "$D/log" -w start >/dev/null
trap '[ -n "${KEEP_DB:-}" ] || "${RUN[@]}" "$BIN/pg_ctl" -D "$D/data" -m immediate stop >/dev/null' EXIT
P=(psql -h "$D" -p "$PORT" -U postgres -v ON_ERROR_STOP=1 -q)
"${P[@]}" -c 'create database alma'
for f in tests/supabase_stub.sql supabase/migrations/*.sql; do "${P[@]}" -d alma -f "$f"; done
"${P[@]}" -d alma -f tests/db_test.sql
if [ -n "${KEEP_DB:-}" ]; then echo "DBHOST=$D PORT=$PORT"; fi
