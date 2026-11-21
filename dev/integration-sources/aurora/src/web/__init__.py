"""Búsqueda y extracción web para las tools de Aurora.

La cadena de proveedores es la razón de ser de este módulo: buscar en pestaña
real es lo más parecido a lo que haría el usuario (hereda sesión, ve JS), pero
es también lo que un captcha puede cortar. Cuando eso pasa, `ddgs` responde
igual sin navegador. Cada intento se reporta, así que si algo falla siempre se
sabe cuál y por qué en vez de recibir un "no encontré nada".
"""

from __future__ import annotations

from typing import Any

from .providers.base import ProveedorBusqueda, ProveedorExtraccion
from .providers.cdp import BusquedaCdp, ExtraccionCdp
from .providers.ddgs import BusquedaDdgs
from .providers.http import ExtraccionHttp


def _cadena_busqueda(preferido: str | None) -> list[ProveedorBusqueda]:
    cadena: list[ProveedorBusqueda] = [
        BusquedaCdp("duckduckgo"), BusquedaCdp("google"), BusquedaDdgs(),
    ]
    if not preferido:
        return cadena
    clave = preferido.strip().lower()
    elegidos = [p for p in cadena if p.nombre() == clave or p.nombre().endswith(f":{clave}")]
    # El preferido primero, pero sin perder los otros como respaldo.
    return elegidos + [p for p in cadena if p not in elegidos] if elegidos else cadena


async def buscar(query: str, limite: int = 5, proveedor: str | None = None) -> dict[str, Any]:
    query = str(query or "").strip()
    if not query:
        return {"ok": False, "error": "query vacía"}
    limite = max(1, min(20, int(limite or 5)))
    intentos: list[dict] = []
    for prov in _cadena_busqueda(proveedor):
        if not await prov.disponible():
            intentos.append({"proveedor": prov.nombre(), "error": "no disponible"})
            continue
        salida = await prov.buscar(query, limite)
        if salida.get("ok"):
            salida["intentos"] = intentos
            return salida
        intentos.append({"proveedor": prov.nombre(), "error": salida.get("error")})
    return {
        "ok": False,
        "error": "ningún proveedor de búsqueda pudo responder",
        "intentos": intentos,
    }


async def extraer(url: str, **kwargs) -> dict[str, Any]:
    url = str(url or "").strip()
    if not url.startswith(("http://", "https://")):
        return {"ok": False, "error": "se requiere una URL http(s) completa"}
    intentos: list[dict] = []
    cdp: ProveedorExtraccion = ExtraccionCdp()
    if await cdp.disponible():
        salida = await cdp.extraer(url, **kwargs)
        if salida.get("ok"):
            return salida
        intentos.append({"proveedor": "cdp", "error": salida.get("error")})
    # Sin CDP (o si el navegador falló): fetch directo. Sin cookies ni JS, pero para
    # páginas públicas de texto alcanza y no corta el flujo del usuario.
    salida = await ExtraccionHttp().extraer(url, **kwargs)
    if salida.get("ok"):
        if intentos:
            salida["intentos"] = intentos
        return salida
    intentos.append({"proveedor": "http", "error": salida.get("error")})
    return {"ok": False, "error": "no se pudo extraer la página", "intentos": intentos}
