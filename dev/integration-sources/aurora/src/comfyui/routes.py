"""Puente a una instancia local de ComfyUI.

Aurora no arranca ni instala ComfyUI: si el usuario lo tiene corriendo
(por defecto http://localhost:8188, override con AURORA_COMFYUI_URL), la tab
ComfyUI lo embebe en un iframe y las acciones de la AI (encolar un workflow,
ver la cola/historial, interrumpir) pasan por este proxy para saltar el CORS.
"""
import json
import os

import httpx
from litestar import Request, get, post
from litestar.response import Response

_DEFAULT = 'http://localhost:8188'


def comfy_base() -> str:
    base = (os.environ.get('AURORA_COMFYUI_URL') or _DEFAULT).rstrip('/')
    # 0.0.0.0 es un bind, no un destino: el navegador y httpx no conectan ahí.
    return base.replace('://0.0.0.0', '://localhost')


@get('/comfyui/status')
async def comfyui_status() -> dict:
    base = comfy_base()
    try:
        async with httpx.AsyncClient(timeout=3.0) as cli:
            r = await cli.get(f'{base}/system_stats')
        if r.status_code == 200:
            return {'ok': True, 'url': base, 'reachable': True, 'system': r.json()}
        return {'ok': True, 'url': base, 'reachable': False, 'error': f'HTTP {r.status_code}'}
    except Exception as exc:  # noqa: BLE001
        return {'ok': True, 'url': base, 'reachable': False, 'error': str(exc)}


# Proxy acotado: solo los endpoints REST que la tab/AI necesitan. No es un
# proxy abierto — la lista blanca evita convertir a Aurora en un pasamanos.
_GET_OK = {'queue', 'history', 'object_info', 'system_stats', 'prompt', 'embeddings'}
_POST_OK = {'prompt', 'queue', 'interrupt', 'free', 'history'}


@get('/comfyui/api/{ruta:path}')
async def comfyui_api_get(ruta: str, request: Request) -> Response:
    head = ruta.lstrip('/').split('/', 1)[0]
    if head not in _GET_OK:
        return Response({'ok': False, 'error': f'endpoint no permitido: {head}'}, status_code=403)
    url = f'{comfy_base()}/{ruta.lstrip("/")}'
    if request.url.query:
        url = f'{url}?{request.url.query}'
    try:
        async with httpx.AsyncClient(timeout=15.0) as cli:
            r = await cli.get(url)
        return Response(r.content, status_code=r.status_code,
                        media_type=r.headers.get('content-type', 'application/json'))
    except Exception as exc:  # noqa: BLE001
        return Response({'ok': False, 'error': str(exc)}, status_code=502)


@post('/comfyui/api/{ruta:path}')
async def comfyui_api_post(ruta: str, request: Request) -> Response:
    head = ruta.lstrip('/').split('/', 1)[0]
    if head not in _POST_OK:
        return Response({'ok': False, 'error': f'endpoint no permitido: {head}'}, status_code=403)
    try:
        body = await request.body()
    except Exception:  # noqa: BLE001
        body = b''
    try:
        async with httpx.AsyncClient(timeout=30.0) as cli:
            r = await cli.post(f'{comfy_base()}/{ruta.lstrip("/")}', content=body,
                               headers={'content-type': 'application/json'})
        return Response(r.content, status_code=r.status_code,
                        media_type=r.headers.get('content-type', 'application/json'))
    except Exception as exc:  # noqa: BLE001
        return Response({'ok': False, 'error': str(exc)}, status_code=502)


COMFYUI_ROUTES = [comfyui_status, comfyui_api_get, comfyui_api_post]
