"""Ejecuta las tools que pidió un LLM de la nube, a través de Pi.

Cada turno: parsear el texto final → ejecutar cada call contra `pi_tools` →
emitir eventos de progreso → devolver el feedback que el LLM lee para seguir.

Sin sondeos: `pi_tools.execute` ya entrega actualizaciones por callback, y el
router las reenvía por SSE.
"""

from __future__ import annotations

import asyncio
import logging
import time

import pi_tools

from .parser import parse_final

log = logging.getLogger("aurora.agentic")

# Un turno no puede crecer sin límite: el feedback vuelve al LLM como prompt.
MAX_FEEDBACK_CHARS = 24_000
MAX_RESULT_CHARS = 8_000

_EN_CURSO: dict[str, asyncio.Task] = {}


def _texto_resultado(result: dict) -> str:
    """Saca el texto legible de lo que devolvió la tool."""
    if not isinstance(result, dict):
        return str(result or "")
    for clave in ("output", "text", "content", "error"):
        valor = result.get(clave)
        if isinstance(valor, str) and valor.strip():
            return valor
        if isinstance(valor, list):  # content estilo MCP: [{type,text}]
            trozos = [
                t.get("text", "") for t in valor
                if isinstance(t, dict) and t.get("text")
            ]
            if trozos:
                return "\n".join(trozos)
    data = result.get("data")
    return str(data) if data is not None else ""


def _recortar(texto: str, limite: int) -> str:
    if len(texto) <= limite:
        return texto
    sobra = len(texto) - limite
    return f"{texto[:limite]}\n… [Aurora recortó {sobra} caracteres]"


def _etiqueta_tiempo(ms: float | None) -> str:
    if not ms:
        return ""
    return f"{ms / 1000:.1f}s" if ms >= 1000 else f"{int(ms)}ms"


def _feedback(entries: list[dict]) -> str:
    """El prompt de continuación: qué pasó con cada tool, en orden."""
    partes: list[str] = []
    for entry in entries:
        if entry["kind"] == "parse_error":
            partes.append(f"[tool-request ERROR]\n{entry['error']}")
            continue
        if entry["kind"] != "tool_result":
            continue
        result = entry["result"]
        fallo = bool(result.get("is_error") or result.get("ok") is False)
        meta = ["ERROR" if fallo else "OK"]
        tiempo = _etiqueta_tiempo(entry.get("elapsedMs"))
        if tiempo:
            meta.append(tiempo)
        etiqueta = f"[tool:{entry['call']['tool']} {' · '.join(meta)}]"
        partes.append(f"{etiqueta}\n{_recortar(_texto_resultado(result), MAX_RESULT_CHARS)}")
    return _recortar("\n\n".join(partes), MAX_FEEDBACK_CHARS)


async def _emitir(on_event, evento: dict) -> None:
    if not on_event:
        return
    try:
        resultado = on_event(evento)
        if asyncio.iscoroutine(resultado):
            await resultado
    except Exception:  # el progreso nunca puede tumbar la ejecución
        log.debug("on_event falló", exc_info=True)


async def procesar(
    texto: str,
    *,
    request_id: str,
    usuario_id: int | None = None,
    origin: dict | None = None,
    on_event=None,
) -> dict:
    """Parsea `texto`, ejecuta sus tools por Pi y devuelve el resultado del turno.

    Forma de salida (la que esperan `cloud.js` y `cloud-duo.js`):
        {ok, kind, parsed:{calls,errors}, entries:[...], feedback}
    """
    parsed = parse_final(texto)
    base = {"ok": True, "requestId": request_id, "parsed": parsed.public()}

    if not parsed.detected:
        return {**base, "kind": "not_tool", "entries": [], "feedback": ""}

    # Errores de formato: no se ejecuta nada, el LLM tiene que corregir.
    if parsed.errors:
        entries = [{"kind": "parse_error", "error": e} for e in parsed.errors]
        return {
            **base, "kind": "parse_error", "entries": entries,
            "feedback": _feedback(entries),
        }

    entries: list[dict] = []
    owner = {"usuario_id": usuario_id, "origin": origin or {}}

    for indice, call in enumerate(parsed.calls):
        marco = {"index": indice, "toolName": call["tool"], "args": call["args"]}
        await _emitir(on_event, {"type": "tool_execution_start", **marco})

        async def on_update(parcial, _marco=marco):
            await _emitir(on_event, {
                "type": "tool_execution_update", **_marco,
                "partialResult": parcial,
                "text": _texto_resultado(parcial) if isinstance(parcial, dict) else str(parcial or ""),
            })

        inicio = time.perf_counter()
        try:
            result = await pi_tools.execute(
                call["tool"], call["args"],
                call_id=f"{request_id}-{indice}", owner=owner, on_update=on_update,
            )
        except asyncio.CancelledError:
            ms = (time.perf_counter() - inicio) * 1_000
            await _emitir(on_event, {
                "type": "tool_execution_end", **marco,
                "text": "Cancelado por el usuario.", "isError": True, "elapsedMs": ms,
            })
            raise
        except Exception as exc:
            log.warning("tool %s falló: %s", call["tool"], exc)
            result = {"ok": False, "is_error": True, "output": f"Error interno: {exc}"}

        ms = (time.perf_counter() - inicio) * 1_000
        fallo = bool(result.get("is_error") or result.get("ok") is False)
        await _emitir(on_event, {
            "type": "tool_execution_end", **marco,
            "text": _recortar(_texto_resultado(result), MAX_RESULT_CHARS),
            "isError": fallo, "elapsedMs": ms,
        })
        entries.append({
            "kind": "tool_result", "call": call, "result": result, "elapsedMs": ms,
        })

    hubo_exito = any(
        not (e["result"].get("is_error") or e["result"].get("ok") is False)
        for e in entries if e["kind"] == "tool_result"
    )
    return {
        **base,
        "kind": "tool_result" if hubo_exito else "tool_error",
        "entries": entries,
        "feedback": _feedback(entries),
    }


def registrar_task(request_id: str, task: asyncio.Task) -> None:
    _EN_CURSO[request_id] = task
    task.add_done_callback(lambda _: _EN_CURSO.pop(request_id, None))


async def cancelar(request_id: str) -> dict:
    task = _EN_CURSO.get(request_id)
    if not task or task.done():
        return {"ok": False, "kind": "not_running"}
    task.cancel()
    return {"ok": True, "kind": "cancelled"}
