from typing import Optional
from dataclasses import dataclass
from litestar import Controller, get, post
from litestar.connection import Request

from ..connection import get_db
from ..auth import auth_guard


@dataclass
class IdentidadBody:
    clave: str
    label: Optional[str] = None
    role: Optional[str] = None


class EndpointIdentidadesController(Controller):
    """Etiquetas manuales de endpoints (Control Center) — reemplaza
    chrome.storage.local de extensions/aihub/background/control-identities.js."""

    path = "/db/endpoint-identidades"
    guards = [auth_guard]

    @get("")
    async def list_identidades(self, request: Request) -> dict:
        uid = request.state.usuario_id
        db = await get_db()
        async with db.execute(
            "SELECT clave, label, role, actualizado FROM endpoint_identidades WHERE usuario_id=?",
            (uid,),
        ) as cur:
            rows = await cur.fetchall()
        return {
            row["clave"]: {"label": row["label"], "role": row["role"], "actualizado": row["actualizado"]}
            for row in rows
        }

    @post("")
    async def set_identidad(self, request: Request, data: IdentidadBody) -> dict:
        uid = request.state.usuario_id
        db = await get_db()
        clave = (data.clave or "").strip()
        if not clave:
            return {"ok": False, "error": "missing clave"}
        label = (data.label or "").strip()
        role = (data.role or "").strip()
        if not label and not role:
            await db.execute(
                "DELETE FROM endpoint_identidades WHERE clave=? AND usuario_id=?", (clave, uid),
            )
        else:
            await db.execute(
                """INSERT INTO endpoint_identidades (clave, usuario_id, label, role, actualizado)
                   VALUES (?,?,?,?,unixepoch())
                   ON CONFLICT(clave) DO UPDATE SET
                     label=excluded.label, role=excluded.role, actualizado=excluded.actualizado""",
                (clave, uid, label, role),
            )
        await db.commit()
        return {"ok": True}
