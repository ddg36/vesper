"""Cadena de proveedores web: normalizacion y respaldo. Sin red."""
import asyncio
import sys

sys.path.insert(0, 'src')

from web.providers.base import ProveedorBusqueda, normalizar_resultados  # noqa: E402


# --- normalizacion: misma forma venga de donde venga ---
crudos = [
    {"title": "  Uno  ", "url": "https://a.test/x", "description": "d1"},
    {"title": "Sin url", "url": "", "description": "se descarta"},
    {"title": "Relativa", "url": "/no-absoluta", "description": "se descarta"},
    {"title": "Dos", "url": "http://b.test", "description": None},
]
norm = normalizar_resultados(crudos, 10)
assert len(norm) == 2, f"debe descartar urls no http: {norm}"
assert norm[0]["title"] == "Uno", "debe recortar espacios"
assert norm[0]["position"] == 1 and norm[1]["position"] == 2, "posiciones consecutivas"
assert norm[1]["description"] == "", "description None -> cadena vacia"

assert len(normalizar_resultados(crudos, 1)) == 1, "debe respetar el limite"
assert normalizar_resultados([], 5) == []
assert normalizar_resultados(None, 5) == []

# Titulo y description se acotan (una pagina puede devolver basura enorme).
largo = normalizar_resultados(
    [{"title": "t" * 900, "url": "https://a.test", "description": "d" * 900}], 5)
assert len(largo[0]["title"]) == 300 and len(largo[0]["description"]) == 500


# --- cadena: si el primero falla, responde el siguiente ---
class Falla(ProveedorBusqueda):
    def __init__(self, nombre): self._n = nombre; self.llamado = False
    def nombre(self): return self._n
    async def disponible(self): return True
    async def buscar(self, query, limite=5):
        self.llamado = True
        return {"ok": False, "error": "captcha"}


class Responde(ProveedorBusqueda):
    def __init__(self, nombre): self._n = nombre; self.llamado = False
    def nombre(self): return self._n
    async def disponible(self): return True
    async def buscar(self, query, limite=5):
        self.llamado = True
        return {"ok": True, "proveedor": self._n,
                "resultados": normalizar_resultados(
                    [{"title": "ok", "url": "https://ok.test", "description": ""}], limite)}


class NoDisponible(ProveedorBusqueda):
    def __init__(self, nombre): self._n = nombre; self.llamado = False
    def nombre(self): return self._n
    async def disponible(self): return False
    async def buscar(self, query, limite=5):
        self.llamado = True
        raise AssertionError("no se debe llamar a un proveedor no disponible")


import web  # noqa: E402

roto, apagado, bueno = Falla("cdp:google"), NoDisponible("cdp:duckduckgo"), Responde("ddgs")
web._cadena_busqueda = lambda preferido: [roto, apagado, bueno]

r = asyncio.run(web.buscar("plugin tanks l4d2", 3))
assert r["ok"] and r["proveedor"] == "ddgs", r
assert roto.llamado and bueno.llamado, "debe intentar en orden hasta que uno responda"
assert not apagado.llamado, "el no disponible se saltea sin llamarlo"
# Los intentos fallidos se reportan: sin esto un fallo silencioso parece "no hay resultados".
motivos = {i["proveedor"]: i["error"] for i in r["intentos"]}
assert motivos["cdp:google"] == "captcha" and motivos["cdp:duckduckgo"] == "no disponible", motivos

# Si fallan todos, el error dice por que fallo cada uno.
web._cadena_busqueda = lambda preferido: [Falla("a"), Falla("b")]
r2 = asyncio.run(web.buscar("x", 3))
assert not r2["ok"] and len(r2["intentos"]) == 2, r2

# Entradas invalidas no explotan.
assert not asyncio.run(web.buscar("", 3))["ok"]
assert not asyncio.run(web.extraer("no-es-url"))["ok"]
assert not asyncio.run(web.extraer("ftp://x.test/a"))["ok"], "solo http(s)"

print('WEB_PROVIDERS_OK')
