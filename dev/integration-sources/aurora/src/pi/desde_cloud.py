"""Construye/actualiza un archivo de sesión pi (.jsonl) a partir de los turnos
de un hilo web de un proveedor cloud, para que pi lo trate como sesión propia
(`switch_session` / `/resume` / `/tree` / `/compact`).

pi nunca habló con ese proveedor: los turnos vienen del DOM (relay o CDP). Acá
sólo se escribe el archivo append-only que pi entiende. El `.jsonl` de pi es el
registro canónico; Aurora lee de ahí, no al revés.
"""

import hashlib
import json
import logging
import os
import pathlib
import re
import secrets
import time
import uuid
from collections import Counter
from threading import RLock

from . import config
from user_paths import USER_PI_DIR

log = logging.getLogger("aurora.pi.desde_cloud")

_PROVIDER_ID = "auroracloud"
_MAP_PATH = USER_PI_DIR / "cloud-sesiones.json"
_CAPTURE_LOCK = RLock()
_INTERNOS = ("[AURORA CONTEXT CAPSULE", "[AURORA CONTEXT CHECKPOINT",
             "[Aurora multipart:", 'Tool "')
# El shim antepone este primer al 1er mensaje real; se recorta sin tirar el
# resto del turno (que sí es la consulta del usuario).
_PRIMER_RE = re.compile(r"^\s*aurora-system:[^\n]*\n+", re.I)
_THINKING_RE = re.compile(r"^\s*\[thinking\](.*?)\[/thinking\]\s*", re.S | re.I)
# "Thought for N seconds" que DeepSeek antepone al markdown cuando el think
# quedó colapsado en el DOM.
_THOUGHT_RE = re.compile(r"^\s*(?:Thought for [^\n]*|Pensó durante [^\n]*)\n+", re.I)


def _agent_dir() -> pathlib.Path:
    env = os.environ.get("PI_CODING_AGENT_DIR")
    return pathlib.Path(env).expanduser() if env else pathlib.Path.home() / ".pi" / "agent"


def _session_dir() -> pathlib.Path:
    if config.SESSION_DIR:
        return pathlib.Path(config.SESSION_DIR)
    cwd = str(pathlib.Path(config.CWD).resolve())
    safe = "--" + cwd.lstrip("/\\").replace("/", "-").replace("\\", "-").replace(":", "-") + "--"
    return _agent_dir() / "sessions" / safe


def _eid() -> str:
    return secrets.token_hex(4)


def _iso(ts: float | None = None) -> str:
    ts = ts if ts is not None else time.time()
    return time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(ts)) + f".{int(ts % 1 * 1000):03d}Z"


def _norm_url(url: str) -> str:
    return str(url or "").split("#", 1)[0].split("?", 1)[0].rstrip("/")


def _load_map() -> dict:
    try:
        return json.loads(_MAP_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def _save_map(m: dict) -> None:
    temp = _MAP_PATH.with_name(f"{_MAP_PATH.name}.{uuid.uuid4().hex}.tmp")
    try:
        _MAP_PATH.parent.mkdir(parents=True, exist_ok=True)
        temp.write_text(json.dumps(m, ensure_ascii=False, indent=1), encoding="utf-8")
        os.replace(temp, _MAP_PATH)
    except OSError as exc:
        log.warning("no se pudo guardar %s: %s", _MAP_PATH, exc)
        raise
    finally:
        temp.unlink(missing_ok=True)


def _limpiar(mensajes: list) -> list:
    out = []
    for m in mensajes or []:
        if not isinstance(m, dict):
            continue
        role = str(m.get("role") or "")
        content = str(m.get("content") or "").strip()
        if role not in ("user", "assistant"):
            continue
        if role == "user":
            if content.lstrip().startswith(_INTERNOS):
                continue
            content = _PRIMER_RE.sub("", content).strip()
        thinking = str(m.get("thinking") or "").strip() if role == "assistant" else ""
        if role == "assistant":
            mt = _THINKING_RE.match(content)
            if mt:
                thinking = mt.group(1).strip()
                content = content[mt.end():]
            content = _THOUGHT_RE.sub("", content).strip()
        if not content and not thinking:
            continue
        out.append({"role": role, "content": content, "thinking": thinking,
                    "turnId": str(m.get("turnId") or "")})
    return out


def _clave(turno: dict) -> str:
    if turno.get("turnId"):
        return f'{turno["role"]}:id:{turno["turnId"]}'
    cuerpo = json.dumps([turno["role"], turno.get("content", ""),
                         turno.get("thinking", "")], ensure_ascii=False)
    return "c:" + hashlib.sha256(cuerpo.encode("utf-8")).hexdigest()


def _claves(turnos: list) -> list[str]:
    """Sin ID, distingue repeticiones dentro de una captura cronológica completa."""
    counts: Counter = Counter()
    claves = []
    for turno in turnos:
        key = _clave(turno)
        counts[key] += 1
        claves.append(key if turno.get("turnId") else f"{key}:{counts[key]}")
    return claves


def _msg_entry(turno: dict, parent: str | None, ts: float, model_id: str) -> dict:
    bloques = []
    if turno.get("thinking"):
        bloques.append({"type": "thinking", "thinking": turno["thinking"],
                        "thinkingSignature": "reasoning_content"})
    if turno.get("content"):
        bloques.append({"type": "text", "text": turno["content"]})
    entry = {
        "type": "message", "id": _eid(), "parentId": parent, "timestamp": _iso(ts),
        # Metadatos de captura; Pi conserva los campos extra y no los envía al LLM.
        "auroraCloud": {"turnId": turno.get("turnId", ""), "usageKnown": False},
        "message": {
            "role": turno["role"],
            "content": bloques or [{"type": "text", "text": ""}],
            "timestamp": int(ts * 1000),
        },
    }
    if turno["role"] == "assistant":
        entry["message"].update({
            "api": "openai-completions", "provider": _PROVIDER_ID, "model": model_id,
            "stopReason": "stop",
            # El DOM no proporciona consumo facturado. Ceros de compatibilidad,
            # no una medición ni una estimación del contexto.
            "usage": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0,
                      "totalTokens": 0,
                      "cost": {"input": 0, "output": 0, "cacheRead": 0,
                               "cacheWrite": 0, "total": 0}},
        })
    return entry


def construir_jsonl(mensajes: list, model_id: str, *, titulo: str = "",
                    parent_session: str | None = None) -> dict:
    """Crea un `.jsonl` nuevo. `mensajes`: [{role, content, turnId?}] cronológico.
    Devuelve {ok, path, session_id, n, chain_tip, claves} o {ok: False, error}."""
    turnos = _limpiar(mensajes)
    if not turnos:
        return {"ok": False, "error": "sin turnos utilizables"}

    session_id = str(uuid.uuid4())
    now = time.time()
    header = {
        "type": "session", "version": 3, "id": session_id,
        "timestamp": _iso(now), "cwd": str(pathlib.Path(config.CWD).resolve()),
    }
    if parent_session:
        header["parentSession"] = parent_session

    lineas = [header]
    mc_id = _eid()
    lineas.append({"type": "model_change", "id": mc_id, "parentId": None,
                   "timestamp": _iso(now), "provider": _PROVIDER_ID, "modelId": model_id})
    parent = mc_id
    for i, turno in enumerate(turnos):
        entry = _msg_entry(turno, parent, now + i * 0.001, model_id)
        lineas.append(entry)
        parent = entry["id"]

    if titulo.strip():
        tid = _eid()
        lineas.append({"type": "session_info", "id": tid, "parentId": parent,
                       "timestamp": _iso(now), "name": titulo.strip()[:120]})
        parent = tid

    dest_dir = _session_dir()
    try:
        dest_dir.mkdir(parents=True, exist_ok=True)
        fname = f"{_iso(now).replace(':', '-').replace('.', '-')}_{session_id}.jsonl"
        path = dest_dir / fname
        with path.open("w", encoding="utf-8") as f:
            for linea in lineas:
                f.write(json.dumps(linea, ensure_ascii=False) + "\n")
    except OSError as exc:
        log.warning("no se pudo escribir sesión pi: %s", exc)
        return {"ok": False, "error": str(exc)}

    log.info("sesión pi creada desde hilo cloud: %s (%d turnos)", path, len(turnos))
    return {"ok": True, "path": str(path), "session_id": session_id, "n": len(turnos),
            "chain_tip": parent, "claves": _claves(turnos)}


def _leer_tip(path: pathlib.Path) -> str | None:
    """id de la última entry del .jsonl (para encadenar el append)."""
    tip = None
    try:
        with path.open("r", encoding="utf-8") as f:
            for linea in f:
                linea = linea.strip()
                if not linea:
                    continue
                try:
                    ent = json.loads(linea)
                except ValueError:
                    continue
                if ent.get("type") != "session" and ent.get("id"):
                    tip = ent["id"]
    except OSError:
        return None
    return tip


def capturar(provider: str, conv_url: str, mensajes: list, *, titulo: str = "") -> dict:
    """Sincroniza los turnos de una conversación web con su sesión pi.
    Crea el `.jsonl` la primera vez; después appendea sólo lo nuevo (dedup por
    turnId, o por contenido si el proveedor no expone turnId).

    Devuelve {ok, path, session_id, nuevos, total}."""
    with _CAPTURE_LOCK:
        try:
            return _capturar(provider, conv_url, mensajes, titulo=titulo)
        except OSError as exc:
            return {"ok": False, "error": str(exc)}


def _estado_archivo(path: pathlib.Path) -> tuple[str | None, set, Counter]:
    """El JSONL manda: recupera dedup y padre aunque el índice quede atrasado."""
    tip, turnos, legacy = None, [], Counter()
    with path.open(encoding="utf-8") as handle:
        for line in handle:
            if not line.strip():
                continue
            entry = json.loads(line)
            if entry.get("type") != "session" and entry.get("id"):
                tip = entry["id"]
            msg = entry.get("message") or {}
            if entry.get("type") != "message" or msg.get("role") not in ("user", "assistant"):
                continue
            blocks = msg.get("content") or []
            content = blocks if isinstance(blocks, str) else "".join(
                b.get("text", "") for b in blocks if b.get("type") == "text")
            thinking = "" if isinstance(blocks, str) else "".join(
                b.get("thinking", "") for b in blocks if b.get("type") == "thinking")
            source = entry.get("auroraCloud")
            turno = {"role": msg["role"], "content": content, "thinking": thinking,
                     "turnId": (source or {}).get("turnId", "")}
            if source is None:
                legacy[_clave(turno)] += 1
            else:
                turnos.append(turno)
    return tip, set(_claves(turnos)), legacy


def _capturar(provider: str, conv_url: str, mensajes: list, *, titulo: str = "") -> dict:
    turnos = _limpiar(mensajes)
    if not turnos:
        return {"ok": False, "error": "sin turnos utilizables"}
    url = _norm_url(conv_url)
    if not url:
        return {"ok": False, "error": "conv_url vacío"}

    m = _load_map()
    reg = m.get(url)
    if reg and pathlib.Path(reg.get("path", "")).is_file():
        path = pathlib.Path(reg["path"])
        try:
            parent, vistas, legacy = _estado_archivo(path)
        except ValueError:
            return {"ok": False, "error": "sesión Pi dañada; captura detenida sin modificarla"}
        claves_archivo = set(vistas)
        # Migra índices antiguos sin confiar en hash() de otro proceso Python.
        if reg.get("key_version") == 2:
            vistas.update(reg.get("claves") or [])
        nuevos = []
        for turno, key in zip(turnos, _claves(turnos)):
            fingerprint = _clave({**turno, "turnId": ""})
            if key in vistas:
                if key not in claves_archivo and legacy[fingerprint]:
                    legacy[fingerprint] -= 1
                continue
            if legacy[fingerprint]:
                legacy[fingerprint] -= 1
            else:
                nuevos.append(turno)
            vistas.add(key)
        reg.update({"claves": sorted(vistas), "key_version": 2})
        if not nuevos:
            _save_map(m)
            return {"ok": True, "path": reg["path"], "session_id": reg.get("session_id"),
                    "nuevos": 0, "total": len(vistas)}
        now = time.time()
        try:
            with path.open("a", encoding="utf-8") as f:
                for i, turno in enumerate(nuevos):
                    entry = _msg_entry(turno, parent, now + i * 0.001, provider)
                    f.write(json.dumps(entry, ensure_ascii=False) + "\n")
                    parent = entry["id"]
        except OSError as exc:
            return {"ok": False, "error": str(exc)}
        reg["chain_tip"] = parent
        m[url] = reg
        _save_map(m)
        log.info("capturar %s: +%d turnos en %s", provider, len(nuevos), path.name)
        return {"ok": True, "path": reg["path"], "session_id": reg.get("session_id"),
                "nuevos": len(nuevos), "total": len(reg["claves"])}

    res = construir_jsonl(mensajes, provider, titulo=titulo or url)
    if not res.get("ok"):
        return res
    m[url] = {"path": res["path"], "session_id": res["session_id"],
             "chain_tip": res["chain_tip"], "claves": res["claves"], "key_version": 2}
    _save_map(m)
    return {"ok": True, "path": res["path"], "session_id": res["session_id"],
            "nuevos": res["n"], "total": res["n"]}
