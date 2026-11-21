import json
import logging

from db.connection import get_db

log = logging.getLogger('aurora.runtime.audit')


async def registrar_usuario(usuario_id, accion: str, detalle: dict) -> None:
    try:
        if usuario_id is None:
            return
        uid = int(usuario_id)
        db = await get_db()
        await db.execute(
            "INSERT INTO eventos (usuario_id, tipo, mensaje, origen, meta) VALUES (?,?,?,?,?)",
            (uid, 'runtime', accion, 'runtime', json.dumps(detalle, ensure_ascii=False)[:2000]),
        )
        await db.commit()
    except Exception as exc:
        log.warning('audit %s no registrado: %s', accion, exc)


async def registrar(request, accion: str, detalle: dict) -> None:
    await registrar_usuario(getattr(request.state, 'usuario_id', None), accion, detalle)
