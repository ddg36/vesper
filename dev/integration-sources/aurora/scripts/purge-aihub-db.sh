#!/usr/bin/env bash
# purge-aihub-db.sh — Purga historicos muertos de aihub.db (json_family_runs)
# Uso:
#   ./purge-aihub-db.sh            -> dry-run (solo muestra que haria)
#   ./purge-aihub-db.sh --apply    -> hace backup, purga y VACUUM
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
ROOT="$(cd -- "$SCRIPT_DIR/.." && pwd -P)"
DB="$ROOT/.aurora-state/databases/aihub.db"
BACKUP_DIR="$ROOT/.aurora-state/backups"
TABLE='json_family_runs'
APPLY=0
[ "${1:-}" = '--apply' ] && APPLY=1

[ -f "$DB" ] || { echo "ERROR: no existe $DB"; exit 1; }

size_of(){ du -h "$1" 2>/dev/null | cut -f1; }

# --- 1. Estado actual ---
echo '═══════════════════════════════════════════════'
echo ' Purga de aihub.db'
echo '═══════════════════════════════════════════════'
echo "DB:     $DB"
echo "Antes:  $(size_of "$DB")"
echo
echo "--- Tamano de la tabla $TABLE ---"
python3 - "$DB" "$TABLE" <<'PY'
import sqlite3, sys
c = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro", uri=True)
try:
    n = c.execute(f'SELECT count(*) FROM {sys.argv[2]}').fetchone()[0]
    b = c.execute(f"SELECT sum(length(coalesce(response_json,''))) FROM {sys.argv[2]}").fetchone()[0] or 0
    print(f"  filas: {n}")
    print(f"  JSON:  {b/1024/1024:.1f} MB")
except Exception as e:
    print('  (no existe o sin datos):', e)
PY
echo

# --- 2. Dry-run ---
if [ "$APPLY" = 0 ]; then
  echo '── DRY-RUN: no se borra nada ──'
  echo "Para purgar de verdad:  $0 --apply"
  exit 0
fi

# --- 3. Aviso si Aurora esta usando la DB ---
DB_LIVE=0
if command -v lsof >/dev/null && lsof "$DB" >/dev/null 2>&1; then DB_LIVE=1; fi
if [ "$DB_LIVE" = 1 ]; then
  echo '⚠  Aurora esta abierto y usando la DB.'
  echo '   Se recomienda cerrarlo para purgar. Continuo en 5s (Ctrl+C para abortar)...'
  sleep 5
fi

# --- 4. Backup consistente ---
mkdir -p "$BACKUP_DIR"
TS=$(date +%Y%m%d-%H%M%S)
BAK="$BACKUP_DIR/pre-purge-$TS.db"
echo "── Backup consistente -> $BAK"
python3 - "$DB" "$BAK" <<'PY'
import sqlite3, sys
src = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro", uri=True, timeout=30)
dst = sqlite3.connect(sys.argv[2])
src.backup(dst); dst.close(); src.close()
print('  backup OK')
PY

# --- 5. Purga + VACUUM ---
echo "── Borrando $TABLE y compactando (VACUUM)..."
python3 - "$DB" "$TABLE" <<'PY'
import sqlite3, sys, time
db, tbl = sys.argv[1], sys.argv[2]
c = sqlite3.connect(db, timeout=60)
c.execute('PRAGMA busy_timeout=60000')
before = c.execute(f'SELECT count(*) FROM {tbl}').fetchone()[0]
try:
    c.execute('BEGIN IMMEDIATE')
    c.execute(f'DELETE FROM {tbl}')
    c.commit()
    print(f'  borradas {before} filas')
except Exception as e:
    c.rollback(); raise
finally:
    pass
c.execute('VACUUM')
c.close()
print('  VACUUM OK')
PY

echo
echo '═══════════════════════════════════════════════'
echo "Despues: $(size_of "$DB")"
echo "Backup:  $BAK ($(size_of "$BAK"))"
echo '✓ Listo.'
echo
echo 'Nota: si purgas solo aca, la otra maquina conserva su copia hasta el proximo sync.'
read -r -p 'Presiona Enter para cerrar...' _ || true
