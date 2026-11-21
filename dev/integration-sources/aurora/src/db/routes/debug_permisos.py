import asyncio
from typing import Optional
from dataclasses import dataclass

import aiosqlite
from litestar import Controller, get, post
from litestar.connection import Request

from ..connection import DB_PATH, get_db
from ..auth import auth_guard

ESTADOS_VALIDOS = {"allow", "deny"}


def normalizar_dominio(dominio: str) -> str:
    """Canoniza hosts para que www.example.com y example.com compartan el
    mismo consentimiento dentro del mismo usuario. No toca otros subdominios."""
    limpio = str(dominio or "").strip().lower().rstrip(".")
    return limpio[4:] if limpio.startswith("www.") else limpio


async def estado_de(dominio: str, usuario_id: int) -> str | None:
    """Devuelve 'allow'/'deny' o None si nunca se decidió — usada en proceso
    por las tools aurora.debug.console/network (src/tools/builtin.py), sin
    pasar por HTTP."""
    db = await get_db()
    async with db.execute(
        "SELECT estado FROM debug_permisos WHERE dominio=? AND usuario_id=?",
        (normalizar_dominio(dominio), usuario_id),
    ) as cur:
        row = await cur.fetchone()
    return row["estado"] if row else None


async def set_estado(dominio: str, usuario_id: int, estado: str) -> None:
    """Escribe consentimiento con una conexión corta independiente.

    El consentimiento se usa precisamente para arrancar un flujo de debug y no
    debe quedar bloqueado por una transacción larga del pool compartido. SQLite
    WAL permite este writer corto; busy_timeout + reintento absorben la carrera
    ocasional con autosaves del scratchpad u otras escrituras de Aurora.
    """
    dominio = normalizar_dominio(dominio)
    last_error = None
    for attempt in range(3):
        try:
            async with aiosqlite.connect(str(DB_PATH)) as db:
                await db.execute("PRAGMA busy_timeout=5000")
                if estado not in ESTADOS_VALIDOS:
                    await db.execute(
                        "DELETE FROM debug_permisos WHERE dominio=? AND usuario_id=?", (dominio, usuario_id),
                    )
                else:
                    await db.execute(
                        """INSERT INTO debug_permisos (dominio, usuario_id, estado, actualizado)
                           VALUES (?,?,?,unixepoch())
                           ON CONFLICT(dominio, usuario_id) DO UPDATE SET
                             estado=excluded.estado, actualizado=excluded.actualizado""",
                        (dominio, usuario_id, estado),
                    )
                await db.commit()
                return
        except aiosqlite.OperationalError as exc:
            last_error = exc
            if "locked" not in str(exc).lower() or attempt == 2:
                raise
            await asyncio.sleep(0.15 * (attempt + 1))
    if last_error:
        raise last_error


@dataclass
class PermisoBody:
    dominio: str
    estado: Optional[str] = None


class DebugPermisosController(Controller):
    """Consentimiento por dominio para aurora.debug.console/network — la
    extensión solo captura (chrome.debugger); esta tabla decide qué dominio
    puede debuggearse. Ver src/vigilia/debug_capture.py para los buffers."""

    path = "/db/debug-permisos"
    guards = [auth_guard]

    @get("")
    async def list_permisos(self, request: Request) -> dict:
        uid = request.state.usuario_id
        db = await get_db()
        async with db.execute(
            "SELECT dominio, estado, actualizado FROM debug_permisos WHERE usuario_id=?",
            (uid,),
        ) as cur:
            rows = await cur.fetchall()
        return {
            row["dominio"]: {"estado": row["estado"], "actualizado": row["actualizado"]}
            for row in rows
        }

    @post("")
    async def set_permiso(self, request: Request, data: PermisoBody) -> dict:
        uid = request.state.usuario_id
        dominio = normalizar_dominio(data.dominio)
        if not dominio:
            return {"ok": False, "error": "missing dominio"}
        estado = (data.estado or "").strip().lower()
        if estado and estado not in ESTADOS_VALIDOS:
            return {"ok": False, "error": f"estado debe ser 'allow' o 'deny', recibido: {estado!r}"}
        await set_estado(dominio, uid, estado or "")
        return {"ok": True}
