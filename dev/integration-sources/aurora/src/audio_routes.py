
import asyncio
import json
import logging
from typing import Dict, Any

from litestar import WebSocket, websocket
from litestar.status_codes import WS_1000_NORMAL_CLOSURE

from audio_engine import AudioEngine, AudioEngineServer, create_audio_engine

log = logging.getLogger(__name__)

_audio_engine: AudioEngine | None = None
_audio_server: AudioEngineServer | None = None


def get_audio_engine() -> AudioEngine:
    global _audio_engine, _audio_server
    if _audio_engine is None:
        _audio_engine = create_audio_engine()
        _audio_server = AudioEngineServer(_audio_engine)
        log.info("Audio engine initialized")
    return _audio_engine


def get_audio_server() -> AudioEngineServer:
    get_audio_engine()
    return _audio_server


@websocket("/ws/audio")
async def audio_websocket(socket: WebSocket) -> None:
    await socket.accept()
    log.info("Audio WebSocket connected")

    server = get_audio_server()
    server.clients.add(socket)

    try:
        status = server.engine.get_status()
        await socket.send_text(json.dumps({
            'type': 'status',
            'data': status
        }))

        while True:
            try:
                message = await socket.receive_text()
                data = json.loads(message)
                await server._handle_command(data)
            except json.JSONDecodeError:
                log.error(f"Invalid JSON: {message}")
            except Exception as e:
                log.error(f"Error processing message: {e}")
    except Exception as e:
        log.error(f"WebSocket error: {e}")
    finally:
        server.clients.discard(socket)
        try:
            await socket.close(WS_1000_NORMAL_CLOSURE)
        except:
            pass
        log.info("Audio WebSocket disconnected")


@websocket("/ws/audio/instruments")
async def instruments_websocket(socket: WebSocket) -> None:
    await socket.accept()
    engine = get_audio_engine()
    instruments = engine.get_instruments()
    await socket.send_text(json.dumps({
        'type': 'instruments',
        'data': instruments
    }))
    await socket.close(WS_1000_NORMAL_CLOSURE)



def shutdown_audio_engine():
    global _audio_engine
    if _audio_engine:
        _audio_engine.shutdown()
        _audio_engine = None
        log.info("Audio engine shut down")



from litestar import get


@get("/audio/instruments")
async def get_instruments() -> Dict[str, Any]:
    engine = get_audio_engine()
    return {
        'ok': True,
        'instruments': engine.get_instruments(),
        'mapping': __import__('audio_engine').INSTRUMENT_PROGRAMS,
    }


@get("/audio/status")
async def get_audio_status() -> Dict[str, Any]:
    engine = get_audio_engine()
    return engine.get_status()
