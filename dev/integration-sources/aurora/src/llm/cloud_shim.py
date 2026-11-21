"""OpenAI-compatible Pi transport to managed cloud-provider iframes.

Pi owns session/context/tree/tools. This shim discovers each request's tools
and Pi skills, translates its JSON/XML textual protocol to OpenAI tool_calls,
and delegates I/O to the extension relay. It accepts only assistant-cloud
iframes identified by paneId; normal provider tabs remain exclusively on the
direct Vigilia path.
"""

import asyncio
import json
import logging
import os
import pathlib
import re
import time
import xml.etree.ElementTree as ET

from litestar import Request, get, post
from litestar.response import Stream

from db.auth import SERVICE_TOKEN
from ext.router import ext_cmd
from pi.capsula_cloud import construir_capsula, construir_ledger
from pi.provider_constraint import clasifica_restriccion
from user_paths import USER_PI_DIR
from .providers import stream_chat

log = logging.getLogger("aurora.llm.cloud_shim")

PROVIDERS: dict[str, dict[str, str]] = {
    "chatgpt": {"name": "Aurora ChatGPT"},
    "gemini": {"name": "Aurora Gemini"},
    "claude": {"name": "Aurora Claude"},
    "deepseek": {"name": "Aurora DeepSeek"},
    "qwen": {"name": "Aurora Qwen"},
    "grok": {"name": "Aurora Grok"},
    "perplexity": {"name": "Aurora Perplexity"},
    "kimi": {"name": "Aurora Kimi"},
    "poe": {"name": "Aurora Poe"},
}
# Compatibility for old tests/imports. URL ownership moved to endpoint registry.
FRAGMENTS = {provider: provider for provider in PROVIDERS}

_ANSWER_TIMEOUT_S = 300.0
_START_TIMEOUT_S = 45.0
_POLL_S = 0.45
_SYSTEM_MAX_CHARS = 800
_FENCE = chr(96) * 3

# --- modo con estado ---------------------------------------------------------
# El thread web del proveedor PERSISTE entre turnos: el shim manda primer
# (1er turno / re-prime) o delta (turnos siguientes), nunca el transcript
# completo. Fase 3: ON por defecto. Opt-out explícito con
# AURORA_CLOUD_STATEFUL=0 (o false/no/off) mientras el path legacy siga vivo.
_PRIMER_SYSTEM_MAX = 16000          # ya convertido/sin protocolo de tools
_REPRIME_CTX = 150_000             # chars/4 del transcript Pi -> forzar re-prime
# Prefijo con que Pi inyecta un resumen de compactación como mensaje `user`
# (COMPACTION_SUMMARY_PREFIX en core/messages.js del paquete de Pi).
_COMPACTION_PREFIX = "The conversation history before this point was compacted into the following summary:"
_GENERIC_TITLES = {
    "chatgpt", "deepseek", "gemini", "google gemini", "claude", "grok",
    "perplexity", "kimi", "poe", "qwen", "meta ai", "new chat", "nueva conversación",
}


def _stateful() -> bool:
    # ON por defecto. Sólo un opt-out explícito lo apaga.
    return os.environ.get("AURORA_CLOUD_STATEFUL", "").strip().lower() not in (
        "0", "false", "no", "off",
    )

_AURORA_PRIMER = (
    "aurora-system: estás conectado a un proveedor web mediante el RPC de Aurora; "
    "Pi conserva la sesión y ejecuta las llamadas que Aurora traduzca. Respondé normal "
    "en texto. Para usar herramientas, obedecé únicamente el contrato JSON que aparece "
    "abajo. Nunca copies ni emitas el protocolo nativo de Pi, etiquetas XML como "
    "<tool_call>/<function>, wrappers del proveedor ni otra sintaxis de tools."
)


def _aurora_primer(tool_format: str = "default") -> str:
    if tool_format != "xml":
        return _AURORA_PRIMER
    return (
        "aurora-system: estás conectado a un proveedor web mediante el RPC de Aurora; "
        "Pi conserva la sesión y ejecuta las llamadas que Aurora traduzca. Respondé normal "
        "en texto. Para usar herramientas, obedecé únicamente el contrato XML que aparece "
        "abajo. Nunca copies ni emitas JSON de tools, wrappers internos de Pi ni otra sintaxis."
    )
_SIDE_TASK_SYSTEMS = (
    "you are a context summarization assistant",
    "you are a summarization assistant",
)
_BINDINGS_PATH = USER_PI_DIR / "cloud-pi-bindings.json"
_bindings_mem: dict | None = None
_pane_locks: dict[str, asyncio.Lock] = {}
_rpc_gate = asyncio.Semaphore(1)
_debug_last: dict = {}


def _flatten(content) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        out = []
        for part in content:
            if isinstance(part, dict) and part.get("type") in ("text", "input_text"):
                out.append(str(part.get("text") or ""))
            elif isinstance(part, str):
                out.append(part)
        return "".join(out)
    return ""


def _tc_as_text(msg: dict) -> str:
    parts = []
    for tc in msg.get("tool_calls") or []:
        fn = tc.get("function") or {}
        name = fn.get("name") or "?"
        args = fn.get("arguments") or "{}"
        parts.append(f'{_FENCE}json\n{{"tool":"{name}","args":{args}}}\n{_FENCE}')
    return "\n".join(parts)


def _dialogo(messages: list) -> tuple[str, list]:
    short_system, dialog = "", []
    for msg in messages or []:
        role = str(msg.get("role") or "")
        text = _flatten(msg.get("content")).strip()
        if not text and role == "assistant" and msg.get("tool_calls"):
            text = _tc_as_text(msg)
        if not text:
            continue
        if role == "system":
            if len(text) <= _SYSTEM_MAX_CHARS and not short_system:
                short_system = text
        elif role in ("user", "assistant", "tool"):
            dialog.append((role, text))
    return short_system, dialog


def _pi_sin_asistente(messages: list) -> bool:
    return not any(role == "assistant" for role, _ in _dialogo(messages)[1])


def _es_side_task(messages: list) -> bool:
    for msg in messages or []:
        if str(msg.get("role") or "") != "system":
            continue
        text = _flatten(msg.get("content")).strip().lower()
        if any(text.startswith(prefix) for prefix in _SIDE_TASK_SYSTEMS):
            return True
    return False


# El cerco ``` abre y cierra al comienzo de su línea. Un ```json escrito dentro
# de un valor de string (la tool edita documentación o un fixture que habla de
# bloques json) no abre nada: sin anclar, el lazy .*? cerraba en ese ``` interno
# y la tool salía truncada o no se detectaba.
_FENCE_RE = re.compile(
    r"(?:\A|\n)[ \t]{0,3}\x60{3}[ \t]*(?:json)?[ \t]*\r?\n?(.*?)"
    r"(?:\r?\n[ \t]{0,3}\x60{3}[ \t]*(?=\r?\n|\Z)|\Z)",
    re.S,
)
_TOOL_CALL_RE = re.compile(
    r"(?:\A|\n)[ \t]{0,3}\x60{3}[ \t]*(?:json)?[ \t]*\r?\n?\{\s*\"tool\".*?"
    r"(?:\r?\n[ \t]{0,3}\x60{3}|\Z)",
    re.S,
)
_TC_ABIERTO_RE = re.compile(
    r'\{\s*"tool"\s*:\s*"([^"]+)"\s*,\s*"args"\s*:\s*(\{.*)$', re.S
)
_XML_TOOL_RE = re.compile(
    r"<(tool_call|invoke|tool)\b[^>]*>[\s\S]*?</\1\s*>", re.I,
)


def _parse_tc(raw: str) -> dict | None:
    raw = raw.strip()
    try:
        obj = json.loads(raw)
    except ValueError:
        match = _TC_ABIERTO_RE.search(raw)
        if not match:
            return None
        body, close, stack = match.group(2), "", []
        in_string = escaped = False
        for char in body:
            if in_string:
                if escaped:
                    escaped = False
                elif char == "\\":
                    escaped = True
                elif char == '"':
                    in_string = False
                continue
            if char == '"':
                in_string = True
            elif char in "{[":
                stack.append(char)
            elif char in "}]" and stack:
                stack.pop()
        if in_string:
            close += '"'
        close += "".join("}" if char == "{" else "]" for char in reversed(stack))
        try:
            obj = json.loads(f'{{"tool":"{match.group(1)}","args":{body}{close}}}')
        except ValueError:
            return None
    if not (isinstance(obj, dict) and isinstance(obj.get("tool"), str)):
        return None
    args = obj.get("args")
    return {"name": obj["tool"].strip(), "args": args if isinstance(args, dict) else {}}


def _tool_names(tools: list | None) -> set[str]:
    names = set()
    for item in tools or []:
        fn = item.get("function") if isinstance(item, dict) else None
        fn = fn or (item if isinstance(item, dict) else {})
        if isinstance(fn.get("name"), str) and fn["name"].strip():
            names.add(fn["name"].strip())
    return names


def _xml_value(node: ET.Element):
    text = "".join(node.itertext()).strip()
    if not text:
        return ""
    try:
        return json.loads(text)
    except (TypeError, ValueError):
        return text


def _parse_xml_tc(raw: str, allowed: set[str]) -> dict | None:
    """Convierte envelopes XML de tool-calling sin conocer tools concretas."""
    try:
        root = ET.fromstring(raw)
    except ET.ParseError:
        return None
    body = (root.text or "").strip()
    if body.startswith("{"):
        try:
            value = json.loads(body)
        except ValueError:
            value = None
        if isinstance(value, dict):
            name = str(value.get("tool") or value.get("name") or "").strip()
            args = value.get("args", value.get("arguments", {}))
            if name and (not allowed or name in allowed):
                return {"name": name, "args": args if isinstance(args, dict) else {}}
    name = str(
        root.attrib.get("name") or root.attrib.get("tool")
        or root.findtext("name") or root.findtext("tool_name")
        or root.findtext("function") or ""
    ).strip()
    if not name or (allowed and name not in allowed):
        return None
    args: dict = {}
    container = next((node for tag in ("args", "arguments", "parameters")
                      if (node := root.find(tag)) is not None), None)
    if container is not None:
        parsed = _xml_value(container)
        if isinstance(parsed, dict):
            args = parsed
        else:
            for child in list(container):
                key = child.attrib.get("name") or child.tag
                args[str(key)] = _xml_value(child)
    for child in root.findall("parameter") + root.findall("arg"):
        key = child.attrib.get("name") or child.attrib.get("key")
        if key:
            args[str(key)] = _xml_value(child)
    return {"name": name, "args": args}


def _extraer_tool_calls(
    answer: str, tools: list | None = None, tool_format: str = "default",
) -> list[dict]:
    allowed = _tool_names(tools)
    calls = []
    if tool_format != "xml":
        for body in _FENCE_RE.findall(answer or ""):
            body = body.strip()
            if not body.startswith("{") or '"tool"' not in body:
                continue
            call = _parse_tc(body)
            if call and (not allowed or call["name"] in allowed) and call not in calls:
                calls.append(call)
    if tool_format != "json":
        for match in _XML_TOOL_RE.finditer(answer or ""):
            call = _parse_xml_tc(match.group(0), allowed)
            if call and call not in calls:
                calls.append(call)
    return calls


def _tc_openai(calls: list[dict]) -> list[dict]:
    base = int(time.time() * 1000)
    return [{
        "index": index,
        "id": f"call_{base:x}_{index}",
        "type": "function",
        "function": {
            "name": call["name"],
            "arguments": json.dumps(call["args"], ensure_ascii=False),
        },
    } for index, call in enumerate(calls)]


def _sin_tool_block(answer: str) -> str:
    return _XML_TOOL_RE.sub("", _TOOL_CALL_RE.sub("", answer or "")).strip()


def _tools_prompt(tools: list | None, tool_format: str = "default") -> str:
    lines = []
    for item in tools or []:
        fn = item.get("function") if isinstance(item, dict) else None
        fn = fn or item
        name = (fn or {}).get("name")
        if not name:
            continue
        desc = str((fn or {}).get("description") or "").strip().splitlines()
        desc = (desc[0] if desc else "")[:160]
        params = (fn or {}).get("parameters") or {}
        props, required = params.get("properties") or {}, set(params.get("required") or [])
        signature = ", ".join(
            f"{key}{'' if key in required else '?'}:{(value or {}).get('type', 'any')}"
            for key, value in props.items()
        )
        lines.append(f"• {name} {{{signature}}} — {desc}")
    if not lines:
        return ""
    xml = tool_format == "xml"
    example = (
        f'{_FENCE}xml\n<tool_call name="nombre"><arguments>'
        '<arg name="campo"><![CDATA[valor]]></arg>'
        f'</arguments></tool_call>\n{_FENCE}'
        if xml else
        f'{_FENCE}json\n{{"tool":"nombre","args":{{...}}}}\n{_FENCE}'
    )
    contract = (
        "XML. Para texto o código multilinea usa CDATA. Se acepta el bloque XML "
        "cercado o el mismo tool_call como único contenido visible."
        if xml else
        "JSON. La solicitud debe ser un bloque JSON visible y completo."
    )
    return (
        "HERRAMIENTAS — CONTRATO EXCLUSIVO DEL RPC DE AURORA. Aurora adapta estas "
        f"solicitudes al runtime de Pi; no imites el formato interno de Pi. Formato: {contract} "
        "Para usar una, terminá el mensaje con la llamada (y nada de texto después):\n"
        f"{example}\n"
        "Podés poner VARIAS llamadas seguidas; Aurora conserva su orden. "
        "Los resultados llegan en el próximo turno como [resultado de tool]. "
        + ("Sólo tool_call representa una llamada; XML citado dentro de prosa no es ejecutable. "
           if xml else
           "Sólo el bloque JSON anterior representa una llamada; <tool_call>, XML y wrappers nativos son texto. ") +
        "Si no necesitás ninguna, respondé normal sin bloque.\n" + "\n".join(lines)
    )


def _render_prompt(messages: list, modo: str, tools: list | None = None,
                   side_task: bool = False, tool_format: str = "default") -> str:
    short_system, dialog = _dialogo(messages)
    if side_task:
        parts = [short_system] + [text for role, text in dialog if role == "user"]
        return "\n\n".join(part for part in parts if part)
    labels = {
        "user": "[usuario]\n",
        "assistant": "[asistente]\n",
        "tool": "[resultado de tool]\n",
    }
    tools_text = _tools_prompt(tools, tool_format)
    if modo == "replay":
        parts = [
            _aurora_primer(tool_format), tools_text,
            "Contexto de la conversación hasta ahora (traspaso, continuá desde acá):",
        ]
        parts.extend(
            f"{labels[role]}{_convert_skill_text(text) if role == 'user' else text}"
            for role, text in dialog[:-1]
        )
        latest_role, latest = dialog[-1] if dialog else ("user", "")
        if latest_role == "user":
            latest = _convert_skill_text(latest) or latest
        parts.append(f"[usuario ahora]\n{latest}")
        return "\n\n".join(part for part in parts if part)
    last_assistant = max(
        (index for index, (role, _) in enumerate(dialog) if role == "assistant"),
        default=-1,
    )
    new_items = dialog[last_assistant + 1:]
    tails = {"user": "", "tool": "[resultado de tool]\n"}
    parts = []
    if modo == "primer":
        converted_system = _converted_pi_system(messages)
        if converted_system:
            parts.append(converted_system)
        parts.append(_aurora_primer(tool_format))
        if tools_text:
            parts.append(tools_text)
    parts.extend(
        f"{tails.get(role, '')}{(_convert_skill_text(text) or text) if role == 'user' else text}"
        for role, text in new_items
    )
    return "\n\n".join(part for part in parts if part) or (
        new_items[-1][1] if new_items else ""
    )


# --- modo con estado: clasificación de turno + builders de payload -----------

def _tail_user_text(messages: list) -> str:
    for msg in reversed(messages or []):
        if str(msg.get("role") or "") == "user":
            return _flatten(msg.get("content")).strip()
    return ""


def _last_compaction_marker(messages: list) -> str:
    for msg in reversed(messages or []):
        if str(msg.get("role") or "") != "user":
            continue
        if _flatten(msg.get("content")).lstrip().startswith(_COMPACTION_PREFIX):
            return _firma(_flatten(msg.get("content")))
    return ""


def _prefix_matches(messages: list, binding: dict) -> bool:
    n = int(binding.get("deliveredCount") or 0)
    if n <= 0 or n > len(messages):
        return False
    return _firma(_flatten(messages[n - 1].get("content"))) == binding.get("deliveredSig")


def _available_skills_block(messages: list) -> str:
    """Descubre el catálogo XML de Pi y lo entrega como datos JSON de Aurora."""
    for msg in messages or []:
        if str(msg.get("role") or "") != "system":
            continue
        m = re.search(r"<available_skills>.*?</available_skills>",
                      _flatten(msg.get("content")), re.S)
        if m:
            try:
                root = ET.fromstring(m.group(0))
            except ET.ParseError:
                return ""
            skills = []
            for node in root.findall("skill"):
                item = {
                    "name": (node.findtext("name") or "").strip(),
                    "description": (node.findtext("description") or "").strip(),
                    "location": (node.findtext("location") or "").strip(),
                }
                if item["name"]:
                    skills.append(item)
            if skills:
                return "[AURORA CAPABILITY DISCOVERY · skills de Pi]\n" + json.dumps(
                    {"skills": skills}, ensure_ascii=False,
                ) + "\nUsá la tool read del catálogo Aurora para cargar el SKILL.md elegido."
    return ""


def _convert_skill_text(text: str) -> str:
    match = re.match(
        r'^<skill\s+name="([^"]+)"\s+location="([^"]+)">\n([\s\S]*?)\n</skill>(?:\n\n([\s\S]+))?$',
        str(text or "").strip(), re.I,
    )
    if match:
        return "[AURORA CAPABILITY EXPANSION · skill de Pi]\n" + json.dumps({
            "skill": {"name": match.group(1), "location": match.group(2),
                      "instructions": match.group(3)},
            "request": (match.group(4) or "").strip(),
        }, ensure_ascii=False)
    return ""


def _skill_expansion(messages: list) -> str:
    for msg in reversed(messages or []):
        if str(msg.get("role") or "") != "user":
            continue
        converted = _convert_skill_text(_flatten(msg.get("content")))
        if converted:
            return converted
    return ""


def _converted_pi_system(messages: list) -> str:
    """Conserva conducta/contexto de Pi, retirando inventarios duplicados.

    Tools y skills se redescubren desde sus fuentes estructuradas y se publican
    mediante `_tools_prompt`/`_available_skills_block`; así una extensión nueva
    aparece sola sin pegarle al proveedor dos contratos incompatibles.
    """
    for msg in messages or []:
        if str(msg.get("role") or "") != "system":
            continue
        text = _flatten(msg.get("content")).strip()
        if not text or any(text.lower().startswith(p) for p in _SIDE_TASK_SYSTEMS):
            return ""
        text = re.sub(r"\n*<available_skills>[\s\S]*?</available_skills>\n*", "\n", text)
        text = re.sub(
            r"(?ms)^Available tools:\s*\n.*?(?=^Guidelines:\s*$)", "", text,
        )
        text = re.sub(
            r"(?m)^In addition to the tools above,.*(?:\n|$)", "", text,
        )
        clean = text.strip()[:_PRIMER_SYSTEM_MAX]
        return ("[PI AGENT CONTEXT · tool protocol converted by Aurora]\n" + clean) if clean else ""
    return ""


def _split_tail_user(messages: list) -> tuple[list, str]:
    """Separa el último turno del usuario (el prompt) del resto del transcript."""
    if messages and str(messages[-1].get("role") or "") == "user":
        return list(messages[:-1]), _flatten(messages[-1].get("content")).strip()
    return list(messages or []), _tail_user_text(messages)


def _build_primer(
    messages: list, tools: list | None, tool_format: str = "default",
) -> tuple[str, str]:
    body, tail = _split_tail_user(messages)
    ledger = construir_ledger(body)
    capsule = construir_capsula(body, tool_ledger=ledger)
    parts = []
    converted_system = _converted_pi_system(messages)
    if converted_system:
        parts.append(converted_system)
    parts.append(_aurora_primer(tool_format))
    tools_text = _tools_prompt(tools, tool_format)
    if tools_text:
        parts.append(tools_text)
    skills = _available_skills_block(messages)
    if skills:
        parts.append(skills)
    expansion = _skill_expansion(messages)
    if expansion:
        parts.append(expansion)
    if capsule:
        parts.append(capsule)
    if tail and not expansion:
        parts.append(f"[usuario ahora]\n{tail}")
    return "\n\n".join(p for p in parts if p), capsule


_DELTA_TAIL_CHARS = 8000  # tope por resultado de tool en un delta


def _build_delta(delta_messages: list) -> str:
    parts = []
    for msg in delta_messages or []:
        role = str(msg.get("role") or "")
        text = _flatten(msg.get("content")).strip()
        if role == "user" and text:
            parts.append(f"[usuario]\n{_convert_skill_text(text) or text}")
        elif role == "tool" and text:
            parts.append(f"[resultado de tool]\n{text[:_DELTA_TAIL_CHARS]}")
        # assistant: el LLM web ya lo generó en su propio thread -> se omite
    return "\n\n".join(parts)


def _plan_turn(
    messages: list, binding: dict, tools: list | None,
    tool_format: str = "default",
) -> dict:
    """Decide primer vs delta para un turno con estado."""
    comp = _last_compaction_marker(messages)
    over_ctx = _estimar_ctx(messages) > _REPRIME_CTX
    need_new_thread = bool(
        not binding.get("conversationUrl")
        or (comp and comp != binding.get("compactionSeen"))
        or binding.get("pendingLimit")
    )
    rewritten = bool(binding.get("deliveredCount")) and not _prefix_matches(messages, binding)
    if need_new_thread or over_ctx or not binding.get("primed") or rewritten:
        prompt, capsule = _build_primer(messages, tools, tool_format)
        return {
            "kind": "primer", "prompt": prompt, "capsule": capsule,
            "new_thread": need_new_thread or over_ctx or rewritten,
            "compactionSeen": comp, "toolFormat": tool_format,
        }
    delta = messages[int(binding["deliveredCount"]):]
    prompt = _build_delta(delta) or _tail_user_text(messages)
    return {
        "kind": "delta", "prompt": prompt, "capsule": "",
        "new_thread": False, "compactionSeen": comp or binding.get("compactionSeen", ""),
        "toolFormat": tool_format,
    }


def _err(status: int, message: str, kind: str = "server_error"):
    from litestar.response import Response
    return Response(
        {"error": {"message": message, "type": kind, "code": kind}},
        status_code=status,
        media_type="application/json",
    )


def _load_bindings() -> dict:
    global _bindings_mem
    if _bindings_mem is None:
        try:
            value = json.loads(_BINDINGS_PATH.read_text(encoding="utf-8"))
            _bindings_mem = value if isinstance(value, dict) else {}
        except (OSError, ValueError):
            _bindings_mem = {}
    return _bindings_mem


def _save_bindings() -> None:
    try:
        _BINDINGS_PATH.parent.mkdir(parents=True, exist_ok=True)
        _BINDINGS_PATH.write_text(
            json.dumps(_load_bindings(), ensure_ascii=False, indent=1), encoding="utf-8"
        )
    except OSError as exc:
        log.warning("no se pudo guardar %s: %s", _BINDINGS_PATH, exc)


def _normalize_binding(endpoint: dict, usuario_id: int | None = None) -> dict:
    if not isinstance(endpoint, dict):
        raise ValueError("cloud_endpoint ausente")
    provider = str(endpoint.get("providerId") or endpoint.get("provider") or "").lower().strip()
    surface = str(endpoint.get("surface") or "assistant-cloud").strip()
    if provider not in PROVIDERS:
        raise ValueError(f"proveedor RPC no soportado: {provider or 'vacío'}")
    if surface not in ("assistant-cloud", "tab"):
        raise ValueError("el RPC sólo acepta superficies assistant-cloud o tab")
    binding = {
        "provider": provider, "surface": surface, "updatedAt": int(time.time()),
    }
    if surface == "tab":
        # El RPC nunca adivina por host: una tab se identifica por tabId exacto.
        try:
            tab_id = int(endpoint.get("tabId"))
        except (TypeError, ValueError):
            tab_id = -1
        if tab_id < 0:
            raise ValueError("el RPC de una tab necesita el tabId exacto")
        binding["tabId"] = tab_id
        binding["paneId"] = str(endpoint.get("paneId") or f"tab:{tab_id}").strip()
        frag = str(endpoint.get("urlFragment") or endpoint.get("url") or "").strip()
        if frag:
            binding["urlFragment"] = frag
    else:
        pane_id = str(endpoint.get("paneId") or "").strip()
        if not pane_id:
            raise ValueError("el RPC necesita el paneId exacto del iframe")
        binding["paneId"] = pane_id
        if endpoint.get("surfaceInstanceId"):
            binding["surfaceInstanceId"] = str(endpoint["surfaceInstanceId"])
    browser_id = endpoint.get("browserInstanceId") or endpoint.get("browser_instance_id")
    if browser_id:
        binding["browserInstanceId"] = str(browser_id)
    if usuario_id is not None:
        binding["usuarioId"] = int(usuario_id)
    return binding


async def _relay_op(binding: dict, op: str, payload=None, timeout: float = 12.0) -> dict:
    if binding.get("surface") == "tab":
        params = {
            "urlFragment": binding.get("urlFragment") or binding["provider"],
            "op": op, "tabId": binding["tabId"],
        }
        if binding.get("conversationUrl"):
            params["targetUrl"] = binding["conversationUrl"]
        if payload is not None:
            params["payload"] = payload
        cmd = "cdp_deliver"
    else:
        params = {
            "providerId": binding["provider"], "paneId": binding["paneId"], "op": op,
        }
        if binding.get("surfaceInstanceId"):
            params["surfaceInstanceId"] = binding["surfaceInstanceId"]
        if payload is not None:
            params["payload"] = payload
        cmd = "provider_rpc"
    try:
        data = await ext_cmd(
            cmd, params, timeout=timeout,
            usuario_id=binding.get("usuarioId"),
            browser_instance_id=binding.get("browserInstanceId"),
        )
        return {"ok": True, **(data or {})}
    except Exception as exc:  # noqa: BLE001
        return {"ok": False, "error": str(exc)}


async def bind_pi_session(session_id: str, endpoint: dict,
                          usuario_id: int | None = None, validate: bool = True) -> dict:
    """Bind one canonical Pi session to one exact managed provider iframe."""
    key = str(session_id or "").strip()
    if not key:
        raise ValueError("Pi no publicó sessionId para enlazar el iframe")
    binding = _normalize_binding(endpoint, usuario_id)
    if validate:
        # iframe: op 'resolve' (provider_rpc); tab: 'estado' (cdp_deliver no
        # tiene 'resolve').
        probe_op = "estado" if binding["surface"] == "tab" else "resolve"
        probe = await _relay_op(binding, probe_op, timeout=10.0)
        if not probe.get("ok"):
            raise RuntimeError(
                f"No se pudo enlazar {binding['provider']} en {binding['paneId']}: "
                f"{probe.get('error') or 'endpoint no disponible'}"
            )
    previous = _load_bindings().get(key) or {}
    binding["createdAt"] = previous.get("createdAt", int(time.time()))
    # bind_pi_session corre en CADA turno aurora. Los marcadores de sesión Pi
    # (compactionSeen, pendingLimit) se preservan siempre; los del thread web
    # sólo si el pane no cambió (pane nuevo = thread nuevo = re-prime).
    mismo_pane = (str(previous.get("paneId") or "") == binding["paneId"]
                  and previous.get("surfaceInstanceId") == binding.get("surfaceInstanceId"))
    for field in _STATE_FIELDS:
        if field not in previous:
            continue
        if field in _WEB_THREAD_FIELDS and not mismo_pane:
            continue
        binding[field] = previous[field]
    _load_bindings()[key] = binding
    _save_bindings()
    return dict(binding)


def unbind_pi_session(session_id: str) -> bool:
    removed = _load_bindings().pop(str(session_id or ""), None)
    if removed is not None:
        _save_bindings()
    return removed is not None


async def sync_thread_name(session_id: str, pedir) -> bool:
    """Empuja el título de la conversación web como nombre de la sesión Pi.

    `pedir` = callable con la forma de `PiProceso.pedir` (para no importar
    `pi.proceso` acá). Una sola vez por thread web (`nameSynced`)."""
    key = str(session_id or "").strip()
    binding = _load_bindings().get(key)
    if not isinstance(binding, dict) or binding.get("nameSynced"):
        return False
    if binding.get("surface") not in ("assistant-cloud", "tab"):
        return False
    snap = await _relay_op(binding, "conversation", timeout=8.0)
    title = str(snap.get("title") or "").strip()
    if len(title) <= 3 or title.lower() in _GENERIC_TITLES:
        return False
    try:
        await pedir({"type": "set_session_name", "name": title[:120]})
    except Exception as exc:  # noqa: BLE001
        log.warning("cloud_shim: set_session_name falló: %s", exc)
        return False
    _update_binding(key, nameSynced=True)
    return True


# Campos de estado del thread web (los escribe/lee sólo este módulo).
_STATE_FIELDS = (
    "conversationUrl", "primed", "deliveredCount", "deliveredSig",
    "compactionSeen", "nameSynced", "pendingLimit",
)
_WEB_THREAD_FIELDS = (
    "conversationUrl", "primed", "deliveredCount", "deliveredSig", "nameSynced",
)


def _update_binding(session_id: str, **fields) -> None:
    key = str(session_id or "").strip()
    if not key:
        return
    binding = _load_bindings().get(key)
    if not isinstance(binding, dict):
        return
    binding.update(fields)
    _save_bindings()


def _reset_web_thread(session_id: str) -> None:
    key = str(session_id or "").strip()
    binding = _load_bindings().get(key)
    if not isinstance(binding, dict):
        return
    for field in _WEB_THREAD_FIELDS:
        binding.pop(field, None)
    _save_bindings()


def _firma(value) -> str:
    clean = re.sub(r"\s+", " ", str(value or "")).strip()
    h = 5381
    for ch in clean:
        h = (((h << 5) + h) ^ ord(ch)) & 0xFFFFFFFF
    return f"{h:x}:{len(clean)}"


def _binding_for(session_id: str, model: str) -> dict:
    binding = _load_bindings().get(str(session_id or ""))
    if not isinstance(binding, dict):
        raise RuntimeError(
            "Esta sesión Pi no está enlazada a un iframe Cloud. "
            "Selecciona una sesión embebida del proveedor en AI Chat y vuelve a enviar."
        )
    if binding.get("provider") != model:
        raise RuntimeError(
            f"El modelo {model} está enlazado a un iframe "
            f"{binding.get('provider') or 'desconocido'}; selecciona uno del mismo proveedor."
        )
    surface = binding.get("surface")
    if surface == "assistant-cloud" and not binding.get("paneId"):
        raise RuntimeError("Binding RPC inválido: iframe assistant-cloud sin paneId.")
    if surface == "tab" and not isinstance(binding.get("tabId"), int):
        raise RuntimeError("Binding RPC inválido: tab sin tabId.")
    if surface not in ("assistant-cloud", "tab"):
        raise RuntimeError("Binding RPC inválido: superficie no soportada.")
    return dict(binding)


def _pane_lock(binding: dict) -> asyncio.Lock:
    key = f"{binding.get('browserInstanceId', '')}:{binding['paneId']}"
    return _pane_locks.setdefault(key, asyncio.Lock())


_THINKING_RE = re.compile(r"^\s*\[thinking\](.*?)\[/thinking\]\s*", re.S | re.I)


def _split_thinking(text: str) -> tuple[str, str]:
    match = _THINKING_RE.match(text or "")
    if not match:
        return "", str(text or "")
    return match.group(1).strip(), text[match.end():]


def _stable_stream_prefix(text: str) -> str:
    """Keep the open Markdown block private until the DOM finishes it.

    DOM snapshots are revisions, not token deltas: **a** can become **azul**,
    and a half-rendered emoji can change on the next read. SSE cannot retract
    bytes. Publish completed blocks, retaining code fences as a single block.
    The caller flushes the authoritative snapshot when generation ends.
    """
    offset = boundary = 0
    fence = ""
    for line in text.splitlines(keepends=True):
        marker = re.match(r"^ {0,3}(`{3,}|~{3,})", line)
        if marker:
            token = marker.group(1)
            if not fence:
                fence = token
            elif token[0] == fence[0] and len(token) >= len(fence) and not line[marker.end():].strip():
                fence = ""
        offset += len(line)
        # A newline closes a normal rendered line (including list items), so
        # it is safe to stream. Inside a code fence the whole block stays
        # private because syntax highlighters may rewrite earlier lines.
        if not fence and line.endswith(("\n", "\r")):
            boundary = offset
    prefix = text[:boundary]
    # A transient broken code point must never become an irrevocable prefix.
    invalid = re.search(r"[\ud800-\udfff\ufffd]", prefix)
    return prefix[:invalid.start()] if invalid else prefix


async def _read_snapshot(binding: dict) -> dict:
    result = {}
    for attempt in range(3):
        result = await _relay_op(binding, "read", timeout=15.0)
        if result.get("ok"):
            thinking, answer = _split_thinking(str(result.get("texto") or ""))
            return {
                **result, "thinking": thinking, "answer": answer,
                "turnId": str(result.get("turnId") or ""),
                "turnos": int(result.get("turnos") or 0),
                "usuarios": int(result.get("usuarios") or 0),
                "firmas": [str(item) for item in (result.get("firmas") or [])],
            }
        if attempt < 2:
            await asyncio.sleep(0.55)
    return {"ok": False, "error": result.get("error") or "read vacío"}


async def _wait_composer(binding: dict, attempts: int = 20) -> dict:
    last = {}
    for _ in range(attempts):
        last = await _relay_op(binding, "estado", timeout=10.0)
        if last.get("ok") and last.get("composer"):
            if last.get("provider") and last["provider"] != binding["provider"]:
                raise RuntimeError("El relay resolvió un proveedor distinto al binding.")
            return last
        await asyncio.sleep(0.65)
    raise RuntimeError(
        f"{binding['provider']} no expuso composer en {binding['paneId']}: "
        f"{last.get('error') or 'login, carga o endpoint pendiente'}"
    )


def _is_new_snapshot(snapshot: dict, baseline: dict) -> bool:
    if snapshot.get("turnos", 0) > baseline.get("turnos", 0):
        return True
    if snapshot.get("turnId") and snapshot.get("turnId") != baseline.get("turnId"):
        return True
    old_signatures = set(baseline.get("firmas") or [])
    if any(signature not in old_signatures for signature in snapshot.get("firmas") or []):
        return True
    return bool(
        (snapshot.get("thinking") or snapshot.get("answer"))
        and (snapshot.get("thinking"), snapshot.get("answer"))
        != (baseline.get("thinking"), baseline.get("answer"))
    )


async def _deliver_and_read(binding: dict, prompt: str, new_thread: bool,
                            timing: dict | None = None):
    timing = timing if timing is not None else {}
    await _wait_composer(binding)
    state = await _relay_op(binding, "estado")
    busy_deadline = asyncio.get_running_loop().time() + 90.0
    while state.get("generando") and asyncio.get_running_loop().time() < busy_deadline:
        await asyncio.sleep(1.0)
        state = await _relay_op(binding, "estado")
    if state.get("generando"):
        raise RuntimeError(f"{binding['provider']} sigue generando en el iframe enlazado.")

    baseline = await _read_snapshot(binding)
    if not baseline.get("ok"):
        baseline = {"turnos": 0, "usuarios": 0, "firmas": [], "thinking": "", "answer": ""}
    if new_thread and (
        baseline.get("turnos") or baseline.get("usuarios")
        or baseline.get("thinking") or baseline.get("answer")
    ):
        changed = await _relay_op(binding, "new_conversation", timeout=20.0)
        if not changed.get("ok"):
            raise RuntimeError(
                f"{binding['provider']} no pudo abrir una conversación descartable: "
                f"{changed.get('error') or 'new_conversation rechazado'}"
            )
        await asyncio.sleep(0.8)
        await _wait_composer(binding, attempts=30)
        baseline = await _read_snapshot(binding)
        if not baseline.get("ok"):
            baseline = {"turnos": 0, "usuarios": 0, "firmas": [], "thinking": "", "answer": ""}

    inserted = {}
    for attempt in range(4):
        inserted = await _relay_op(binding, "text", prompt, timeout=25.0)
        if inserted.get("ok"):
            break
        if attempt < 3:
            await asyncio.sleep(0.8 + attempt * 0.3)
            await _wait_composer(binding, attempts=8)
    if not inserted.get("ok"):
        raise RuntimeError(
            f"No se pudo escribir en {binding['provider']}: "
            f"{inserted.get('error') or 'sin detalle'}"
        )

    submitted = {}
    for attempt in range(4):
        submitted = await _relay_op(binding, "submit", timeout=20.0)
        if submitted.get("ok"):
            break
        if attempt < 3:
            await asyncio.sleep(0.65 + attempt * 0.25)
    if not submitted.get("ok"):
        raise RuntimeError(
            f"No se pudo enviar a {binding['provider']}: "
            f"{submitted.get('error') or 'sin detalle'}"
        )

    timing["submit"] = time.time()
    loop = asyncio.get_running_loop()
    hard_deadline = loop.time() + _ANSWER_TIMEOUT_S
    start_deadline = loop.time() + _START_TIMEOUT_S
    saw_generation = bool(submitted.get("generating"))
    quiet = 0
    thinking_emitted = answer_emitted = ""
    last_snapshot = baseline
    while loop.time() < hard_deadline:
        await asyncio.sleep(_POLL_S)
        snapshot = await _read_snapshot(binding)
        if not snapshot.get("ok"):
            quiet = 0
            continue
        last_snapshot = snapshot
        is_new = _is_new_snapshot(snapshot, baseline)
        thinking, answer = snapshot.get("thinking") or "", snapshot.get("answer") or ""
        advanced = False
        if is_new and thinking != thinking_emitted:
            thinking_emitted, advanced = thinking, True
        if is_new and answer != answer_emitted:
            answer_emitted, advanced = answer, True
        if advanced:
            if "gen_start" not in timing:
                timing["gen_start"] = time.time()
            quiet = 0
            yield thinking_emitted, answer_emitted
        state = await _relay_op(binding, "estado", timeout=10.0)
        if not state.get("ok"):
            quiet = 0
            continue
        generating = bool(state.get("generando") or snapshot.get("generando"))
        saw_generation = saw_generation or generating or is_new
        if generating:
            quiet = 0
            continue
        if is_new and (answer_emitted or answer):
            quiet += 1
            if quiet >= 2:
                timing["gen_end"] = time.time()
                final_thinking = thinking
                final_answer = answer
                if (final_thinking, final_answer) != (thinking_emitted, answer_emitted):
                    yield final_thinking, final_answer
                return
        if not saw_generation and loop.time() > start_deadline:
            raise RuntimeError(
                f"{binding['provider']} no confirmó el envío: no apareció un turno nuevo."
            )
    raise RuntimeError(
        f"{binding['provider']} no confirmó el final de la respuesta antes del límite "
        f"(último turno {last_snapshot.get('turnId') or 'sin id'})."
    )


def _estimar_ctx(messages: list) -> int:
    chars = sum(
        len(_flatten(message.get("content"))) + len(str(message.get("role") or "")) + 4
        for message in messages or []
    )
    return max(1, chars // 4)


def _usage(ctx_tokens: int, delta_tokens: int, completion_tokens: int,
           requested_at: float, timing: dict) -> dict:
    cached = max(0, ctx_tokens - delta_tokens)
    submitted_at = timing.get("submit", requested_at)
    generated_at = timing.get("gen_start", submitted_at)
    ended_at = timing.get("gen_end", time.time())
    generation_ms = max(1.0, (ended_at - generated_at) * 1000)
    return {
        "prompt_tokens": ctx_tokens, "completion_tokens": completion_tokens,
        "total_tokens": ctx_tokens + completion_tokens,
        "prompt_tokens_details": {"cached_tokens": cached},
        "timings": {
            "prompt_n": delta_tokens,
            "prompt_ms": round((generated_at - submitted_at) * 1000, 1),
            "predicted_n": completion_tokens,
            "predicted_ms": round(generation_ms, 1),
            "predicted_per_second": round(completion_tokens / (generation_ms / 1000), 2),
        },
    }


def _chunk(completion_id: str, model: str, delta: dict, finish=None) -> str:
    payload = {
        "id": completion_id, "object": "chat.completion.chunk",
        "created": int(time.time()), "model": model,
        "choices": [{"index": 0, "delta": delta, "finish_reason": finish}],
    }
    return f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"


async def _run_turn(binding: dict, pi_session: str, plan: dict,
                    tools: list | None, messages: list, timing: dict):
    """Modo con estado: entrega el plan al thread web, recupera del límite de
    conversación UNA vez, y persiste el estado del thread al terminar OK.
    Async-generator: yields (thinking, answer) igual que `_deliver_and_read`."""
    if plan["kind"] == "primer" and plan.get("capsule"):
        await _relay_op(binding, "register_internal", plan["capsule"])

    final_answer, new_thread = "", plan["new_thread"]
    async for thinking, answer in _deliver_and_read(binding, plan["prompt"], new_thread, timing):
        final_answer = answer
        yield thinking, answer

    restriccion = clasifica_restriccion(final_answer)
    if restriccion in ("rate_limit", "security_challenge"):
        # No reintentar: abrir thread nuevo no ayuda contra cuota/captcha y
        # entra en bucle. Pi surface el error y para.
        raise RuntimeError(
            f"{binding['provider']}: {restriccion.replace('_', ' ')} "
            f"— resolvé en el navegador y reintentá."
        )
    if restriccion == "conversation_limit":
        log.info("cloud_shim: %s señaló límite de conversación; re-primeando",
                 binding["provider"])
        _update_binding(pi_session, pendingLimit=True)
        reprimer, capsule = _build_primer(
            messages, tools, str(plan.get("toolFormat") or "default"),
        )
        if capsule:
            await _relay_op(binding, "register_internal", capsule)
        timing.clear()
        new_thread = True
        async for thinking, answer in _deliver_and_read(binding, reprimer, True, timing):
            final_answer = answer
            yield thinking, answer
        plan = {**plan, "compactionSeen": _last_compaction_marker(messages)}

    url = binding.get("conversationUrl")
    if not url or new_thread:
        snap = await _relay_op(binding, "conversation", timeout=8.0)
        url = snap.get("url") or url
    updates = {
        "primed": True,
        "deliveredCount": len(messages),
        "deliveredSig": _firma(_flatten(messages[-1].get("content"))) if messages else "",
        "compactionSeen": plan.get("compactionSeen", ""),
        "pendingLimit": False,
    }
    if url:
        updates["conversationUrl"] = url
    if new_thread:
        updates["nameSynced"] = False
    _update_binding(pi_session, **updates)


_SUMMARY_BUDGET = 9000


def _local_summary_completion(messages: list, model: str, stream: bool):
    """Resumen de compactación de Pi = cápsula lean determinística (sin LLM)."""
    body, _tail = _split_tail_user(messages)
    summary = construir_capsula(body or messages, budget=_SUMMARY_BUDGET,
                                hard=_SUMMARY_BUDGET + 3000,
                                tool_ledger=construir_ledger(body or messages))
    if not summary:
        summary = "(sin contenido para resumir)"
    completion_id = f"chatcmpl-{int(time.time() * 1000):x}"
    ct = max(1, len(summary) // 4)
    if stream:
        async def gen():
            yield _chunk(completion_id, model, {"role": "assistant", "content": summary})
            yield _chunk(completion_id, model, {}, finish="stop")
            yield "data: " + json.dumps({
                "id": completion_id, "object": "chat.completion.chunk",
                "created": int(time.time()), "model": model, "choices": [],
                "usage": {"prompt_tokens": ct, "completion_tokens": ct, "total_tokens": ct * 2},
            }, ensure_ascii=False) + "\n\n"
            yield "data: [DONE]\n\n"
        return Stream(gen(), media_type="text/event-stream",
                      headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})
    from litestar.response import Response
    return Response({
        "id": completion_id, "object": "chat.completion", "created": int(time.time()),
        "model": model,
        "choices": [{"index": 0, "message": {"role": "assistant", "content": summary},
                     "finish_reason": "stop"}],
        "usage": {"prompt_tokens": ct, "completion_tokens": ct, "total_tokens": ct * 2},
    }, media_type="application/json")


@post("/v1/chat/completions")
async def chat_completions(request: Request) -> object:
    try:
        body = await request.json()
    except Exception:  # noqa: BLE001
        return _err(400, "Body JSON inválido", "invalid_request_error")
    model = str(body.get("model") or "").strip().split("/")[-1].lower()
    if model not in PROVIDERS:
        return _err(
            404, f"Modelo desconocido: {model}. Disponibles: {', '.join(PROVIDERS)}",
            "invalid_request_error",
        )
    messages = body.get("messages") or []
    side_task = _es_side_task(messages)

    # Side-task (compactación / resumen de Pi): con estado, el resumen se arma
    # LOCALMENTE (cápsula lean determinística) en vez de mandar el transcript
    # entero al LLM web -> ban. Además estas requests llevan un session_id
    # random, así que ni siquiera resuelven un binding. Devolver la cápsula
    # como la "respuesta" del summarizer.
    if side_task and _stateful():
        return _local_summary_completion(messages, model, bool(body.get("stream")))

    pi_session = request.headers.get("session_id") or request.headers.get("x-session-affinity") or ""
    if not pi_session:
        return _err(
            409, "Pi no envió session affinity; no se puede elegir un iframe de forma segura.",
            "cloud_binding_required",
        )
    try:
        binding = _binding_for(pi_session, model)
    except RuntimeError as exc:
        return _err(409, str(exc), "cloud_binding_required")

    requested_tools = None if side_task else (
        body.get("tools") if isinstance(body.get("tools"), list) else None
    )
    from tool_protocol import get_tool_format
    tool_format = await get_tool_format(binding.get("usuarioId"), "cloud")
    stateful = _stateful() and not side_task
    if stateful:
        plan = _plan_turn(messages, binding, requested_tools, tool_format)
        prompt = plan["prompt"]
    else:
        plan = None
        mode = "primer" if _pi_sin_asistente(messages) else "replay"
        prompt = _render_prompt(
            messages, mode, requested_tools, side_task=side_task,
            tool_format=tool_format,
        )
    if not prompt:
        return _err(400, "messages vacío", "invalid_request_error")
    _debug_last.clear()
    _debug_last.update({
        "pi_session": pi_session, "provider": model, "paneId": binding["paneId"],
        "surface": binding["surface"], "tools": len(requested_tools or []),
        "msgs": len(messages), "side_task": side_task, "ts": int(time.time()),
        "stateful": stateful, "kind": plan["kind"] if plan else mode,
        "tool_format": tool_format,
    })

    def _turn(t):
        return (_run_turn(binding, pi_session, plan, requested_tools, messages, t)
                if stateful else _deliver_and_read(binding, prompt, True, t))

    stream = bool(body.get("stream"))
    completion_id = f"chatcmpl-{int(time.time() * 1000):x}"
    context_tokens = _estimar_ctx(messages)
    delta_tokens = max(1, len(prompt) // 4)
    requested_at = time.time()
    lock = _pane_lock(binding)

    if stream:
        async def generate():
            async with lock, _rpc_gate:
                yield _chunk(completion_id, model, {"role": "assistant", "content": ""})
                timing: dict = {}
                reasoning_sent = content_sent = ""
                reasoning = answer = ""
                try:
                    async for thinking, text in _turn(timing):
                        reasoning, answer = thinking, text
                        thinking = _stable_stream_prefix(thinking)
                        text = _stable_stream_prefix(text)
                        if thinking.startswith(reasoning_sent) and len(thinking) > len(reasoning_sent):
                            yield _chunk(
                                completion_id, model,
                                {"reasoning_content": thinking[len(reasoning_sent):]},
                            )
                            reasoning_sent = thinking
                        # XML suelto puede parecer texto estable antes de que
                        # cierre el elemento. Se retiene hasta distinguirlo.
                        if (tool_format != "xml" and text.startswith(content_sent)
                                and len(text) > len(content_sent)):
                            yield _chunk(completion_id, model, {"content": text[len(content_sent):]})
                            content_sent = text
                    calls = _extraer_tool_calls(
                        answer, requested_tools, tool_format,
                    ) if requested_tools else []
                    visible_answer = _sin_tool_block(answer) if calls else answer
                    # Flush the last visible block only after the provider
                    # finishes. La llamada no se duplica como texto + tool.
                    # Silently ignoring a revised prefix used to save partial
                    # replies (e.g. "Sí �") as successful, complete answers.
                    content_compatible = (
                        visible_answer.startswith(content_sent)
                        or visible_answer.rstrip() == content_sent.rstrip()
                    )
                    if not reasoning.startswith(reasoning_sent) or not content_compatible:
                        raise RuntimeError("El proveedor revisó un bloque ya transmitido; vuelve a intentar la respuesta.")
                    if len(reasoning) > len(reasoning_sent):
                        yield _chunk(completion_id, model, {"reasoning_content": reasoning[len(reasoning_sent):]})
                    if len(visible_answer) > len(content_sent):
                        yield _chunk(
                            completion_id, model,
                            {"content": visible_answer[len(content_sent):]},
                        )
                except RuntimeError as exc:
                    yield _chunk(
                        completion_id, model,
                        {"content": f"\n\n[aurora-cloud-rpc] {exc}"}, finish="stop",
                    )
                    yield "data: [DONE]\n\n"
                    return
                if calls:
                    yield _chunk(completion_id, model, {"tool_calls": _tc_openai(calls)})
                    yield _chunk(completion_id, model, {}, finish="tool_calls")
                else:
                    yield _chunk(completion_id, model, {}, finish="stop")
                completion_tokens = max(1, (len(answer) + len(reasoning)) // 4)
                yield "data: " + json.dumps({
                    "id": completion_id, "object": "chat.completion.chunk",
                    "created": int(time.time()), "model": model, "choices": [],
                    "usage": _usage(
                        context_tokens, delta_tokens, completion_tokens, requested_at, timing
                    ),
                }, ensure_ascii=False) + "\n\n"
                yield "data: [DONE]\n\n"
        return Stream(
            generate(), media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    timing, final_thinking, final_answer = {}, "", ""
    async with lock, _rpc_gate:
        try:
            async for thinking, answer in _turn(timing):
                final_thinking, final_answer = thinking, answer
        except RuntimeError as exc:
            return _err(502, str(exc), "upstream_error")
    reasoning, answer = final_thinking.strip(), final_answer.strip()
    calls = _extraer_tool_calls(
        answer, requested_tools, tool_format,
    ) if requested_tools else []
    if calls:
        message = {
            "role": "assistant", "content": _sin_tool_block(answer) or None,
            "tool_calls": _tc_openai(calls),
        }
        finish = "tool_calls"
    else:
        message, finish = {"role": "assistant", "content": answer}, "stop"
    if reasoning:
        message["reasoning_content"] = reasoning
    completion_tokens = max(1, (len(answer) + len(reasoning)) // 4)
    from litestar.response import Response
    return Response({
        "id": completion_id, "object": "chat.completion", "created": int(time.time()),
        "model": model,
        "choices": [{"index": 0, "message": message, "finish_reason": finish}],
        "usage": _usage(context_tokens, delta_tokens, completion_tokens, requested_at, timing),
    }, media_type="application/json")


@get("/v1/models")
async def list_models(request: Request) -> dict:
    del request
    now = int(time.time())
    return {
        "object": "list",
        "data": [
            {"id": model, "object": "model", "created": now, "owned_by": "aurora-cloud-rpc"}
            for model in PROVIDERS
        ],
    }


def _debug_binding(request: Request, model: str) -> dict:
    session_id = str(request.query_params.get("session_id") or "")
    pane_id = str(request.query_params.get("pane_id") or request.query_params.get("paneId") or "")
    if session_id:
        return _binding_for(session_id, model)
    if pane_id:
        return _normalize_binding({"provider": model, "paneId": pane_id})
    raise RuntimeError("indica session_id o pane_id; el RPC no elige superficies por host")


@get("/v1/aurora/probe/{model:str}")
async def probe_hilo(request: Request, model: str) -> dict:
    model = model.strip().lower()
    if model not in PROVIDERS:
        return {"ok": False, "error": f"modelo desconocido: {model}"}
    try:
        binding = _debug_binding(request, model)
        state, read = await asyncio.gather(
            _relay_op(binding, "estado"), _read_snapshot(binding)
        )
        return {
            "ok": state.get("ok") is True and read.get("ok") is True,
            "binding": binding, "state": state, "read": read,
        }
    except Exception as exc:  # noqa: BLE001
        return {"ok": False, "error": str(exc)}


@get("/v1/aurora/op/{model:str}/{op:str}")
async def raw_op(request: Request, model: str, op: str) -> dict:
    model = model.strip().lower()
    if model not in PROVIDERS:
        return {"ok": False, "error": f"modelo desconocido: {model}"}
    try:
        binding = _debug_binding(request, model)
        return await _relay_op(
            binding, op.strip(), payload=request.query_params.get("payload"), timeout=25.0
        )
    except Exception as exc:  # noqa: BLE001
        return {"ok": False, "error": str(exc)}


@post("/v1/aurora/capturar/{model:str}")
async def capturar_hilo(request: Request, model: str) -> dict:
    model = model.strip().lower()
    if model not in PROVIDERS:
        return {"ok": False, "error": f"modelo desconocido: {model}"}
    try:
        body = await request.json()
    except Exception:  # noqa: BLE001
        body = {}
    body = body if isinstance(body, dict) else {}
    try:
        messages, url = body.get("turns"), str(body.get("url") or "")
        if not isinstance(messages, list) or not messages:
            binding = _normalize_binding({
                "provider": model, "paneId": body.get("paneId") or body.get("pane_id"),
            })
            conversation = await _relay_op(binding, "conversation", timeout=20.0)
            if not conversation.get("ok"):
                return conversation
            messages = conversation.get("messages") or []
            url = str(conversation.get("url") or "")
        if not url:
            return {"ok": False, "error": "sin URL de conversación"}
        from pi.desde_cloud import capturar
        result = capturar(model, url, messages, titulo=str(body.get("titulo") or ""))
        if result.get("ok"):
            result["url"] = url
        return result
    except Exception as exc:  # noqa: BLE001
        log.exception("capturar_hilo falló")
        return {"ok": False, "error": f"{type(exc).__name__}: {exc}"}


@post("/v1/aurora/vincular/{model:str}")
async def vincular_hilo(request: Request, model: str) -> dict:
    return await capturar_hilo(request, model)


_LOCAL_PROVIDER_ALIASES = {
    "llama-cpp": "llamacpp", "llamacpp": "llamacpp", "llama": "llamacpp",
    "lmstudio": "lmstudio", "ollama-openai": "ollama-openai", "ollama": "ollama",
}


def _local_model_target(model: str) -> str:
    """Resuelve un modelo virtual al provider local real, sin recursión."""
    try:
        config = json.loads(_pi_models_path().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        config = {}
    for provider_id, provider in (config.get("providers") or {}).items():
        alias = _LOCAL_PROVIDER_ALIASES.get(str(provider_id).lower())
        if not alias or not isinstance(provider, dict):
            continue
        if any(str(item.get("id") or "") == model for item in provider.get("models") or []):
            return f"{alias}/{model}"
    raise RuntimeError(f"No existe un provider local real para el modelo {model}.")


async def _local_text_turn(model: str, prompt: str, body: dict):
    payload = {
        "messages": [{"role": "user", "content": prompt}],
        "stream": True,
        "max_tokens": body.get("max_tokens") or body.get("max_completion_tokens") or 4096,
    }
    for key in ("temperature", "top_p", "stop", "seed"):
        if body.get(key) is not None:
            payload[key] = body[key]
    async for chunk in stream_chat(_local_model_target(model), payload, timeout_s=300):
        choice = (chunk.get("choices") or [{}])[0]
        delta = choice.get("delta") or {}
        yield str(delta.get("reasoning_content") or ""), str(delta.get("content") or "")


@post("/v1/aurora-local/{tool_format:str}/chat/completions")
async def local_tool_completions(request: Request, tool_format: str) -> object:
    """Fake RPC local: texto JSON/XML de llama.cpp -> tool_calls para Pi."""
    if tool_format not in ("json", "xml"):
        return _err(404, "Formato local desconocido", "invalid_request_error")
    try:
        body = await request.json()
    except Exception:  # noqa: BLE001
        return _err(400, "Body JSON inválido", "invalid_request_error")
    model = str(body.get("model") or "").strip()
    messages = body.get("messages") or []
    if _es_side_task(messages):
        return _local_summary_completion(messages, model, bool(body.get("stream")))
    tools = body.get("tools") if isinstance(body.get("tools"), list) else None
    prompt = _render_prompt(messages, "replay", tools, tool_format=tool_format)
    if not prompt:
        return _err(400, "messages vacío", "invalid_request_error")
    completion_id = f"chatcmpl-local-{int(time.time() * 1000):x}"
    context_tokens = _estimar_ctx(messages)
    requested_at = time.time()

    async def collect():
        thinking_parts, content_parts = [], []
        async for thinking, content in _local_text_turn(model, prompt, body):
            if thinking:
                thinking_parts.append(thinking)
            if content:
                content_parts.append(content)
        return "".join(thinking_parts), "".join(content_parts)

    if body.get("stream"):
        async def generate():
            timing = {"started": requested_at}
            thinking_parts, content_parts = [], []
            yield _chunk(completion_id, model, {"role": "assistant", "content": ""})
            try:
                async for thinking, content in _local_text_turn(model, prompt, body):
                    if thinking:
                        thinking_parts.append(thinking)
                        yield _chunk(completion_id, model, {"reasoning_content": thinking})
                    if content:
                        content_parts.append(content)
                        # Se retiene hasta saber si era texto o una tool. Así Pi
                        # no guarda el bloque textual además del tool_call.
                answer = "".join(content_parts)
                calls = _extraer_tool_calls(answer, tools, tool_format) if tools else []
                visible = _sin_tool_block(answer) if calls else answer
                if visible:
                    yield _chunk(completion_id, model, {"content": visible})
                if calls:
                    yield _chunk(completion_id, model, {"tool_calls": _tc_openai(calls)})
                    yield _chunk(completion_id, model, {}, finish="tool_calls")
                else:
                    yield _chunk(completion_id, model, {}, finish="stop")
                completion_tokens = max(1, (len(answer) + sum(map(len, thinking_parts))) // 4)
                yield "data: " + json.dumps({
                    "id": completion_id, "object": "chat.completion.chunk",
                    "created": int(time.time()), "model": model, "choices": [],
                    "usage": _usage(context_tokens, len(prompt) // 4, completion_tokens,
                                    requested_at, timing),
                }, ensure_ascii=False) + "\n\n"
            except Exception as exc:  # noqa: BLE001
                yield _chunk(completion_id, model,
                             {"content": f"\n\n[aurora-local-rpc] {exc}"}, finish="stop")
            yield "data: [DONE]\n\n"
        return Stream(generate(), media_type="text/event-stream",
                      headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})

    try:
        reasoning, answer = await collect()
    except Exception as exc:  # noqa: BLE001
        return _err(502, str(exc), "upstream_error")
    calls = _extraer_tool_calls(answer, tools, tool_format) if tools else []
    message = {
        "role": "assistant",
        "content": (_sin_tool_block(answer) or None) if calls else answer,
    }
    if calls:
        message["tool_calls"] = _tc_openai(calls)
    if reasoning:
        message["reasoning_content"] = reasoning
    from litestar.response import Response
    return Response({
        "id": completion_id, "object": "chat.completion", "created": int(time.time()),
        "model": model,
        "choices": [{"index": 0, "message": message,
                     "finish_reason": "tool_calls" if calls else "stop"}],
        "usage": _usage(context_tokens, len(prompt) // 4,
                        max(1, (len(answer) + len(reasoning)) // 4), requested_at, {}),
    }, media_type="application/json")


@get("/v1/aurora/debug")
async def debug_last(request: Request) -> dict:
    del request
    return _debug_last or {"vacio": True}


@get("/v1/aurora/sesiones")
async def listar_sesiones(request: Request) -> dict:
    del request
    return {"ok": True, "mode": "iframe-only", "sesiones": dict(_load_bindings())}


@post("/v1/aurora/cerrar/{session_id:str}")
async def cerrar_sesion(request: Request, session_id: str) -> dict:
    del request
    removed = unbind_pi_session(session_id)
    return {"ok": removed, "unbound": session_id if removed else None}


CLOUD_SHIM_ROUTES = [
    chat_completions, list_models, probe_hilo, raw_op, debug_last,
    listar_sesiones, cerrar_sesion, capturar_hilo, vincular_hilo,
    local_tool_completions,
]

_PI_PROVIDER_ID = "aurora"
_CTX_WINDOW = 200000
_MAX_TOKENS = 8192


def _pi_models_path() -> pathlib.Path:
    base = os.environ.get("PI_DATA_DIR") or os.environ.get("PI_CONFIG_DIR")
    root = pathlib.Path(base) if base else pathlib.Path.home() / ".pi" / "agent"
    return root / "models.json"


def sync_pi_models() -> None:
    """Expose every relay-backed iframe provider as one Pi model."""
    port = os.environ.get("AURORA_PORT", "7779")
    entry = {
        "baseUrl": f"http://127.0.0.1:{port}/v1",
        "api": "openai-completions", "apiKey": SERVICE_TOKEN,
        "compat": {
            "supportsDeveloperRole": False, "supportsReasoningEffort": False,
            "sendSessionAffinityHeaders": True, "sessionAffinityFormat": "openai",
        },
        "models": [{
            "id": model, "name": metadata["name"],
            "contextWindow": _CTX_WINDOW, "maxTokens": _MAX_TOKENS, "input": ["text"],
        } for model, metadata in PROVIDERS.items()],
    }
    path = _pi_models_path()
    try:
        data = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    except (OSError, ValueError):
        data = {}
    if not isinstance(data, dict):
        data = {}
    providers = data.setdefault("providers", {})
    providers.pop("auroracloud", None)
    previous_virtual = {
        key: providers.pop(key, None)
        for key in ("aurora-local-json", "aurora-local-xml")
    }
    local_models: dict[str, dict] = {}
    for provider_id, provider_config in list(providers.items()):
        if (str(provider_id).lower() not in _LOCAL_PROVIDER_ALIASES
                or not isinstance(provider_config, dict)):
            continue
        for item in provider_config.get("models") or []:
            if isinstance(item, dict) and item.get("id"):
                local_models.setdefault(str(item["id"]), dict(item))
    virtual_entries = {}
    for tool_format in ("json", "xml"):
        virtual_entries[f"aurora-local-{tool_format}"] = {
            "baseUrl": f"http://127.0.0.1:{port}/v1/aurora-local/{tool_format}",
            "apiKey": SERVICE_TOKEN,
            "api": "openai-completions",
            "compat": {
                "supportsDeveloperRole": False,
                "supportsReasoningEffort": False,
            },
            "models": [
                {
                    **item,
                    # El fake RPC textual conserva texto y tools. No anuncia
                    # visión hasta que el replay multimodal pueda conservarla.
                    "input": ["text"],
                    "name": f"{item.get('name') or model_id} · Aurora {tool_format.upper()}",
                }
                for model_id, item in local_models.items()
            ],
        }
    unchanged = providers.get(_PI_PROVIDER_ID) == entry and all(
        previous_virtual.get(key) == value for key, value in virtual_entries.items()
    )
    providers.update(virtual_entries)
    if unchanged:
        return
    providers[_PI_PROVIDER_ID] = entry
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
        log.info(
            "models.json de Pi actualizado: provider %s (%d modelos iframe)",
            _PI_PROVIDER_ID, len(PROVIDERS),
        )
    except OSError as exc:
        log.warning("no se pudo escribir %s: %s", path, exc)
