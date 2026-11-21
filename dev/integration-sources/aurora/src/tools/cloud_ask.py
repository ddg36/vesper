
import asyncio
import logging

from ext.router import ext_cmd

from .contract import ToolContract, schema
from .registry import register

log = logging.getLogger("aurora.cloud_ask")

TIMEOUT_S = 100

# urlFragment por ai-id que usa AuroraCdpDeliver.deliver()
_AI_URL_FRAGMENTS: dict[str, str] = {
    "claude":    "claude.ai",
    "gemini":    "gemini.google.com",
    "chatgpt":   "chatgpt.com",
    "openai":    "chatgpt.com",
    "deepseek":  "chat.deepseek.com",
    "grok":      "grok.com",
    "kimi":      "kimi.com",
    "qwen":      "chat.qwen.ai",
    "perplexity":"perplexity.ai",
}


def _ext_kwargs(uid: int, caller: dict) -> dict:
    return {
        "usuario_id": uid,
        "browser_instance_id": caller.get("browser_instance_id"),
        "session_id": caller.get("extension_session_id"),
    }


async def _cdp_cloud_ask(
    ai_hint: str | None,
    prompt: str,
    uid: int,
    caller: dict,
    timeout_s: float = TIMEOUT_S,
) -> dict:
    """
    Entrega prompt al iframe del proveedor via AuroraCdpDeliver (CDP sin foco).
    Devuelve {"ok": True, "respuesta": str} o {"ok": False, "error": str, "cdp_failed": True}.
    """
    fragment = _AI_URL_FRAGMENTS.get((ai_hint or "").lower())
    if not fragment:
        # Intentar auto-detectar leyendo el estado de cada proveedor conocido
        kw = _ext_kwargs(uid, caller)
        for frag in _AI_URL_FRAGMENTS.values():
            try:
                estado = await ext_cmd(
                    "cdp_deliver", {"urlFragment": frag, "op": "estado"},
                    timeout=4.0, **kw,
                )
                if estado and estado.get("provider") and estado.get("composer"):
                    fragment = frag
                    log.info("cdp_cloud_ask: auto-detected provider=%s frag=%s", estado.get("provider"), frag)
                    break
            except Exception:
                continue

    if not fragment:
        return {"ok": False, "error": "No se detectó proveedor CDP activo.", "cdp_failed": True}

    kw = _ext_kwargs(uid, caller)
    try:
        # 1. Verificar estado inicial
        estado = await ext_cmd(
            "cdp_deliver", {"urlFragment": fragment, "op": "estado"},
            timeout=6.0, **kw,
        )
        if not (estado and estado.get("composer")):
            return {"ok": False, "error": f"Proveedor {fragment} no tiene composer activo.", "cdp_failed": True}
        if estado.get("generando"):
            return {"ok": False, "error": f"Proveedor {fragment} está generando; reintenta.", "cdp_failed": True}

        # 2. Leer baseline para detectar respuesta nueva
        read0 = await ext_cmd(
            "cdp_deliver", {"urlFragment": fragment, "op": "read"},
            timeout=6.0, **kw,
        )
        baseline_texto = (read0 or {}).get("texto", "") if read0 else ""

        # 3. Insertar texto
        text_result = await ext_cmd(
            "cdp_deliver", {"urlFragment": fragment, "op": "text", "payload": prompt},
            timeout=10.0, **kw,
        )
        if not (text_result and text_result.get("ok")):
            return {
                "ok": False,
                "error": f"CDP text insert falló: {(text_result or {}).get('error', 'sin detalle')}",
                "cdp_failed": True,
            }
        log.info("cdp_cloud_ask: text inserted foco=%s", text_result.get("foco"))

        await asyncio.sleep(0.4)

        # 4. Submit
        submit_result = await ext_cmd(
            "cdp_deliver", {"urlFragment": fragment, "op": "submit"},
            timeout=10.0, **kw,
        )
        if not (submit_result and submit_result.get("ok")):
            return {
                "ok": False,
                "error": f"CDP submit falló: {(submit_result or {}).get('error', 'sin detalle')}",
                "cdp_failed": True,
            }
        log.info("cdp_cloud_ask: submitted foco=%s", submit_result.get("foco"))

        # 5. Esperar respuesta — primero que empiece a generar, luego que termine
        deadline = asyncio.get_event_loop().time() + timeout_s
        vio_generando = False
        texto_final = ""

        # Fase A: esperar generando=True o texto nuevo (hasta 30s)
        fase_a_deadline = asyncio.get_event_loop().time() + 30
        while asyncio.get_event_loop().time() < min(deadline, fase_a_deadline):
            await asyncio.sleep(1.5)
            read = await ext_cmd(
                "cdp_deliver", {"urlFragment": fragment, "op": "read"},
                timeout=6.0, **kw,
            )
            if not read:
                continue
            gen = read.get("generando", False)
            txt = read.get("texto", "")
            if gen:
                vio_generando = True
                break
            if txt and txt != baseline_texto:
                # Respuesta instantánea (generó tan rápido que ya terminó)
                texto_final = txt
                log.info("cdp_cloud_ask: instant response chars=%d", len(txt))
                break

        if texto_final:
            return {"ok": True, "respuesta": texto_final}

        if not vio_generando:
            log.warning("cdp_cloud_ask: submit may not have worked (never saw generando=True)")
            # Último intento de leer por si acaso
            read = await ext_cmd(
                "cdp_deliver", {"urlFragment": fragment, "op": "read"},
                timeout=6.0, **kw,
            )
            txt = (read or {}).get("texto", "")
            if txt and txt != baseline_texto:
                return {"ok": True, "respuesta": txt}
            return {"ok": False, "error": "Submit CDP no confirmado (sin generando=True ni texto nuevo).", "cdp_failed": True}

        # Fase B: esperar que termine de generar
        while asyncio.get_event_loop().time() < deadline:
            await asyncio.sleep(2.0)
            read = await ext_cmd(
                "cdp_deliver", {"urlFragment": fragment, "op": "read"},
                timeout=6.0, **kw,
            )
            if not read:
                continue
            gen = read.get("generando", False)
            txt = read.get("texto", "")
            if not gen and txt and txt != baseline_texto:
                log.info("cdp_cloud_ask: done chars=%d", len(txt))
                return {"ok": True, "respuesta": txt}

        return {"ok": False, "error": "Timeout esperando respuesta CDP.", "cdp_failed": True}

    except Exception as e:
        log.warning("cdp_cloud_ask error: %s", e)
        return {"ok": False, "error": str(e), "cdp_failed": True}


async def cloud_ask(args: dict, caller: dict) -> dict:
    prompt = str(args.get("prompt") or "").strip()
    if not prompt:
        return {"ok": False, "error": "Falta 'prompt': qué preguntarle al LLM de la nube."}
    uid = caller.get("usuario_id")
    if uid is None:
        return {"ok": False, "error": "Sin usuario en contexto."}

    ai_hint = str(args.get("ai") or "").strip().lower() or None

    # Intentar primero via CDP (sin foco, sin depender del sidepanel Aurora)
    cdp_result = await _cdp_cloud_ask(ai_hint, prompt, uid, caller)
    if cdp_result.get("ok"):
        log.info("cloud_ask: respondido via CDP")
        return cdp_result
    if not cdp_result.get("cdp_failed"):
        # Error real del proveedor, no un fallo de transporte
        return cdp_result

    log.info("cloud_ask: CDP no disponible (%s)", cdp_result.get("error"))
    return {
        "ok": False,
        "error": cdp_result.get("error") or "La sesión Cloud no está disponible por CDP.",
        "reason": "cdp_unavailable",
    }


CLOUD_ASK_ROUTES: list = []


def register_cloud_ask() -> None:
    register(ToolContract(
        name="ask_cloud",
        description=(
            "Sends a prompt to the cloud LLM open in the user's ☁ Cloud panel "
            "(Gemini/ChatGPT/Claude) and returns its answer. For a second "
            "opinion or comparing responses. Needs a registered Cloud session "
            "available via CDP."
        ),
        input_schema=schema(
            {
                "prompt": {"type": "string", "description": "Qué preguntarle al LLM de la nube."},
                "ai": {"type": "string", "description": "Pista opcional del modelo (gemini/chatgpt/claude/deepseek); usa el panel abierto."},
            },
            ["prompt"],
        ),
        handler=cloud_ask,
        risk="low",
        tags=["cloud", "llm"],
        timeout=TIMEOUT_S + 10,
    ))


register_cloud_ask()
