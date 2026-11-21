import time
from typing import Optional
from dataclasses import dataclass
from litestar import Controller, get, post, put, delete
from litestar.connection import Request

from eventos_ws import emitir

from ..connection import get_db
from ..auth import auth_guard


@dataclass
class HistoryBody:
    slot: str
    ai_id: str
    url: str


@dataclass
class AdapterBody:
    adapter_json: str


@dataclass
class ConversacionBody:
    llm: str
    url: str
    titulo: Optional[str] = None


@dataclass
class MensajeCloudBody:
    conv_id: int
    rol: str
    contenido: str
    provider_turn_id: Optional[str] = None
    kind: str = "dialogue"
    dialogue_content: Optional[str] = None
    source: str = "provider"


@dataclass
class ActualizarMensajeCloudBody:
    contenido: str
    provider_turn_id: Optional[str] = None
    kind: Optional[str] = None
    dialogue_content: Optional[str] = None
    source: Optional[str] = None


@dataclass
class CompactarConversacionBody:
    next_conv_id: int


def _normalizar_url_conversacion(url: str) -> str:
    # El frontend a veces manda la url con un fragmento hash agregado por
    # Aurora mismo (ej. #__vigilia_cold=1, marca de "sesión restaurada en
    # frío" — ver MARCA_RESTAURACION_FRIA en llm-sesiones.js) y a veces sin
    # él, para la MISMA conversación real. Como create/get matcheaban por
    # url exacta, una sola conversación de DeepSeek terminaba partida en
    # varias filas distintas en la DB — confirmado en vivo: dos filas con
    # el mismo UUID de chat, una con el fragmento y otra sin él, cada una
    # con parte de los mensajes. Cortar el hash acá (una sola vez, en el
    # backend) hace que cualquier llamador, presente o futuro, matchee
    # siempre la misma fila real sin tener que acordarse de limpiarlo.
    return (url or "").split("#", 1)[0]


class LlmController(Controller):
    path = "/db/llm"
    guards = [auth_guard]

    @get("/history")
    async def list_history(self, request: Request, slot: Optional[str] = None, ai_id: Optional[str] = None) -> list:
        uid = request.state.usuario_id
        db = await get_db()
        query = "SELECT slot, ai_id, url, guardado_en FROM llm_iframe_history WHERE usuario_id=?"
        params: list = [uid]
        if slot is not None:
            query += " AND slot=?"
            params.append(slot)
        if ai_id is not None:
            query += " AND ai_id=?"
            params.append(ai_id)
        query += " ORDER BY guardado_en DESC"
        async with db.execute(query, params) as cur:
            rows = await cur.fetchall()
        return [dict(r) for r in rows]

    @put("/history")
    async def upsert_history(self, request: Request, data: HistoryBody) -> dict:
        uid = request.state.usuario_id
        db = await get_db()
        now = int(time.time())
        await db.execute(
            """INSERT OR REPLACE INTO llm_iframe_history (usuario_id, slot, ai_id, url, guardado_en)
               VALUES (?,?,?,?,?)""",
            (uid, data.slot, data.ai_id, data.url, now),
        )
        await db.commit()
        await emitir(uid, "llm_history", {"slot": data.slot, "ai_id": data.ai_id, "url": data.url})
        return {"ok": True}

    @get("/adapters/{dominio:str}")
    async def get_adapter(self, request: Request, dominio: str) -> dict:
        uid = request.state.usuario_id
        db = await get_db()
        async with db.execute(
            "SELECT adapter_json, fuente FROM llm_adapters WHERE dominio=?", (dominio,)
        ) as cur:
            row = await cur.fetchone()
        if not row:
            return {"dominio": dominio, "adapter_json": None}
        return {"dominio": dominio, "adapter_json": row["adapter_json"], "fuente": row["fuente"]}

    @put("/adapters/{dominio:str}")
    async def upsert_adapter(self, request: Request, dominio: str, data: AdapterBody) -> dict:
        uid = request.state.usuario_id
        db = await get_db()
        await db.execute(
            """INSERT OR REPLACE INTO llm_adapters (dominio, adapter_json, fuente)
               VALUES (?,?,?)""",
            (dominio, data.adapter_json, "user"),
        )
        await db.commit()
        return {"ok": True}

    @post("/cloud/conversaciones")
    async def create_conversacion(self, request: Request, data: ConversacionBody) -> dict:
        uid = request.state.usuario_id
        db = await get_db()
        now = int(time.time())
        url = _normalizar_url_conversacion(data.url)
        async with db.execute(
            "SELECT id FROM cloud_conversaciones WHERE usuario_id=? AND url=?",
            (uid, url),
        ) as cur:
            existente = await cur.fetchone()
        if existente:
            if data.titulo:
                await db.execute(
                    "UPDATE cloud_conversaciones SET titulo=?, capturado_en=? WHERE id=?",
                    (data.titulo, now, existente["id"]),
                )
                await db.commit()
            return {"id": existente["id"]}
        cur = await db.execute(
            """INSERT INTO cloud_conversaciones (usuario_id, llm, url, titulo, capturado_en)
               VALUES (?,?,?,?,?)""",
            (uid, data.llm, url, data.titulo, now),
        )
        await db.commit()
        return {"id": cur.lastrowid}

    @post("/cloud/mensajes")
    async def add_mensaje_cloud(self, request: Request, data: MensajeCloudBody) -> dict:
        uid = request.state.usuario_id
        db = await get_db()
        now = int(time.time())
        await db.execute(
            """INSERT INTO cloud_mensajes
               (conv_id, rol, contenido, provider_turn_id, kind, dialogue_content, source, capturado_en)
               VALUES (?,?,?,?,?,?,?,?)""",
            (data.conv_id, data.rol, data.contenido, data.provider_turn_id,
             data.kind, data.dialogue_content, data.source, now),
        )
        await db.commit()
        return {"ok": True}

    @put("/cloud/mensajes/{mensaje_id:int}")
    async def update_mensaje_cloud(self, request: Request, mensaje_id: int, data: ActualizarMensajeCloudBody) -> dict:
        uid = request.state.usuario_id
        contenido = str(data.contenido or "")
        if not contenido.strip():
            return {"ok": False, "error": "El contenido Cloud no puede estar vacío."}
        db = await get_db()
        async with db.execute(
            """SELECT cm.id FROM cloud_mensajes cm
               JOIN cloud_conversaciones cc ON cc.id=cm.conv_id
               WHERE cm.id=? AND cc.usuario_id=?""",
            (mensaje_id, uid),
        ) as cur:
            if not await cur.fetchone():
                return {"ok": False, "error": "Mensaje Cloud no encontrado."}
        await db.execute(
            """UPDATE cloud_mensajes SET contenido=?,
               provider_turn_id=COALESCE(?, provider_turn_id),
               kind=COALESCE(?, kind), dialogue_content=COALESCE(?, dialogue_content),
               source=COALESCE(?, source), capturado_en=? WHERE id=?""",
            (contenido, data.provider_turn_id, data.kind, data.dialogue_content,
             data.source, int(time.time()), mensaje_id),
        )
        await db.commit()
        return {"ok": True, "id": mensaje_id}

    @get("/cloud/conversaciones/by-url")
    async def get_conversacion_by_url(self, request: Request, url: str) -> Optional[dict]:
        uid = request.state.usuario_id
        db = await get_db()
        url = _normalizar_url_conversacion(url)
        async with db.execute(
            "SELECT id, llm, url, titulo, parent_conv_id, compacted_to_id, capturado_en FROM cloud_conversaciones WHERE usuario_id=? AND url=?",
            (uid, url),
        ) as cur:
            conv = await cur.fetchone()
        if not conv:
            return None
        async with db.execute(
            """SELECT id, rol, contenido, provider_turn_id, kind, dialogue_content, source, capturado_en
               FROM cloud_mensajes WHERE conv_id=?
               ORDER BY id""",
            (conv["id"],),
        ) as cur:
            mensajes = await cur.fetchall()
        return {"id": conv["id"], "titulo": conv["titulo"], "mensajes": [dict(m) for m in mensajes]}

    @get("/cloud/conversaciones")
    async def list_conversaciones(self, request: Request) -> list:
        uid = request.state.usuario_id
        db = await get_db()
        async with db.execute(
            """SELECT id, llm, url, titulo, parent_conv_id, compacted_to_id, capturado_en
               FROM cloud_conversaciones WHERE usuario_id=?
               ORDER BY capturado_en DESC LIMIT 50""",
            (uid,),
        ) as cur:
            rows = await cur.fetchall()
        return [dict(r) for r in rows]

    @put("/cloud/conversaciones/{conv_id:int}/compaction")
    async def link_compaction(self, request: Request, conv_id: int, data: CompactarConversacionBody) -> dict:
        uid = request.state.usuario_id
        db = await get_db()
        async with db.execute(
            "SELECT id FROM cloud_conversaciones WHERE usuario_id=? AND id IN (?,?)",
            (uid, conv_id, data.next_conv_id),
        ) as cur:
            owned = {int(row["id"]) for row in await cur.fetchall()}
        if conv_id not in owned or data.next_conv_id not in owned:
            return {"ok": False, "error": "Conversación Cloud no encontrada"}
        await db.execute(
            "UPDATE cloud_conversaciones SET compacted_to_id=? WHERE id=?",
            (data.next_conv_id, conv_id),
        )
        await db.execute(
            "UPDATE cloud_conversaciones SET parent_conv_id=? WHERE id=?",
            (conv_id, data.next_conv_id),
        )
        await db.commit()
        return {"ok": True, "from": conv_id, "to": data.next_conv_id}

    @get("/cloud/conversaciones/{conv_id:int}/mensajes")
    async def list_mensajes(self, request: Request, conv_id: int) -> list:
        uid = request.state.usuario_id
        db = await get_db()
        async with db.execute(
            "SELECT id FROM cloud_conversaciones WHERE id=? AND usuario_id=?",
            (conv_id, uid),
        ) as cur:
            if not await cur.fetchone():
                return []
        async with db.execute(
            """SELECT id, rol, contenido, provider_turn_id, kind, dialogue_content, source, capturado_en
               FROM cloud_mensajes WHERE conv_id=?
               ORDER BY id""",
            (conv_id,),
        ) as cur:
            rows = await cur.fetchall()
        return [dict(r) for r in rows]

    @delete("/cloud/conversaciones/{conv_id:int}", status_code=200)
    async def delete_conversacion(self, request: Request, conv_id: int) -> dict:
        uid = request.state.usuario_id
        db = await get_db()
        await db.execute(
            "DELETE FROM cloud_conversaciones WHERE id=? AND usuario_id=?",
            (conv_id, uid),
        )
        await db.commit()
        return {"ok": True}
