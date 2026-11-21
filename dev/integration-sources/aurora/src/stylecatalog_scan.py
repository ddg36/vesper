import pathlib
import re
import time

from litestar import get

# UI_DIR se recalcula acá (no se importa de main.py) para no crear un import
# circular: main.py es quien importa este modulo como feature opcional.
UI_DIR = pathlib.Path(__file__).resolve().parent.parent / "ui"
COMPONENTS_DIR = UI_DIR / "components"

# Cubre 'export function Nombre(' y 'export const Nombre = ...' (arrow, memo(),
# etc). Solo nombres PascalCase: son los que en este codebase son componentes
# Preact reales, no helpers internos (cx, autoSize, blockGlyph...).
EXPORT_RE = re.compile(r"^export\s+(?:function|const)\s+([A-Z][A-Za-z0-9_]*)", re.MULTILINE)


@get("/stylecatalog/scan-components")
async def scan_components() -> dict:
    if not COMPONENTS_DIR.is_dir():
        return {"ok": False, "error": f"No existe {COMPONENTS_DIR}"}
    components = []
    files_scanned = 0
    for path in sorted(COMPONENTS_DIR.rglob("*.js")):
        files_scanned += 1
        try:
            text = path.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        rel = path.relative_to(UI_DIR).as_posix()
        for match in EXPORT_RE.finditer(text):
            components.append({"name": match.group(1), "file": rel})
    return {
        "ok": True,
        "scanned_at": time.time(),
        "files_scanned": files_scanned,
        "components": components,
    }


STYLECATALOG_ROUTES = [scan_components]
