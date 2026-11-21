
import asyncio
import json
import logging
import os
import pathlib

from litestar import get, websocket, post
from litestar.connection import Request, WebSocket

from db.connection import get_db

from .bridge import PiBridge
from .compaction import compactar_contexto
from .marcado import marcar_pagina
from pi_tools import catalog as pi_tools_catalog
from pi_tools import health as pi_tools_health

log = logging.getLogger('aurora.pi')





@get('/tools/providers/pi/catalog')
async def cloud_pi_catalog() -> dict:
    try:
        result = await pi_tools_catalog()
        return {'ok': True, **result, 'health': pi_tools_health()}
    except Exception as exc:
        return {'ok': False, 'provider': 'pi', 'tools': [], 'error': str(exc), 'health': pi_tools_health()}


@post('/cloud-agent/compact')
async def cloud_agent_compact(data: dict, request: Request) -> dict:
    del request
    material = data.get('material')
    if not isinstance(material, dict):
        return {'ok': False, 'error': 'Falta material limpio para compactar'}
    try:
        checkpoint = await compactar_contexto(material)
        return {'ok': True, 'checkpoint': checkpoint}
    except Exception as exc:
        log.exception('falló compactación Cloud con Pi')
        return {'ok': False, 'error': str(exc)}


@post('/pi/marcar')
async def pi_marcar(data: dict, request: Request) -> dict:
    """Marcado semántico de UNA página (Aurora PDF). Sesión limpia por pedido:
    es una tarea sin estado, no una conversación -- por eso no pasa por el
    WebSocket agéntico de arriba."""
    del request
    try:
        return await marcar_pagina(
            texto=str(data.get('texto') or ''),
            intensidad=float(data.get('intensidad') or 0.5),
            tipo=str(data.get('tipo') or 'general'),
            prompt_custom=str(data.get('prompt') or ''),
            motor=str(data.get('motor') or 'auto'),
        )
    except Exception as exc:  # noqa: BLE001
        log.exception('falló el marcado semántico con Pi')
        return {'ok': False, 'error': str(exc)}


@websocket('/ai-chat')
async def pi_ws(socket: WebSocket) -> None:
    await socket.accept()
    # El proceso Pi debe llamar /tools como el mismo usuario que abrió AI Chat.
    # ext/ws vive en el service worker de la extensión y sigue conectado aunque
    # el sidepanel esté cerrado.
    token = socket.query_params.get('token', '') if socket.query_params else ''
    bridge = PiBridge(socket, aurora_token=token or None)

    try:
        await bridge.enviar_estado('session_init')

        while True:
            try:
                msg = await socket.receive_json()
            except Exception:
                break
            if not isinstance(msg, dict):
                continue

            tipo = msg.get('type')

            if tipo == 'chat':
                if bridge.chat_task and not bridge.chat_task.done():
                    asyncio.create_task(bridge.enviar_steer(msg))
                    continue
                bridge.chat_task = asyncio.create_task(bridge.manejar_chat(msg))

            elif tipo == 'cancel':
                asyncio.create_task(bridge.cancelar())

            elif tipo == 'confirm':
                await bridge.responder_confirm(bool(msg.get('approved')))

            elif tipo == 'dialog_response':
                await bridge.responder_dialogo(msg.get('id'), msg.get('value'))

            elif tipo == 'models':
                await bridge.manejar_models()

            elif tipo == 'commands':
                await bridge.manejar_commands()

            elif tipo == 'cycle_model':
                await bridge.manejar_cycle_model(msg.get('chat_id'), msg.get('direction', 'forward'))

            elif tipo == 'pi_interface':
                from .interfaz import leer_interfaz
                try:
                    data = await leer_interfaz()
                    await bridge.send({'type': 'pi_interface', 'id': msg.get('id'), 'ok': True, 'data': data})
                except Exception as exc:
                    await bridge.send({'type': 'pi_interface', 'id': msg.get('id'), 'ok': False, 'error': str(exc)})

            elif tipo == 'queue_command':
                try:
                    data = await bridge.manejar_cola(msg)
                    await bridge.send({'type': 'queue_result', 'id': msg.get('id'), 'ok': True, 'data': data})
                except Exception as exc:
                    await bridge.send({'type': 'queue_result', 'id': msg.get('id'), 'ok': False, 'error': str(exc)})

            elif tipo == 'link_session':
                cid = msg.get('chat_id')
                try:
                    if cid is None:
                        raise ValueError('Falta chat_id')
                    await bridge.vincular_sesion_actual(cid, msg.get('session_path'))
                    await bridge.send({'type': 'session_linked', 'id': msg.get('id'), 'ok': True})
                except Exception as exc:
                    await bridge.send({'type': 'session_linked', 'id': msg.get('id'), 'ok': False, 'error': str(exc)})

            elif tipo == 'session_history':
                try:
                    result = await bridge.historial_sesion(msg.get('chat_id'))
                except Exception as exc:
                    result = {'ok': False, 'error': str(exc)}
                await bridge.send({'type': 'session_history', 'id': msg.get('id'), **result})

            elif tipo == 'reset':
                await bridge.reset(msg)

            elif tipo == 'status':
                await bridge.enviar_estado('status', msg.get('chat_id'))

            elif tipo == 'session_audit':
                await bridge.auditar_sesion(msg.get('chat_id'))

            elif tipo == 'hub_action_result':
                log.info('hub_action_result ignorado con engine pi')

            else:
                await bridge.send({'type': 'error', 'message': f'Tipo de mensaje no soportado: {tipo}'})

    finally:
        await bridge.cerrar_interacciones()
        if bridge.chat_task and not bridge.chat_task.done():
            bridge.chat_task.cancel()


# ── SYSTEM.md nativo de Pi ────────────────────────────────────────────────
# El system prompt real que Pi carga al arrancar vive en
# `<agentDir>/SYSTEM.md` (ver resource-loader.discoverSystemPromptFile en
# Pi). Aurora lo trataba como archivo externo y guardaba su propia
# "Instrucción de sistema" en un ajuste que nunca llegaba al modelo. Estos
# endpoints exponen el archivo nativo para que el panel sea su editor real:
# leer y escribir el MISMO SYSTEM.md que Pi ya consume. No hay copia
# paralela ni clave de DB — una sola fuente de verdad.
def _agent_dir() -> pathlib.Path:
    env = os.environ.get('PI_CODING_AGENT_DIR')
    base = pathlib.Path(env).expanduser() if env else (pathlib.Path.home() / '.pi' / 'agent')
    return base


def _system_md_path() -> pathlib.Path:
    return _agent_dir() / 'SYSTEM.md'


def _append_md_path() -> pathlib.Path:
    return _agent_dir() / 'APPEND_SYSTEM.md'


@get('/pi/system-md')
async def pi_system_md_get(request: Request) -> dict:
    del request
    md = _system_md_path()
    append = _append_md_path()
    try:
        contenido = md.read_text(encoding='utf-8') if md.is_file() else ''
        append_contenido = append.read_text(encoding='utf-8') if append.is_file() else ''
    except OSError as exc:
        return {'ok': False, 'error': f'No se pudo leer SYSTEM.md: {exc}'}
    return {
        'ok': True,
        'path': str(md),
        'contenido': contenido,
        'appendPath': str(append),
        'appendContenido': append_contenido,
        'existe': md.is_file(),
    }


@post('/pi/system-md')
async def pi_system_md_set(data: dict, request: Request) -> dict:
    del request
    if not isinstance(data, dict):
        return {'ok': False, 'error': 'Payload inválido'}
    contenido = data.get('contenido')
    if contenido is None or not isinstance(contenido, str):
        return {'ok': False, 'error': 'Falta el campo "contenido" (string)'}
    # Protección: no aceptamos un SYSTEM.md con bytes nulos ni contenido
    # absurdo, y fijamos un techo generoso (2 MB) para que un error de UI no
    # escriba un archivo infinito que rompa el arranque de Pi.
    if '\x00' in contenido:
        return {'ok': False, 'error': 'El contenido no puede tener bytes nulos'}
    if len(contenido.encode('utf-8')) > 2 * 1024 * 1024:
        return {'ok': False, 'error': 'SYSTEM.md supera el límite de 2 MB'}
    md = _system_md_path()
    try:
        md.parent.mkdir(parents=True, exist_ok=True)
        md.write_text(contenido, encoding='utf-8')
    except OSError as exc:
        return {'ok': False, 'error': f'No se pudo escribir SYSTEM.md: {exc}'}
    return {'ok': True, 'path': str(md), 'bytes': len(contenido.encode('utf-8'))}


PI_ROUTES = [
    pi_ws, cloud_pi_catalog, cloud_agent_compact, pi_marcar,
    pi_system_md_get, pi_system_md_set,
]
