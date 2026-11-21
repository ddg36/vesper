"""Proveedor DuckDuckGo vía el paquete `ddgs`.

Se usa la librería y no un scraper propio a propósito: `ddgs` (sucesor mantenido
de duckduckgo_search) ya resuelve tokens, reintentos y cambios de maquetado, que
es justo la parte que se rompe sola. Es la misma decisión que toma Hermes en su
skill de duckduckgo.

Sin API key ni cuenta. Es el camino rápido cuando no hay navegador o cuando el
buscador en pestaña se topó con un captcha.
"""

from __future__ import annotations

import asyncio
from typing import Any

from .base import ProveedorBusqueda, normalizar_resultados

TIMEOUT_S = 20


def _importar():
    """Import perezoso: `ddgs` es opcional, y Aurora tiene que arrancar igual si
    no está instalado."""
    try:
        from ddgs import DDGS  # type: ignore
        return DDGS
    except Exception:
        return None


class BusquedaDdgs(ProveedorBusqueda):
    def nombre(self) -> str:
        return "ddgs"

    async def disponible(self) -> bool:
        return _importar() is not None

    async def buscar(self, query: str, limite: int = 5) -> dict[str, Any]:
        DDGS = _importar()
        if DDGS is None:
            return {"ok": False, "error": "ddgs no está instalado (pip install ddgs)"}

        def _sync() -> list[dict]:
            with DDGS() as motor:
                return [
                    {
                        "title": r.get("title"),
                        "url": r.get("href") or r.get("url"),
                        "description": r.get("body") or r.get("description"),
                    }
                    # ddgs es sincrónico y hace red: va a un hilo para no
                    # bloquear el event loop de Litestar.
                    for r in motor.text(query, max_results=limite)
                ]

        try:
            crudos = await asyncio.wait_for(asyncio.to_thread(_sync), timeout=TIMEOUT_S)
        except asyncio.TimeoutError:
            return {"ok": False, "error": f"ddgs: sin respuesta en {TIMEOUT_S}s"}
        except Exception as exc:
            return {"ok": False, "error": f"ddgs: {exc}"}

        resultados = normalizar_resultados(crudos, limite)
        if not resultados:
            return {"ok": False, "error": "ddgs no devolvió resultados"}
        return {"ok": True, "proveedor": "ddgs", "resultados": resultados}
