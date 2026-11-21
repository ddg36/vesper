"""Pruebas de la API nativa aurora_notes_* sin tocar la DB real.

Ejecutable con unittest estándar para no depender de pytest:
  PYTHONPATH=src .venv-linux/bin/python src/tests/test_notes_tools.py
"""
import json
import pathlib
import tempfile
import unittest

import aiosqlite

from tools import notes
from tools.contract import validate_arguments
from tools.registry import get_tool


CREATE_SQL = """
CREATE TABLE scratchpad_paginas (
  usuario_id INTEGER NOT NULL,
  pagina_id TEXT NOT NULL,
  titulo TEXT NOT NULL DEFAULT 'Untitled',
  icono TEXT,
  descripcion TEXT,
  cover TEXT,
  chat_id INTEGER,
  bloques_json TEXT NOT NULL DEFAULT '[]',
  posicion INTEGER NOT NULL DEFAULT 0,
  creado_en_ms INTEGER,
  actualizado_en_ms INTEGER,
  PRIMARY KEY (usuario_id, pagina_id)
);
CREATE TABLE scratchpad_estado (
  usuario_id INTEGER PRIMARY KEY,
  pagina_activa_id TEXT,
  acceso_rapido_json TEXT NOT NULL DEFAULT '[]',
  revision INTEGER NOT NULL DEFAULT 0,
  actualizado INTEGER NOT NULL DEFAULT 0
);
"""


def block(block_id, kind, text, **extra):
    return {
        "id": block_id,
        "type": kind,
        "text": text,
        "label": "",
        "createdAt": 1,
        "updatedAt": 1,
        **extra,
    }


class NotesToolsTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db_path = pathlib.Path(self.tmp.name) / "notes.db"
        self.old_db_path = notes.DB_PATH
        self.old_emitir = notes.emitir
        notes.DB_PATH = self.db_path

        async def fake_emitir(_uid, _tipo, _datos=None):
            return 0

        notes.emitir = fake_emitir

        blocks = [
            block("block_head", "heading_2", "Sección"),
            block(
                "block_todo",
                "todo",
                "uno\ndos\ntres",
                checked=False,
                checkedItems=[True, False, True],
                todoNotes=["a", "b", "c"],
            ),
            block(
                "block_table",
                "mini_table",
                "",
                columns=["A", "B"],
                rows=[
                    {"id": "row_1", "cells": ["x", "y"]},
                    {"id": "row_2", "cells": ["m", "n"]},
                ],
            ),
        ]

        async with aiosqlite.connect(str(self.db_path)) as db:
            await db.executescript(CREATE_SQL)
            await db.execute(
                "INSERT INTO scratchpad_paginas "
                "(usuario_id,pagina_id,titulo,icono,descripcion,cover,bloques_json,posicion,creado_en_ms,actualizado_en_ms) "
                "VALUES(?,?,?,?,?,?,?,?,?,?)",
                (7, "page_alpha", "Lista Alpha", "", "", "study", json.dumps(blocks), 0, 1, 1),
            )
            await db.execute(
                "INSERT INTO scratchpad_paginas "
                "(usuario_id,pagina_id,titulo,icono,descripcion,cover,bloques_json,posicion,creado_en_ms,actualizado_en_ms) "
                "VALUES(?,?,?,?,?,?,?,?,?,?)",
                (7, "page_beta", "Lista Beta", "", "", "study", json.dumps([block("b", "paragraph", "beta")]), 1, 1, 1),
            )
            await db.execute(
                "INSERT INTO scratchpad_estado(usuario_id,pagina_activa_id,acceso_rapido_json,revision,actualizado) "
                "VALUES(?,?,?,?,?)",
                (7, "page_beta", '["page_beta"]', 10, 1),
            )
            await db.commit()

        self.caller = {"kind": "internal", "usuario_id": 7}

    async def asyncTearDown(self):
        notes.DB_PATH = self.old_db_path
        notes.emitir = self.old_emitir
        self.tmp.cleanup()

    async def _raw_page(self, page_id="page_alpha"):
        async with aiosqlite.connect(str(self.db_path)) as db:
            async with db.execute(
                "SELECT bloques_json FROM scratchpad_paginas WHERE usuario_id=7 AND pagina_id=?",
                (page_id,),
            ) as cur:
                row = await cur.fetchone()
            async with db.execute(
                "SELECT pagina_activa_id,acceso_rapido_json,revision FROM scratchpad_estado WHERE usuario_id=7"
            ) as cur:
                state = await cur.fetchone()
        return json.loads(row[0]), state

    async def test_current_note_uses_live_visible_sidepanel_identity(self):
        async def fake_emitir(uid, tipo, datos=None):
            self.assertEqual(uid, 7)
            self.assertEqual(tipo, "aurora_notes_current_request")
            req_id = datos["reqId"]
            # Otra superficie puede contestar primero; el sidepanel visible
            # debe ganar porque representa la nota que el usuario está viendo.
            self.assertTrue(notes._record_current_note_response(req_id, uid, {
                "surface": "standalone", "scratchpad_visible": True,
                "note_id": "page_beta", "title": "Lista Beta",
            }))
            self.assertTrue(notes._record_current_note_response(req_id, uid, {
                "surface": "sidepanel", "surfaceInstanceId": "sp-1",
                "scratchpad_visible": True, "note_id": "page_alpha",
                "title": "Lista Alpha", "blocks": 3, "saveStatus": "idle",
            }))
            return 2

        notes.emitir = fake_emitir
        out = await notes.notes_current({"max_blocks": 2}, self.caller)
        self.assertTrue(out["ok"])
        self.assertFalse(out["needs_choice"])
        self.assertEqual(out["current"]["note_id"], "page_alpha")
        self.assertEqual(out["current"]["title"], "Lista Alpha")
        self.assertEqual(len(out["current"]["content"]), 2)
        self.assertTrue(out["current"]["truncated"])
        self.assertEqual(out["ui"]["surface"], "sidepanel")
        # La nota activa persistida es page_beta: current debe usar la UI viva,
        # no confundir ese estado guardado con "nota abierta ahora".
        _blocks, state = await self._raw_page()
        self.assertEqual(state[0], "page_beta")

    async def test_current_note_closed_returns_available_notes_instead_of_persisted_active(self):
        async def fake_emitir(uid, tipo, datos=None):
            self.assertEqual(tipo, "aurora_notes_current_request")
            self.assertTrue(notes._record_current_note_response(datos["reqId"], uid, {
                "surface": "sidepanel", "scratchpad_visible": False,
                "activeTab": "aiChat", "note_id": None,
            }))
            return 1

        notes.emitir = fake_emitir
        out = await notes.notes_current({}, self.caller)
        self.assertTrue(out["ok"])
        self.assertIsNone(out["current"])
        self.assertTrue(out["needs_choice"])
        self.assertEqual(out["reason"], "scratchpad_not_visible")
        self.assertEqual(
            [item["note_id"] for item in out["available_notes"]],
            ["page_alpha", "page_beta"],
        )
        self.assertIsNone(out["ui"].get("note_id"))

    async def test_closed_sidepanel_beats_visible_standalone_from_other_surface(self):
        async def fake_emitir(uid, tipo, datos=None):
            req_id = datos["reqId"]
            self.assertTrue(notes._record_current_note_response(req_id, uid, {
                "surface": "standalone", "scratchpad_visible": True,
                "note_id": "page_alpha", "title": "Lista Alpha",
            }))
            self.assertTrue(notes._record_current_note_response(req_id, uid, {
                "surface": "sidepanel", "scratchpad_visible": False,
                "activeTab": "aiChat", "note_id": None,
            }))
            return 2

        notes.emitir = fake_emitir
        out = await notes.notes_current({}, self.caller)
        self.assertIsNone(out["current"])
        self.assertEqual(out["reason"], "scratchpad_not_visible")
        self.assertTrue(out["needs_choice"])
        self.assertEqual(out["ui"]["surface"], "sidepanel")

    async def test_current_note_without_ui_returns_available_notes(self):
        out = await notes.notes_current({}, self.caller)
        self.assertTrue(out["ok"])
        self.assertIsNone(out["current"])
        self.assertEqual(out["reason"], "ui_disconnected")
        self.assertTrue(out["needs_choice"])
        self.assertEqual(len(out["available_notes"]), 2)

    async def test_current_response_rejects_other_user(self):
        req_id = "req-test"
        event = __import__("asyncio").Event()
        notes._CURRENT_NOTE_PENDING[req_id] = ({"responses": [], "event": event}, 7)
        try:
            self.assertFalse(notes._record_current_note_response(req_id, 8, {
                "surface": "sidepanel", "scratchpad_visible": True, "note_id": "page_alpha",
            }))
            self.assertEqual(notes._CURRENT_NOTE_PENDING[req_id][0]["responses"], [])
        finally:
            notes._CURRENT_NOTE_PENDING.pop(req_id, None)

    async def test_list_describe_read_and_locate_are_explicit(self):
        listed = await notes.notes_list({}, self.caller)
        self.assertTrue(listed["ok"])
        self.assertEqual(listed["revision"], 10)
        self.assertEqual([item["note_id"] for item in listed["notes"]], ["page_alpha", "page_beta"])
        self.assertIn("Lista Alpha", listed["text"])

        described = await notes.notes_describe({"note_id": "page_alpha"}, self.caller)
        self.assertEqual(described["blocks"], 3)
        self.assertEqual(described["outline"][1]["line_start"], 2)
        self.assertEqual(described["outline"][1]["line_end"], 4)

        located = await notes.notes_locate({"note_id": "page_alpha", "line": 3}, self.caller)
        self.assertEqual((located["block_id"], located["row"]), ("block_todo", 2))
        self.assertEqual(located["json_path"], "blocks[1].text:row(2)")

        table_row = await notes.notes_read(
            {"note_id": "page_alpha", "block_id": "block_table", "row": 2}, self.caller
        )
        self.assertEqual(table_row["block"]["block_id"], "block_table")

    async def test_insert_after_global_line_splits_todo_without_losing_task_metadata(self):
        out = await notes.notes_insert_block(
            {
                "note_id": "page_alpha",
                "type": "code",
                "text": "print('ok')",
                "lang": "python",
                "after_line": 2,
                "expected_revision": 10,
            },
            self.caller,
        )
        self.assertEqual(out["revision"], 11)
        self.assertEqual(out["block_index"], 3)
        self.assertIn("split", out)

        blocks, state = await self._raw_page()
        self.assertEqual([b["type"] for b in blocks], ["heading_2", "todo", "code", "todo", "mini_table"])
        self.assertEqual(blocks[1]["text"], "uno")
        self.assertEqual(blocks[1]["checkedItems"], [True])
        self.assertEqual(blocks[1]["todoNotes"], ["a"])
        self.assertEqual(blocks[3]["text"], "dos\ntres")
        self.assertEqual(blocks[3]["checkedItems"], [False, True])
        self.assertEqual(blocks[3]["todoNotes"], ["b", "c"])
        self.assertEqual(blocks[2]["lang"], "python")
        # Una edición remota de otra nota NO debe cambiar la nota activa ni accesos rápidos.
        self.assertEqual(state[0], "page_beta")
        self.assertEqual(state[1], '["page_beta"]')
        self.assertEqual(state[2], 11)

    async def test_stale_revision_rejects_without_mutating(self):
        with self.assertRaisesRegex(ValueError, "conflicto de revisión"):
            await notes.notes_update_row(
                {
                    "note_id": "page_alpha",
                    "block_id": "block_todo",
                    "row": 2,
                    "text": "CAMBIO",
                    "expected_revision": 9,
                },
                self.caller,
            )
        blocks, state = await self._raw_page()
        self.assertEqual(blocks[1]["text"], "uno\ndos\ntres")
        self.assertEqual(state[2], 10)

    async def test_update_mini_table_row_matches_scratchpad_semantics(self):
        out = await notes.notes_update_row(
            {
                "note_id": "page_alpha",
                "block_id": "block_table",
                "row": 2,
                "text": "nuevo | valor | tercero",
                "expected_revision": 10,
            },
            self.caller,
        )
        self.assertEqual(out["json_path"], "blocks[2].rows[1].cells")
        blocks, _state = await self._raw_page()
        self.assertEqual(blocks[2]["rows"][1]["cells"], ["nuevo", "valor", "tercero"])

    async def test_batch_is_atomic_on_operation_error(self):
        with self.assertRaisesRegex(ValueError, "bloque no encontrado"):
            await notes.notes_batch(
                {
                    "note_id": "page_alpha",
                    "expected_revision": 10,
                    "operations": [
                        {"op": "update_row", "block_id": "block_todo", "row": 1, "text": "temporal"},
                        {"op": "delete_block", "block_id": "missing"},
                    ],
                },
                self.caller,
            )
        blocks, state = await self._raw_page()
        self.assertEqual(blocks[1]["text"], "uno\ndos\ntres")
        self.assertEqual(state[2], 10)

    def test_mutation_contract_requires_revision(self):
        # Legacy implementation is retained for migration/tests, but not exposed.
        from tools.registry import _TOOLS
        tool = _TOOLS.get("aurora_notes_insert_block")
        self.assertIsNotNone(tool)
        self.assertEqual(
            validate_arguments(tool.input_schema, {"note_id": "page_alpha", "type": "paragraph"}),
            "falta args.expected_revision",
        )
        self.assertIsNone(
            validate_arguments(
                tool.input_schema,
                {"note_id": "page_alpha", "type": "paragraph", "expected_revision": 10},
            )
        )


if __name__ == "__main__":
    unittest.main(verbosity=2)
