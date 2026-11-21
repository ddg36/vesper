"""Search/fetch renderizados sobre el CDP Gateway central de Aurora.

La página temporal vive en el contexto normal del navegador, por lo que hereda
cookies y ejecuta JavaScript. Se cierra siempre y nunca depende del service
worker ni de ``chrome.scripting``.
"""
from __future__ import annotations

import asyncio
import json
import time
from typing import Any
from urllib.parse import quote

from browser.cdp_gateway import CdpGateway, gateway

from .base import (
    ProveedorBusqueda,
    ProveedorExtraccion,
    desactivar_tools_incrustadas,
    normalizar_resultados,
)

async def _disponible() -> bool:
    try:
        await gateway.connect()
        return True
    except Exception:
        return False


class _PaginaTemporal:
    def __init__(self, cdp: CdpGateway, timeout_ms: int = 20_000) -> None:
        self.cdp = cdp
        self.timeout = max(3.0, min(60.0, float(timeout_ms) / 1000))
        self.target_id: str | None = None
        self.session_id: str | None = None

    async def __aenter__(self) -> "_PaginaTemporal":
        created = await self.cdp.request("Target.createTarget", {
            "url": "about:blank", "background": True,
        })
        self.target_id = str(created.get("targetId") or "")
        if not self.target_id:
            raise RuntimeError("CDP no pudo crear la pestaña temporal")
        self.session_id = (await self.cdp.attach(self.target_id)).session_id
        await asyncio.gather(
            self.cdp.call("Page.enable", session_id=self.session_id),
            self.cdp.call("Runtime.enable", session_id=self.session_id),
        )
        return self

    async def __aexit__(self, exc_type, exc, traceback) -> None:
        if self.target_id:
            try:
                await self.cdp.request("Target.closeTarget", {"targetId": self.target_id}, timeout=5)
            except Exception:
                pass

    async def navegar(self, url: str) -> None:
        result = await self.cdp.call(
            "Page.navigate", {"url": url}, session_id=self.session_id, timeout=self.timeout,
        )
        if result.get("errorText"):
            raise RuntimeError(f"Page.navigate: {result['errorText']}")
        deadline = time.monotonic() + self.timeout
        stable, previous = 0, None
        while time.monotonic() < deadline:
            state = await self.evaluar(
                "({ready:document.readyState,text:(document.body?.innerText||'').length,url:location.href})"
            )
            signature = (state or {}).get("ready"), (state or {}).get("text"), (state or {}).get("url")
            stable = stable + 1 if signature == previous else 0
            previous = signature
            if signature[0] in ("interactive", "complete") and stable >= 2:
                await asyncio.sleep(0.25)
                return
            await asyncio.sleep(0.15)
        raise TimeoutError(f"la página no estabilizó en {self.timeout:.1f}s: {url}")

    async def evaluar(self, expression: str, *args) -> Any:
        if args:
            encoded = ",".join(json.dumps(value, ensure_ascii=False) for value in args)
            expression = f"({expression})({encoded})"
        result = await self.cdp.call("Runtime.evaluate", {
            "expression": expression, "returnByValue": True, "awaitPromise": True,
        }, session_id=self.session_id, timeout=self.timeout)
        remote = result.get("result") or {}
        if result.get("exceptionDetails"):
            raise RuntimeError(result["exceptionDetails"].get("text") or "Runtime.evaluate falló")
        return remote.get("value")

    async def esperar_selector(self, selector: str, timeout: float = 6.0) -> bool:
        deadline = time.monotonic() + min(self.timeout, timeout)
        while time.monotonic() < deadline:
            found = await self.evaluar(
                "selector => Boolean(document.querySelector(selector))", selector,
            )
            if found:
                return True
            await asyncio.sleep(0.2)
        return False


class BusquedaCdp(ProveedorBusqueda):
    def __init__(self, motor: str = "duckduckgo") -> None:
        self.motor = motor

    def nombre(self) -> str:
        return f"cdp:{self.motor}"

    async def disponible(self) -> bool:
        return await _disponible()

    async def buscar(self, query: str, limite: int = 5) -> dict[str, Any]:
        url = (
            f"https://www.google.com/search?q={quote(query)}&num={limite + 5}"
            if self.motor == "google" else f"https://duckduckgo.com/?q={quote(query)}"
        )
        script = r"""(max) => {
          const limpio = href => {
            try {
              const u = new URL(href, location.href);
              if (u.pathname === '/url') return u.searchParams.get('q') || '';
              if (/^\/l\//.test(u.pathname)) return decodeURIComponent(u.searchParams.get('uddg') || '');
              return /^https?:$/.test(u.protocol) ? u.href : '';
            } catch (_) { return ''; }
          };
          const esRuido = href => !href
            || /(^|\.)(google|duckduckgo)\.[a-z.]+\/(search|preferences|settings|policies|support|imgres)/i.test(href)
            || /accounts\.google\.|duckduckgo\.com\/?$/i.test(href);
          const vistos = new Set(), salida = [];
          for (const h of document.querySelectorAll('h1 a[href],h2 a[href],h3 a[href],a[href] h3')) {
            const a = h.tagName === 'A' ? h : h.closest('a[href]');
            const href = limpio(a?.getAttribute('href') || '');
            if (esRuido(href) || vistos.has(href)) continue;
            vistos.add(href);
            const contenedor = a.closest('[data-testid="result"],li[data-layout],div.g,article,li') || a.parentElement;
            const titulo = (a.innerText || a.textContent || '').trim();
            let desc = '';
            if (contenedor) desc = (contenedor.innerText || '').replace(titulo, '').trim().split('\n')
              .filter(line => line.trim().length > 40)[0] || '';
            if (!titulo) continue;
            salida.push({title:titulo.slice(0,300),url:href,description:desc.slice(0,500)});
            if (salida.length >= max) break;
          }
          return {resultados:salida,titulo:document.title,url:location.href};
        }"""
        try:
            async with _PaginaTemporal(gateway) as page:
                await page.navegar(url)
                await page.esperar_selector("h1 a[href],h2 a[href],h3 a[href],a[href] h3")
                data = await page.evaluar(script, limite) or {}
        except Exception as exc:
            return {"ok": False, "error": f"{self.nombre()}: {exc}"}
        resultados = normalizar_resultados(data.get("resultados") or [], limite)
        if not resultados:
            return {"ok": False, "error": f"{self.nombre()} no devolvió resultados (posible captcha o cambio de layout)"}
        return {"ok": True, "proveedor": self.nombre(), "resultados": resultados}


class ExtraccionCdp(ProveedorExtraccion):
    def nombre(self) -> str:
        return "cdp"

    async def disponible(self) -> bool:
        return await _disponible()

    async def extraer(self, url: str, **kwargs) -> dict[str, Any]:
        script = r"""(() => ({
          titulo:document.title,
          url:location.href,
          contenido:(document.querySelector('article,main,[role="main"]')?.innerText
            || document.body?.innerText || '').trim().slice(0,50000),
          metadata:{lang:document.documentElement.lang||'',description:document.querySelector('meta[name="description"]')?.content||''}
        }))()"""
        try:
            async with _PaginaTemporal(gateway, int(kwargs.get("timeout_ms") or 20_000)) as page:
                await page.navegar(url)
                data = await page.evaluar(script) or {}
        except Exception as exc:
            return {"ok": False, "error": f"cdp: {exc}"}
        contenido = str(data.get("contenido") or "").strip()
        if not contenido:
            return {"ok": False, "error": f"cdp: {url} no devolvió texto (¿login, bloqueo o página vacía?)"}
        contenido, desactivadas = desactivar_tools_incrustadas(contenido)
        return {
            "ok": True, "proveedor": "cdp", "tools_desactivadas": desactivadas,
            "paginas": [{
                "url": str(data.get("url") or url), "title": str(data.get("titulo") or ""),
                "content": contenido, "metadata": data.get("metadata") or {},
            }],
        }
