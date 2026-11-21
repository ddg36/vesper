#!/bin/bash
# Opens the vesper DB in DB Browser for SQLite.
#   ./view-db.sh          -> real DB if it exists (read-only), else the schema preview
#   ./view-db.sh --schema -> rebuilds schema.db from the migrations and opens it
#   ./view-db.sh --rw     -> real DB with write access (stop vesper first)
# Data lives in vesper/users/ (or $VESPER_DATA_DIR); dev/ only holds tools.
set -e
VESPER=$(cd "$(dirname "$0")/../.." && pwd)
DATA="${VESPER_DATA_DIR:-$VESPER/users}"
REAL="$DATA/db/vesper.db"
SCHEMA="$DATA/db/schema.db"

command -v sqlitebrowser >/dev/null || { echo "Missing sqlitebrowser: sudo apt install sqlitebrowser"; exit 1; }

if [ "$1" != "--schema" ] && [ -f "$REAL" ]; then
  if [ "$1" = "--rw" ]; then
    exec sqlitebrowser "$REAL"
  fi
  exec sqlitebrowser --read-only "$REAL"
fi

mkdir -p "$DATA/db"
rm -f "$SCHEMA" "$SCHEMA-wal" "$SCHEMA-shm"
for f in "$VESPER/app/crate/migrations"/*.sql; do
  sqlite3 "$SCHEMA" < "$f"
done
echo "Schema rebuilt: $SCHEMA"
exec sqlitebrowser "$SCHEMA"
