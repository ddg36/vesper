"""Cápsula de contexto lean para el RPC falso de Pi (modo 3).

Pi manda su transcript completo en cada llamada HTTP. Pegarlo entero en el
composer de un LLM web (deepseek, chatgpt…) al re-primear un thread es un
patrón de abuso -> riesgo de ban. Esta cápsula reconstruye lo mínimo útil:

  - objetivo (emergente del turno de usuario más viejo que entró)
  - diálogo real reciente (user/assistant), llenado greedy del final al inicio
    contra un presupuesto de tokens (~6k, techo duro 8k)
  - un ledger compacto de la última tanda de tools: una línea por tool con su
    resultado (ok / error:<causa breve> / not run), SIN el payload del resultado

Módulo puro: sin I/O, sin LLM, sin importar cloud_shim (para evitar el ciclo).
Estimación de tokens = chars/4, igual que `cloud_shim._estimar_ctx` y el
`estimateTokens` de Pi (conservador, sobreestima).
"""
import re

_ERROR_RE = re.compile(
    r"error|failed|exception|denied|not found|denegad|fall[oó]|timeout|rechaz",
    re.IGNORECASE,
)
_CAPSULE_PREFIX = "[AURORA CONTEXT CAPSULE]"
_LEDGER_HEADER = "[TOOLS emitidas antes del corte · resultados omitidos]"

_LABELS = {"user": "[usuario]", "assistant": "[asistente]"}

_FLOOR_PER_ROLE = 5
_LEDGER_CAUSE_MAX = 140
_OBJECTIVE_MAX = 200


def estimar_tokens(texto) -> int:
    return max(1, len(str(texto or "")) // 4)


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


def _turnos_reales(messages) -> list:
    """(role, text) para user/assistant con texto real, en orden cronológico.

    Los `tool` y los `assistant` que sólo traen `tool_calls` NO entran acá: el
    ledger se encarga de las tools.
    """
    turnos = []
    for msg in messages or []:
        if not isinstance(msg, dict):
            continue
        role = str(msg.get("role") or "")
        if role not in ("user", "assistant"):
            continue
        text = _flatten(msg.get("content")).strip()
        if not text:
            continue
        turnos.append((role, text))
    return turnos


def construir_ledger(messages) -> str:
    """Ledger de la última tanda de tools (el assistant final con tool_calls y
    los tool-results que le siguen). Vacío si el final no emitió tools."""
    msgs = [m for m in (messages or []) if isinstance(m, dict)]
    # El "corte" es el ÚLTIMO assistant. Si trae tool_calls, la tanda quedó
    # colgada al final -> ledger. Si es texto plano, la conversación siguió y
    # no hay tanda pendiente.
    corte = next((i for i in range(len(msgs) - 1, -1, -1)
                  if msgs[i].get("role") == "assistant"), -1)
    if corte < 0 or not msgs[corte].get("tool_calls"):
        return ""

    llamadas = []
    for call in msgs[corte].get("tool_calls") or []:
        fn = call.get("function") or {}
        llamadas.append((str(call.get("id") or ""), str(fn.get("name") or "?")))

    resultados = {}
    for msg in msgs[corte + 1:]:
        if msg.get("role") == "tool":
            resultados[str(msg.get("tool_call_id") or "")] = _flatten(msg.get("content")).strip()

    lineas = []
    for call_id, nombre in llamadas:
        if call_id not in resultados:
            lineas.append(f"{nombre} → not run")
            continue
        texto = resultados[call_id]
        primera = texto.splitlines()[0].strip() if texto else ""
        if primera and _ERROR_RE.search(primera):
            causa = primera[:_LEDGER_CAUSE_MAX].rstrip()
            lineas.append(f"{nombre} → error: {causa}")
        else:
            lineas.append(f"{nombre} → ok")
    if not lineas:
        return ""
    return _LEDGER_HEADER + "\n" + "\n".join(lineas)


def _fmt(turno) -> str:
    role, text = turno
    return f"{_LABELS[role]}\n{text}"


def construir_capsula(messages, budget: int = 6000, hard: int = 8000,
                      tool_ledger: str = "") -> str:
    turnos = _turnos_reales(messages)
    if not turnos:
        return ""

    ledger = tool_ledger or ""
    reservado = estimar_tokens(ledger) + estimar_tokens(_CAPSULE_PREFIX) + 40

    # Índices elegidos, más nuevo -> más viejo.
    elegidos = []
    usuarios = asistentes = 0
    total = reservado
    for i in range(len(turnos) - 1, -1, -1):
        role = turnos[i][0]
        piso = (role == "user" and usuarios < _FLOOR_PER_ROLE) \
            or (role == "assistant" and asistentes < _FLOOR_PER_ROLE)
        costo = estimar_tokens(_fmt(turnos[i])) + 2
        if not piso and total + costo > budget:
            break
        if total + costo > hard and elegidos:
            break
        elegidos.append(i)
        total += costo
        if role == "user":
            usuarios += 1
        else:
            asistentes += 1

    elegidos.sort()
    # Techo duro: si ni con el piso cabemos, sacar los más viejos.
    while len(elegidos) > 1 and reservado + sum(
        estimar_tokens(_fmt(turnos[i])) + 2 for i in elegidos
    ) > hard:
        elegidos.pop(0)

    primer_usuario = next((turnos[i][1] for i in elegidos if turnos[i][0] == "user"), "")
    objetivo = " ".join(primer_usuario.split())[:_OBJECTIVE_MAX].strip()

    partes = [_CAPSULE_PREFIX]
    if objetivo:
        partes.append(f"Objetivo (traspaso, continuá desde acá): {objetivo}")
    partes.append("\n\n".join(_fmt(turnos[i]) for i in elegidos))
    if ledger:
        partes.append(ledger)
    return "\n\n".join(p for p in partes if p)
