"""Bundle del design kit: resuelve la cascada de @import de ui/aurora-globals/ui.css
en un solo archivo.

El waterfall de ~55 @import (descubrimiento serial, cada uno render-blocking,
sin cache por `no_store`) es el costo real de carga de la UI —lo paga cada
apertura de tab y de sidepanel—. Este módulo lo aplana server-side:

- official (:7779): se sirve con Cache-Control immutable; el ?v= del <link> lo
  busta. El bundle se arma una vez y vive en memoria hasta reiniciar el proceso.
- labs=True queda como variante no-store/mtime-aware sin montar (Labs vive en
  el mismo proceso ahora); se conserva por si algún consumidor futuro la pide.

ui/aurora-globals/ui.css queda intacto en disco: sigue siendo la lista fuente
de imports y se puede cargar directo. Este bundle es aditivo.
"""
from __future__ import annotations

import pathlib
import re

from litestar import Response, get
from litestar.datastructures import CacheControlHeader

ROOT_DIR = pathlib.Path(__file__).resolve().parent.parent
ENTRY = ROOT_DIR / "ui" / "aurora-globals" / "ui.css"

_IMPORT_RE = re.compile(r"""@import\s+(?:url\(\s*)?["']([^"']+)["']\s*\)?\s*;""")

_cache: dict = {"css": None, "sig": None}


def _resolve(path: pathlib.Path, seen: set[pathlib.Path], deps: list[pathlib.Path]) -> str:
    path = path.resolve()
    if path in seen:  # dedup: tokens.css se importa varias veces
        return ""
    seen.add(path)
    if not path.is_file():
        return f"/* ui-bundle: falta {path.name} */\n"
    deps.append(path)
    src = path.read_text(encoding="utf-8")
    out: list[str] = []
    pos = 0
    for m in _IMPORT_RE.finditer(src):
        out.append(src[pos:m.start()])
        ref = m.group(1).split("?", 1)[0].split("#", 1)[0]
        out.append(_resolve(path.parent / ref, seen, deps))
        pos = m.end()
    out.append(src[pos:])
    return f"/* --- {path.name} --- */\n" + "".join(out)


def _fresh(sig: list[tuple[str, int]]) -> bool:
    try:
        return all(pathlib.Path(p).stat().st_mtime_ns == mt for p, mt in sig)
    except OSError:
        return False


def build_bundle(check_mtime: bool) -> str:
    cached = _cache["css"]
    if cached is not None and (not check_mtime or _fresh(_cache["sig"])):
        return cached
    deps: list[pathlib.Path] = []
    css = _resolve(ENTRY, set(), deps)
    _cache["css"] = css
    _cache["sig"] = [(str(p), p.stat().st_mtime_ns) for p in deps]
    return css


def css_bundle_route(*, labs: bool):
    check_mtime = labs
    cc = (
        CacheControlHeader(no_store=True)
        if labs
        else CacheControlHeader(public=True, max_age=31_536_000, immutable=True)
    )

    @get("/ui-kit.css", cache_control=cc, sync_to_thread=False)
    def _ui_kit() -> Response:
        return Response(build_bundle(check_mtime), media_type="text/css")

    return _ui_kit


if __name__ == "__main__":  # ponytail: check mínimo del resolver
    out = build_bundle(check_mtime=False)
    assert "--- ui.css ---" in out
    assert "--- tokens.css ---" in out
    assert out.count("--- tokens.css ---") == 1, "tokens.css debe inlinearse una sola vez"
    assert "@import" not in out, "no deben quedar @import sin resolver"
    assert "--- navigator.css ---" in out, "cascada profunda resuelta"
    assert "--- ai-chat.messages.css ---" in out, "@import anidado resuelto"
    print(f"ui-bundle OK — {len(out):,} bytes, "
          f"{out.count('/* --- ')} archivos")
