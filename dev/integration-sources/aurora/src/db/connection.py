import asyncio
import json
import logging
import os
import pathlib
import platform
import time

import aiosqlite
from user_paths import USER_DATABASE_DIR, load_toml

log = logging.getLogger("aurora.db")

ROOT = pathlib.Path(__file__).resolve().parent.parent.parent


def json_loose(texto, fallback=None):
    if not texto:
        return fallback
    try:
        return json.loads(texto)
    except (ValueError, TypeError):
        log.warning("JSON malformado en columna, usando fallback")
        return fallback


def _normalizar_ruta_db(valor: str | os.PathLike[str]) -> pathlib.Path:
    ruta = pathlib.Path(valor).expanduser()
    if not ruta.is_absolute():
        ruta = ROOT / ruta
    return ruta.resolve(strict=False)


def _resolve_db_path() -> pathlib.Path:
    if env := os.environ.get("AURORA_DB_PATH"):
        return _normalizar_ruta_db(env)

    try:
        cfg = load_toml("server.toml").get("db", {})
        key = "path_windows" if platform.system() == "Windows" else "path_linux"
        if valor := cfg.get(key) or cfg.get("path"):
            return _normalizar_ruta_db(valor)
    except Exception as e:
        log.warning("server.toml [db] ilegible (%s), usando default", e)

    return (USER_DATABASE_DIR / "aihub.db").resolve(strict=False)


DB_PATH = _resolve_db_path()

_init_lock = asyncio.Lock()
_restore_checked = False
_task_dbs: dict[asyncio.Task, aiosqlite.Connection] = {}


async def _prepare_db_path() -> None:
    global _restore_checked
    if _restore_checked:
        return
    async with _init_lock:
        if _restore_checked:
            return
        from .snapshot import apply_pending_restore
        restored = await asyncio.to_thread(apply_pending_restore, DB_PATH)
        if restored:
            log.warning("restauración SQLite pendiente aplicada; backup=%s", restored.get("backup"))
        if DB_PATH.exists() and DB_PATH.is_dir():
            raise IsADirectoryError(f"AURORA_DB_PATH apunta a un directorio: {DB_PATH}")
        try:
            DB_PATH.parent.mkdir(parents=True, exist_ok=True)
        except OSError as exc:
            raise RuntimeError(
                f"No se pudo preparar el directorio de la DB: {DB_PATH.parent}"
            ) from exc
        _restore_checked = True


async def _open_db() -> aiosqlite.Connection:
    await _prepare_db_path()
    conn = await aiosqlite.connect(str(DB_PATH))
    conn.row_factory = aiosqlite.Row
    await conn.execute("PRAGMA journal_mode=WAL")
    await conn.execute("PRAGMA foreign_keys=ON")
    await conn.execute("PRAGMA busy_timeout=5000")
    await conn.execute("PRAGMA synchronous=NORMAL")
    return conn


def _close_task_db(task: asyncio.Task) -> None:
    conn = _task_dbs.pop(task, None)
    if conn is None:
        return
    try:
        loop = asyncio.get_running_loop()
        loop.create_task(conn.close())
    except RuntimeError:
        pass


async def get_db() -> aiosqlite.Connection:
    """Conexión SQLite aislada por asyncio Task.

    Antes toda Aurora compartía una sola aiosqlite.Connection. Dos requests podían
    intercalar sus execute() dentro de la misma transacción implícita y después
    hacer commit() uno sobre el trabajo del otro. Una conexión por task conserva
    la API existente y da aislamiento transaccional real a rutas, jobs y tools.
    """
    task = asyncio.current_task()
    if task is None:
        return await _open_db()
    conn = _task_dbs.get(task)
    if conn is None:
        conn = await _open_db()
        _task_dbs[task] = conn
        task.add_done_callback(_close_task_db)
    return conn


async def close_all_dbs() -> None:
    conns = list({id(conn): conn for conn in _task_dbs.values()}.values())
    _task_dbs.clear()
    if conns:
        await asyncio.gather(*(conn.close() for conn in conns), return_exceptions=True)




async def _tiene_columna(db, tabla: str, columna: str) -> bool:
    async with db.execute(f"PRAGMA table_info({tabla})") as cur:
        return any(r["name"] == columna for r in await cur.fetchall())


async def _tiene_tabla(db, tabla: str) -> bool:
    async with db.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name=?", (tabla,)
    ) as cur:
        return bool(await cur.fetchone())


async def _mig_fijado(db):
    if not await _tiene_columna(db, "mensajes", "fijado"):
        await db.execute("ALTER TABLE mensajes ADD COLUMN fijado INTEGER NOT NULL DEFAULT 0")


async def _mig_parent_chat(db):
    if not await _tiene_columna(db, "chats", "parent_chat_id"):
        await db.execute("ALTER TABLE chats ADD COLUMN parent_chat_id INTEGER REFERENCES chats(id)")


async def _mig_tablas_modulos(db):
    await _ensure_productividad(db)


async def _mig_prompts_guardados(db):
    if not await _tiene_tabla(db, "prompts_guardados"):
        await db.execute("""
            CREATE TABLE prompts_guardados (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                usuario_id INTEGER NOT NULL,
                tipo TEXT NOT NULL DEFAULT 'general',
                nombre TEXT,
                contenido TEXT NOT NULL,
                meta TEXT,
                creado_en INTEGER NOT NULL DEFAULT (unixepoch())
            )
        """)


async def _mig_idx_mensajes(db):
    await db.execute("CREATE INDEX IF NOT EXISTS idx_mensajes_chat_ts ON mensajes(chat_id, creado_en)")


async def _mig_mensajes_estructura(db):
    if not await _tiene_columna(db, "mensajes", "estructura_json"):
        await db.execute("ALTER TABLE mensajes ADD COLUMN estructura_json TEXT")


async def _mig_fts(db):
    await db.executescript("""
        CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5(
            texto, tipo UNINDEXED, ref_id UNINDEXED, usuario_id UNINDEXED,
            tokenize='unicode61 remove_diacritics 2'
        );

        CREATE TRIGGER IF NOT EXISTS fts_mensajes_ins AFTER INSERT ON mensajes BEGIN
            DELETE FROM search_fts WHERE tipo='mensaje' AND ref_id=NEW.id;
            INSERT INTO search_fts(texto, tipo, ref_id, usuario_id)
                SELECT NEW.contenido, 'mensaje', NEW.id, c.usuario_id
                FROM chats c WHERE c.id = NEW.chat_id;
        END;
        CREATE TRIGGER IF NOT EXISTS fts_mensajes_upd AFTER UPDATE OF contenido ON mensajes BEGIN
            DELETE FROM search_fts WHERE tipo='mensaje' AND ref_id=OLD.id;
            INSERT INTO search_fts(texto, tipo, ref_id, usuario_id)
                SELECT NEW.contenido, 'mensaje', NEW.id, c.usuario_id
                FROM chats c WHERE c.id = NEW.chat_id;
        END;
        CREATE TRIGGER IF NOT EXISTS fts_mensajes_del AFTER DELETE ON mensajes BEGIN
            DELETE FROM search_fts WHERE tipo='mensaje' AND ref_id=OLD.id;
        END;

        CREATE TRIGGER IF NOT EXISTS fts_prompts_ins AFTER INSERT ON prompts BEGIN
            DELETE FROM search_fts WHERE tipo='prompt' AND ref_id=NEW.id;
            INSERT INTO search_fts(texto, tipo, ref_id, usuario_id)
                VALUES (NEW.nombre || ' ' || NEW.contenido, 'prompt', NEW.id, NEW.usuario_id);
        END;
        CREATE TRIGGER IF NOT EXISTS fts_prompts_upd AFTER UPDATE OF nombre, contenido ON prompts BEGIN
            DELETE FROM search_fts WHERE tipo='prompt' AND ref_id=OLD.id;
            INSERT INTO search_fts(texto, tipo, ref_id, usuario_id)
                VALUES (NEW.nombre || ' ' || NEW.contenido, 'prompt', NEW.id, NEW.usuario_id);
        END;
        CREATE TRIGGER IF NOT EXISTS fts_prompts_del AFTER DELETE ON prompts BEGIN
            DELETE FROM search_fts WHERE tipo='prompt' AND ref_id=OLD.id;
        END;

        CREATE TRIGGER IF NOT EXISTS fts_wiki_ins AFTER INSERT ON wiki_indice BEGIN
            DELETE FROM search_fts WHERE tipo='wiki' AND ref_id=NEW.id;
            INSERT INTO search_fts(texto, tipo, ref_id, usuario_id)
                VALUES (COALESCE(NEW.titulo,'') || ' ' || COALESCE(NEW.resumen,'') || ' ' || COALESCE(NEW.tags,'') || ' ' || NEW.path,
                        'wiki', NEW.id, NEW.usuario_id);
        END;
        CREATE TRIGGER IF NOT EXISTS fts_wiki_upd AFTER UPDATE ON wiki_indice BEGIN
            DELETE FROM search_fts WHERE tipo='wiki' AND ref_id=OLD.id;
            INSERT INTO search_fts(texto, tipo, ref_id, usuario_id)
                VALUES (COALESCE(NEW.titulo,'') || ' ' || COALESCE(NEW.resumen,'') || ' ' || COALESCE(NEW.tags,'') || ' ' || NEW.path,
                        'wiki', NEW.id, NEW.usuario_id);
        END;
        CREATE TRIGGER IF NOT EXISTS fts_wiki_del AFTER DELETE ON wiki_indice BEGIN
            DELETE FROM search_fts WHERE tipo='wiki' AND ref_id=OLD.id;
        END;
    """)
    await _fts_backfill(db)


async def _fts_backfill(db):
    if not await _tiene_tabla(db, "search_fts"):
        return
    async with db.execute("SELECT 1 FROM search_fts LIMIT 1") as cur:
        if await cur.fetchone() is not None:
            return
    await db.execute("""
        INSERT INTO search_fts(texto, tipo, ref_id, usuario_id)
            SELECT m.contenido, 'mensaje', m.id, c.usuario_id
            FROM mensajes m JOIN chats c ON c.id = m.chat_id
    """)
    await db.execute("""
        INSERT INTO search_fts(texto, tipo, ref_id, usuario_id)
            SELECT nombre || ' ' || contenido, 'prompt', id, usuario_id FROM prompts
    """)
    await db.execute("""
        INSERT INTO search_fts(texto, tipo, ref_id, usuario_id)
            SELECT COALESCE(titulo,'') || ' ' || COALESCE(resumen,'') || ' ' || COALESCE(tags,'') || ' ' || path,
                   'wiki', id, usuario_id
            FROM wiki_indice
    """)


async def _mig_cloud_message_identity(db):
    if await _tiene_tabla(db, "cloud_mensajes") and not await _tiene_columna(db, "cloud_mensajes", "provider_turn_id"):
        await db.execute("ALTER TABLE cloud_mensajes ADD COLUMN provider_turn_id TEXT")


async def _mig_cloud_compaction_links(db):
    if not await _tiene_columna(db, "cloud_conversaciones", "parent_conv_id"):
        await db.execute(
            "ALTER TABLE cloud_conversaciones ADD COLUMN parent_conv_id INTEGER REFERENCES cloud_conversaciones(id) ON DELETE SET NULL"
        )
    if not await _tiene_columna(db, "cloud_conversaciones", "compacted_to_id"):
        await db.execute(
            "ALTER TABLE cloud_conversaciones ADD COLUMN compacted_to_id INTEGER REFERENCES cloud_conversaciones(id) ON DELETE SET NULL"
        )


async def _mig_cloud_message_classification(db):
    if not await _tiene_columna(db, "cloud_mensajes", "kind"):
        await db.execute("ALTER TABLE cloud_mensajes ADD COLUMN kind TEXT NOT NULL DEFAULT 'dialogue'")
    if not await _tiene_columna(db, "cloud_mensajes", "dialogue_content"):
        await db.execute("ALTER TABLE cloud_mensajes ADD COLUMN dialogue_content TEXT")
    if not await _tiene_columna(db, "cloud_mensajes", "source"):
        await db.execute("ALTER TABLE cloud_mensajes ADD COLUMN source TEXT NOT NULL DEFAULT 'provider'")


async def _mig_cloud_agent_journal(db):
    await db.executescript('''
        CREATE TABLE IF NOT EXISTS cloud_agent_turns (
            usuario_id   INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
            turn_id      TEXT    NOT NULL,
            conv_id      INTEGER REFERENCES cloud_conversaciones(id) ON DELETE SET NULL,
            ai_id        TEXT,
            url          TEXT,
            pane_id      TEXT    NOT NULL DEFAULT 'cloud',
            status       TEXT    NOT NULL DEFAULT 'prepared',
            iteration    INTEGER NOT NULL DEFAULT 0,
            request_id   TEXT,
            prompt       TEXT,
            next_prompt  TEXT,
            state_json   TEXT,
            created_at   INTEGER NOT NULL DEFAULT (unixepoch()),
            updated_at   INTEGER NOT NULL DEFAULT (unixepoch()),
            completed_at INTEGER,
            PRIMARY KEY (usuario_id, turn_id)
        );
        CREATE INDEX IF NOT EXISTS idx_cloud_turn_pending
            ON cloud_agent_turns(usuario_id, pane_id, status, updated_at);
    ''')


async def _mig_retired_protocol_slot_10(db):
    return None


async def _mig_retired_protocol_slot_11(db):
    return None


async def _mig_retired_protocol_slot_14(db):
    return None


async def _mig_retired_protocol_slot_15(db):
    return None


async def _mig_drop_legacy_cloud_tool_journal(db):
    await db.execute("DROP TABLE IF EXISTS cloud_tool_journal")


async def _mig_home_personal_data(db):
    await db.executescript('''
        CREATE TABLE IF NOT EXISTS home_shortcuts (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            usuario_id  INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
            label       TEXT NOT NULL,
            url         TEXT NOT NULL,
            position    INTEGER NOT NULL DEFAULT 0,
            creado_en   INTEGER NOT NULL DEFAULT (unixepoch())
        );
        CREATE TABLE IF NOT EXISTS home_reminders (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            usuario_id  INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
            text        TEXT NOT NULL,
            due_at      INTEGER,
            done        INTEGER NOT NULL DEFAULT 0,
            creado_en   INTEGER NOT NULL DEFAULT (unixepoch()),
            actualizado INTEGER NOT NULL DEFAULT (unixepoch())
        );
        CREATE INDEX IF NOT EXISTS idx_home_shortcuts_usuario
            ON home_shortcuts(usuario_id, position, id);
        CREATE INDEX IF NOT EXISTS idx_home_reminders_usuario
            ON home_reminders(usuario_id, done, due_at, id);
    ''')


async def _mig_home_session_profiles(db):
    """Perfiles de pestañas de Inicio, separados del filesystem de user/."""
    await db.executescript('''
        CREATE TABLE IF NOT EXISTS home_session_profiles (
            id                  INTEGER PRIMARY KEY AUTOINCREMENT,
            usuario_id          INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
            name                TEXT NOT NULL,
            icon                TEXT NOT NULL DEFAULT 'grid',
            color               TEXT NOT NULL DEFAULT '',
            browser_instance_id TEXT,
            window_id           INTEGER,
            tabs_json           TEXT NOT NULL DEFAULT '[]',
            active_url          TEXT,
            split_groups_json   TEXT NOT NULL DEFAULT '[]',
            creado_en           INTEGER NOT NULL DEFAULT (unixepoch()),
            actualizado         INTEGER NOT NULL DEFAULT (unixepoch())
        );
        CREATE INDEX IF NOT EXISTS idx_home_session_profiles_usuario
            ON home_session_profiles(usuario_id, actualizado DESC, id DESC);
    ''')


async def _mig_home_favorites(db):
    """Favoritos de Home son distintos de los accesos rápidos."""
    await db.executescript('''
        CREATE TABLE IF NOT EXISTS home_favorites (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            usuario_id  INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
            label       TEXT NOT NULL,
            url         TEXT NOT NULL,
            creado_en   INTEGER NOT NULL DEFAULT (unixepoch()),
            UNIQUE(usuario_id, url)
        );
        CREATE INDEX IF NOT EXISTS idx_home_favorites_usuario
            ON home_favorites(usuario_id, creado_en DESC, id DESC);
    ''')


async def _mig_usuario_sistema(db):
    if not await _tiene_columna(db, "usuarios", "es_sistema"):
        await db.execute("ALTER TABLE usuarios ADD COLUMN es_sistema INTEGER NOT NULL DEFAULT 0")
    async with db.execute("SELECT id FROM usuarios WHERE es_sistema = 1 LIMIT 1") as cur:
        if await cur.fetchone():
            return
    import secrets
    await db.execute(
        "INSERT INTO usuarios (nombre, token, os, es_sistema) VALUES ('__sistema__', ?, 'sistema', 1)",
        (secrets.token_urlsafe(24),),
    )


async def _mig_endpoint_identidades(db):
    # Reemplaza chrome.storage.local del lado de la extensión
    # (extensions/aihub/background/control-identities.js) — las etiquetas
    # manuales que el usuario le pone a un endpoint en el Control Center.
    # A diferencia del registro de endpoints (efímero, en memoria del
    # backend), esto es preferencia durable del usuario: sí va a disco.
    await db.executescript('''
        CREATE TABLE IF NOT EXISTS endpoint_identidades (
            clave       TEXT PRIMARY KEY,
            usuario_id  INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
            label       TEXT,
            role        TEXT,
            actualizado INTEGER NOT NULL DEFAULT (unixepoch())
        );
        CREATE INDEX IF NOT EXISTS idx_endpoint_identidades_usuario
            ON endpoint_identidades(usuario_id, actualizado);
    ''')


async def _mig_debug_permisos(db):
    # Consentimiento por dominio para las tools aurora.debug.console/network
    # (attach real de chrome.debugger dentro de la pestaña). La extensión
    # solo captura y empuja eventos — la decisión de qué dominio puede
    # debuggearse es del backend, y tiene que sobrevivir un reinicio de
    # Aurora (no es estado efímero de un ciclo de tool).
    await db.executescript('''
        CREATE TABLE IF NOT EXISTS debug_permisos (
            dominio     TEXT PRIMARY KEY,
            usuario_id  INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
            estado      TEXT NOT NULL CHECK (estado IN ('allow', 'deny')),
            actualizado INTEGER NOT NULL DEFAULT (unixepoch())
        );
        CREATE INDEX IF NOT EXISTS idx_debug_permisos_usuario
            ON debug_permisos(usuario_id, actualizado);
    ''')


async def _mig_debug_permisos_por_usuario(db):
    """Corrige la clave histórica dominio-only y canoniza www.*.

    La tabla original declaraba dominio como PRIMARY KEY aunque todas las
    consultas ya estaban diseñadas como (dominio, usuario_id). Eso impedía que
    dos usuarios guardaran permiso para el mismo sitio y podía hacer que el
    consentimiento se escribiera bajo una identidad pero se leyera bajo otra.
    """
    await db.executescript('''
        CREATE TABLE debug_permisos_v2 (
            dominio     TEXT NOT NULL,
            usuario_id  INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
            estado      TEXT NOT NULL CHECK (estado IN ('allow', 'deny')),
            actualizado INTEGER NOT NULL DEFAULT (unixepoch()),
            PRIMARY KEY (dominio, usuario_id)
        );
        INSERT INTO debug_permisos_v2 (dominio, usuario_id, estado, actualizado)
        SELECT
            CASE
                WHEN lower(rtrim(dominio, '.')) LIKE 'www.%'
                    THEN substr(lower(rtrim(dominio, '.')), 5)
                ELSE lower(rtrim(dominio, '.'))
            END,
            usuario_id, estado, actualizado
        FROM debug_permisos
        ORDER BY actualizado
        ON CONFLICT(dominio, usuario_id) DO UPDATE SET
            estado=excluded.estado,
            actualizado=excluded.actualizado;
        DROP TABLE debug_permisos;
        ALTER TABLE debug_permisos_v2 RENAME TO debug_permisos;
        CREATE INDEX idx_debug_permisos_usuario
            ON debug_permisos(usuario_id, actualizado);
    ''')


async def _mig_scratchpad_sqlite(db):
    """Mueve las paginas de Scratchpad fuera de ajustes y las separa por nota.

    ``ajustes.scratchpad_doc`` se conserva como legado de solo lectura para
    poder volver atras, pero desde esta migracion deja de ser la fuente de
    verdad. Cada pagina queda en su propia fila y el estado del documento
    mantiene una revision monotona para impedir que una instancia vieja o
    aislada reemplace el workspace completo.
    """
    await db.executescript('''
        CREATE TABLE IF NOT EXISTS scratchpad_paginas (
            usuario_id       INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
            pagina_id        TEXT    NOT NULL,
            titulo           TEXT    NOT NULL DEFAULT 'Untitled',
            icono            TEXT,
            descripcion      TEXT,
            cover            TEXT,
            chat_id          INTEGER,
            bloques_json     TEXT    NOT NULL DEFAULT '[]',
            posicion         INTEGER NOT NULL DEFAULT 0,
            creado_en_ms     INTEGER,
            actualizado_en_ms INTEGER,
            PRIMARY KEY (usuario_id, pagina_id)
        );
        CREATE INDEX IF NOT EXISTS idx_scratchpad_paginas_orden
            ON scratchpad_paginas(usuario_id, posicion, pagina_id);

        CREATE TABLE IF NOT EXISTS scratchpad_estado (
            usuario_id       INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
            pagina_activa_id TEXT,
            acceso_rapido_json TEXT NOT NULL DEFAULT '[]',
            revision         INTEGER NOT NULL DEFAULT 0,
            actualizado      INTEGER NOT NULL DEFAULT (unixepoch())
        );
    ''')

    # Importacion unica y no destructiva del documento legado. INSERT OR
    # IGNORE evita que reiniciar una migracion parcial pueda pisar filas que
    # ya hayan sido escritas en el formato nuevo.
    async with db.execute(
        "SELECT usuario_id, valor FROM ajustes WHERE clave='scratchpad_doc' AND valor IS NOT NULL"
    ) as cur:
        legacy_rows = await cur.fetchall()

    for row in legacy_rows:
        try:
            legacy = json.loads(row["valor"])
        except (TypeError, ValueError):
            continue
        pages = legacy.get("pages") if isinstance(legacy, dict) else None
        if not isinstance(pages, list) or not pages:
            continue
        uid = row["usuario_id"]
        inserted = 0
        for position, page in enumerate(pages):
            if not isinstance(page, dict) or not page.get("id"):
                continue
            blocks = page.get("blocks") if isinstance(page.get("blocks"), list) else []
            await db.execute(
                '''INSERT OR IGNORE INTO scratchpad_paginas
                   (usuario_id, pagina_id, titulo, icono, descripcion, cover,
                    chat_id, bloques_json, posicion, creado_en_ms, actualizado_en_ms)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?)''',
                (
                    uid,
                    str(page["id"]),
                    str(page.get("title") or "Untitled"),
                    page.get("icon"),
                    page.get("description"),
                    page.get("cover"),
                    page.get("chatId"),
                    json.dumps(blocks, ensure_ascii=False, separators=(",", ":")),
                    position,
                    page.get("createdAt"),
                    page.get("updatedAt"),
                ),
            )
            inserted += 1
        if inserted:
            active = legacy.get("activePageId") or pages[0].get("id")
            quick = legacy.get("quickAccessOrder")
            if not isinstance(quick, list):
                quick = []
            await db.execute(
                '''INSERT OR IGNORE INTO scratchpad_estado
                   (usuario_id, pagina_activa_id, acceso_rapido_json, revision)
                   VALUES (?,?,?,1)''',
                (uid, active, json.dumps(quick, ensure_ascii=False)),
            )


async def _mig_ash_approvals(db):
    """Retira el nombre legacy de approvals de ASH sin perder filas."""
    has_old = await _tiene_tabla(db, "nexus_approvals")
    has_new = await _tiene_tabla(db, "ash_approvals")

    if has_old and not has_new:
        await db.execute("ALTER TABLE nexus_approvals RENAME TO ash_approvals")
        has_new = True
    elif has_old and has_new:
        await db.execute('''
            INSERT OR IGNORE INTO ash_approvals
                (id, usuario_id, extension, status, action, command, reason,
                 targets_json, solicitado_en, resuelto_en)
            SELECT id, usuario_id, extension, status, action, command, reason,
                   targets_json, solicitado_en, resuelto_en
            FROM nexus_approvals
        ''')
        await db.execute("DROP TABLE nexus_approvals")

    if not has_new:
        await db.execute('''
            CREATE TABLE ash_approvals (
                id              TEXT    PRIMARY KEY,
                usuario_id      INTEGER NOT NULL REFERENCES usuarios(id),
                extension       TEXT    NOT NULL,
                status          TEXT    NOT NULL DEFAULT 'pending',
                action          TEXT    NOT NULL,
                command         TEXT    NOT NULL,
                reason          TEXT,
                targets_json    TEXT,
                solicitado_en   INTEGER NOT NULL DEFAULT (unixepoch()),
                resuelto_en     INTEGER
            )
        ''')

    await db.execute("DROP INDEX IF EXISTS idx_nexus_approvals_status")
    await db.execute('''
        CREATE INDEX IF NOT EXISTS idx_ash_approvals_status
        ON ash_approvals(usuario_id, status)
    ''')


async def _mig_usuario_activo(db):
    # Selección global del perfil de Aurora. Antes el navegador recordaba el
    # token en localStorage/chrome.storage; ahora SQLite es la fuente durable.
    await db.executescript('''
        CREATE TABLE IF NOT EXISTS aurora_estado (
            clave       TEXT PRIMARY KEY,
            valor       TEXT,
            actualizado INTEGER NOT NULL DEFAULT (unixepoch())
        );
    ''')


async def _mig_nav_capture_images(db):
    # Agent Eye conserva la evidencia visual en SQLite; la lista devuelve
    # sólo un flag y el PNG se sirve bajo demanda para no inflar cada query.
    if not await _tiene_columna(db, "nav_capturas", "imagen"):
        await db.execute("ALTER TABLE nav_capturas ADD COLUMN imagen BLOB")


async def _mig_modelo_energia(db):
    # Consumo eléctrico por modelo local (llama.cpp/exl3), no cloud.
    await db.executescript('''
        CREATE TABLE IF NOT EXISTS modelo_energia (
          id              INTEGER PRIMARY KEY AUTOINCREMENT,
          usuario_id      INTEGER NOT NULL REFERENCES usuarios(id),
          modelo_id       TEXT    NOT NULL,
          fecha           TEXT    NOT NULL,
          wh              REAL    NOT NULL DEFAULT 0,
          segundos_activo INTEGER NOT NULL DEFAULT 0,
          UNIQUE(usuario_id, modelo_id, fecha)
        );
    ''')


MIGRACIONES: list[tuple[int, str, object]] = [
    (2, "mensajes.fijado", _mig_fijado),
    (3, "chats.parent_chat_id", _mig_parent_chat),
    (4, "tablas productividad/ext_capturas/md_reader/builder", _mig_tablas_modulos),
    (5, "prompts_guardados", _mig_prompts_guardados),
    (6, "indice mensajes(chat_id, creado_en)", _mig_idx_mensajes),
    (7, "busqueda full-text FTS5 (search_fts)", _mig_fts),
    (8, "repoblar FTS si quedó vacío", _fts_backfill),
    (9, "journal durable de tools y turnos Cloud", _mig_cloud_agent_journal),
    (10, "reserved retired protocol slot", _mig_retired_protocol_slot_10),
    (11, "reserved retired protocol slot", _mig_retired_protocol_slot_11),
    (12, "retirar journal legacy de cloud-tool", _mig_drop_legacy_cloud_tool_journal),
    (13, "turnos Pi estructurados en mensajes", _mig_mensajes_estructura),
    (14, "reserved retired protocol slot", _mig_retired_protocol_slot_14),
    (15, "reserved retired protocol slot", _mig_retired_protocol_slot_15),
    (16, "datos personales de Inicio: accesos y recordatorios", _mig_home_personal_data),
    (17, "usuario de sistema para Pi (ya no impersona al primer usuario real)", _mig_usuario_sistema),
    (18, "endpoint_identidades (etiquetas manuales del Control Center)", _mig_endpoint_identidades),
    (19, "debug_permisos (consentimiento por dominio para aurora.debug.*)", _mig_debug_permisos),
    (20, "provider_turn_id en mensajes Cloud", _mig_cloud_message_identity),
    (21, "cadena de compactaciones Cloud", _mig_cloud_compaction_links),
    (22, "clasificación durable de mensajes Cloud", _mig_cloud_message_classification),
    (23, "Scratchpad SQLite por nota con revisiones", _mig_scratchpad_sqlite),
    (24, "perfiles de sesión de pestañas de Inicio", _mig_home_session_profiles),
    (25, "favoritos personales separados de accesos de Inicio", _mig_home_favorites),
    (26, "debug_permisos por usuario + dominio canónico", _mig_debug_permisos_por_usuario),
    (27, "approvals de ASH sin nombre legacy", _mig_ash_approvals),
    (28, "perfil activo de Aurora en SQLite", _mig_usuario_activo),
    (29, "evidencia PNG durable de Agent Eye", _mig_nav_capture_images),
    (30, "modelo_energia: consumo eléctrico por modelo local", _mig_modelo_energia),
]


async def init_db():
    db = await get_db()

    if not await _tiene_tabla(db, "usuarios"):
        schema = pathlib.Path(__file__).parent / "schema.sql"
        await db.executescript(schema.read_text(encoding="utf-8"))
        await db.execute(
            "INSERT OR IGNORE INTO schema_migrations (version, descripcion) VALUES (1, 'schema base (schema.sql)')"
        )
        await db.commit()
    elif await _tiene_tabla(db, "schema_migrations"):
        await db.execute(
            "INSERT OR IGNORE INTO schema_migrations (version, descripcion) VALUES (1, 'schema base preexistente')"
        )
        await db.commit()

    async with db.execute("SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations") as cur:
        actual = (await cur.fetchone())["v"]

    for version, descripcion, fn in MIGRACIONES:
        if version <= actual:
            continue
        try:
            await fn(db)
            await db.execute(
                "INSERT INTO schema_migrations (version, descripcion) VALUES (?, ?)",
                (version, descripcion),
            )
            await db.commit()
            log.info("migración %d aplicada: %s", version, descripcion)
        except Exception:
            await db.rollback()
            log.exception("migración %d falló: %s", version, descripcion)
            raise



    # NO sembramos templates/prompts/roles/ideas automáticamente.
    # Aurora inicia vacía; los paquetes se importan manualmente por cuenta
    # desde la Biblioteca de prompts (o desde un JSON en user/prompts).


async def schema_version(db) -> int:
    if not await _tiene_tabla(db, "schema_migrations"):
        return 0
    async with db.execute("SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations") as cur:
        return (await cur.fetchone())["v"]


async def tablas_con_usuario(db) -> list[str]:
    async with db.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'search_fts%'"
    ) as cur:
        tablas = [r["name"] for r in await cur.fetchall()]
    out = []
    for t in tablas:
        if t in ("usuarios", "schema_migrations"):
            continue
        if await _tiene_columna(db, t, "usuario_id"):
            out.append(t)
    return sorted(out)


async def _ensure_productividad(db):
    await db.executescript("""
        CREATE TABLE IF NOT EXISTS productividad_capturas (
          id           INTEGER PRIMARY KEY AUTOINCREMENT,
          usuario_id   INTEGER NOT NULL REFERENCES usuarios(id),
          tipo         TEXT NOT NULL DEFAULT 'page',
          titulo       TEXT,
          url          TEXT,
          favicon      TEXT,
          seleccion    TEXT,
          contenido    TEXT,
          html_limpio  TEXT,
          metadata_json TEXT,
          screenshot   TEXT,
          origen       TEXT DEFAULT 'aurora-productivity',
          capturado_en INTEGER NOT NULL DEFAULT (unixepoch())
        );

        CREATE TABLE IF NOT EXISTS productividad_research (
          id           INTEGER PRIMARY KEY AUTOINCREMENT,
          usuario_id   INTEGER NOT NULL REFERENCES usuarios(id),
          captura_id   INTEGER REFERENCES productividad_capturas(id) ON DELETE SET NULL,
          resumen_corto TEXT,
          resumen_largo TEXT,
          entidades_json TEXT,
          argumentos_json TEXT,
          decisiones_json TEXT,
          fuentes_json TEXT,
          preguntas_json TEXT,
          prompt       TEXT,
          creado_en    INTEGER NOT NULL DEFAULT (unixepoch())
        );

        CREATE TABLE IF NOT EXISTS productividad_tasks (
          id           INTEGER PRIMARY KEY AUTOINCREMENT,
          usuario_id   INTEGER NOT NULL REFERENCES usuarios(id),
          captura_id   INTEGER REFERENCES productividad_capturas(id) ON DELETE SET NULL,
          titulo       TEXT NOT NULL,
          descripcion  TEXT,
          url          TEXT,
          selector     TEXT,
          estado       TEXT NOT NULL DEFAULT 'open',
          prioridad    TEXT NOT NULL DEFAULT 'normal',
          meta_json    TEXT,
          creado_en    INTEGER NOT NULL DEFAULT (unixepoch()),
          actualizado  INTEGER NOT NULL DEFAULT (unixepoch())
        );

        CREATE TABLE IF NOT EXISTS productividad_clipboard (
          id           INTEGER PRIMARY KEY AUTOINCREMENT,
          usuario_id   INTEGER NOT NULL REFERENCES usuarios(id),
          contenido    TEXT NOT NULL,
          tipo         TEXT NOT NULL DEFAULT 'nota',
          tags_json    TEXT,
          destino      TEXT,
          url          TEXT,
          creado_en    INTEGER NOT NULL DEFAULT (unixepoch())
        );

        CREATE TABLE IF NOT EXISTS productividad_form_profiles (
          id           INTEGER PRIMARY KEY AUTOINCREMENT,
          usuario_id   INTEGER NOT NULL REFERENCES usuarios(id),
          nombre       TEXT NOT NULL,
          datos_json   TEXT NOT NULL,
          activo       INTEGER NOT NULL DEFAULT 1,
          creado_en    INTEGER NOT NULL DEFAULT (unixepoch()),
          actualizado  INTEGER NOT NULL DEFAULT (unixepoch())
        );

        CREATE TABLE IF NOT EXISTS productividad_form_templates (
          id           INTEGER PRIMARY KEY AUTOINCREMENT,
          usuario_id   INTEGER NOT NULL REFERENCES usuarios(id),
          dominio      TEXT NOT NULL,
          nombre       TEXT,
          campos_json  TEXT NOT NULL,
          creado_en    INTEGER NOT NULL DEFAULT (unixepoch()),
          actualizado  INTEGER NOT NULL DEFAULT (unixepoch())
        );

        CREATE TABLE IF NOT EXISTS productividad_form_fills (
          id           INTEGER PRIMARY KEY AUTOINCREMENT,
          usuario_id   INTEGER NOT NULL REFERENCES usuarios(id),
          template_id  INTEGER REFERENCES productividad_form_templates(id) ON DELETE SET NULL,
          url          TEXT,
          resultado_json TEXT,
          ejecutado_en INTEGER NOT NULL DEFAULT (unixepoch())
        );

        CREATE TABLE IF NOT EXISTS productividad_meetings (
          id           INTEGER PRIMARY KEY AUTOINCREMENT,
          usuario_id   INTEGER NOT NULL REFERENCES usuarios(id),
          titulo       TEXT,
          url          TEXT,
          plataforma   TEXT,
          participantes_json TEXT,
          transcript   TEXT,
          chat         TEXT,
          resumen      TEXT,
          decisiones_json TEXT,
          pendientes_json TEXT,
          timeline_json TEXT,
          creado_en    INTEGER NOT NULL DEFAULT (unixepoch())
        );

        CREATE TABLE IF NOT EXISTS productividad_tab_sessions (
          id           INTEGER PRIMARY KEY AUTOINCREMENT,
          usuario_id   INTEGER NOT NULL REFERENCES usuarios(id),
          nombre       TEXT NOT NULL,
          resumen      TEXT,
          meta_json    TEXT,
          creado_en    INTEGER NOT NULL DEFAULT (unixepoch())
        );

        CREATE TABLE IF NOT EXISTS productividad_tab_items (
          id           INTEGER PRIMARY KEY AUTOINCREMENT,
          usuario_id   INTEGER NOT NULL REFERENCES usuarios(id),
          session_id   INTEGER REFERENCES productividad_tab_sessions(id) ON DELETE CASCADE,
          title        TEXT,
          url          TEXT,
          favicon      TEXT,
          active       INTEGER DEFAULT 0,
          window_id    INTEGER,
          group_id     INTEGER,
          preview      TEXT,
          abierto_en   INTEGER,
          creado_en    INTEGER NOT NULL DEFAULT (unixepoch())
        );

        CREATE TABLE IF NOT EXISTS productividad_price_items (
          id           INTEGER PRIMARY KEY AUTOINCREMENT,
          usuario_id   INTEGER NOT NULL REFERENCES usuarios(id),
          nombre       TEXT NOT NULL,
          url          TEXT NOT NULL,
          tienda       TEXT,
          moneda       TEXT,
          precio_objetivo REAL,
          selector_precio TEXT,
          selector_stock TEXT,
          imagen       TEXT,
          activo       INTEGER NOT NULL DEFAULT 1,
          creado_en    INTEGER NOT NULL DEFAULT (unixepoch()),
          actualizado  INTEGER NOT NULL DEFAULT (unixepoch())
        );

        CREATE TABLE IF NOT EXISTS productividad_price_checks (
          id           INTEGER PRIMARY KEY AUTOINCREMENT,
          usuario_id   INTEGER NOT NULL REFERENCES usuarios(id),
          item_id      INTEGER NOT NULL REFERENCES productividad_price_items(id) ON DELETE CASCADE,
          precio       REAL,
          moneda       TEXT,
          stock        TEXT,
          raw_json     TEXT,
          revisado_en  INTEGER NOT NULL DEFAULT (unixepoch())
        );

        CREATE INDEX IF NOT EXISTS idx_prod_capturas_usuario ON productividad_capturas(usuario_id, capturado_en);
        CREATE INDEX IF NOT EXISTS idx_prod_tasks_usuario ON productividad_tasks(usuario_id, estado, actualizado);
        CREATE INDEX IF NOT EXISTS idx_prod_clipboard_usuario ON productividad_clipboard(usuario_id, creado_en);
        CREATE INDEX IF NOT EXISTS idx_prod_prices_usuario ON productividad_price_items(usuario_id, activo);
        CREATE INDEX IF NOT EXISTS idx_prod_price_checks_item ON productividad_price_checks(usuario_id, item_id, revisado_en);
    """)

    if not await _tiene_tabla(db, "ext_capturas"):
        await db.execute("""
            CREATE TABLE ext_capturas (
                id           INTEGER PRIMARY KEY AUTOINCREMENT,
                usuario_id   INTEGER NOT NULL REFERENCES usuarios(id),
                tipo         TEXT    NOT NULL,
                titulo       TEXT,
                url          TEXT,
                contenido    TEXT,
                chars        INTEGER,
                tab_title    TEXT,
                tab_url      TEXT,
                capturado_en INTEGER NOT NULL DEFAULT (unixepoch())
            )
        """)
        await db.execute("CREATE INDEX idx_ext_capturas_usuario ON ext_capturas(usuario_id, capturado_en)")
        await db.execute("CREATE INDEX idx_ext_capturas_tipo    ON ext_capturas(usuario_id, tipo)")

    await _ensure_builder_templates(db)
    await _ensure_team_roles(db)
    await _ensure_creativity_ideas(db)

    if not await _tiene_tabla(db, "md_reader_prefs"):
        await db.executescript("""
            CREATE TABLE md_reader_prefs (
              usuario_id  INTEGER PRIMARY KEY REFERENCES usuarios(id),
              root_path   TEXT,
              active_path TEXT,
              mode        TEXT,
              filters_json TEXT,
              actualizado INTEGER NOT NULL DEFAULT (unixepoch())
            );

            CREATE TABLE md_reader_index_meta (
              usuario_id  INTEGER NOT NULL REFERENCES usuarios(id),
              root        TEXT    NOT NULL,
              file_count  INTEGER NOT NULL DEFAULT 0,
              node_count  INTEGER NOT NULL DEFAULT 0,
              edge_count  INTEGER NOT NULL DEFAULT 0,
              actualizado INTEGER NOT NULL DEFAULT (unixepoch()),
              PRIMARY KEY (usuario_id, root)
            );

            CREATE TABLE md_reader_files (
              id          INTEGER PRIMARY KEY AUTOINCREMENT,
              usuario_id  INTEGER NOT NULL REFERENCES usuarios(id),
              root        TEXT    NOT NULL,
              path        TEXT    NOT NULL,
              title       TEXT,
              size        INTEGER,
              mtime       INTEGER,
              checksum    TEXT,
              actualizado INTEGER NOT NULL DEFAULT (unixepoch()),
              UNIQUE (usuario_id, root, path)
            );

            CREATE TABLE md_reader_nodes (
              id          INTEGER PRIMARY KEY AUTOINCREMENT,
              usuario_id  INTEGER NOT NULL REFERENCES usuarios(id),
              root        TEXT    NOT NULL,
              file_path   TEXT    NOT NULL,
              node_id     TEXT    NOT NULL,
              type        TEXT    NOT NULL,
              label       TEXT,
              uri         TEXT,
              line        INTEGER,
              detail      TEXT,
              meta_json   TEXT,
              actualizado INTEGER NOT NULL DEFAULT (unixepoch()),
              UNIQUE (usuario_id, root, file_path, node_id)
            );

            CREATE TABLE md_reader_edges (
              id          INTEGER PRIMARY KEY AUTOINCREMENT,
              usuario_id  INTEGER NOT NULL REFERENCES usuarios(id),
              root        TEXT    NOT NULL,
              source_path TEXT    NOT NULL,
              source_node_id TEXT NOT NULL,
              target_node_id TEXT NOT NULL,
              edge_type   TEXT    NOT NULL,
              label       TEXT,
              source_line INTEGER,
              detail      TEXT,
              meta_json   TEXT,
              actualizado INTEGER NOT NULL DEFAULT (unixepoch()),
              UNIQUE (usuario_id, root, source_path, source_node_id, target_node_id, edge_type)
            );

            CREATE INDEX idx_md_reader_files_usuario_root ON md_reader_files(usuario_id, root);
            CREATE INDEX idx_md_reader_nodes_usuario_root ON md_reader_nodes(usuario_id, root);
            CREATE INDEX idx_md_reader_edges_usuario_root ON md_reader_edges(usuario_id, root);
        """)


async def _ensure_builder_templates(db):
    if not await _tiene_tabla(db, "builder_templates"):
        await db.executescript("""
            CREATE TABLE builder_templates (
                id          TEXT PRIMARY KEY,
                usuario_id  INTEGER NOT NULL REFERENCES usuarios(id),
                tipo        TEXT NOT NULL,
                datos       TEXT NOT NULL,
                version     INTEGER NOT NULL DEFAULT 1,
                creado_en   INTEGER NOT NULL DEFAULT (unixepoch()),
                actualizado INTEGER NOT NULL DEFAULT (unixepoch())
            );
            CREATE INDEX IF NOT EXISTS idx_builder_templates_usuario ON builder_templates(usuario_id, tipo);
        """)


async def _ensure_team_roles(db):
    if not await _tiene_tabla(db, "ai_team_roles"):
        await db.executescript("""
            CREATE TABLE ai_team_roles (
                id              TEXT PRIMARY KEY,
                usuario_id      INTEGER NOT NULL REFERENCES usuarios(id),
                nombre          TEXT NOT NULL,
                icono           TEXT,
                color           TEXT,
                prompt_template TEXT,
                default_members TEXT,
                orden           INTEGER NOT NULL DEFAULT 0,
                creado_en       INTEGER NOT NULL DEFAULT (unixepoch()),
                actualizado     INTEGER NOT NULL DEFAULT (unixepoch())
            );
            CREATE INDEX IF NOT EXISTS idx_team_roles_usuario ON ai_team_roles(usuario_id, orden);
        """)


async def _ensure_creativity_ideas(db):
    if not await _tiene_tabla(db, "creativity_ideas"):
        await db.executescript("""
            CREATE TABLE creativity_ideas (
                id         INTEGER PRIMARY KEY AUTOINCREMENT,
                usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
                tematica   TEXT NOT NULL,
                datos      TEXT NOT NULL,
                creado_en  INTEGER NOT NULL DEFAULT (unixepoch()),
                actualizado INTEGER NOT NULL DEFAULT (unixepoch()),
                UNIQUE(usuario_id, tematica)
            );
        """)


async def seed_builder_data(db):
    import json as _json

    templates_dir = pathlib.Path(__file__).resolve().parent.parent.parent / "user" / "prompts-library"
    if not templates_dir.exists():
        return

    async with db.execute("SELECT id FROM usuarios") as cur:
        users = [r["id"] for r in await cur.fetchall()]
    if not users:
        return

    # No se hace un early-return global: si un seed puntual falta (por haber
    # sido eliminado del árbol en una refactor o por una base creada a medias)
    # el resto de templates sí deben sembrarse. Cada INSERT es idempotente.
    seed_files = {
        "builder_comfyui": ("comfyui", "comfyui-chips.tmpl.json"),
        "builder_wan":     ("wan",     "wan-video.tmpl.json"),
    }
    now = int(time.time())
    for tid, (tipo, fname) in seed_files.items():
        fpath = templates_dir / fname
        if not fpath.exists():
            continue
        try:
            data = _json.loads(fpath.read_text(encoding="utf-8"))
        except Exception:
            continue
        blob = _json.dumps(data, ensure_ascii=False)
        for uid in users:
            await db.execute(
                """INSERT OR IGNORE INTO builder_templates (id, usuario_id, tipo, datos, creado_en, actualizado)
                   VALUES (?,?,?,?,?,?)""",
                (tid, uid, tipo, blob, now, now),
            )

    roles_path = templates_dir / "roles-equipo.tmpl.json"
    if roles_path.exists():
        try:
            roles_data = _json.loads(roles_path.read_text(encoding="utf-8"))
            default_members = _json.dumps(roles_data.get("defaultMembers", []), ensure_ascii=False)
            for i, rol in enumerate(roles_data.get("roles", [])):
                rid = f"rol_{rol['id']}"
                for uid in users:
                    await db.execute(
                        """INSERT OR IGNORE INTO ai_team_roles
                           (id, usuario_id, nombre, icono, color, prompt_template, default_members, orden, creado_en, actualizado)
                           VALUES (?,?,?,?,?,?,?,?,?,?)""",
                        (rid, uid, rol.get("label", rol["id"]), rol.get("icono"), rol.get("color"),
                         rol.get("prompt"), default_members, i, now, now),
                    )
        except Exception:
            pass

    ideas_path = templates_dir / "conceptos-creatividad.tmpl.json"
    if ideas_path.exists():
        try:
            ideas_data = _json.loads(ideas_path.read_text(encoding="utf-8"))
            for tematica, datos in ideas_data.items():
                blob = _json.dumps(datos, ensure_ascii=False)
                for uid in users:
                    await db.execute(
                        """INSERT OR IGNORE INTO creativity_ideas (usuario_id, tematica, datos, creado_en, actualizado)
                           VALUES (?,?,?,?,?)""",
                        (uid, tematica, blob, now, now),
                    )
        except Exception:
            pass

    await db.commit()
