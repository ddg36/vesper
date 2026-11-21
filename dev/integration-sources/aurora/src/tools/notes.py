import asyncio
import json
import time
import uuid
from copy import deepcopy

import aiosqlite
from litestar import post
from litestar.connection import Request

from eventos_ws import emitir
from db.connection import DB_PATH
from .contract import ToolContract, schema
from .registry import register


CURRENT_NOTE_TIMEOUT_S = 0.6
_CURRENT_NOTE_PENDING: dict[str, tuple[dict, int]] = {}


BLOCK_TYPES = {
    "paragraph", "heading_1", "heading_2", "heading_3", "bullet", "todo",
    "quote", "code", "callout", "toggle", "form_field", "drawing", "divider",
    "mini_table", "mini_kanban", "image", "bookmark",
}


def _now_ms() -> int:
    return int(time.time() * 1000)


def _new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:12]}"


def _json_list(raw) -> list:
    if isinstance(raw, list):
        return raw
    try:
        value = json.loads(raw or "[]")
    except (TypeError, ValueError):
        value = []
    return value if isinstance(value, list) else []


def _block_rows(block: dict) -> int:
    if block.get("type") == "mini_table":
        return max(1, len(block.get("rows") or []))
    text = str(block.get("text") or "")
    return max(1, len(text.split("\n")))


def _preview(block: dict, limit: int = 100) -> str:
    if block.get("type") == "mini_table":
        rows = block.get("rows") or []
        if rows:
            return " | ".join(str(v) for v in (rows[0].get("cells") or []))[:limit]
    text = str(block.get("text") or "")
    first = next((line.strip() for line in text.split("\n") if line.strip()), "")
    return first[:limit]


def _with_text(payload: dict, text: str | None = None) -> dict:
    """Mantiene salida estructurada y agrega texto para clientes Aurora/Pi."""
    body = {"ok": True, **payload}
    body["text"] = text if text is not None else json.dumps(payload, ensure_ascii=False, indent=2)
    return body


def _make_block(block_type: str = "paragraph", text: str = "", *, label: str = "", lang: str = "text") -> dict:
    if block_type not in BLOCK_TYPES:
        raise ValueError(f"tipo de bloque no soportado: {block_type}")
    now = _now_ms()
    block = {
        "id": _new_id("block"),
        "type": block_type,
        "text": str(text or ""),
        "label": str(label or "")[:200],
        "createdAt": now,
        "updatedAt": now,
    }
    if block_type == "todo":
        lines = block["text"].split("\n")
        block.update({"checked": False, "checkedItems": [False] * len(lines), "todoNotes": [""] * len(lines)})
    elif block_type == "toggle":
        block.update({"open": True, "childrenText": ""})
    elif block_type == "code":
        block.update({
            "lang": str(lang or "text")[:64], "codeRevision": 0, "timeoutSec": 30,
            "execution": None, "executionHistory": [],
        })
    elif block_type == "callout":
        block["tone"] = "info"
    elif block_type == "form_field":
        block.update({"fieldType": "text", "options": [], "required": False})
    elif block_type == "drawing":
        block.update({"drawingRows": 16, "drawingColumns": 36})
        if not block["text"]:
            block["text"] = "\n".join(["." * 36 for _ in range(16)])
    elif block_type == "mini_table":
        block.update({"columns": ["Name", "Status", "Tag", "Created"], "rows": []})
    elif block_type == "mini_kanban":
        block["columns"] = [
            {"id": _new_id("col"), "title": "Inbox", "cards": []},
            {"id": _new_id("col"), "title": "Doing", "cards": []},
            {"id": _new_id("col"), "title": "Done", "cards": []},
        ]
    elif block_type == "image":
        block.update({"url": "", "caption": "", "alt": ""})
    elif block_type == "bookmark":
        block.update({"url": "", "title": "", "description": ""})
    return block


def _caller_uid(caller: dict) -> int:
    uid = caller.get("usuario_id")
    if uid is None:
        raise ValueError("Aurora Notes requiere un usuario autenticado")
    return int(uid)


async def _revision(db, uid: int) -> int:
    async with db.execute("SELECT revision FROM scratchpad_estado WHERE usuario_id=?", (uid,)) as cur:
        row = await cur.fetchone()
    return int(row[0] if row else 0)


async def _notes(db, uid: int):
    db.row_factory = aiosqlite.Row
    async with db.execute(
        "SELECT pagina_id,titulo,icono,descripcion,posicion,creado_en_ms,actualizado_en_ms,bloques_json "
        "FROM scratchpad_paginas WHERE usuario_id=? ORDER BY posicion,pagina_id",
        (uid,),
    ) as cur:
        return await cur.fetchall()


def _note_ref(args: dict) -> str:
    """Referencia segura: note_id gana; note acepta ID o título."""
    ref = str(args.get("note_id") or args.get("note") or "").strip()
    if not ref:
        raise ValueError("note_id o note es requerido")
    return ref


def _resolve_note(rows, ref: str):
    ref = str(ref or "").strip()
    if not ref:
        raise ValueError("note es requerido (id o título)")
    exact_id = next((row for row in rows if row["pagina_id"] == ref), None)
    if exact_id:
        return exact_id
    folded = ref.casefold()
    exact_title = [row for row in rows if str(row["titulo"] or "").casefold() == folded]
    if len(exact_title) == 1:
        return exact_title[0]
    partial = [row for row in rows if folded in str(row["titulo"] or "").casefold()]
    if len(partial) == 1:
        return partial[0]
    if len(exact_title) > 1 or len(partial) > 1:
        raise ValueError(f"note es ambiguo: {ref!r}; usa note_id")
    raise ValueError(f"nota no encontrada: {ref}")


def _resolve_line(blocks: list, line: int):
    """Resuelve una fila lógica global a bloque y fila interna 1-based."""
    target = int(line)
    if target < 1:
        raise ValueError("line debe ser >= 1")
    cursor = 1
    for i, block in enumerate(blocks):
        count = _block_rows(block)
        end = cursor + count - 1
        if cursor <= target <= end:
            return i, block, target - cursor + 1, cursor, end
        cursor = end + 1
    raise ValueError(f"line {target} fuera de rango; la nota tiene {cursor - 1} filas lógicas")


def _resolve_block(blocks: list, ref=None, index=None):
    if ref is not None and str(ref).strip():
        s = str(ref).strip()
        block = next((item for item in blocks if str(item.get("id") or "") == s), None)
        if block:
            return blocks.index(block), block
        if s.isdigit():
            i = int(s) - 1
            if 0 <= i < len(blocks):
                return i, blocks[i]
        raise ValueError(f"bloque no encontrado: {s}")
    if index is not None:
        i = int(index) - 1
        if 0 <= i < len(blocks):
            return i, blocks[i]
        raise ValueError(f"block_index fuera de rango: {index}")
    raise ValueError("block_id/ref o block_index es requerido")


def _outline(row, revision: int) -> dict:
    blocks = _json_list(row["bloques_json"])
    logical = 1
    outlined = []
    for i, block in enumerate(blocks):
        rows = _block_rows(block)
        outlined.append({
            "block_index": i + 1,
            "block_id": block.get("id"),
            "type": block.get("type", "paragraph"),
            "label": block.get("label", ""),
            "rows": rows,
            "line_start": logical,
            "line_end": logical + rows - 1,
            "preview": _preview(block),
            "json_path": f"blocks[{i}]",
        })
        logical += rows
    return {
        "note_id": row["pagina_id"], "title": row["titulo"], "revision": revision,
        "blocks": len(blocks), "logical_lines": logical - 1, "outline": outlined,
    }


def _note_list_payload(rows, revision: int) -> list[dict]:
    return [
        {
            "note_id": row["pagina_id"], "title": row["titulo"], "position": row["posicion"],
            "blocks": len(_json_list(row["bloques_json"])), "updated_at_ms": row["actualizado_en_ms"],
        }
        for row in rows
    ]


def _record_current_note_response(req_id: str, uid: int, result: dict) -> bool:
    pending = _CURRENT_NOTE_PENDING.get(str(req_id or ""))
    if not pending or pending[1] != int(uid):
        return False
    state = pending[0]
    responses = state["responses"]
    responses.append(result if isinstance(result, dict) else {})
    # La fuente preferida es un sidepanel que realmente esté mostrando
    # Scratchpad. Si sólo responden otras superficies esperamos el timeout
    # corto para no elegir una newtab antes que el sidepanel real.
    if result.get("surface") == "sidepanel" and result.get("scratchpad_visible") is True:
        state["event"].set()
    return True


def _choose_current_note_response(responses: list[dict]) -> dict | None:
    if not responses:
        return None
    priorities = (
        lambda r: r.get("surface") == "sidepanel" and r.get("scratchpad_visible") is True,
        # Si hay sidepanel conectado, su estado manda incluso cuando Scratchpad
        # está cerrado. Esto evita confundir una pestaña standalone/newtab de
        # otro agente con la nota que el usuario realmente tiene abierta.
        lambda r: r.get("surface") == "sidepanel",
        lambda r: r.get("scratchpad_visible") is True,
        lambda _r: True,
    )
    for predicate in priorities:
        candidate = next((item for item in responses if predicate(item)), None)
        if candidate is not None:
            return candidate
    return None


async def notes_current(args: dict, caller: dict) -> dict:
    """Detecta pasivamente la nota visible en la UI; nunca navega ni abre Scratchpad."""
    uid = _caller_uid(caller)
    req_id = uuid.uuid4().hex
    state = {"responses": [], "event": asyncio.Event()}
    _CURRENT_NOTE_PENDING[req_id] = (state, uid)
    delivered = 0
    try:
        delivered = await emitir(uid, "aurora_notes_current_request", {"reqId": req_id})
        if delivered:
            try:
                await asyncio.wait_for(state["event"].wait(), CURRENT_NOTE_TIMEOUT_S)
                # Una gracia mínima deja entrar otra superficie que haya
                # respondido prácticamente a la vez, sin volver lenta la tool.
                await asyncio.sleep(0.03)
            except asyncio.TimeoutError:
                pass
        responses = list(state["responses"])
    finally:
        _CURRENT_NOTE_PENDING.pop(req_id, None)

    live = _choose_current_note_response(responses)
    async with aiosqlite.connect(str(DB_PATH)) as db:
        rows = await _notes(db, uid)
        rev = await _revision(db, uid)

    available = _note_list_payload(rows, rev)
    if not live or live.get("scratchpad_visible") is not True or not live.get("note_id"):
        reason = "ui_disconnected" if not responses else "scratchpad_not_visible"
        payload = {
            "current": None,
            "revision": rev,
            "reason": reason,
            "needs_choice": bool(available),
            "available_notes": available,
            "ui": live or {"connected": bool(delivered)},
        }
        return _with_text(payload)

    try:
        row = _resolve_note(rows, str(live.get("note_id")))
    except ValueError:
        # Puede ocurrir durante la fracción de segundo entre crear una nota en
        # UI y su autosave. No inventamos contenido desde una revisión vieja.
        return _with_text({
            "current": {
                "note_id": live.get("note_id"),
                "title": live.get("title") or "Untitled",
                "live_only": True,
            },
            "revision": rev,
            "reason": "current_note_not_persisted_yet",
            "needs_choice": False,
            "available_notes": available,
            "ui": live,
        })

    max_blocks = max(1, min(200, int(args.get("max_blocks") or 50)))
    blocks = _json_list(row["bloques_json"])
    current = {
        **_outline(row, rev),
        "content": [
            {
                "block_index": i + 1,
                "block_id": block.get("id"),
                "type": block.get("type"),
                "label": block.get("label", ""),
                "text": str(block.get("text") or "")[:12000],
            }
            for i, block in enumerate(blocks[:max_blocks])
        ],
        "truncated": len(blocks) > max_blocks,
    }
    return _with_text({
        "current": current,
        "revision": rev,
        "needs_choice": False,
        "available_notes": [],
        "ui": live,
    })


@post("/tools/notes/current/answer")
async def notes_current_answer(request: Request, data: dict) -> dict:
    req_id = str(data.get("reqId") or "")
    uid = getattr(request.state, "usuario_id", None)
    if uid is None or not _record_current_note_response(req_id, int(uid), data.get("result") or {}):
        return {"ok": False, "error": "reqId desconocido, vencido o de otro usuario."}
    return {"ok": True}


NOTES_ROUTES = [notes_current_answer]


async def notes_list(args: dict, caller: dict) -> dict:
    uid = _caller_uid(caller)
    async with aiosqlite.connect(str(DB_PATH)) as db:
        rows = await _notes(db, uid)
        rev = await _revision(db, uid)
    payload = {"revision": rev, "notes": _note_list_payload(rows, rev)}
    return _with_text(payload)


async def notes_describe(args: dict, caller: dict) -> dict:
    uid = _caller_uid(caller)
    async with aiosqlite.connect(str(DB_PATH)) as db:
        rows = await _notes(db, uid)
        row = _resolve_note(rows, _note_ref(args))
        rev = await _revision(db, uid)
    return _with_text(_outline(row, rev))


async def notes_read(args: dict, caller: dict) -> dict:
    uid = _caller_uid(caller)
    async with aiosqlite.connect(str(DB_PATH)) as db:
        rows = await _notes(db, uid)
        row = _resolve_note(rows, _note_ref(args))
        rev = await _revision(db, uid)
    blocks = _json_list(row["bloques_json"])
    if args.get("block_id") is None and args.get("block_index") is None:
        max_blocks = max(1, min(200, int(args.get("max_blocks") or 50)))
        payload = {**_outline(row, rev), "content": [
            {"block_index": i + 1, "block_id": block.get("id"), "type": block.get("type"),
             "label": block.get("label", ""), "text": str(block.get("text") or "")[:12000]}
            for i, block in enumerate(blocks[:max_blocks])
        ], "truncated": len(blocks) > max_blocks}
        return _with_text(payload)
    i, block = _resolve_block(blocks, args.get("block_id"), args.get("block_index"))
    result = deepcopy(block)
    result["block_index"] = i + 1
    result["json_path"] = f"blocks[{i}]"
    row_no = args.get("row")
    if row_no is not None:
        line = int(row_no)
        if block.get("type") == "mini_table":
            rows = list(block.get("rows") or [])
            if line < 1 or line > len(rows):
                raise ValueError(f"fila {line} fuera de rango")
            cells = list(rows[line - 1].get("cells") or [])
            result = {
                "block_index": i + 1, "block_id": block.get("id"), "type": block.get("type"),
                "row": line, "cells": cells, "text": " | ".join(str(cell) for cell in cells),
                "json_path": f"blocks[{i}].rows[{line - 1}].cells",
            }
        else:
            lines = str(block.get("text") or "").split("\n")
            if line < 1 or line > len(lines):
                raise ValueError(f"fila {line} fuera de rango")
            result = {
                "block_index": i + 1, "block_id": block.get("id"), "type": block.get("type"),
                "row": line, "text": lines[line - 1], "json_path": f"blocks[{i}].text:row({line})",
            }
    return _with_text({"note_id": row["pagina_id"], "title": row["titulo"], "revision": rev, "block": result})


async def notes_locate(args: dict, caller: dict) -> dict:
    uid = _caller_uid(caller)
    line = int(args.get("line") or 0)
    async with aiosqlite.connect(str(DB_PATH)) as db:
        rows = await _notes(db, uid)
        row = _resolve_note(rows, _note_ref(args))
        rev = await _revision(db, uid)
    blocks = _json_list(row["bloques_json"])
    i, block, row_no, _start, _end = _resolve_line(blocks, line)
    path = f"blocks[{i}].rows[{row_no - 1}].cells" if block.get("type") == "mini_table" else f"blocks[{i}].text:row({row_no})"
    return _with_text({"note_id": row["pagina_id"], "title": row["titulo"], "revision": rev,
            "line": line, "block_index": i + 1, "block_id": block.get("id"),
            "type": block.get("type"), "row": row_no,
            "json_path": path, "preview": _preview(block)})


async def _load_for_write(db, uid: int, note_ref: str, expected_revision=None):
    await db.execute("BEGIN IMMEDIATE")
    rev = await _revision(db, uid)
    if expected_revision is not None and int(expected_revision) != rev:
        raise ValueError(f"conflicto de revisión: expected={int(expected_revision)}, actual={rev}")
    rows = await _notes(db, uid)
    row = _resolve_note(rows, note_ref)
    return row, _json_list(row["bloques_json"]), rev


async def _commit_blocks(db, uid: int, row, blocks: list, rev: int) -> int:
    now = _now_ms()
    blocks_json = json.dumps(blocks, ensure_ascii=False, separators=(",", ":"))
    if len(blocks_json.encode("utf-8")) > 16 * 1024 * 1024:
        raise ValueError("la nota excede el límite persistente de 16 MiB")
    await db.execute(
        "UPDATE scratchpad_paginas SET bloques_json=?, actualizado_en_ms=? WHERE usuario_id=? AND pagina_id=?",
        (blocks_json, now, uid, row["pagina_id"]),
    )
    next_rev = rev + 1
    # Una tool de Notas puede escribir en una nota que NO es la que el usuario
    # tiene abierta. Avanzar la revisión nunca debe cambiar pagina_activa_id ni
    # borrar acceso_rapido_json. Sólo creamos estado si por alguna razón aún no
    # existe; en el caso normal actualizamos exclusivamente la revisión.
    cur = await db.execute(
        "UPDATE scratchpad_estado SET revision=?, actualizado=unixepoch() WHERE usuario_id=?",
        (next_rev, uid),
    )
    if cur.rowcount == 0:
        await db.execute(
            "INSERT INTO scratchpad_estado(usuario_id,pagina_activa_id,acceso_rapido_json,revision,actualizado) "
            "VALUES(?,?,?, ?,unixepoch())",
            (uid, row["pagina_id"], "[]", next_rev),
        )
    await db.commit()
    # pageId permite que clientes montados sepan qué nota cambió sin enviar
    # el JSON completo por WebSocket (una nota puede acercarse a 16 MiB).
    await emitir(uid, "scratchpad", {"revision": next_rev, "pageId": row["pagina_id"], "source": "aurora_notes"})
    return next_rev


def _split_text_block_after_row(block: dict, row: int) -> dict:
    """Parte un bloque textual para insertar exactamente entre dos filas."""
    unsupported = {"mini_table", "mini_kanban", "drawing", "image", "bookmark", "divider"}
    if block.get("type") in unsupported:
        raise ValueError(
            f"no se puede insertar dentro de filas de un bloque {block.get('type')}; usa el borde del bloque"
        )
    lines = str(block.get("text") or "").split("\n")
    if row < 1 or row >= len(lines):
        raise ValueError("la división interna requiere una fila que no sea la última")

    now = _now_ms()
    suffix = deepcopy(block)
    suffix["id"] = _new_id("block")
    suffix["createdAt"] = now
    suffix["updatedAt"] = now
    block["text"] = "\n".join(lines[:row])
    suffix["text"] = "\n".join(lines[row:])
    block["updatedAt"] = now

    if block.get("type") == "todo":
        checked = list(block.get("checkedItems") or [])
        notes = list(block.get("todoNotes") or [])
        while len(checked) < len(lines):
            checked.append(bool(block.get("checked")))
        while len(notes) < len(lines):
            notes.append("")
        block["checkedItems"], suffix["checkedItems"] = checked[:row], checked[row:]
        block["todoNotes"], suffix["todoNotes"] = notes[:row], notes[row:]
        block["checked"] = bool(block["checkedItems"]) and all(block["checkedItems"])
        suffix["checked"] = bool(suffix["checkedItems"]) and all(suffix["checkedItems"])

    if block.get("type") == "code":
        for part in (block, suffix):
            part["execution"] = None
            part["executionHistory"] = []
            part["codeRevision"] = now

    return suffix


def _apply_insert(blocks: list, args: dict) -> dict:
    block_type = str(args.get("type") or "paragraph")
    block = _make_block(
        block_type,
        args.get("text") or "",
        label=args.get("label") or "",
        lang=args.get("lang") or "text",
    )
    split_meta = None

    if args.get("after_line") is not None:
        line = int(args.get("after_line"))
        if line == 0:
            at = 0
        else:
            i, target, row_no, _start, end = _resolve_line(blocks, line)
            if line == end:
                at = i + 1
            else:
                suffix = _split_text_block_after_row(target, row_no)
                blocks.insert(i + 1, suffix)
                at = i + 1
                split_meta = {
                    "source_block_id": target.get("id"),
                    "suffix_block_id": suffix.get("id"),
                    "after_row": row_no,
                }
    elif args.get("after_block_id") is not None:
        i, _ = _resolve_block(blocks, args.get("after_block_id"), None)
        at = i + 1
    elif args.get("after_block_index") is not None:
        raw = int(args.get("after_block_index"))
        if raw < 0 or raw > len(blocks):
            raise ValueError(f"after_block_index fuera de rango: {raw}")
        at = raw
    else:
        at = len(blocks)

    blocks.insert(at, block)
    result = {
        "block_id": block["id"],
        "block_index": at + 1,
        "type": block_type,
        "json_path": f"blocks[{at}]",
    }
    if split_meta:
        result["split"] = split_meta
    return result


def _apply_update_block(blocks: list, args: dict) -> dict:
    i, block = _resolve_block(blocks, args.get("block_id"), args.get("block_index"))
    mode = str(args.get("mode") or "replace")
    if mode not in {"replace", "append"}:
        raise ValueError("mode debe ser replace o append")
    text = str(args.get("text") or "")
    block["text"] = f"{block.get('text') or ''}\n{text}" if mode == "append" and block.get("text") else text
    if "label" in args and args.get("label") is not None:
        block["label"] = str(args.get("label") or "")[:200]
    if block.get("type") == "todo":
        lines = block["text"].split("\n")
        checked = list(block.get("checkedItems") or [])[:len(lines)]
        task_notes = list(block.get("todoNotes") or [])[:len(lines)]
        while len(checked) < len(lines):
            checked.append(bool(block.get("checked")))
        while len(task_notes) < len(lines):
            task_notes.append("")
        block["checkedItems"] = checked
        block["todoNotes"] = task_notes
        block["checked"] = bool(checked) and all(checked)
    if block.get("type") == "code":
        if args.get("lang") is not None:
            block["lang"] = str(args.get("lang") or "text")[:64]
        block["execution"] = None
        block["executionHistory"] = []
        block["codeRevision"] = _now_ms()
    block["updatedAt"] = _now_ms()
    return {"block_id": block.get("id"), "block_index": i + 1, "type": block.get("type"), "chars": len(block["text"])}


def _apply_update_row(blocks: list, args: dict) -> dict:
    i, block = _resolve_block(blocks, args.get("block_id"), args.get("block_index"))
    row = int(args.get("row") or 0)
    if block.get("type") == "mini_table":
        rows = list(block.get("rows") or [])
        if row < 1 or row > len(rows):
            raise ValueError(f"fila {row} fuera de rango")
        rows[row - 1] = {**rows[row - 1], "cells": [cell.strip() for cell in str(args.get("text") or "").split("|")]}
        block["rows"] = rows
        block["updatedAt"] = _now_ms()
        return {"block_id": block.get("id"), "block_index": i + 1, "row": row,
                "json_path": f"blocks[{i}].rows[{row - 1}].cells"}
    lines = str(block.get("text") or "").split("\n")
    if row < 1 or row > len(lines):
        raise ValueError(f"fila {row} fuera de rango")
    lines[row - 1] = str(args.get("text") or "")
    block["text"] = "\n".join(lines)
    if block.get("type") == "code":
        block["execution"] = None
        block["executionHistory"] = []
        block["codeRevision"] = _now_ms()
    block["updatedAt"] = _now_ms()
    return {"block_id": block.get("id"), "block_index": i + 1, "row": row, "json_path": f"blocks[{i}].text:row({row})"}


def _apply_set_task(blocks: list, args: dict) -> dict:
    if args.get("checked") is None and args.get("note_text") is None:
        raise ValueError("set_task requiere checked y/o note_text")
    i, block = _resolve_block(blocks, args.get("block_id"), args.get("block_index"))
    if block.get("type") != "todo":
        raise ValueError("el bloque indicado no es tipo todo")
    lines = str(block.get("text") or "").split("\n")
    row = int(args.get("row") or 0)
    if row < 1 or row > len(lines):
        raise ValueError(f"fila {row} fuera de rango")
    checked = list(block.get("checkedItems") or [])
    notes = list(block.get("todoNotes") or [])
    while len(checked) < len(lines): checked.append(bool(block.get("checked")))
    while len(notes) < len(lines): notes.append("")
    if "checked" in args and args.get("checked") is not None:
        checked[row - 1] = bool(args.get("checked"))
    if "note_text" in args and args.get("note_text") is not None:
        notes[row - 1] = str(args.get("note_text") or "")[:4000]
    block["checkedItems"] = checked
    block["todoNotes"] = notes
    block["checked"] = bool(checked) and all(checked)
    block["updatedAt"] = _now_ms()
    return {"block_id": block.get("id"), "block_index": i + 1, "row": row,
            "checked": checked[row - 1], "note": notes[row - 1]}


def _apply_move(blocks: list, args: dict) -> dict:
    i, block = _resolve_block(blocks, args.get("block_id"), args.get("block_index"))
    to = int(args.get("to_index") or 0) - 1
    if to < 0 or to >= len(blocks):
        raise ValueError(f"to_index fuera de rango: {to + 1}")
    blocks.pop(i)
    blocks.insert(to, block)
    return {"block_id": block.get("id"), "from_index": i + 1, "to_index": to + 1}


def _apply_delete(blocks: list, args: dict) -> dict:
    i, block = _resolve_block(blocks, args.get("block_id"), args.get("block_index"))
    blocks.pop(i)
    if not blocks:
        blocks.append(_make_block("paragraph"))
    return {"deleted_block_id": block.get("id"), "deleted_index": i + 1, "type": block.get("type")}


async def _single_write(args: dict, caller: dict, apply_fn) -> dict:
    uid = _caller_uid(caller)
    async with aiosqlite.connect(str(DB_PATH)) as db:
        db.row_factory = aiosqlite.Row
        await db.execute("PRAGMA busy_timeout=5000")
        try:
            row, blocks, rev = await _load_for_write(db, uid, _note_ref(args), args.get("expected_revision"))
            result = apply_fn(blocks, args)
            next_rev = await _commit_blocks(db, uid, row, blocks, rev)
        except Exception:
            await db.rollback()
            raise
    payload = {"note_id": row["pagina_id"], "title": row["titulo"], "revision": next_rev, **result}
    return _with_text(payload)


async def notes_insert_block(args, caller): return await _single_write(args, caller, _apply_insert)
async def notes_update_block(args, caller): return await _single_write(args, caller, _apply_update_block)
async def notes_update_row(args, caller): return await _single_write(args, caller, _apply_update_row)
async def notes_set_task(args, caller): return await _single_write(args, caller, _apply_set_task)
async def notes_move_block(args, caller): return await _single_write(args, caller, _apply_move)
async def notes_delete_block(args, caller): return await _single_write(args, caller, _apply_delete)


async def notes_batch(args: dict, caller: dict) -> dict:
    uid = _caller_uid(caller)
    operations = args.get("operations") or []
    if not isinstance(operations, list) or not operations or len(operations) > 50:
        raise ValueError("operations debe contener entre 1 y 50 operaciones")
    dispatch = {
        "insert_block": _apply_insert,
        "update_block": _apply_update_block,
        "update_row": _apply_update_row,
        "set_task": _apply_set_task,
        "move_block": _apply_move,
        "delete_block": _apply_delete,
    }
    async with aiosqlite.connect(str(DB_PATH)) as db:
        db.row_factory = aiosqlite.Row
        await db.execute("PRAGMA busy_timeout=5000")
        try:
            row, blocks, rev = await _load_for_write(db, uid, _note_ref(args), args.get("expected_revision"))
            results = []
            for n, operation in enumerate(operations, start=1):
                if not isinstance(operation, dict):
                    raise ValueError(f"operations[{n}] debe ser objeto")
                op = str(operation.get("op") or "")
                fn = dispatch.get(op)
                if not fn:
                    raise ValueError(f"operations[{n}].op no soportado: {op}")
                results.append({"n": n, "op": op, **fn(blocks, operation)})
            next_rev = await _commit_blocks(db, uid, row, blocks, rev)
        except Exception:
            await db.rollback()
            raise
    return _with_text({"note_id": row["pagina_id"], "title": row["titulo"], "revision": next_rev, "results": results})


NOTE = {"type": "string", "description": "ID estable o título de la nota (conveniencia humana)"}
NOTE_ID = {"type": "string", "description": "ID estable de la nota; tiene prioridad sobre note"}
REV = {"type": "integer", "minimum": 0, "description": "Revisión leída previamente; obligatoria en mutaciones para evitar pisar cambios concurrentes"}
BLOCK_ID = {"type": "string", "description": "ID estable del bloque; preferido frente al índice humano"}
BLOCK_INDEX = {"type": "integer", "minimum": 1, "description": "Índice humano 1-based del bloque"}

register(ToolContract(
    name="aurora_notes_current",
    description=(
        "Passively detects the note visible in the user's Scratchpad and returns its content. "
        "Doesn't open or change views. If Scratchpad isn't visible or the UI isn't connected, returns available notes with needs_choice=true so you can ask the user which one."
    ),
    input_schema=schema({"max_blocks": {"type": "integer", "minimum": 1, "maximum": 200}}),
    handler=notes_current, tags=["notes", "scratchpad", "read", "ui"], timeout=5,
))
register(ToolContract(
    name="aurora_notes_list", description="Enumerates the authenticated user's notes: stable IDs, titles, block count, revision.",
    input_schema=schema({}), handler=notes_list, tags=["notes", "scratchpad", "read"],
))
register(ToolContract(
    name="aurora_notes_describe", description="Summarizes a note without dumping its content: blocks, stable IDs, type, logical rows, preview, json_path.",
    input_schema=schema({"note": NOTE, "note_id": NOTE_ID}), handler=notes_describe, tags=["notes", "scratchpad", "read"],
))
register(ToolContract(
    name="aurora_notes_read", description="Returns a note, block or row by explicit identity. Doesn't need Scratchpad open.",
    input_schema=schema({"note": NOTE, "note_id": NOTE_ID, "block_id": BLOCK_ID, "block_index": BLOCK_INDEX,
                         "row": {"type": "integer", "minimum": 1}, "max_blocks": {"type": "integer", "minimum": 1, "maximum": 200}}),
    handler=notes_read, tags=["notes", "scratchpad", "read"],
))
register(ToolContract(
    name="aurora_notes_locate", description="Translates a note's global logical row to note_id/block_id/block_index/row/json_path.",
    input_schema=schema({"note": NOTE, "note_id": NOTE_ID, "line": {"type": "integer", "minimum": 1}}, ["line"]), handler=notes_locate,
    tags=["notes", "scratchpad", "read"],
))
register(ToolContract(
    name="aurora_notes_insert_block", description="Adds a structured block into a note by ID/title, at an explicit position; requires optimistic revision.",
    input_schema=schema({"note": NOTE, "note_id": NOTE_ID, "type": {"type": "string", "enum": sorted(BLOCK_TYPES)}, "text": {"type": "string"},
                         "label": {"type": "string"}, "lang": {"type": "string"}, "after_block_id": BLOCK_ID,
                         "after_block_index": {"type": "integer", "minimum": 0},
                         "after_line": {"type": "integer", "minimum": 0, "description": "Fila lógica global; 0 inserta al principio. Si cae dentro de un bloque textual, lo divide conservando contenido."},
                         "expected_revision": REV}, ["type", "expected_revision"]),
    handler=notes_insert_block, risk="medium", tags=["notes", "scratchpad", "write"],
))
register(ToolContract(
    name="aurora_notes_update_block", description="Replaces or appends text to an identified block, regardless of the active view.",
    input_schema=schema({"note": NOTE, "note_id": NOTE_ID, "block_id": BLOCK_ID, "block_index": BLOCK_INDEX, "text": {"type": "string"},
                         "label": {"type": "string"}, "lang": {"type": "string"}, "mode": {"type": "string", "enum": ["replace", "append"]},
                         "expected_revision": REV}, ["text", "expected_revision"]), handler=notes_update_block, risk="medium", tags=["notes", "scratchpad", "write"],
))
register(ToolContract(
    name="aurora_notes_update_row", description="Replaces a 1-based row within an identified text block, leaving other rows untouched.",
    input_schema=schema({"note": NOTE, "note_id": NOTE_ID, "block_id": BLOCK_ID, "block_index": BLOCK_INDEX, "row": {"type": "integer", "minimum": 1},
                         "text": {"type": "string"}, "expected_revision": REV}, ["row", "text", "expected_revision"]),
    handler=notes_update_row, risk="medium", tags=["notes", "scratchpad", "write"],
))
register(ToolContract(
    name="aurora_notes_set_task", description="Checks/unchecks or comments a row in an identified todo block.",
    input_schema=schema({"note": NOTE, "note_id": NOTE_ID, "block_id": BLOCK_ID, "block_index": BLOCK_INDEX, "row": {"type": "integer", "minimum": 1},
                         "checked": {"type": "boolean"}, "note_text": {"type": "string"}, "expected_revision": REV}, ["row", "expected_revision"]),
    handler=notes_set_task, risk="medium", tags=["notes", "scratchpad", "write"],
))
register(ToolContract(
    name="aurora_notes_move_block", description="Relocates an identified block to another 1-based index within the same note.",
    input_schema=schema({"note": NOTE, "note_id": NOTE_ID, "block_id": BLOCK_ID, "block_index": BLOCK_INDEX, "to_index": {"type": "integer", "minimum": 1},
                         "expected_revision": REV}, ["to_index", "expected_revision"]), handler=notes_move_block, risk="medium", tags=["notes", "scratchpad", "write"],
))
register(ToolContract(
    name="aurora_notes_delete_block", description="Removes an identified block. Keeps at least one empty block.",
    input_schema=schema({"note": NOTE, "note_id": NOTE_ID, "block_id": BLOCK_ID, "block_index": BLOCK_INDEX, "expected_revision": REV}, ["expected_revision"]),
    handler=notes_delete_block, risk="medium", tags=["notes", "scratchpad", "write"],
))
register(ToolContract(
    name="aurora_notes_batch", description="Atomically applies up to 50 operations on one note/revision: insert/update row/task/move/delete.",
    input_schema=schema({
        "note": NOTE,
        "note_id": NOTE_ID,
        "expected_revision": REV,
        "operations": {"type": "array", "items": {"type": "object", "properties": {
            "op": {"type": "string", "enum": ["insert_block", "update_block", "update_row", "set_task", "move_block", "delete_block"]},
            "type": {"type": "string"}, "text": {"type": "string"}, "label": {"type": "string"}, "lang": {"type": "string"},
            "block_id": {"type": "string"}, "block_index": {"type": "integer"}, "after_block_id": {"type": "string"},
            "after_block_index": {"type": "integer"}, "after_line": {"type": "integer"}, "to_index": {"type": "integer"}, "row": {"type": "integer"},
            "checked": {"type": "boolean"}, "note_text": {"type": "string"}, "mode": {"type": "string"}
        }, "required": ["op"], "additionalProperties": False}},
    }, ["expected_revision", "operations"]), handler=notes_batch, risk="medium", tags=["notes", "scratchpad", "write", "batch"],
))
