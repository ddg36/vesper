"""Sincroniza el contextWindow que pi cree tener con el que el server local
realmente sirve.

pi guarda el proveedor local en ~/.pi/agent/models.json con un contextWindow
escrito a mano. Si ese número es mayor que el `n_ctx` real de llama-server, la
auto-compactación de pi (que calcula contra ese número) nunca dispara a tiempo
y el server termina truncando o fallando el request. Antes de arrancar pi,
Aurora le pregunta al server su n_ctx real y corrige el archivo.

Todo es best-effort: si el server no responde o el archivo no existe, se deja
como está y pi arranca igual.
"""

from __future__ import annotations

import json
import logging
import os
import pathlib

import httpx

log = logging.getLogger('aurora.pi')

# Proveedores de models.json cuyo baseUrl apunta a un servidor local que sabe
# reportar su propio n_ctx por /props (llama.cpp y compatibles).
PROVEEDORES_LOCALES = ('llama-cpp', 'llamacpp', 'llama')


def _agent_dir() -> pathlib.Path:
    return pathlib.Path(os.environ.get('PI_CODING_AGENT_DIR') or (pathlib.Path.home() / '.pi' / 'agent'))


def _props_url(base_url: str) -> str:
    # baseUrl viene como http://host:puerto/v1 -- /props cuelga de la raíz.
    raiz = str(base_url or '').rstrip('/')
    if raiz.endswith('/v1'):
        raiz = raiz[:-3]
    return f'{raiz.rstrip("/")}/props'


async def _n_ctx_real(base_url: str, timeout_s: float = 2.0) -> int | None:
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(timeout_s, connect=0.5)) as client:
            resp = await client.get(_props_url(base_url))
            resp.raise_for_status()
            datos = resp.json()
    except Exception as exc:
        log.debug('no se pudo leer n_ctx de %s: %s', base_url, exc)
        return None
    for ruta in (('default_generation_settings', 'n_ctx'), ('n_ctx',)):
        valor = datos
        for clave in ruta:
            valor = valor.get(clave) if isinstance(valor, dict) else None
            if valor is None:
                break
        if isinstance(valor, int) and valor > 0:
            return valor
    return None


async def sincronizar_context_window() -> dict:
    """Corrige contextWindow en models.json contra el n_ctx real del server."""
    archivo = _agent_dir() / 'models.json'
    try:
        config = json.loads(archivo.read_text(encoding='utf-8'))
    except (OSError, ValueError) as exc:
        log.debug('models.json de pi no legible (%s): %s', archivo, exc)
        return {'ok': False, 'error': str(exc)}

    proveedores = config.get('providers')
    if not isinstance(proveedores, dict):
        return {'ok': False, 'error': 'models.json sin providers'}

    cambios: list[dict] = []
    for pid, proveedor in proveedores.items():
        if pid not in PROVEEDORES_LOCALES or not isinstance(proveedor, dict):
            continue
        n_ctx = await _n_ctx_real(proveedor.get('baseUrl') or '')
        if not n_ctx:
            continue
        for modelo in proveedor.get('models') or []:
            if not isinstance(modelo, dict):
                continue
            anterior = modelo.get('contextWindow')
            if anterior == n_ctx:
                continue
            modelo['contextWindow'] = n_ctx
            cambios.append({'provider': pid, 'model': modelo.get('id'), 'de': anterior, 'a': n_ctx})

    if not cambios:
        return {'ok': True, 'cambios': []}

    try:
        archivo.write_text(json.dumps(config, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
    except OSError as exc:
        log.warning('no se pudo escribir models.json de pi: %s', exc)
        return {'ok': False, 'error': str(exc), 'cambios': cambios}

    for c in cambios:
        log.info('pi contextWindow %s/%s: %s -> %s', c['provider'], c['model'], c['de'], c['a'])
    return {'ok': True, 'cambios': cambios}
