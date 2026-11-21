"""Persistent MCP agent task ledger and real browser dispatch via aihub extension.

Phase 2:
- Real dispatch of aurora.agent.spawn to ChatGPT conversations by URL using aihub extension.
- Explicit completion via aurora.agent.complete with dual token authorization.
- Dynamic tab_id resolution by conversation URL and origin.
- SQLite persistence with retry and connection recovery.
- Rejection of unauthorized completion and mutation attempts.
"""
import asyncio
import hashlib
import hmac
import json
import logging
import os
import secrets
import sqlite3
import time
import urllib.request
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit, urlunsplit

from .contract import ToolContract, schema
from .registry import register

log = logging.getLogger("aurora.agent_manager")

REPO_ROOT = Path(__file__).resolve().parents[2]
DB_PATH = REPO_ROOT / '.aurora-state' / 'databases' / 'agents.sqlite3'
AURORA_TOKEN_PATH = REPO_ROOT / 'user' / 'config' / 'service-token.txt'
AURORA_LOCAL_URL = 'http://127.0.0.1:7779'


def _url(value: str) -> str:
    if not isinstance(value, str):
        raise ValueError('conversation_url required')
    parts = urlsplit(value.strip())
    if parts.scheme != 'https' or not parts.hostname or parts.username or parts.password or not parts.path.strip('/'):
        raise ValueError('conversation_url must be an HTTPS conversation URL')
    # Normalizamos el origen a minúsculas y eliminamos barras finales de la ruta
    return urlunsplit((parts.scheme, parts.netloc.lower(), parts.path.rstrip('/'), '', ''))


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode('utf-8')).hexdigest()


def _db() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(str(DB_PATH), timeout=10, isolation_level=None)
    db.row_factory = sqlite3.Row
    db.execute('PRAGMA busy_timeout=10000')
    db.execute('PRAGMA journal_mode=WAL')
    db.executescript('''
        CREATE TABLE IF NOT EXISTS agents (
          agent_id TEXT PRIMARY KEY,
          conversation_url TEXT NOT NULL,
          token_hash TEXT NOT NULL,
          created REAL NOT NULL
        );
        CREATE TABLE IF NOT EXISTS tasks (
          task_id TEXT PRIMARY KEY,
          agent_id TEXT NOT NULL REFERENCES agents(agent_id),
          parent_id TEXT DEFAULT 'orchestrator',
          mode TEXT NOT NULL DEFAULT 'agent',
          conversation_url TEXT NOT NULL,
          token_hash TEXT NOT NULL,
          state TEXT NOT NULL CHECK(state IN ('pending','completed','failed')),
          instruction TEXT NOT NULL,
          output TEXT,
          created REAL NOT NULL,
          completed REAL,
          dispatched INTEGER NOT NULL DEFAULT 0,
          dispatched_at REAL,
          tab_id INTEGER,
          dispatch_error TEXT,
          metadata TEXT
        );
        CREATE TABLE IF NOT EXISTS agent_events (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          task_id TEXT NOT NULL,
          agent_id TEXT NOT NULL,
          parent_id TEXT,
          event_type TEXT NOT NULL,
          payload TEXT,
          created REAL NOT NULL
        );
    ''')
    db.execute("""CREATE TABLE IF NOT EXISTS agent_notification_receipts (
        event_id INTEGER PRIMARY KEY REFERENCES agent_events(id),
        acknowledged_at REAL NOT NULL
    )""")
    # Migración idempotente para bases de datos existentes
    try:
        cur = db.execute("PRAGMA table_info(tasks)")
        existing_cols = {row["name"] for row in cur.fetchall()}
        for col_name, col_type in [
            ("parent_id", "TEXT DEFAULT 'orchestrator'"),
            ("mode", "TEXT NOT NULL DEFAULT 'agent'"),
            ("dispatched", "INTEGER NOT NULL DEFAULT 0"),
            ("dispatched_at", "REAL"),
            ("tab_id", "INTEGER"),
            ("dispatch_error", "TEXT"),
            ("metadata", "TEXT"),
            ("allowed_tools", "TEXT DEFAULT '*'"),
        ]:
            if col_name not in existing_cols:
                db.execute(f"ALTER TABLE tasks ADD COLUMN {col_name} {col_type}")
    except Exception as exc:
        log.warning("Table migration note: %s", exc)
    return db


def _credential(db: sqlite3.Connection, agent_id: str, url: str, token: str) -> sqlite3.Row:
    row = db.execute('SELECT * FROM agents WHERE agent_id=?', (agent_id,)).fetchone()
    if not row or row['conversation_url'] != url or not isinstance(token, str) or not hmac.compare_digest(row['token_hash'], _hash(token)):
        raise PermissionError('agent identity or credential invalid')
    return row


def _task(db: sqlite3.Connection, task_id: str, agent_id: str, url: str) -> sqlite3.Row:
    row = db.execute(
        'SELECT * FROM tasks WHERE task_id=? AND agent_id=? AND conversation_url=?',
        (task_id, agent_id, url)
    ).fetchone()
    if row is None:
        raise LookupError('task not found for agent and conversation')
    return row


def _public(row: sqlite3.Row) -> dict:
    fields = (
        'task_id', 'agent_id', 'parent_id', 'mode', 'conversation_url', 'state', 'instruction',
        'created', 'completed', 'dispatched', 'dispatched_at', 'tab_id', 'allowed_tools'
    )
    res = {}
    for k in fields:
        if k in row.keys() and row[k] is not None:
            res[k] = row[k]
    if 'output' in row.keys() and row['output'] is not None:
        res['output'] = row['output']
    return res


def _get_auth_token() -> str:
    """Lee el token de servicio de Aurora para fallback HTTP."""
    try:
        if AURORA_TOKEN_PATH.exists():
            return AURORA_TOKEN_PATH.read_text(encoding="utf-8").strip()
    except Exception:
        pass
    try:
        req = urllib.request.Request(f"{AURORA_LOCAL_URL}/db/usuarios/activo")
        with urllib.request.urlopen(req, timeout=2.0) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            if data.get("token"):
                return str(data["token"]).strip()
    except Exception:
        pass
    return ""


async def _call_ext_cmd(cmd: str, params: dict | None = None, timeout: float = 25.0) -> Any:
    """Envía un comando a la extensión aihub.

    Usa la sesión WebSocket activa en proceso si existe. Si se ejecuta desde un
    proceso externo o test standalone, hace fallback HTTP a /ext/cmd en Aurora.
    """
    # 1. Intentar en proceso
    try:
        from ext.router import get_active_session, ext_cmd
        if get_active_session() is not None:
            return await ext_cmd(cmd, params or {}, timeout=timeout)
    except Exception:
        pass

    # 2. Fallback HTTP al endpoint local de Aurora
    token = await asyncio.to_thread(_get_auth_token)
    payload = json.dumps({"cmd": cmd, "params": params or {}, "timeout": timeout}).encode("utf-8")
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"

    def _sync_request():
        req = urllib.request.Request(f"{AURORA_LOCAL_URL}/ext/cmd", data=payload, headers=headers)
        with urllib.request.urlopen(req, timeout=timeout + 3.0) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            if not data.get("ok"):
                raise RuntimeError(data.get("error") or "ext_cmd HTTP error")
            return data.get("data")

    return await asyncio.to_thread(_sync_request)


async def _resolve_tab_for_url(conversation_url: str) -> dict | None:
    """Busca dinámicamente la pestaña del navegador que corresponde a conversation_url."""
    norm_wanted = _url(conversation_url)
    res = await _call_ext_cmd("tabs_list", {})
    tabs = (res or {}).get("tabs") or []

    # 1. Coincidencia exacta canónica
    for t in tabs:
        t_url = t.get("url") or ""
        try:
            if _url(t_url) == norm_wanted:
                return t
        except Exception:
            continue

    # 2. Coincidencia por origen y pathname (ignora query/hash residual)
    wanted_parts = urlsplit(norm_wanted)
    for t in tabs:
        t_url = t.get("url") or ""
        try:
            p = urlsplit(t_url)
            if p.netloc.lower() == wanted_parts.netloc.lower() and p.path.rstrip("/") == wanted_parts.path.rstrip("/"):
                return t
        except Exception:
            continue

    return None


async def _dispatch_task(
    task_id: str,
    task_token: str,
    agent_id: str,
    agent_token: str,
    conversation_url: str,
    instruction: str,
    mode: str = 'agent',
    parent_id: str = 'orchestrator',
) -> dict:
    """Ejecuta el despacho real hacia la conversación de ChatGPT usando la extensión aihub."""
    tab = await _resolve_tab_for_url(conversation_url)
    if not tab:
        raise LookupError(f"No active browser tab found for conversation: {conversation_url}")

    tab_id = tab["id"]

    # 1. Verificar estado de generación y esperar si el modelo aún está respondiendo
    try:
        estado = await _call_ext_cmd(
            "cdp_deliver",
            {"urlFragment": "chatgpt.com", "op": "generation_state", "tabId": tab_id, "targetUrl": conversation_url},
            timeout=20.0,
        )
        if estado and estado.get("generating"):
            log.info("ChatGPT tab %s is generating; waiting...", tab_id)
            await asyncio.sleep(3.0)
    except Exception as e:
        log.warning("Generation state check skipped or failed: %s", e)

    # 2. Build prompt adapted for delegated subagent vs full agent
    if mode == 'subagent':
        prompt_text = (
            f"[AURORA SUBAGENT DELEGATION: TASK {task_id}]\n"
            f"ROLE: Delegated Subagent Worker\n"
            f"INVOKED BY: {parent_id or 'Orchestrator'}\n\n"
            f"ASSIGNED INSTRUCTION:\n"
            f"{instruction}\n\n"
            f"------------------------------------------------------------\n"
            f"AUTHORIZED TOOLS ACCESS:\n"
            f"You are granted scoped access to Aurora tools. Identity:\n"
            f"- task_id: \"{task_id}\"\n"
            f"- task_token: \"{task_token}\"\n\n"
            f"Tool Invocation Protocol (emit as a single fenced json block):\n"
            f"1. To invoke any authorized tool (e.g. scratchpad, bash, browser, cdp):\n"
            f"```json\n"
            f"{{\"tool\": \"subagent.call\", \"args\": {{\"task_id\": \"{task_id}\", \"task_token\": \"{task_token}\", \"tool\": \"<tool_name>\", \"arguments\": {{...}}}}}}\n"
            f"```\n\n"
            f"2. To inspect your available tools:\n"
            f"```json\n"
            f"{{\"tool\": \"subagent.tools\", \"args\": {{\"task_id\": \"{task_id}\", \"task_token\": \"{task_token}\"}}}}\n"
            f"```\n\n"
            f"3. Category shortcuts:\n"
            f"- Scratchpad / Notes: {{\"tool\": \"subagent.scratchpad\", \"args\": {{\"task_id\": \"{task_id}\", \"task_token\": \"{task_token}\", \"action\": \"append|read|list|search|...\", \"arguments\": {{...}}}}}}\n"
            f"- Shell: {{\"tool\": \"subagent.bash\", \"args\": {{\"task_id\": \"{task_id}\", \"task_token\": \"{task_token}\", \"command\": \"...\"}}}}\n"
            f"- Browser: {{\"tool\": \"subagent.browser\", \"args\": {{\"task_id\": \"{task_id}\", \"task_token\": \"{task_token}\", \"action\": \"tabs|screenshot|...\", \"arguments\": {{...}}}}}}\n\n"
            f"COMPLETION PROTOCOL:\n"
            f"When your subtask is complete, finalize it:\n"
            f"```json\n"
            f"{{\"tool\": \"subagent.complete\", \"args\": {{\"task_id\": \"{task_id}\", \"task_token\": \"{task_token}\", \"success\": true, \"result\": \"<your output>\"}}}}\n"
            f"```\n"
            f"Or via bash: python scripts/aurora_complete.py --task-id \"{task_id}\" --result \"<your output>\"\n"
            f"------------------------------------------------------------"
        )
    else:
        prompt_text = (
            f"[AURORA AGENT MISSION: {task_id}]\n"
            f"MODE: Autonomous Full Agent\n"
            f"STATUS: Autonomous root agent with full tool catalog\n\n"
            f"OBJECTIVE / INSTRUCTION:\n"
            f"{instruction}\n\n"
            f"------------------------------------------------------------\n"
            f"COMPLETION PROTOCOL:\n"
            f"Plan and execute your mission with available tools.\n"
            f"When completed, report your final result using bash:\n"
            f"python scripts/aurora_complete.py --task-id \"{task_id}\" --result \"[AGENT RESULT]: <your report>\"\n"
            f"------------------------------------------------------------"
        )

    # 3. Escribir texto en el composer de ChatGPT con reintento si hay desconexión temporal
    res_text = None
    for attempt in range(3):
        try:
            res_text = await _call_ext_cmd(
                "cdp_deliver",
                {
                    "urlFragment": "chatgpt.com",
                    "op": "text",
                    "tabId": tab_id,
                    "targetUrl": conversation_url,
                    "payload": prompt_text,
                },
                timeout=25.0,
            )
            if res_text is not None and not (isinstance(res_text, dict) and res_text.get("error")):
                break
        except Exception as e:
            if attempt == 2:
                raise
            await asyncio.sleep(1.0)

    if res_text is None or (isinstance(res_text, dict) and res_text.get("error")):
        error_msg = res_text.get("error") if isinstance(res_text, dict) else "cdp_deliver text returned empty"
        raise RuntimeError(f"Failed to insert task text into ChatGPT: {error_msg}")

    await asyncio.sleep(0.4)

    # 4. Enviar el mensaje (submit semántico) con reintento
    res_submit = None
    for attempt in range(3):
        try:
            res_submit = await _call_ext_cmd(
                "cdp_deliver",
                {"urlFragment": "chatgpt.com", "op": "submit", "tabId": tab_id, "targetUrl": conversation_url},
                timeout=20.0,
            )
            if res_submit is not None and not (isinstance(res_submit, dict) and res_submit.get("error")):
                break
        except Exception as e:
            if attempt == 2:
                raise
            await asyncio.sleep(1.0)

    if res_submit is None or (isinstance(res_submit, dict) and res_submit.get("error")):
        error_msg = res_submit.get("error") if isinstance(res_submit, dict) else "cdp_deliver submit returned empty"
        raise RuntimeError(f"Failed to submit task prompt into ChatGPT: {error_msg}")

    # 5. Persistir estado de despacho exitoso en SQLite
    now = time.time()
    db = _db()
    try:
        db.execute(
            "UPDATE tasks SET dispatched=1, dispatched_at=?, tab_id=?, dispatch_error=NULL WHERE task_id=?",
            (now, tab_id, task_id),
        )
    finally:
        db.close()

    return {
        "task_id": task_id,
        "dispatched": True,
        "tab_id": tab_id,
        "dispatched_at": now,
        "conversation_url": conversation_url,
    }


def _perform(op: str, a: dict) -> dict:
    url = _url(a['conversation_url'])
    agent = a['agent_id']
    if not isinstance(agent, str) or not agent.strip() or len(agent) > 128:
        raise ValueError('invalid agent_id')
    db = _db()
    try:
        db.execute('BEGIN IMMEDIATE')
        if op == 'register':
            token = secrets.token_urlsafe(32)
            db.execute('INSERT INTO agents VALUES (?,?,?,?)', (agent, url, _hash(token), time.time()))
            result = {'agent_id': agent, 'conversation_url': url, 'agent_token': token}
        else:
            _credential(db, agent, url, a.get('agent_token'))
            if op == 'list':
                result = {
                    'tasks': [
                        _public(r)
                        for r in db.execute(
                            'SELECT * FROM tasks WHERE agent_id=? AND conversation_url=? ORDER BY created DESC LIMIT 100',
                            (agent, url),
                        )
                    ]
                }
            elif op == 'spawn':
                caller_role = a.get('caller_role') or 'orchestrator'
                if caller_role == 'subagent':
                    raise PermissionError('Subagents cannot spawn nested subagents in standard agent mode')
                mode = a.get('mode', 'agent')
                if mode not in ('agent', 'subagent'):
                    raise ValueError("mode must be 'agent' or 'subagent'")
                parent_id = a.get('parent_id') or ('orchestrator' if mode == 'subagent' else None)
                task_id = secrets.token_urlsafe(18)
                token = secrets.token_urlsafe(32)
                now = time.time()
                allowed_tools = a.get('allowed_tools')
                if isinstance(allowed_tools, list):
                    allowed_tools_str = json.dumps(allowed_tools)
                elif isinstance(allowed_tools, str) and allowed_tools.strip():
                    allowed_tools_str = allowed_tools.strip()
                else:
                    allowed_tools_str = '*'
                db.execute(
                    'INSERT INTO tasks (task_id, agent_id, parent_id, mode, conversation_url, token_hash, state, instruction, output, created, completed, dispatched, allowed_tools) VALUES (?,?,?,?,?,?,?,?,?,?,?,0,?)',
                    (task_id, agent, parent_id, mode, url, _hash(token), 'pending', a['instruction'], None, now, None, allowed_tools_str),
                )
                db.execute(
                    'INSERT INTO agent_events (task_id, agent_id, parent_id, event_type, payload, created) VALUES (?,?,?,?,?,?)',
                    (task_id, agent, parent_id, f'{mode}_spawned', a['instruction'], now),
                )
                result = {
                    'task_id': task_id,
                    'agent_id': agent,
                    'parent_id': parent_id,
                    'mode': mode,
                    'state': 'pending',
                    'task_token': token,
                    'dispatched': False,
                    'conversation_url': url,
                    'created': now,
                    'allowed_tools': allowed_tools_str,
                    'note': f'Task allocated in ledger ({mode} mode)',
                }
            else:
                row = _task(db, a['task_id'], agent, url)
                if op == 'complete':
                    task_token = a.get('task_token')
                    if not isinstance(task_token, str) or not hmac.compare_digest(row['token_hash'], _hash(task_token)):
                        raise PermissionError('task credential invalid')
                    state = 'completed' if a.get('success', True) else 'failed'
                    output_val = a.get('result')
                    if output_val is None:
                        output_val = a.get('error', '')
                    now = time.time()
                    cur = db.execute(
                        'UPDATE tasks SET state=?, output=?, completed=? WHERE task_id=? AND state=?',
                        (state, str(output_val), now, a['task_id'], 'pending'),
                    )
                    if cur.rowcount != 1:
                        raise ValueError('task already finalized')
                    parent_id = row['parent_id'] if 'parent_id' in row.keys() else 'orchestrator'
                    mode = row['mode'] if 'mode' in row.keys() else 'agent'
                    db.execute(
                        'INSERT INTO agent_events (task_id, agent_id, parent_id, event_type, payload, created) VALUES (?,?,?,?,?,?)',
                        (a['task_id'], agent, parent_id, f'{mode}_{state}', str(output_val), now),
                    )
                    result = {
                        'task_id': a['task_id'],
                        'agent_id': agent,
                        'parent_id': parent_id,
                        'mode': mode,
                        'state': state,
                        'completed': now,
                    }
                    if mode == 'subagent':
                        db.execute(
                            'INSERT INTO agent_events (task_id, agent_id, parent_id, event_type, payload, created) VALUES (?,?,?,?,?,?)',
                            (a['task_id'], agent, parent_id, 'notify_parent', f'Subagent task {a["task_id"]} finished for {parent_id}', now),
                        )
                        result['notification_queued_for'] = parent_id
                elif op in ('status', 'output', 'join'):
                    result = _public(row)
                    if op in ('output', 'join'):
                        result['output'] = row['output']
                else:
                    raise ValueError(f'unknown operation: {op}')
        db.execute('COMMIT')
        return result
    except Exception:
        db.execute('ROLLBACK')
        raise
    finally:
        db.close()


async def _handler(op: str, args: dict, caller: dict) -> dict:
    try:
        if op == 'spawn':
            # 1. Allocate task record in SQLite
            data = await asyncio.to_thread(_perform, 'spawn', args)
            # 2. Dispatch to browser web conversation unless explicitly disabled
            should_dispatch = args.get('dispatch', True)
            if should_dispatch:
                try:
                    dispatch_meta = await _dispatch_task(
                        task_id=data['task_id'],
                        task_token=data['task_token'],
                        agent_id=args['agent_id'],
                        agent_token=args.get('agent_token', ''),
                        conversation_url=args['conversation_url'],
                        instruction=args['instruction'],
                        mode=data.get('mode', 'agent'),
                        parent_id=data.get('parent_id') or 'orchestrator',
                    )
                    data['dispatched'] = True
                    data['tab_id'] = dispatch_meta.get('tab_id')
                    data['dispatched_at'] = dispatch_meta.get('dispatched_at')
                    data['note'] = 'Task dispatched to ChatGPT conversation via aihub extension'
                except Exception as exc:
                    log.error("Dispatch error for task %s: %s", data['task_id'], exc)
                    db = _db()
                    try:
                        db.execute(
                            "UPDATE tasks SET dispatch_error=? WHERE task_id=?",
                            (str(exc), data['task_id']),
                        )
                    finally:
                        db.close()
                    data['dispatched'] = False
                    data['dispatch_error'] = str(exc)
            return {'ok': True, 'data': data}

        if op == 'join':
            timeout = min(float(args.get('timeout_s', 10)), 30.0)
            deadline = time.monotonic() + timeout
            while True:
                data = await asyncio.to_thread(_perform, 'join', args)
                if data['state'] != 'pending' or time.monotonic() >= deadline:
                    return {'ok': True, 'data': {**data, 'timed_out': data['state'] == 'pending'}}
                await asyncio.sleep(min(0.2, max(0, deadline - time.monotonic())))

        return {'ok': True, 'data': await asyncio.to_thread(_perform, op, args)}
    except (ValueError, KeyError, PermissionError, LookupError, sqlite3.IntegrityError) as exc:
        return {'ok': False, 'error': str(exc)}
    except Exception as exc:
        log.exception("Unexpected error in agent_manager %s: %s", op, exc)
        return {'ok': False, 'error': str(exc)}


def register_agent_tools() -> None:
    basic = {'conversation_url': {'type': 'string'}, 'agent_id': {'type': 'string'}}
    credential = {**basic, 'agent_token': {'type': 'string'}}
    task = {**credential, 'task_id': {'type': 'string'}}
    definitions = {
        'register': (basic, list(basic)),
        'list': (credential, list(credential)),
        'spawn': (
            {
                **credential,
                'instruction': {'type': 'string', 'minLength': 1},
                'dispatch': {'type': 'boolean', 'default': True},
                'mode': {'type': 'string', 'enum': ['agent', 'subagent'], 'default': 'agent'},
                'parent_id': {'type': 'string'},
                'caller_role': {'type': 'string', 'enum': ['orchestrator', 'agent', 'subagent'], 'default': 'orchestrator'},
            },
            [*credential, 'instruction'],
        ),
        'complete': (
            {
                **task,
                'task_token': {'type': 'string'},
                'success': {'type': 'boolean'},
                'result': {'type': 'string'},
            },
            [*task, 'task_token', 'success', 'result'],
        ),
        'status': (task, list(task)),
        'output': (task, list(task)),
        'join': (
            {**task, 'timeout_s': {'type': 'number', 'minimum': 0, 'maximum': 30}},
            list(task),
        ),
    }
    for name, (props, required) in definitions.items():
        async def handler(args, caller, operation=name):
            return await _handler(operation, args, caller)

        register(
            ToolContract(
                name=f'aurora.agent.{name}',
                description=f'Persistent agent ledger: {name}. Authenticates agent_token and task_token capabilities.',
                input_schema=schema(props, required),
                handler=handler,
                scopes=['agent:manage'],
                tags=['agent', 'mcp'],
                timeout=30,
            )
        )
    register_subagent_tools()


# ==============================================================================
# Web Subagent Capability Bridge & Dynamic Tool Catalog
# ==============================================================================

FORBIDDEN_DELEGATED_TOOLS = frozenset({
    "aurora.agent.register",
    "aurora.agent.spawn",
    "subagent.spawn",
    "subagent.notifications",
    "subagent.acknowledge",
    "subagent.deliver",
})

DEFAULT_SUBAGENT_ALLOWED_CATEGORIES = frozenset({
    "pi",
    "scratchpad",
    "browser",
    "cdp",
    "youtube",
    "web",
    "capture",
    "utilities",
    "other",
})


def classify_tool(tool_name: str) -> str:
    """Classify tool name dynamically into standard category families."""
    n = tool_name.lower()
    if any(k in n for k in ("subagent", "agent_manager", "aurora.agent.")):
        return "subagents"
    if n in ("bash", "read", "edit", "ls", "grep", "write", "find", "pi-skill") or "pi" in n:
        return "pi"
    if any(k in n for k in ("youtube", "yt_", "video", "transcript")):
        return "youtube"
    if "cdp" in n or "debug" in n:
        return "cdp"
    if any(k in n for k in ("vesper", "scratchpad", "notes.", "notes_", "productivity")):
        return "scratchpad"
    if "browser" in n or "tabs" in n or "webpage" in n:
        return "browser"
    if any(k in n for k in ("capture", "meeting", "forms", "tasks")):
        return "capture"
    if any(k in n for k in ("web", "research", "price")):
        return "web"
    return "other"


def _validate_subagent_task_any_state(db: sqlite3.Connection, task_id: str, task_token: str | None = None) -> sqlite3.Row:
    """Validate task identity and token in any state (pending, completed, failed)."""
    if not isinstance(task_id, str) or not task_id.strip():
        raise ValueError("Invalid or empty task_id")
    row = db.execute("SELECT * FROM tasks WHERE task_id = ?", (task_id.strip(),)).fetchone()
    if not row:
        raise LookupError(f"Task '{task_id}' not found in ledger")
    if task_token is not None:
        if not isinstance(task_token, str) or not hmac.compare_digest(row["token_hash"], _hash(task_token)):
            raise PermissionError(f"Invalid task credential for task '{task_id}'")
    return row


def _validate_subagent_task_pending(db: sqlite3.Connection, task_id: str, task_token: str) -> sqlite3.Row:
    """Validate task identity, token, and ensure task is pending."""
    row = _validate_subagent_task_any_state(db, task_id, task_token)
    if row["state"] != "pending":
        raise ValueError(f"Task '{task_id}' is already finalized (state: {row['state']})")
    return row


def _is_tool_authorized(row: sqlite3.Row, tool_name: str) -> tuple[bool, str]:
    """Check if tool_name is permitted for this delegated task without leaking secrets."""
    if tool_name in FORBIDDEN_DELEGATED_TOOLS:
        return False, f"Delegated subagents cannot invoke administrative tool: {tool_name}"
    if tool_name.startswith("aurora.control.") and not tool_name.endswith(".status"):
        return False, f"Delegated subagents cannot modify security controls: {tool_name}"

    allowed = row["allowed_tools"] if "allowed_tools" in row.keys() and row["allowed_tools"] else "*"
    if allowed == "*":
        cat = classify_tool(tool_name)
        if cat in DEFAULT_SUBAGENT_ALLOWED_CATEGORIES:
            return True, ""
        return False, f"Category '{cat}' is not in default allowed categories for subagents"

    try:
        parsed = json.loads(allowed) if allowed.startswith("[") else [s.strip() for s in allowed.split(",")]
        allowed_set = {s.lower() for s in parsed if s}
    except Exception:
        allowed_set = {s.strip().lower() for s in allowed.split(",") if s.strip()}

    if tool_name.lower() in allowed_set:
        return True, ""
    cat = classify_tool(tool_name)
    if cat.lower() in allowed_set:
        return True, ""
    return False, f"Tool '{tool_name}' (category '{cat}') is not in task allowlist"


async def subagent_notifications_handler(args: dict, caller: dict) -> dict:
    """Read durable completion notifications awaiting orchestrator acknowledgement."""
    parent_id = str(args.get("parent_id") or "orchestrator").strip()
    limit = min(max(int(args.get("limit") or 20), 1), 100)
    db = _db()
    try:
        rows = db.execute("""
            SELECT e.id, e.task_id, e.agent_id, e.parent_id, e.created,
                   t.state, t.output
              FROM agent_events e
              JOIN tasks t ON t.task_id = e.task_id
              LEFT JOIN agent_notification_receipts r ON r.event_id = e.id
             WHERE e.event_type = 'notify_parent'
               AND e.parent_id = ? AND r.event_id IS NULL
             ORDER BY e.id ASC LIMIT ?
        """, (parent_id, limit)).fetchall()
        return {"ok": True, "parent_id": parent_id, "count": len(rows),
                "notifications": [dict(row) for row in rows]}
    finally:
        db.close()


async def deliver_subagent_notifications(parent_id: str = "orchestrator", limit: int = 50) -> dict:
    """Deliver queued events to Vesper, acknowledging only after durable storage."""
    from .vesper_bridge import _rpc
    queue = await subagent_notifications_handler({"parent_id": parent_id, "limit": limit}, {})
    delivered = []
    failed = []
    for event in queue["notifications"]:
        try:
            reply = await _rpc("notifications/publish", {
                "event_id": event["id"], "task_id": event["task_id"],
                "state": event["state"], "output": event["output"] or "",
            })
            if not reply.get("ok"):
                raise RuntimeError("Vesper did not confirm notification storage")
            receipt = await subagent_acknowledge_handler({"event_id": event["id"], "parent_id": parent_id}, {})
            if not receipt.get("ok"):
                raise RuntimeError("Local receipt persistence failed")
            delivered.append(event["id"])
        except Exception as exc:
            failed.append({"event_id": event["id"], "error": str(exc)})
    return {"ok": not bool(failed), "delivered": delivered, "failed": failed}


async def subagent_deliver_handler(args: dict, caller: dict) -> dict:
    """Retry queued notifications when the MCP connection becomes available."""
    return await deliver_subagent_notifications(
        str(args.get("parent_id") or "orchestrator"),
        min(max(int(args.get("limit") or 50), 1), 100),
    )


async def subagent_acknowledge_handler(args: dict, caller: dict) -> dict:
    """Acknowledge a notification only after the orchestrator has consumed it."""
    event_id = int(args.get("event_id") or 0)
    parent_id = str(args.get("parent_id") or "orchestrator").strip()
    if event_id <= 0:
        return {"ok": False, "error": "event_id must be positive"}
    db = _db()
    try:
        row = db.execute("SELECT id FROM agent_events WHERE id=? AND parent_id=? AND event_type='notify_parent'", (event_id, parent_id)).fetchone()
        if not row:
            return {"ok": False, "error": "notification not found for parent"}
        db.execute("INSERT OR IGNORE INTO agent_notification_receipts (event_id, acknowledged_at) VALUES (?,?)", (event_id, time.time()))
        return {"ok": True, "event_id": event_id, "acknowledged": True}
    finally:
        db.close()


async def subagent_spawn_handler(args: dict, caller: dict) -> dict:
    """Register and dispatch a delegated subagent task."""
    spawn_args = dict(args)
    spawn_args["mode"] = "subagent"
    return await _handler("spawn", spawn_args, caller)


PI_STATIC_TOOL_SPECS = [
    {"name": "bash", "description": "Execute bash/command prompt shell command.", "parameters": {"type": "object", "properties": {"command": {"type": "string"}}, "required": ["command"]}, "requires_approval": True, "risk": "medium"},
    {"name": "read", "description": "Read file contents from filesystem.", "parameters": {"type": "object", "properties": {"path": {"type": "string"}}, "required": ["path"]}, "requires_approval": False, "risk": "low"},
    {"name": "edit", "description": "Edit targeted sections of a file.", "parameters": {"type": "object", "properties": {"path": {"type": "string"}, "edits": {"type": "array"}}, "required": ["path", "edits"]}, "requires_approval": True, "risk": "medium"},
    {"name": "write", "description": "Write entire file contents to filesystem.", "parameters": {"type": "object", "properties": {"path": {"type": "string"}, "content": {"type": "string"}}, "required": ["path", "content"]}, "requires_approval": True, "risk": "medium"},
    {"name": "grep", "description": "Search file contents by regex pattern.", "parameters": {"type": "object", "properties": {"pattern": {"type": "string"}, "path": {"type": "string"}}, "required": ["pattern", "path"]}, "requires_approval": False, "risk": "low"},
    {"name": "find", "description": "Find files matching pattern.", "parameters": {"type": "object", "properties": {"pattern": {"type": "string"}, "path": {"type": "string"}}, "required": ["pattern"]}, "requires_approval": False, "risk": "low"},
    {"name": "ls", "description": "List files and directories.", "parameters": {"type": "object", "properties": {"path": {"type": "string"}}}, "requires_approval": False, "risk": "low"},
]


async def _get_pi_tools_catalog() -> list[dict]:
    """Retrieve native Pi tools catalog with graceful fallback to static specs."""
    try:
        import pi_tools
        cat = (await pi_tools.catalog()).get("tools") or []
        if cat:
            return cat
    except Exception:
        pass
    return list(PI_STATIC_TOOL_SPECS)


async def subagent_tools_handler(args: dict, caller: dict) -> dict:
    """List tools authorized for this delegated task from Aurora's catalog."""
    task_id = str(args.get("task_id") or "").strip()
    task_token = str(args.get("task_token") or "").strip()
    category_filter = str(args.get("category") or "").strip().lower()

    db = _db()
    try:
        row = _validate_subagent_task_pending(db, task_id, task_token)
    finally:
        db.close()

    from .registry import get_all
    catalog = get_all()
    available = []
    categories = set()

    # 1. Include Pi native tools
    for pt in await _get_pi_tools_catalog():
        pname = pt["name"]
        authorized, _ = _is_tool_authorized(row, pname)
        if not authorized:
            continue
        cat = classify_tool(pname)
        categories.add(cat)
        if category_filter and category_filter != "all" and cat != category_filter:
            continue
        available.append({
            "name": pname,
            "category": cat,
            "description": pt.get("description", ""),
            "input_schema": pt.get("parameters", {}),
            "risk": "medium" if pname in ("bash", "edit", "write") else "low",
            "requires_approval": pname in ("bash", "edit", "write"),
        })

    # 2. Include Aurora and Vesper bridge tools
    for t in catalog:
        authorized, _ = _is_tool_authorized(row, t.name)
        if not authorized:
            continue
        cat = classify_tool(t.name)
        categories.add(cat)
        if category_filter and category_filter != "all" and cat != category_filter:
            continue
        available.append({
            "name": t.name,
            "category": cat,
            "description": t.description,
            "input_schema": t.input_schema,
            "risk": t.risk,
            "requires_approval": t.requires_approval,
        })

    return {
        "ok": True,
        "task_id": task_id,
        "categories": sorted(categories),
        "count": len(available),
        "tools": available,
    }


async def subagent_call_handler(args: dict, caller: dict) -> dict:
    """Invoke an authorized Aurora MCP tool on behalf of a delegated subagent task."""
    task_id = str(args.get("task_id") or "").strip()
    task_token = str(args.get("task_token") or "").strip()
    target_tool = str(args.get("tool") or "").strip()
    tool_args = args.get("arguments")
    if tool_args is None:
        tool_args = {}
    elif not isinstance(tool_args, dict):
        return {"ok": False, "error": "arguments must be an object", "task_id": task_id}

    db = _db()
    try:
        row = _validate_subagent_task_pending(db, task_id, task_token)
    finally:
        db.close()

    ok, reason = _is_tool_authorized(row, target_tool)
    if not ok:
        return {"ok": False, "error": reason, "task_id": task_id, "tool": target_tool}

    # 1. Check if tool is handled by Pi native provider
    pi_catalog = await _get_pi_tools_catalog()
    if target_tool in {t["name"] for t in pi_catalog}:
        if target_tool in ("bash", "edit", "write"):
            try:
                from mcp.approvals import request_approval
                approved = await request_approval(target_tool, tool_args)
                if not approved:
                    return {
                        "ok": False,
                        "error": f"Tool '{target_tool}' requires explicit approval and was not approved",
                        "approval_required": True,
                        "task_id": task_id,
                    }
            except Exception as exc:
                return {"ok": False, "error": f"Approval check failed: {exc}", "task_id": task_id}
        try:
            import pi_tools
            res = await pi_tools.execute(
                target_tool,
                tool_args,
                owner={"origin": {"kind": "subagent", "task_id": task_id}}
            )
            return {"ok": not bool(res.get("is_error")), "task_id": task_id, "tool": target_tool, "result": res}
        except Exception as exc:
            return {"ok": False, "task_id": task_id, "tool": target_tool, "error": str(exc)}

    # 2. Aurora MCP catalog tools
    from .registry import get_tool, run_tool
    tool_def = get_tool(target_tool)
    if not tool_def:
        return {"ok": False, "error": f"Tool '{target_tool}' not found in Aurora MCP catalog", "task_id": task_id}

    approved = False
    if tool_def.requires_approval:
        try:
            from mcp.approvals import request_approval
            approved = await request_approval(target_tool, tool_args)
            if not approved:
                return {
                    "ok": False,
                    "error": f"Tool '{target_tool}' requires explicit approval and was not approved",
                    "approval_required": True,
                    "task_id": task_id,
                }
        except Exception as exc:
            return {"ok": False, "error": f"Approval check failed: {exc}", "task_id": task_id}

    scoped_caller = {
        "kind": "internal",
        "agent_id": row["agent_id"],
        "task_id": task_id,
        "parent_id": row["parent_id"] if "parent_id" in row.keys() and row["parent_id"] else "orchestrator",
        "role": "subagent",
    }
    try:
        result = await run_tool(target_tool, tool_args, caller=scoped_caller, approved=approved)
        return {"ok": True, "task_id": task_id, "tool": target_tool, "result": result}
    except Exception as exc:
        return {"ok": False, "task_id": task_id, "tool": target_tool, "error": str(exc)}


async def subagent_status_handler(args: dict, caller: dict) -> dict:
    """Inspect task execution state in the ledger."""
    task_id = str(args.get("task_id") or "").strip()
    task_token = args.get("task_token")
    agent_id = args.get("agent_id")
    agent_token = args.get("agent_token")
    conv_url = args.get("conversation_url")

    db = _db()
    try:
        if task_token:
            row = _validate_subagent_task_any_state(db, task_id, task_token)
        elif agent_id and agent_token and conv_url:
            _credential(db, agent_id, _url(conv_url), agent_token)
            row = _task(db, task_id, agent_id, _url(conv_url))
        else:
            row = db.execute("SELECT * FROM tasks WHERE task_id = ?", (task_id,)).fetchone()
            if not row:
                raise LookupError(f"Task '{task_id}' not found")
        return {"ok": True, "data": _public(row)}
    finally:
        db.close()


async def subagent_output_handler(args: dict, caller: dict) -> dict:
    """Retrieve output or error from a delegated task."""
    status_resp = await subagent_status_handler(args, caller)
    if not status_resp.get("ok"):
        return status_resp
    task_data = status_resp.get("data", {})
    return {
        "ok": True,
        "task_id": task_data.get("task_id"),
        "state": task_data.get("state"),
        "output": task_data.get("output"),
    }


async def subagent_complete_handler(args: dict, caller: dict) -> dict:
    """Finalize a delegated subagent task and notify the orchestrator."""
    task_id = str(args.get("task_id") or "").strip()
    task_token = str(args.get("task_token") or "").strip()
    success = bool(args.get("success", True))
    result_val = args.get("result")
    if result_val is None:
        result_val = args.get("output") or args.get("error", "")

    db = _db()
    try:
        db.execute("BEGIN IMMEDIATE")
        row = _validate_subagent_task_pending(db, task_id, task_token)
        state = "completed" if success else "failed"
        now = time.time()
        cur = db.execute(
            "UPDATE tasks SET state=?, output=?, completed=? WHERE task_id=? AND state='pending'",
            (state, str(result_val), now, task_id),
        )
        if cur.rowcount != 1:
            raise ValueError("Task already finalized")
        parent_id = row["parent_id"] if "parent_id" in row.keys() and row["parent_id"] else "orchestrator"
        mode = row["mode"] if "mode" in row.keys() and row["mode"] else "subagent"
        db.execute(
            "INSERT INTO agent_events (task_id, agent_id, parent_id, event_type, payload, created) VALUES (?,?,?,?,?,?)",
            (task_id, row["agent_id"], parent_id, f"{mode}_{state}", str(result_val), now),
        )
        db.execute(
            "INSERT INTO agent_events (task_id, agent_id, parent_id, event_type, payload, created) VALUES (?,?,?,?,?,?)",
            (task_id, row["agent_id"], parent_id, "notify_parent", f"Subagent task {task_id} {state} for {parent_id}. Output: {result_val}", now),
        )
        db.execute("COMMIT")
        asyncio.create_task(deliver_subagent_notifications(parent_id))
        return {
            "ok": True,
            "task_id": task_id,
            "state": state,
            "completed": now,
            "notification_queued_for": parent_id,
            "result": str(result_val),
        }
    except Exception:
        db.execute("ROLLBACK")
        raise
    finally:
        db.close()


async def subagent_bash_handler(args: dict, caller: dict) -> dict:
    """Execute bash command on behalf of delegated subagent."""
    return await subagent_call_handler({
        "task_id": args.get("task_id"),
        "task_token": args.get("task_token"),
        "tool": "bash",
        "arguments": {"command": args.get("command", "")},
    }, caller)


async def subagent_scratchpad_handler(args: dict, caller: dict) -> dict:
    """Execute Scratchpad / notes operation on behalf of delegated subagent."""
    action = str(args.get("action") or "").strip().lower()
    valid_actions = {
        "list", "current", "read", "search", "append",
        "update_block", "set_task", "move_block", "delete_block",
        "update_row", "draw", "grid"
    }
    if action not in valid_actions:
        return {
            "ok": False,
            "error": f"Invalid scratchpad action '{action}'. Valid actions: {sorted(valid_actions)}",
            "task_id": args.get("task_id"),
        }
    target_args = dict(args.get("arguments") or {})
    for k, v in args.items():
        if k not in ("task_id", "task_token", "action", "arguments"):
            target_args[k] = v
    return await subagent_call_handler({
        "task_id": args.get("task_id"),
        "task_token": args.get("task_token"),
        "tool": f"vesper_scratchpad_{action}",
        "arguments": target_args,
    }, caller)


async def subagent_browser_handler(args: dict, caller: dict) -> dict:
    """Execute browser automation action on behalf of delegated subagent."""
    action = str(args.get("action") or args.get("tool") or "").strip()
    if action.startswith("aurora.browser."):
        target_tool = action
    elif action:
        target_tool = f"aurora.browser.{action}"
    else:
        return {"ok": False, "error": "action or tool required", "task_id": args.get("task_id")}
    target_args = dict(args.get("arguments") or {})
    for k, v in args.items():
        if k not in ("task_id", "task_token", "action", "tool", "arguments"):
            target_args[k] = v
    return await subagent_call_handler({
        "task_id": args.get("task_id"),
        "task_token": args.get("task_token"),
        "tool": target_tool,
        "arguments": target_args,
    }, caller)


async def subagent_cdp_handler(args: dict, caller: dict) -> dict:
    """Execute CDP action on behalf of delegated subagent."""
    action = str(args.get("action") or args.get("tool") or "").strip()
    if action.startswith("aurora.cdp."):
        target_tool = action
    elif action:
        target_tool = f"aurora.cdp.{action}"
    else:
        return {"ok": False, "error": "action or tool required", "task_id": args.get("task_id")}
    target_args = dict(args.get("arguments") or {})
    for k, v in args.items():
        if k not in ("task_id", "task_token", "action", "tool", "arguments"):
            target_args[k] = v
    return await subagent_call_handler({
        "task_id": args.get("task_id"),
        "task_token": args.get("task_token"),
        "tool": target_tool,
        "arguments": target_args,
    }, caller)


async def subagent_youtube_handler(args: dict, caller: dict) -> dict:
    """Execute YouTube action on behalf of delegated subagent."""
    action = str(args.get("action") or args.get("tool") or "").strip()
    if action.startswith("aurora.youtube."):
        target_tool = action
    elif action:
        target_tool = f"aurora.youtube.{action}"
    else:
        return {"ok": False, "error": "action or tool required", "task_id": args.get("task_id")}
    target_args = dict(args.get("arguments") or {})
    for k, v in args.items():
        if k not in ("task_id", "task_token", "action", "tool", "arguments"):
            target_args[k] = v
    return await subagent_call_handler({
        "task_id": args.get("task_id"),
        "task_token": args.get("task_token"),
        "tool": target_tool,
        "arguments": target_args,
    }, caller)


def register_subagent_tools() -> None:
    """Register all 11 subagent.* capabilities into Aurora's MCP catalog."""
    task_cred = {
        "task_id": {"type": "string"},
        "task_token": {"type": "string"},
    }

    subagent_defs = {
        "subagent.notifications": (
            {"parent_id": {"type": "string"}, "limit": {"type": "integer", "minimum": 1, "maximum": 100}},
            [], subagent_notifications_handler,
            "Poll durable completion events awaiting receipt by an orchestrator.",
        ),
        "subagent.deliver": (
            {"parent_id": {"type": "string"}, "limit": {"type": "integer", "minimum": 1, "maximum": 100}},
            [], subagent_deliver_handler,
            "Deliver queued completion events to Vesper and persist receipts.",
        ),
        "subagent.acknowledge": (
            {"parent_id": {"type": "string"}, "event_id": {"type": "integer", "minimum": 1}},
            ["event_id"], subagent_acknowledge_handler,
            "Acknowledge a delivered completion notification.",
        ),
        "subagent.spawn": (
            {
                "agent_id": {"type": "string"},
                "conversation_url": {"type": "string"},
                "agent_token": {"type": "string"},
                "instruction": {"type": "string", "minLength": 1},
                "allowed_tools": {"type": "string"},
                "dispatch": {"type": "boolean", "default": True},
                "parent_id": {"type": "string"},
            },
            ["agent_id", "conversation_url", "agent_token", "instruction"],
            subagent_spawn_handler,
            "Register and dispatch a scoped delegated task to an authorized web conversation.",
        ),
        "subagent.tools": (
            {
                **task_cred,
                "category": {"type": "string"},
            },
            ["task_id", "task_token"],
            subagent_tools_handler,
            "List tools authorized for this delegated task from Aurora's catalog.",
        ),
        "subagent.call": (
            {
                **task_cred,
                "tool": {"type": "string"},
                "arguments": {"type": "object"},
            },
            ["task_id", "task_token", "tool"],
            subagent_call_handler,
            "Invoke an authorized Aurora MCP tool on behalf of a delegated subagent task.",
        ),
        "subagent.status": (
            {
                "task_id": {"type": "string"},
                "task_token": {"type": "string"},
                "agent_id": {"type": "string"},
                "agent_token": {"type": "string"},
                "conversation_url": {"type": "string"},
            },
            ["task_id"],
            subagent_status_handler,
            "Inspect task execution state in the ledger.",
        ),
        "subagent.output": (
            {
                "task_id": {"type": "string"},
                "task_token": {"type": "string"},
                "agent_id": {"type": "string"},
                "agent_token": {"type": "string"},
                "conversation_url": {"type": "string"},
            },
            ["task_id"],
            subagent_output_handler,
            "Retrieve output or error from a delegated task.",
        ),
        "subagent.complete": (
            {
                **task_cred,
                "result": {"type": "string"},
                "success": {"type": "boolean", "default": True},
            },
            ["task_id", "task_token", "result"],
            subagent_complete_handler,
            "Finalize a delegated subagent task and notify the orchestrator.",
        ),
        "subagent.bash": (
            {
                **task_cred,
                "command": {"type": "string"},
            },
            ["task_id", "task_token", "command"],
            subagent_bash_handler,
            "Execute a shell command on behalf of the delegated subagent.",
        ),
        "subagent.scratchpad": (
            {
                **task_cred,
                "action": {"type": "string"},
                "arguments": {"type": "object"},
            },
            ["task_id", "task_token", "action"],
            subagent_scratchpad_handler,
            "Perform a Vesper Scratchpad note operation on behalf of the delegated subagent.",
        ),
        "subagent.browser": (
            {
                **task_cred,
                "action": {"type": "string"},
                "tool": {"type": "string"},
                "arguments": {"type": "object"},
            },
            ["task_id", "task_token"],
            subagent_browser_handler,
            "Invoke a browser automation action on behalf of the delegated subagent.",
        ),
        "subagent.cdp": (
            {
                **task_cred,
                "action": {"type": "string"},
                "tool": {"type": "string"},
                "arguments": {"type": "object"},
            },
            ["task_id", "task_token"],
            subagent_cdp_handler,
            "Invoke a CDP action on behalf of the delegated subagent.",
        ),
        "subagent.youtube": (
            {
                **task_cred,
                "action": {"type": "string"},
                "tool": {"type": "string"},
                "arguments": {"type": "object"},
            },
            ["task_id", "task_token"],
            subagent_youtube_handler,
            "Invoke a YouTube processing action on behalf of the delegated subagent.",
        ),
    }

    for name, (props, req, handler_fn, desc) in subagent_defs.items():
        register(
            ToolContract(
                name=name,
                description=desc,
                input_schema=schema(props, req),
                handler=handler_fn,
                scopes=["subagent:manage"],
                tags=["subagent", "mcp"],
                timeout=35,
            )
        )
