"""Parser estricto de JSON Family, independiente de proveedores y del DOM."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from typing import Any


_TOOL_HINT = re.compile(r'["\']?tool["\']?\s*:', re.IGNORECASE)


class StrictJSONError(ValueError):
    pass


def _strict_object(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for key, value in pairs:
        if key in result:
            raise StrictJSONError(f'Clave JSON duplicada: "{key}"')
        result[key] = value
    return result


def _invalid_constant(value: str) -> None:
    raise StrictJSONError(f'Constante JSON no válida: {value}')


def _loads_strict(raw: str) -> Any:
    return json.loads(
        raw,
        object_pairs_hook=_strict_object,
        parse_constant=_invalid_constant,
    )


@dataclass(slots=True)
class ParseResult:
    detected: bool = False
    calls: list[dict[str, Any]] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)
    prefix: str = ""
    blocks: list[str] = field(default_factory=list)

    def public(self) -> dict[str, Any]:
        return {
            "detected": self.detected,
            "calls": self.calls,
            "errors": self.errors,
            "prefix": self.prefix,
            "blocks": self.blocks,
        }


def _envelope(value: Any) -> tuple[dict[str, Any] | None, str | None]:
    if not isinstance(value, dict):
        return None, "Cada bloque debe contener un único objeto JSON."
    extra = [key for key in value if key not in {"tool", "args"}]
    if extra:
        return None, f"Claves superiores no permitidas: {', '.join(extra)}."
    tool = value.get("tool")
    args = value.get("args")
    if not isinstance(tool, str) or not tool.strip():
        return None, '"tool" debe ser un string no vacío.'
    if not isinstance(args, dict):
        return None, '"args" debe ser un objeto JSON.'
    return {"tool": tool.strip(), "args": args}, None


def _final_fences(source: str) -> tuple[list[tuple[str, str, int]], str, list[str]]:
    """Extrae solamente el grupo contiguo de fences situado al final."""
    lines = source.splitlines(keepends=True)
    clean = [line.rstrip("\r\n").strip() for line in lines]
    offsets: list[int] = []
    offset = 0
    for line in lines:
        offsets.append(offset)
        offset += len(line)

    index = len(lines) - 1
    while index >= 0 and not clean[index]:
        index -= 1
    if index < 0 or clean[index] != "```":
        return [], source, []

    found: list[tuple[str, str, int]] = []
    while index >= 0 and clean[index] == "```":
        end = index
        start = end - 1
        kind = None
        while start >= 0:
            marker = clean[start].lower()
            # Cualquier apertura ``` (sola, ```json, o con OTRO lenguaje como
            # ```python/```js) cierra la búsqueda del fence. Antes sólo
            # ```json/``` contaban como apertura válida: un bloque de código
            # normal en cualquier otro lenguaje (```python, ```bash, ...) que
            # fuera el ÚLTIMO del mensaje disparaba "Fence final sin apertura
            # correspondiente." — un error falso sobre una respuesta sin
            # ninguna tool, sólo código. Se trata como "plain" salvo que su
            # contenido tenga pinta real de tool (_TOOL_HINT).
            if marker.startswith("```"):
                lang = marker[3:].strip()
                kind = "json" if lang == "json" else "plain"
                break
            start -= 1
        if start < 0 or kind is None:
            return [], source, ["Fence final sin apertura correspondiente."]
        raw = "".join(lines[start + 1:end]).strip()
        if kind == "plain" and not _TOOL_HINT.search(raw):
            # Bloque de código de un lenguaje cualquiera, sin pinta de tool
            # (```tool":... nunca aparecería en Python/JS real): no es una
            # tool rota, es código — ignorar como si no hubiera fence final.
            return [], source, []
        found.insert(0, (kind, raw, offsets[start]))
        index = start - 1
        while index >= 0 and not clean[index]:
            index -= 1
        if index < 0 or clean[index] != "```":
            break

    prefix_at = found[0][2] if found else len(source)
    return found, source[:prefix_at], []


def _tool_sin_fences(trimmed: str) -> tuple[dict[str, Any] | None, str]:
    """Rescata una tool que el proveedor emitió sin los fences ```json.

    ChatGPT a veces renderiza la tool dentro de un widget CodeMirror en vez de
    un bloque de código markdown. Capturado en vivo (conversación M4M-P2), el
    turno se veía como una franja oscura casi vacía —CodeMirror virtualiza y
    no montaba ni una línea— pero el DOM tenía el objeto entero:

        innerText      2.005 chars
        lineasMontadas 0
        JSON.parse()   OK, llaves balanceadas, termina en }

    El texto empezaba con la palabra "JSON" en una línea y seguía con
    {"tool":"bash","args":{...}}. Sin fences, `_final_fences` no encontraba
    nada y el turno moría en detected:false: la tool no se ejecutaba y el
    usuario veía al proveedor colgado, sin error ni reintento.

    El contenido está completo y es parseable, así que se recupera en vez de
    descartarlo. Se exige que el objeto sea lo ÚLTIMO del mensaje y que tenga
    forma de tool: cualquier JSON documental que el modelo cite a mitad de una
    explicación no llega hasta acá.
    """
    if not trimmed.endswith("}") or not _TOOL_HINT.search(trimmed):
        return None, trimmed

    # Retroceder hasta la apertura que balancea la última llave, ignorando las
    # que viven dentro de strings (los comandos bash traen { } y comillas
    # escapadas en abundancia).
    profundidad = 0
    en_cadena = False
    escapado = False
    inicio = -1
    for posicion in range(len(trimmed) - 1, -1, -1):
        caracter = trimmed[posicion]
        if en_cadena:
            # Se recorre al revés: un carácter está escapado si lo precede un
            # número impar de barras invertidas.
            if caracter == '"':
                barras = 0
                anterior = posicion - 1
                while anterior >= 0 and trimmed[anterior] == "\\":
                    barras += 1
                    anterior -= 1
                if barras % 2 == 0:
                    en_cadena = False
            continue
        if caracter == '"':
            en_cadena = True
        elif caracter == "}":
            profundidad += 1
        elif caracter == "{":
            profundidad -= 1
            if profundidad == 0:
                inicio = posicion
                break
    if inicio < 0:
        return None, trimmed

    try:
        value = _loads_strict(trimmed[inicio:])
    except (json.JSONDecodeError, StrictJSONError, RecursionError):
        return None, trimmed

    call, error = _envelope(value)
    if error or not call:
        return None, trimmed
    return call, trimmed[:inicio].rstrip()


def parse_final(text: str) -> ParseResult:
    source = str(text or "")
    fences, prefix, malformed = _final_fences(source)
    result = ParseResult(prefix=prefix, errors=list(malformed), blocks=[raw for _, raw, _ in fences])
    unrelated = 0

    for kind, raw, _ in fences:
        try:
            value = _loads_strict(raw)
        except (json.JSONDecodeError, StrictJSONError, RecursionError) as exc:
            # Un fence ``` sin json explícito con {"tool":...} roto adentro
            # (comillas faltantes, llave sin cerrar) es un intento de tool
            # mal armado, no código — igual que ```json, debe avisarle al LLM
            # que se equivocó en vez de ignorarlo en silencio. _final_fences
            # ya filtró el caso limpio (código real sin _TOOL_HINT nunca llega
            # con kind="plain" hasta acá salvo que tenga esa pinta).
            if _TOOL_HINT.search(raw):
                detail = exc.msg if isinstance(exc, json.JSONDecodeError) else str(exc)
                result.errors.append(f"JSON de tool inválido: {detail}.")
            elif kind == "json":
                unrelated += 1
            else:
                return ParseResult(prefix=source)
            continue

        looks_like_tool = isinstance(value, dict) and ("tool" in value or "args" in value)
        if kind == "plain" and not looks_like_tool:
            return ParseResult(prefix=source)
        if not looks_like_tool:
            unrelated += 1
            continue
        call, error = _envelope(value)
        if error:
            result.errors.append(error)
        elif call:
            result.calls.append(call)

    if unrelated and (result.calls or result.errors):
        result.errors.append("El grupo final mezcla tools con bloques JSON ajenos.")

    if not fences and not result.errors:
        trimmed = source.strip()
        opening = trimmed.lower().rfind("```json")
        if opening >= 0 and "```" not in trimmed[opening + 7:]:
            if _TOOL_HINT.search(trimmed[opening + 7:]):
                result.errors.append("Bloque JSON de tool incompleto: falta el cierre ```.")
        else:
            rescatada, sobrante = _tool_sin_fences(trimmed)
            if rescatada is not None:
                # Turno recuperado: ver _tool_sin_fences.
                result.calls.append(rescatada)
                result.prefix = sobrante
            elif trimmed.startswith(("{", "[")) and _TOOL_HINT.search(trimmed):
                result.errors.append("La tool debe estar dentro de un bloque final ```json.")

    if result.errors and result.calls:
        result.errors.insert(0, "Se rechazó el grupo final completo: contiene una solicitud inválida.")
        result.calls.clear()
    result.detected = bool(result.calls or result.errors)
    return result
