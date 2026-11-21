"""Validación de sintaxis para artefactos de UI Studio.

El contrato de `edit` en ui_studio permite reemplazar fragmentos exactos sin
reescribir el artefacto completo. Pero un edit válido desde el punto de vista
del "string reemplazado" puede romper la sintaxis del lenguaje: dejar una
llave abierta, cerrar un paréntesis de más, romper un template literal.

Cuando eso pasa, el preview queda en blanco sin decir por qué, y el usuario
(y la IA) tienen que adivinar dónde se rompió. Este módulo valida ANTES de
escribir, devuelve la línea/columna exacta del error y evita que el save
pise el artefacto bueno con uno roto.

Diseño:
- JS: `node --check` sobre un archivo temporal. Es un parser real, atrapa
  errores que un balance de llaves no ve. Si Node no está disponible, cae a
  un chequeo de balance de delimitadores como red de seguridad.
- CSS: balance de `{ }`, `( )`, `[ ]` fuera de strings y comentarios, más
  detección de strings/comentarios sin cerrar.
- HTML: los tags abiertos/cerrados se cuentan en un stack básico ignorando
  void elements.
"""
from __future__ import annotations

import json
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

_NODE = shutil.which("node") or shutil.which("node.exe")

# Tipos de error devueltos: para el mensaje final y para que la IA decida.
ERROR_JS = "js_syntax"
ERROR_CSS = "css_syntax"
ERROR_HTML = "html_syntax"

# ---------------------------------------------------------------------------
# JS
# ---------------------------------------------------------------------------

# Node emite errores con este formato (v20+):
#   /tmp/x.js:12
#       const a = {
#             ^
#   SyntaxError: Unexpected token '{'
#   ...
_NODE_LOC_RE = re.compile(r"^.+?:(\d+)$", re.MULTILINE)
_NODE_MSG_RE = re.compile(r"^(SyntaxError|ReferenceError|TypeError|Error): (.+)$", re.MULTILINE)


def _js_brace_balance(source: str) -> tuple[bool, str, int]:
    """Chequeo de respaldo si node no está. Ignora strings y comentarios."""
    depth = {'{': 0, '(': 0, '[': 0}
    closing = {'}': '{', ')': '(', ']': '['}
    i = 0
    n = len(source)
    line = 1
    while i < n:
        c = source[i]
        if c == '\n':
            line += 1
            i += 1
            continue
        # Comentarios
        if c == '/' and i + 1 < n and source[i + 1] == '/':
            while i < n and source[i] != '\n': i += 1
            continue
        if c == '/' and i + 1 < n and source[i + 1] == '*':
            i += 2
            while i + 1 < n and not (source[i] == '*' and source[i + 1] == '/'):
                if source[i] == '\n': line += 1
                i += 1
            i += 2
            continue
        # Strings
        if c in ('"', "'", '`'):
            quote = c
            i += 1
            while i < n:
                if source[i] == '\\': i += 2; continue
                if source[i] == '\n': line += 1
                if source[i] == quote: break
                i += 1
            i += 1
            continue
        if c in depth:
            depth[c] += 1
        elif c in closing:
            opener = closing[c]
            if depth[opener] <= 0:
                return False, f"cierre '{c}' sin apertura previa", line
            depth[opener] -= 1
        i += 1
    for opener, count in depth.items():
        if count > 0:
            closer = {'{': '}', '(': ')', '[': ']'}[opener]
            return False, f"{count} '{opener}' sin cerrar (falta '{closer}')", line
    return True, "", 0


def validate_js(source: str) -> dict:
    """Valida JS con `node --check` y devuelve {ok, error, line, column}.

    Si node no está disponible, cae al balance de delimitadores (menos preciso
    pero no bloquea nada: mejor un chequeo básico que ninguno).
    """
    value = str(source or "")
    if not value.strip():
        return {"ok": True}
    if _NODE:
        try:
            with tempfile.NamedTemporaryFile("w", suffix=".js", delete=False, encoding="utf-8") as tmp:
                tmp.write(value)
                tmp_path = Path(tmp.name)
            try:
                proc = subprocess.run(
                    [_NODE, "--check", str(tmp_path)],
                    capture_output=True, text=True, timeout=8,
                )
                if proc.returncode == 0:
                    return {"ok": True}
                stderr = proc.stderr or ""
                loc = _NODE_LOC_RE.search(stderr)
                msg = _NODE_MSG_RE.search(stderr)
                line = int(loc.group(1)) if loc else 0
                error = (msg.group(2) if msg else stderr.splitlines()[-1] if stderr else "error de sintaxis")
                return {
                    "ok": False,
                    "error": error.strip(),
                    "kind": ERROR_JS,
                    "line": line,
                    "column": 0,
                }
            finally:
                try: tmp_path.unlink()
                except OSError: pass
        except (OSError, subprocess.SubprocessError):
            pass
    # Fallback: balance de delimitadores
    ok, error, line = _js_brace_balance(value)
    return {"ok": True} if ok else {"ok": False, "error": error, "kind": ERROR_JS, "line": line, "column": 0}


# ---------------------------------------------------------------------------
# CSS
# ---------------------------------------------------------------------------


def validate_css(source: str) -> dict:
    """Balance de llaves/parentesis/corchetes, ignorando strings y comentarios."""
    value = str(source or "")
    if not value.strip():
        return {"ok": True}
    stack: list[tuple[str, int]] = []
    closers = {"}": "{", ")": "(", "]": "["}
    line = 1
    i = 0
    n = len(value)
    while i < n:
        c = value[i]
        if c == '\n':
            line += 1; i += 1; continue
        if c == '/' and i + 1 < n and value[i + 1] == '*':
            i += 2
            while i + 1 < n and not (value[i] == '*' and value[i + 1] == '/'):
                if value[i] == '\n': line += 1
                i += 1
            i += 2; continue
        if c in ('"', "'"):
            quote = c; i += 1
            while i < n:
                if value[i] == '\\': i += 2; continue
                if value[i] == '\n': line += 1
                if value[i] == quote: break
                i += 1
            i += 1; continue
        if c in '{[(': stack.append((c, line))
        elif c in closers:
            if not stack or stack[-1][0] != closers[c]:
                return {"ok": False, "error": f"cierre '{c}' sin apertura correspondiente", "kind": ERROR_CSS, "line": line, "column": 0}
            stack.pop()
        i += 1
    if stack:
        opener, open_line = stack[-1]
        closer = {'{': '}', '[': ']', '(': ')'}[opener]
        return {"ok": False, "error": f"'{opener}' sin cerrar (falta '{closer}')", "kind": ERROR_CSS, "line": open_line, "column": 0}
    return {"ok": True}


# ---------------------------------------------------------------------------
# HTML
# ---------------------------------------------------------------------------

_VOID_TAGS = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"}
_TAG_RE = re.compile(r"<(/?)([a-zA-Z][a-zA-Z0-9-]*)([^>]*)>", re.MULTILINE)


def validate_html(source: str) -> dict:
    value = str(source or "")
    if not value.strip():
        return {"ok": True}
    stack: list[tuple[str, int]] = []
    line_for_offset = lambda idx: value.count('\n', 0, idx) + 1
    for m in _TAG_RE.finditer(value):
        closing, name, attrs = m.group(1) == '/', m.group(2).lower(), m.group(3)
        if name in _VOID_TAGS or attrs.rstrip().endswith('/'):
            continue
        line = line_for_offset(m.start())
        if not closing:
            stack.append((name, line))
        else:
            if not stack or stack[-1][0] != name:
                return {"ok": False, "error": f"</{name}> sin <{name}> correspondiente", "kind": ERROR_HTML, "line": line, "column": 0}
            stack.pop()
    if stack:
        name, open_line = stack[-1]
        return {"ok": False, "error": f"<{name}> sin cerrar", "kind": ERROR_HTML, "line": open_line, "column": 0}
    return {"ok": True}


def validate_artifact(kind: str, *, js: str | None = None, css: str | None = None, html: str | None = None) -> dict:
    """Valida el artefacto según su tipo. Devuelve el primer error encontrado.

    kind: 'component' | 'view' | 'page'. Para componente/vista valida js+css;
    para página valida html.
    """
    if kind in ("component", "view"):
        for field, value in (("js", js), ("css", css)):
            if value is None:
                continue
            result = validate_js(value) if field == "js" else validate_css(value)
            if not result.get("ok"):
                return {**result, "field": field}
        return {"ok": True}
    if kind == "page":
        result = validate_html(html or "")
        if not result.get("ok"):
            return {**result, "field": "html"}
        return {"ok": True}
    return {"ok": True}
