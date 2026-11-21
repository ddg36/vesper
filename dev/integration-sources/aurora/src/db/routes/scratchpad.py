import asyncio
import json
from typing import Optional
from dataclasses import dataclass
import aiosqlite
from litestar import Controller, get, post, put, delete
from litestar.connection import Request
from litestar.exceptions import HTTPException

from eventos_ws import emitir

from ..connection import DB_PATH, get_db
from ..auth import auth_guard


_doc_write_lock = asyncio.Lock()


def _json_list(raw, fallback=None) -> list:
    if isinstance(raw, list):
        return raw
    try:
        value = json.loads(raw or "[]")
    except (TypeError, ValueError):
        value = fallback if fallback is not None else []
    return value if isinstance(value, list) else []


def _page_from_row(row) -> dict:
    return {
        "id": row["pagina_id"],
        "title": row["titulo"] or "Untitled",
        "icon": row["icono"] or "",
        "description": row["descripcion"] or "",
        "cover": row["cover"] or "study",
        "createdAt": row["creado_en_ms"],
        "updatedAt": row["actualizado_en_ms"],
        **({"chatId": row["chat_id"]} if row["chat_id"] is not None else {}),
        "blocks": _json_list(row["bloques_json"]),
    }


def _validate_doc(data: dict) -> tuple[dict, int]:
    doc = data.get("doc") if isinstance(data, dict) else None
    if not isinstance(doc, dict):
        raise HTTPException(status_code=400, detail="Falta doc de Scratchpad")
    try:
        base_revision = int(data.get("base_revision"))
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="Falta base_revision de Scratchpad")

    pages = doc.get("pages")
    if not isinstance(pages, list) or not pages:
        raise HTTPException(status_code=400, detail="Scratchpad requiere al menos una nota")
    if len(pages) > 500:
        raise HTTPException(status_code=400, detail="Scratchpad excede 500 notas")

    seen: set[str] = set()
    clean_pages = []
    for position, page in enumerate(pages):
        if not isinstance(page, dict):
            raise HTTPException(status_code=400, detail=f"Nota {position + 1} invalida")
        page_id = str(page.get("id") or "").strip()
        if not page_id or len(page_id) > 200 or page_id in seen:
            raise HTTPException(status_code=400, detail=f"ID de nota invalido o duplicado: {page_id!r}")
        seen.add(page_id)
        blocks = page.get("blocks")
        if not isinstance(blocks, list):
            raise HTTPException(status_code=400, detail=f"Bloques invalidos en {page_id}")
        blocks_json = json.dumps(blocks, ensure_ascii=False, separators=(",", ":"))
        if len(blocks_json.encode("utf-8")) > 16 * 1024 * 1024:
            raise HTTPException(status_code=413, detail=f"La nota {page_id} excede 16 MiB")
        clean_pages.append({
            "id": page_id,
            "title": str(page.get("title") or "Untitled")[:1000],
            "icon": str(page.get("icon") or "")[:100],
            "description": str(page.get("description") or "")[:10000],
            "cover": str(page.get("cover") or "study")[:200],
            "chatId": page.get("chatId"),
            "blocks_json": blocks_json,
            "position": position,
            "createdAt": page.get("createdAt"),
            "updatedAt": page.get("updatedAt"),
        })

    active = str(doc.get("activePageId") or "")
    if active not in seen:
        active = clean_pages[0]["id"]
    quick = doc.get("quickAccessOrder")
    if not isinstance(quick, list):
        quick = []
    clean = {"pages": clean_pages, "activePageId": active, "quickAccessOrder": quick}
    return clean, base_revision


@dataclass
class ImagenBody:
    filename: str
    path: str
    tamanio: Optional[int] = None
    mime: Optional[str] = None


class ScratchpadController(Controller):
    path = "/db/scratchpad"
    guards = [auth_guard]

    @get("/doc")
    async def get_doc(self, request: Request) -> dict:
        """Documento ensamblado desde SQLite; nunca consulta scratchpad.md."""
        uid = request.state.usuario_id
        db = await get_db()
        async with db.execute(
            "SELECT * FROM scratchpad_paginas WHERE usuario_id=? ORDER BY posicion, pagina_id",
            (uid,),
        ) as cur:
            page_rows = await cur.fetchall()
        async with db.execute(
            "SELECT pagina_activa_id, acceso_rapido_json, revision FROM scratchpad_estado WHERE usuario_id=?",
            (uid,),
        ) as cur:
            state = await cur.fetchone()

        if not page_rows:
            return {"ok": True, "revision": 0, "doc": None}
        pages = [_page_from_row(row) for row in page_rows]
        ids = {page["id"] for page in pages}
        active = state["pagina_activa_id"] if state and state["pagina_activa_id"] in ids else pages[0]["id"]
        revision = int(state["revision"] if state else 0)
        quick = _json_list(state["acceso_rapido_json"] if state else None)
        active_page = next(page for page in pages if page["id"] == active)
        page_meta = {key: value for key, value in active_page.items() if key != "blocks"}
        return {
            "ok": True,
            "revision": revision,
            "doc": {
                "version": 1,
                "storageRevision": revision,
                "activePageId": active,
                "pages": pages,
                "page": page_meta,
                "blocks": active_page["blocks"],
                "quickAccessOrder": quick,
            },
        }

    @put("/doc")
    async def replace_doc(self, request: Request, data: dict) -> dict:
        """Reemplazo atomico protegido por revision optimista.

        La revision vuelve inocuo el antiguo fallo de modulos JS aislados: un
        documento default con revision 0 no puede borrar un workspace que ya
        avanzo en SQLite.
        """
        uid = request.state.usuario_id
        clean, base_revision = _validate_doc(data)

        async with _doc_write_lock:
            async with aiosqlite.connect(str(DB_PATH)) as db:
                db.row_factory = aiosqlite.Row
                await db.execute("PRAGMA foreign_keys=ON")
                await db.execute("PRAGMA busy_timeout=5000")
                await db.execute("BEGIN IMMEDIATE")
                try:
                    async with db.execute(
                        "SELECT revision FROM scratchpad_estado WHERE usuario_id=?",
                        (uid,),
                    ) as cur:
                        state = await cur.fetchone()
                    current_revision = int(state["revision"] if state else 0)
                    if base_revision != current_revision:
                        raise HTTPException(
                            status_code=409,
                            detail=f"Scratchpad cambio en otra sesion (base={base_revision}, actual={current_revision})",
                        )

                    for page in clean["pages"]:
                        await db.execute(
                            '''INSERT INTO scratchpad_paginas
                               (usuario_id, pagina_id, titulo, icono, descripcion, cover,
                                chat_id, bloques_json, posicion, creado_en_ms, actualizado_en_ms)
                               VALUES (?,?,?,?,?,?,?,?,?,?,?)
                               ON CONFLICT(usuario_id, pagina_id) DO UPDATE SET
                                 titulo=excluded.titulo,
                                 icono=excluded.icono,
                                 descripcion=excluded.descripcion,
                                 cover=excluded.cover,
                                 chat_id=excluded.chat_id,
                                 bloques_json=excluded.bloques_json,
                                 posicion=excluded.posicion,
                                 creado_en_ms=excluded.creado_en_ms,
                                 actualizado_en_ms=excluded.actualizado_en_ms''',
                            (
                                uid, page["id"], page["title"], page["icon"],
                                page["description"], page["cover"], page["chatId"],
                                page["blocks_json"], page["position"],
                                page["createdAt"], page["updatedAt"],
                            ),
                        )

                    ids = [page["id"] for page in clean["pages"]]
                    placeholders = ",".join("?" for _ in ids)
                    await db.execute(
                        f"DELETE FROM scratchpad_paginas WHERE usuario_id=? AND pagina_id NOT IN ({placeholders})",
                        (uid, *ids),
                    )
                    next_revision = current_revision + 1
                    await db.execute(
                        '''INSERT INTO scratchpad_estado
                           (usuario_id, pagina_activa_id, acceso_rapido_json, revision, actualizado)
                           VALUES (?,?,?,?,unixepoch())
                           ON CONFLICT(usuario_id) DO UPDATE SET
                             pagina_activa_id=excluded.pagina_activa_id,
                             acceso_rapido_json=excluded.acceso_rapido_json,
                             revision=excluded.revision,
                             actualizado=unixepoch()''',
                        (
                            uid,
                            clean["activePageId"],
                            json.dumps(clean["quickAccessOrder"], ensure_ascii=False),
                            next_revision,
                        ),
                    )
                    await db.commit()
                except Exception:
                    await db.rollback()
                    raise

        await emitir(uid, "scratchpad", {"revision": next_revision})
        return {"ok": True, "revision": next_revision}

    @get("/imagenes")
    async def list_imagenes(self, request: Request) -> list:
        uid = request.state.usuario_id
        db = await get_db()
        async with db.execute(
            "SELECT * FROM scratchpad_imagenes WHERE usuario_id=? ORDER BY creado_en DESC",
            (uid,),
        ) as cur:
            rows = await cur.fetchall()
        return [dict(r) for r in rows]

    @post("/imagenes")
    async def create_imagen(self, request: Request, data: ImagenBody) -> dict:
        uid = request.state.usuario_id
        db = await get_db()
        cur = await db.execute(
            "INSERT INTO scratchpad_imagenes (usuario_id, filename, path, tamanio, mime) VALUES (?,?,?,?,?)",
            (uid, data.filename, data.path, data.tamanio, data.mime),
        )
        await db.commit()
        return {"id": cur.lastrowid, "path": data.path}

    @delete("/imagenes/{id:int}", status_code=200)
    async def delete_imagen(self, request: Request, id: int) -> dict:
        uid = request.state.usuario_id
        db = await get_db()
        await db.execute(
            "DELETE FROM scratchpad_imagenes WHERE id=? AND usuario_id=?",
            (id, uid),
        )
        await db.commit()
        return {"ok": True}
