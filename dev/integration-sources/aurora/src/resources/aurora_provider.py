from __future__ import annotations

import json

from db.connection import get_db

from .provider import ResourceContext


class AuroraDataProvider:
    id = "aurora"
    label = "Mis datos"

    _category_meta = {
        "notes": ("Notas", "note"),
        "conversations": ("Conversaciones", "bot"),
        "prompts": ("Prompts", "prompt"),
        "captures": ("Capturas", "camera"),
        "reminders": ("Recordatorios", "clock"),
    }

    async def categories(self, context: ResourceContext) -> list[dict]:
        db = await get_db()
        uid = context.usuario_id
        queries = {
            "notes": "SELECT COUNT(*) FROM scratchpad_paginas WHERE usuario_id=?",
            "conversations": """SELECT
                (SELECT COUNT(*) FROM chats WHERE usuario_id=?) +
                (SELECT COUNT(*) FROM cloud_conversaciones WHERE usuario_id=?)""",
            "prompts": """SELECT
                (SELECT COUNT(*) FROM prompts WHERE usuario_id=?) +
                (SELECT COUNT(*) FROM prompts_guardados WHERE usuario_id=?)""",
            "captures": """SELECT
                (SELECT COUNT(*) FROM ext_capturas WHERE usuario_id=?) +
                (SELECT COUNT(*) FROM productividad_capturas WHERE usuario_id=?) +
                (SELECT COUNT(*) FROM yt_extracciones WHERE usuario_id=?)""",
            "reminders": "SELECT COUNT(*) FROM home_reminders WHERE usuario_id=?",
        }
        out = []
        for kind, (label, icon) in self._category_meta.items():
            placeholders = queries[kind].count("?")
            async with db.execute(queries[kind], tuple(uid for _ in range(placeholders))) as cursor:
                row = await cursor.fetchone()
            out.append({"id": kind, "label": label, "icon": icon, "count": int(row[0] or 0)})
        return out

    @staticmethod
    def _like(query: str) -> str:
        return f"%{query.strip()}%"

    async def list(
        self,
        context: ResourceContext,
        *,
        kind: str | None = None,
        path: str = ".",
        query: str = "",
        limit: int = 100,
        offset: int = 0,
    ) -> dict:
        selected = kind if kind in self._category_meta else "notes"
        handler = getattr(self, f"_list_{selected}")
        items = await handler(context.usuario_id, query, limit, offset)
        return {"provider": self.id, "kind": selected, "path": None, "items": items}

    async def _list_notes(self, uid, query, limit, offset):
        db = await get_db()
        async with db.execute(
            """SELECT pagina_id, titulo, descripcion, actualizado_en_ms,
                      length(bloques_json) AS bytes
               FROM scratchpad_paginas
               WHERE usuario_id=? AND (?='' OR titulo LIKE ? OR descripcion LIKE ?)
               ORDER BY posicion, actualizado_en_ms DESC LIMIT ? OFFSET ?""",
            (uid, query, self._like(query), self._like(query), limit, offset),
        ) as cursor:
            rows = await cursor.fetchall()
        return [self._item("notes", row["pagina_id"], row["titulo"], row["descripcion"], row["actualizado_en_ms"], row["bytes"], "scratchpad") for row in rows]

    async def _list_conversations(self, uid, query, limit, offset):
        db = await get_db()
        async with db.execute(
            """SELECT source, rid, name, detail, updated_at, bytes FROM (
                 SELECT 'local-chat' source, CAST(c.id AS TEXT) rid, c.nombre name,
                        COALESCE(c.modelo_id,'') detail, c.actualizado updated_at,
                        COALESCE((SELECT SUM(length(m.contenido)) FROM mensajes m WHERE m.chat_id=c.id),0) bytes
                 FROM chats c WHERE c.usuario_id=?
                 UNION ALL
                 SELECT 'cloud-chat', CAST(cc.id AS TEXT), COALESCE(cc.titulo, cc.llm, 'Conversación'),
                        cc.llm, cc.capturado_en,
                        COALESCE((SELECT SUM(length(cm.contenido)) FROM cloud_mensajes cm WHERE cm.conv_id=cc.id),0)
                 FROM cloud_conversaciones cc WHERE cc.usuario_id=?
               ) WHERE (?='' OR name LIKE ? OR detail LIKE ?)
               ORDER BY updated_at DESC LIMIT ? OFFSET ?""",
            (uid, uid, query, self._like(query), self._like(query), limit, offset),
        ) as cursor:
            rows = await cursor.fetchall()
        return [self._item("conversations", row["rid"], row["name"], row["detail"], row["updated_at"], row["bytes"], row["source"]) for row in rows]

    async def _list_prompts(self, uid, query, limit, offset):
        db = await get_db()
        async with db.execute(
            """SELECT source, rid, name, detail, updated_at, bytes FROM (
                 SELECT 'prompt' source, id rid, nombre name, COALESCE(categoria,tipo,'') detail,
                        COALESCE(actualizado,creado_en) updated_at, length(contenido) bytes
                 FROM prompts WHERE usuario_id=?
                 UNION ALL
                 SELECT 'saved-prompt', CAST(id AS TEXT), COALESCE(nombre,'Prompt'), tipo,
                        creado_en, length(contenido) FROM prompts_guardados WHERE usuario_id=?
               ) WHERE (?='' OR name LIKE ? OR detail LIKE ?)
               ORDER BY updated_at DESC LIMIT ? OFFSET ?""",
            (uid, uid, query, self._like(query), self._like(query), limit, offset),
        ) as cursor:
            rows = await cursor.fetchall()
        return [self._item("prompts", row["rid"], row["name"], row["detail"], row["updated_at"], row["bytes"], row["source"]) for row in rows]

    async def _list_captures(self, uid, query, limit, offset):
        db = await get_db()
        async with db.execute(
            """SELECT source, rid, name, detail, updated_at, bytes FROM (
                 SELECT 'extension-capture' source, CAST(id AS TEXT) rid,
                        COALESCE(titulo,tab_title,'Captura') name, COALESCE(url,tab_url,tipo,'') detail,
                        capturado_en updated_at, COALESCE(chars,length(contenido),0) bytes
                 FROM ext_capturas WHERE usuario_id=?
                 UNION ALL
                 SELECT 'productivity-capture', CAST(id AS TEXT), COALESCE(titulo,'Captura'),
                        COALESCE(url,tipo,''), capturado_en,
                        COALESCE(length(contenido),0)+COALESCE(length(html_limpio),0)
                 FROM productividad_capturas WHERE usuario_id=?
                 UNION ALL
                 SELECT 'youtube-extract', CAST(id AS TEXT), COALESCE(titulo,'Extracción'),
                        COALESCE(url,tipo,''), extraido_en, COALESCE(length(contenido),0)
                 FROM yt_extracciones WHERE usuario_id=?
               ) WHERE (?='' OR name LIKE ? OR detail LIKE ?)
               ORDER BY updated_at DESC LIMIT ? OFFSET ?""",
            (uid, uid, uid, query, self._like(query), self._like(query), limit, offset),
        ) as cursor:
            rows = await cursor.fetchall()
        return [self._item("captures", row["rid"], row["name"], row["detail"], row["updated_at"], row["bytes"], row["source"]) for row in rows]

    async def _list_reminders(self, uid, query, limit, offset):
        db = await get_db()
        async with db.execute(
            """SELECT id, text, done, actualizado FROM home_reminders
               WHERE usuario_id=? AND (?='' OR text LIKE ?)
               ORDER BY done, actualizado DESC LIMIT ? OFFSET ?""",
            (uid, query, self._like(query), limit, offset),
        ) as cursor:
            rows = await cursor.fetchall()
        return [self._item("reminders", row["id"], row["text"], "Completado" if row["done"] else "Pendiente", row["actualizado"], len(row["text"].encode()), "home") for row in rows]

    async def get(self, context: ResourceContext, *, kind: str, resource_id: str, source: str = "") -> dict:
        db = await get_db()
        uid = context.usuario_id
        row = None
        content = ""
        if kind == "notes":
            async with db.execute(
                "SELECT titulo, descripcion, bloques_json FROM scratchpad_paginas WHERE usuario_id=? AND pagina_id=?",
                (uid, resource_id),
            ) as cursor:
                row = await cursor.fetchone()
            if row:
                try:
                    blocks = json.loads(row["bloques_json"] or "[]")
                except (TypeError, ValueError):
                    blocks = []
                lines = []
                for block in blocks:
                    if not isinstance(block, dict):
                        continue
                    text = str(block.get("text") or block.get("childrenText") or "").strip()
                    if text:
                        lines.append(text)
                content = "\n\n".join(lines)
                name, description = row["titulo"], row["descripcion"]
        elif kind == "conversations":
            if source == "cloud-chat":
                async with db.execute(
                    """SELECT cc.titulo name, cc.llm description,
                              GROUP_CONCAT(cm.rol || ': ' || cm.contenido, '\n\n') content
                       FROM cloud_conversaciones cc
                       LEFT JOIN cloud_mensajes cm ON cm.conv_id=cc.id
                       WHERE cc.usuario_id=? AND cc.id=? GROUP BY cc.id""",
                    (uid, resource_id),
                ) as cursor:
                    row = await cursor.fetchone()
            else:
                async with db.execute(
                    """SELECT c.nombre name, c.modelo_id description,
                              GROUP_CONCAT(m.rol || ': ' || m.contenido, '\n\n') content
                       FROM chats c LEFT JOIN mensajes m ON m.chat_id=c.id
                       WHERE c.usuario_id=? AND c.id=? GROUP BY c.id""",
                    (uid, resource_id),
                ) as cursor:
                    row = await cursor.fetchone()
            if row:
                name, description, content = row["name"], row["description"], row["content"] or ""
        elif kind == "prompts":
            table = "prompts_guardados" if source == "saved-prompt" else "prompts"
            async with db.execute(
                f"SELECT nombre name, tipo description, contenido content FROM {table} WHERE usuario_id=? AND id=?",
                (uid, resource_id),
            ) as cursor:
                row = await cursor.fetchone()
            if row:
                name, description, content = row["name"], row["description"], row["content"] or ""
        elif kind == "captures":
            specs = {
                "extension-capture": ("ext_capturas", "COALESCE(titulo,tab_title,'Captura')", "COALESCE(url,tab_url,tipo,'')", "contenido"),
                "productivity-capture": ("productividad_capturas", "COALESCE(titulo,'Captura')", "COALESCE(url,tipo,'')", "COALESCE(contenido,html_limpio,'')"),
                "youtube-extract": ("yt_extracciones", "COALESCE(titulo,'Extracción')", "COALESCE(url,tipo,'')", "contenido"),
            }
            table, name_expr, detail_expr, content_expr = specs.get(source, specs["extension-capture"])
            async with db.execute(
                f"SELECT {name_expr} name, {detail_expr} description, {content_expr} content FROM {table} WHERE usuario_id=? AND id=?",
                (uid, resource_id),
            ) as cursor:
                row = await cursor.fetchone()
            if row:
                name, description, content = row["name"], row["description"], row["content"] or ""
        elif kind == "reminders":
            async with db.execute(
                "SELECT text name, CASE done WHEN 1 THEN 'Completado' ELSE 'Pendiente' END description FROM home_reminders WHERE usuario_id=? AND id=?",
                (uid, resource_id),
            ) as cursor:
                row = await cursor.fetchone()
            if row:
                name, description, content = row["name"], row["description"], row["name"]
        else:
            raise ValueError(f"Tipo de recurso desconocido: {kind}")
        if not row:
            raise ValueError("Recurso no encontrado")
        return {
            "id": str(resource_id),
            "uri": f"aurora://{kind}/{source or 'aurora'}/{resource_id}",
            "provider": self.id,
            "kind": kind,
            "name": name or "Sin título",
            "description": description or "",
            "content": content,
            "sourceModule": source,
            "dataClass": "user",
            "retention": "permanent",
        }

    async def action(self, context: ResourceContext, *, action: str, resource_id: str, value: str = "") -> dict:
        raise ValueError("Las acciones de datos Aurora pertenecen a su módulo de origen")

    def _item(self, kind, resource_id, name, description, updated_at, size, source):
        return {
            "id": str(resource_id),
            "uri": f"aurora://{kind}/{source}/{resource_id}",
            "provider": self.id,
            "kind": kind,
            "name": name or "Sin título",
            "description": description or "",
            "updatedAt": updated_at,
            "size": int(size or 0),
            "sourceModule": source,
            "dataClass": "user",
            "retention": "permanent",
            "capabilities": ["read", "export"],
        }
