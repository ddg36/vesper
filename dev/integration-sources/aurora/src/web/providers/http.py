"""Extracción sin navegador: httpx + parser de texto mínimo.

Fallback de ExtraccionCdp cuando no hay extensión conectada. No hereda la
sesión del usuario (sin cookies) ni corre JS, pero para páginas públicas de
texto alcanza — y evita el error duro "no hay extensión conectada" cuando el
usuario solo quería leer una nota.
"""
from __future__ import annotations

import re
from html.parser import HTMLParser
from typing import Any

import httpx

from .base import ProveedorExtraccion, desactivar_tools_incrustadas

TIMEOUT_S = 20
_SKIP = {"script", "style", "noscript", "template", "svg", "head", "nav", "footer"}
_BLOQUE = {"p", "br", "div", "li", "h1", "h2", "h3", "h4", "h5", "tr", "section", "article"}


class _Texto(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self._skip = 0
        self._en_titulo = False
        self.titulo = ""
        self.trozos: list[str] = []

    def handle_starttag(self, tag: str, attrs: list) -> None:
        if tag in _SKIP:
            self._skip += 1
        elif tag == "title":
            self._en_titulo = True
        elif tag in _BLOQUE:
            self.trozos.append("\n")

    def handle_endtag(self, tag: str) -> None:
        if tag in _SKIP and self._skip:
            self._skip -= 1
        elif tag == "title":
            self._en_titulo = False

    def handle_data(self, data: str) -> None:
        if self._en_titulo:  # <title> vive dentro de <head>, que está en _SKIP
            self.titulo += data
            return
        if self._skip:
            return
        limpio = data.strip()
        if limpio:
            self.trozos.append(limpio + " ")


class ExtraccionHttp(ProveedorExtraccion):
    def nombre(self) -> str:
        return "http"

    async def disponible(self) -> bool:
        return True

    async def extraer(self, url: str, **kwargs) -> dict[str, Any]:
        timeout = min(float(kwargs.get("timeout_ms") or 20000) / 1000, 60.0)
        try:
            async with httpx.AsyncClient(
                timeout=timeout,
                follow_redirects=True,
                headers={"User-Agent": "Mozilla/5.0 (compatible; Aurora web.fetch)"},
            ) as cli:
                r = await cli.get(url)
            r.raise_for_status()
        except Exception as exc:  # noqa: BLE001
            return {"ok": False, "error": f"http: {exc}"}

        ctype = r.headers.get("content-type", "").lower()
        if not any(t in ctype for t in ("html", "xml", "text", "json")):
            return {"ok": False, "error": f"http: contenido no textual ({ctype or '?'})"}

        parser = _Texto()
        try:
            parser.feed(r.text)
        except Exception:  # noqa: BLE001
            pass
        texto = "".join(parser.trozos)
        texto = re.sub(r"[ \t]{2,}", " ", texto)
        texto = re.sub(r"\n{3,}", "\n\n", texto).strip()
        if not texto:
            return {"ok": False, "error": f"http: {url} sin texto extraíble (¿login o JS?)"}

        limpio, desactivadas = desactivar_tools_incrustadas(texto)
        return {
            "ok": True,
            "proveedor": "http",
            "tools_desactivadas": desactivadas,
            "paginas": [{
                "url": str(r.url),
                "title": parser.titulo.strip(),
                "content": limpio,
            }],
        }
