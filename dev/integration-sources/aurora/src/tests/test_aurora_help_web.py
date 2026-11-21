"""aurora_help de las web tools: alias, contenido util y que no arranque Pi."""
import asyncio
import json
import sys

sys.path.insert(0, 'src')

from vigilia.router import _ALIAS_WEB, _DETALLE_WEB, _aurora_help  # noqa: E402

# --- alias: pedir ayuda no puede exigir acertar el nombre exacto ---
for alias in ('webfetch', 'websearch', 'web', 'aurora.web.fetch',
              'aurora.web.search', 'WebFetch', 'web_fetch', 'web-search'):
    r = asyncio.run(_aurora_help({'tool': alias}))
    assert r['ok'], f'{alias} deberia resolver: {r}'
    assert json.loads(r['output'])['name'] == _DETALLE_WEB['name'], alias

# Un nombre que no es web sigue su camino normal (no lo secuestra el alias).
assert 'read' not in _ALIAS_WEB and 'bash' not in _ALIAS_WEB

# --- la ficha compacta debe mantener el flujo y los args esenciales ---
d = _DETALLE_WEB
assert d['flow'], 'debe indicar el orden search -> fetch'
assert d['search_args'] and d['fetch_args'], 'args de search y fetch deben estar'
assert 'Nunca uses bash/curl' in d.get('tip', ''), 'debe desaconsejar bash/curl'
texto = json.dumps(d, ensure_ascii=False).lower()
assert 'fetch' in texto and 'search' in texto

# --- el atajo responde sin arrancar el host de Pi ---
# Si tocara el catalogo, esto tardaria segundos y levantaria un proceso Node.
import time  # noqa: E402
t0 = time.monotonic()
asyncio.run(_aurora_help({'tool': 'webfetch'}))
assert time.monotonic() - t0 < 1.0, 'la ficha de web no debe arrancar Pi'

# --- argumentos invalidos siguen rechazandose ---
r = asyncio.run(_aurora_help({'tool': 'webfetch', 'otro': 1}))
assert not r['ok'] and 'not allowed' in r['output'], r

print('AURORA_HELP_WEB_OK')
