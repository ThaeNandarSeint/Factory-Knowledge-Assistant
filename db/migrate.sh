#!/bin/sh
# Re-applies every db/init/*.sql file in order against an existing database.
# The files are idempotent, so this is safe to run on a volume that was
# initialised by docker-entrypoint-initdb.d on first boot.
set -eu
for f in /docker-entrypoint-initdb.d/*.sql; do
  echo "applying $(basename "$f")"
  psql -v ON_ERROR_STOP=1 -q -U "$POSTGRES_USER" -d "$POSTGRES_DB" -f "$f"
done
echo "migrations applied"
