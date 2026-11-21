#!/bin/bash
# ER diagram of the migrations' schema, in the browser.
# Each arrow leaves the FK column and lands on the exact column it references.
#   crow's foot = "many" side | bar = "one" | circle = optional FK (NULL)
#   FK with UNIQUE = one-to-one (no crow's foot)
set -e
VESPER=$(cd "$(dirname "$0")/../.." && pwd)
DATA="${VESPER_DATA_DIR:-$VESPER/users}"
SCHEMA="$DATA/db/schema.db"
HTML="$DATA/db/diagram.html"

mkdir -p "$DATA/db"
rm -f "$SCHEMA" "$SCHEMA-wal" "$SCHEMA-shm"
for f in "$VESPER/app/crate/migrations"/*.sql; do
  sqlite3 "$SCHEMA" < "$f"
done

# Own tables: skip sqlite internals and FTS5 shadow tables.
TABLES="SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'
  AND name NOT IN (SELECT m.name || s FROM sqlite_master m,
    (SELECT '_content' s UNION SELECT '_data' UNION SELECT '_docsize' UNION SELECT '_idx' UNION SELECT '_config')
    WHERE m.sql LIKE '%USING fts5%')"

DOT=$(sqlite3 "$SCHEMA" <<SQL
.mode list
.separator ''
SELECT 'digraph G { rankdir=LR; bgcolor="transparent"; nodesep=0.5; ranksep=1.4;
  node [shape=plaintext fontname="Helvetica" fontsize=11 fontcolor="#f2f4f7"];
  edge [dir=both penwidth=1.4 arrowsize=0.9];';
SELECT '"' || t.name || '" [label=<<TABLE BORDER="1" COLOR="#3a3f4b" CELLBORDER="0" CELLSPACING="0" CELLPADDING="5" BGCOLOR="#15181d">'
  || '<TR><TD BGCOLOR="#2a2440" ALIGN="LEFT"><B>' || t.name || '</B>'
  || CASE WHEN m.sql LIKE '%USING fts5%' THEN ' <FONT COLOR="#8b93a1">(fts5)</FONT>' ELSE '' END
  || '</TD></TR>'
  || (SELECT group_concat(fila, '') FROM (
       SELECT '<TR><TD PORT="' || c.name || '" ALIGN="LEFT">'
         || CASE WHEN c.pk > 0 THEN '<FONT COLOR="#f59e0b"><B>PK </B></FONT>' ELSE '' END
         || CASE WHEN EXISTS (SELECT 1 FROM pragma_foreign_key_list(t.name) f WHERE f."from" = c.name)
                 THEN '<FONT COLOR="#a78bfa"><B>FK </B></FONT>' ELSE '' END
         || c.name || ' <FONT COLOR="#8b93a1">' || CASE WHEN c.type = '' THEN 'TEXT' ELSE c.type END
         || CASE WHEN c."notnull" = 0 AND c.pk = 0 THEN '?' ELSE '' END || '</FONT></TD></TR>' AS fila
       FROM pragma_table_info(t.name) c ORDER BY c.cid))
  || '</TABLE>>];'
FROM ($TABLES) t JOIN sqlite_master m ON m.name = t.name;
SELECT '"' || t.name || '":"' || f."from" || '":e -> "' || f."table" || '":"' || f."to" || '":w'
  || ' [arrowtail=' || CASE WHEN EXISTS (
       SELECT 1 FROM pragma_index_list(t.name) i
       WHERE i."unique" = 1 AND (SELECT count(*) FROM pragma_index_info(i.name)) = 1
         AND (SELECT name FROM pragma_index_info(i.name)) = f."from")
     THEN 'teeodot' ELSE 'crow' END
  || ' arrowhead=' || CASE WHEN c."notnull" = 1 OR c.pk > 0 THEN 'tee' ELSE 'teeodot' END
  || ' color="' || substr('#a78bfa#34d399#f59e0b#60a5fa#f472b6#f87171#2dd4bf#facc15',
                          ((dense_rank() OVER (ORDER BY f."table") - 1) % 8) * 7 + 1, 7) || '"'
  || CASE WHEN c."notnull" = 0 AND c.pk = 0 THEN ' style=dashed' ELSE '' END || '];'
FROM ($TABLES) t, pragma_foreign_key_list(t.name) f
JOIN pragma_table_info(t.name) c ON c.name = f."from";
SELECT '}';
SQL
)

cat > "$HTML" <<EOF
<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>vesper · DB diagram</title>
<style>
body{margin:0;padding:16px;background:#0d0f12;color:#f2f4f7;font-family:sans-serif}
h1{font-size:16px;font-weight:600;color:#a78bfa;margin:0 0 4px}
p{font-size:13px;color:#8b93a1;margin:0 0 12px}
#canvas{overflow:auto}
#canvas svg{max-width:none}
</style></head>
<body><h1>vesper · schema ($(ls "$VESPER/app/crate/migrations" | tr '\n' ' '))</h1>
<p>Arrow: FK column → referenced column. Crow's foot = many · bar = one · circle + dashed line = optional FK · <b>?</b> = nullable</p>
<div id="canvas">Loading…</div>
<script type="text/plain" id="dot">
$DOT
</script>
<script type="module">
import { instance } from 'https://cdn.jsdelivr.net/npm/@viz-js/viz@3/+esm';
const viz = await instance();
const canvas = document.getElementById('canvas');
canvas.replaceChildren(viz.renderSVGElement(document.getElementById('dot').textContent));
</script></body></html>
EOF
echo "Diagram: $HTML"
xdg-open "$HTML" >/dev/null 2>&1 &
