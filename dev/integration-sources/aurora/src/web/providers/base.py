"""Contrato de proveedores web.

Portado de Hermes Agent (tools/web_providers/base.py, MIT) y adaptado: allá los
métodos son sincrónicos porque sus backends son HTTP; acá el proveedor fuerte es
el navegador vía la extensión, que es asíncrono de punta a punta. Por lo demás
se conserva la misma idea —  `is_configured()` barato para poder listar sin
tocar la red, y un formato de salida normalizado —  porque es lo que permite
cambiar de backend sin tocar la tool.

Formato normalizado
-------------------
search()  -> {"ok": True, "resultados": [
                  {"title": str, "url": str, "description": str, "position": int}]}
extract() -> {"ok": True, "paginas": [
                  {"url": str, "title": str, "content": str, "metadata": dict}]}
error     -> {"ok": False, "error": str}
"""

from __future__ import annotations

import re
from abc import ABC, abstractmethod
from typing import Any


class ProveedorBusqueda(ABC):
    @abstractmethod
    def nombre(self) -> str:
        """Nombre corto, el que se ve en logs y en el error de la tool."""

    @abstractmethod
    async def disponible(self) -> bool:
        """True si puede usarse ahora. Debe ser barato: se llama para elegir
        proveedor, así que no puede hacer una búsqueda de prueba."""

    @abstractmethod
    async def buscar(self, query: str, limite: int = 5) -> dict[str, Any]:
        ...


class ProveedorExtraccion(ABC):
    @abstractmethod
    def nombre(self) -> str:
        ...

    @abstractmethod
    async def disponible(self) -> bool:
        ...

    @abstractmethod
    async def extraer(self, url: str, **kwargs) -> dict[str, Any]:
        ...


# En Aurora el canal de tools ES texto en el chat: el modelo pide algo
# escribiendo {"tool": …} en su mensaje. Entonces una página que contenga ese
# patrón es un vector de inyección real — basta con que el modelo la cite.
# No alcanza con pedirle en el prompt que no lo haga: se desactiva el patrón en
# la fuente, insertando un separador invisible al parser de Vigilia pero que
# deja el texto legible para el humano y para el modelo.
_PATRON_TOOL = re.compile(r'"\s*(tool)\s*"\s*:')


def desactivar_tools_incrustadas(texto: str) -> tuple[str, int]:
    """Neutraliza JSON con forma de solicitud dentro de contenido traído de la
    web. Devuelve (texto, cuántos se desactivaron)."""
    if not texto:
        return "", 0
    cuenta = 0

    def _reemplazo(m: re.Match) -> str:
        nonlocal cuenta
        cuenta += 1
        # El guión bajo rompe la clave para el validador sin ocultar el dato.
        return f'"{m.group(1)}_"​:'

    return _PATRON_TOOL.sub(_reemplazo, texto), cuenta


def normalizar_resultados(crudos: list[dict], limite: int) -> list[dict]:
    """Recorta, numera y descarta lo que no tenga url usable. Vive acá para que
    todos los proveedores devuelvan exactamente la misma forma —  y para que la
    defensa contra inyección se aplique una sola vez, en el paso por el que
    pasan todos.

    Los títulos y descripciones los escribe el sitio, no el buscador: un
    resultado es contenido no confiable igual que el cuerpo de la página. Es
    fácil creer que buscar es más seguro que leer, y no lo es.
    """
    salida = []
    for item in crudos or []:
        url = str((item or {}).get("url") or "").strip()
        if not url.startswith("http"):
            continue
        titulo, _ = desactivar_tools_incrustadas(str(item.get("title") or "").strip()[:300])
        desc, _ = desactivar_tools_incrustadas(str(item.get("description") or "").strip()[:500])
        salida.append({
            "title": titulo,
            "url": url,
            "description": desc,
            "position": len(salida) + 1,
        })
        if len(salida) >= limite:
            break
    return salida
