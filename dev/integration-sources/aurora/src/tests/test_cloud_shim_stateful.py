"""Modo con estado del cloud_shim (AURORA_CLOUD_STATEFUL, Fase 1)."""
import asyncio
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

import llm.cloud_shim as shim  # noqa: E402

_COMP = shim._COMPACTION_PREFIX


def _sys(t="eres un asistente"):
    return {"role": "system", "content": t}


def _u(t):
    return {"role": "user", "content": t}


def _a(t, **extra):
    return {"role": "assistant", "content": t, **extra}


def _binding(**extra):
    b = {"provider": "deepseek", "paneId": "cloud:d", "surface": "assistant-cloud"}
    b.update(extra)
    return b


# --- clasificación de turno --------------------------------------------------

def test_primer_en_primer_turno():
    plan = shim._plan_turn([_sys(), _u("hola")], _binding(), None)
    assert plan["kind"] == "primer"
    assert plan["new_thread"] is True
    assert "aurora-system" in plan["prompt"]


def test_primer_stateful_convierte_protocolo_y_conserva_contexto_pi():
    system = ("PI_AGENT_CONTEXT\nAvailable tools:\n- bash: protocolo nativo\n\n"
              "Guidelines:\n- trabaja de forma agentica")
    plan = shim._plan_turn([_sys(system), _u("hola")], _binding(), [{
        "type": "function", "function": {"name": "bash", "parameters": {}},
    }])
    assert "PI_AGENT_CONTEXT" in plan["prompt"]
    assert "- bash: protocolo nativo" not in plan["prompt"]
    assert "trabaja de forma agentica" in plan["prompt"]
    assert "CONTRATO EXCLUSIVO DEL RPC DE AURORA" in plan["prompt"]
    assert '{"tool":"nombre"' in plan["prompt"]


def test_primer_stateful_descubre_skill_y_no_duplica_xml():
    system = '''Agente Pi
<available_skills>
  <skill><name>new-skill</name><description>Nueva capacidad</description><location>/s/SKILL.md</location></skill>
</available_skills>'''
    invocation = '<skill name="new-skill" location="/s/SKILL.md">\nHaz el flujo\n</skill>\n\nobjetivo'
    plan = shim._plan_turn([_sys(system), _u(invocation)], _binding(), [{
        "type": "function", "function": {"name": "read", "parameters": {}},
    }])
    assert '"name": "new-skill"' in plan["prompt"]
    assert '"instructions": "Haz el flujo"' in plan["prompt"]
    assert '<available_skills>' not in plan["prompt"]
    assert '<skill name="new-skill"' not in plan["prompt"]


def test_delta_cuando_hay_thread_y_prefijo_intacto():
    msgs = [_sys(), _u("uno"), _a("respuesta uno"), _u("dos")]
    b = _binding(conversationUrl="https://x/c/1", primed=True,
                 deliveredCount=2, deliveredSig=shim._firma("uno"))
    plan = shim._plan_turn(msgs, b, None)
    assert plan["kind"] == "delta"
    assert plan["new_thread"] is False
    assert plan["prompt"] == "[usuario]\ndos"


def test_delta_solo_reenvia_tool_results_y_user_no_assistant():
    msgs = [
        _sys(), _u("uno"),
        _a("", tool_calls=[{"id": "1", "function": {"name": "read"}}]),
        {"role": "tool", "tool_call_id": "1", "content": "contenido del archivo"},
    ]
    b = _binding(conversationUrl="u", primed=True, deliveredCount=2,
                 deliveredSig=shim._firma("uno"))
    plan = shim._plan_turn(msgs, b, ["read"])
    assert plan["kind"] == "delta"
    assert "[resultado de tool]\ncontenido del archivo" in plan["prompt"]
    assert "read" not in plan["prompt"].split("[resultado")[0]  # no eco del assistant


def test_compaction_nueva_fuerza_primer_y_new_thread():
    msgs = [_sys(), _u("uno"), _a("r"), _u(f"{_COMP}\n\n<summary>\nx\n</summary>"), _u("seguimos")]
    b = _binding(conversationUrl="u", primed=True, deliveredCount=3,
                 deliveredSig=shim._firma("r"), compactionSeen="")
    plan = shim._plan_turn(msgs, b, None)
    assert plan["kind"] == "primer"
    assert plan["new_thread"] is True
    assert plan["compactionSeen"]  # marker no vacío


def test_prefijo_reescrito_fuerza_primer():
    msgs = [_sys(), _u("uno-editado"), _a("r"), _u("dos")]
    b = _binding(conversationUrl="u", primed=True, deliveredCount=2,
                 deliveredSig=shim._firma("uno-original"))
    plan = shim._plan_turn(msgs, b, None)
    assert plan["kind"] == "primer"


def test_transcript_gigante_fuerza_primer(monkeypatch):
    monkeypatch.setattr(shim, "_REPRIME_CTX", 50)
    msgs = [_sys(), _u("uno"), _a("r"), _u("x" * 500)]
    b = _binding(conversationUrl="u", primed=True, deliveredCount=2,
                 deliveredSig=shim._firma("uno"))
    assert shim._plan_turn(msgs, b, None)["kind"] == "primer"


# --- binding: preservación y reset por pane ---------------------------------

def test_bind_preserva_estado_mismo_pane(monkeypatch, tmp_path):
    monkeypatch.setattr(shim, "_BINDINGS_PATH", tmp_path / "b.json")
    shim._bindings_mem = {}
    try:
        ep = {"providerId": "deepseek", "paneId": "cloud:d", "surface": "assistant-cloud"}
        asyncio.run(shim.bind_pi_session("s1", ep, validate=False))
        shim._update_binding("s1", conversationUrl="u", primed=True, deliveredCount=5)
        asyncio.run(shim.bind_pi_session("s1", ep, validate=False))
        b = shim._load_bindings()["s1"]
        assert b["conversationUrl"] == "u" and b["primed"] is True and b["deliveredCount"] == 5
    finally:
        shim._bindings_mem = None


def test_bind_resetea_estado_si_cambia_pane(monkeypatch, tmp_path):
    monkeypatch.setattr(shim, "_BINDINGS_PATH", tmp_path / "b.json")
    shim._bindings_mem = {}
    try:
        asyncio.run(shim.bind_pi_session(
            "s1", {"providerId": "deepseek", "paneId": "cloud:a",
                   "surface": "assistant-cloud"}, validate=False))
        shim._update_binding("s1", conversationUrl="u", primed=True, deliveredCount=5,
                             compactionSeen="c", pendingLimit=True)
        asyncio.run(shim.bind_pi_session(
            "s1", {"providerId": "deepseek", "paneId": "cloud:b",
                   "surface": "assistant-cloud"}, validate=False))
        b = shim._load_bindings()["s1"]
        assert "conversationUrl" not in b and "primed" not in b
        # compactionSeen/pendingLimit NO son campos de thread-web -> se preservan
        assert b.get("compactionSeen") == "c"
    finally:
        shim._bindings_mem = None


# --- _run_turn con relay falso --------------------------------------------

def _harness(monkeypatch, tmp_path, answer="respuesta final", ops_log=None):
    ops_log = ops_log if ops_log is not None else []
    monkeypatch.setattr(shim, "_BINDINGS_PATH", tmp_path / "b.json")
    monkeypatch.setattr(shim, "_POLL_S", 0)
    monkeypatch.setattr(shim, "_START_TIMEOUT_S", 2.0)
    monkeypatch.setattr(shim, "_ANSWER_TIMEOUT_S", 3.0)
    shim._bindings_mem = {}
    state = {"reads": 0}
    empty = {"texto": "", "turnos": 0, "usuarios": 0, "turnId": "", "firmas": [], "generando": False}

    async def fake_relay(binding, op, payload=None, timeout=12.0):
        del timeout
        ops_log.append(op)
        if op == "read":
            state["reads"] += 1
            # 1ª lectura (baseline) = vacío; a partir de la 2ª = la respuesta.
            if state["reads"] <= 1:
                return {"ok": True, **empty}
            return {"ok": True, "texto": answer, "turnos": 1, "usuarios": 1,
                    "turnId": "n", "firmas": ["n"], "generando": False}
        if op == "estado":
            return {"ok": True, "provider": binding["provider"], "composer": True, "generando": False}
        if op == "conversation":
            return {"ok": True, "url": "https://prov/c/xyz", "title": "Refactor del validador"}
        if op == "new_conversation":
            state["reads"] = 0  # el thread nuevo arranca vacío
            return {"ok": True}
        return {"ok": True}

    monkeypatch.setattr(shim, "_relay_op", fake_relay)
    return ops_log


def test_run_turn_primer_primer_turno_deja_binding_listo(monkeypatch, tmp_path):
    ops = _harness(monkeypatch, tmp_path)
    try:
        b = _binding()
        shim._bindings_mem["s1"] = b
        msgs = [_sys(), _u("hola")]
        plan = shim._plan_turn(msgs, b, None)

        async def run():
            async for _ in shim._run_turn(b, "s1", plan, None, msgs, {}):
                pass

        asyncio.run(run())
        # 1er turno sin historial: cápsula vacía -> no register_internal, no new_conversation
        assert "register_internal" not in ops
        assert "new_conversation" not in ops
        b = shim._load_bindings()["s1"]
        assert b["primed"] is True and b["deliveredCount"] == 2
        assert b["conversationUrl"] == "https://prov/c/xyz"
        assert b["nameSynced"] is False
    finally:
        shim._bindings_mem = None


def test_run_turn_reprime_con_historial_registra_capsula(monkeypatch, tmp_path):
    ops = _harness(monkeypatch, tmp_path)
    try:
        # binding sin conversationUrl pero transcript con historial -> primer con cápsula
        b = _binding(compactionSeen="")
        shim._bindings_mem["s1"] = b
        msgs = [_sys(), _u("objetivo importante"), _a("hecho"),
                _u("segui"), _a("listo"), _u("ahora esto")]
        plan = shim._plan_turn(msgs, b, None)
        assert plan["kind"] == "primer" and plan["capsule"]

        async def run():
            async for _ in shim._run_turn(b, "s1", plan, None, msgs, {}):
                pass

        asyncio.run(run())
        assert "register_internal" in ops
        # la cápsula registrada lleva el prefijo interno
        idx = ops.index("register_internal")
        assert ops[idx + 1:].count("text") >= 1  # register_internal antes del text
    finally:
        shim._bindings_mem = None


def test_run_turn_delta_no_registra_ni_abre_thread(monkeypatch, tmp_path):
    ops = _harness(monkeypatch, tmp_path)
    try:
        b = _binding(conversationUrl="https://prov/c/xyz", primed=True,
                     deliveredCount=2, deliveredSig=shim._firma("uno"))
        shim._bindings_mem["s1"] = b
        msgs = [_sys(), _u("uno"), _a("r1"), _u("dos")]
        plan = shim._plan_turn(msgs, b, None)
        assert plan["kind"] == "delta"

        async def run():
            async for _ in shim._run_turn(b, "s1", plan, None, msgs, {}):
                pass

        asyncio.run(run())
        assert "register_internal" not in ops
        assert "new_conversation" not in ops
        assert shim._load_bindings()["s1"]["deliveredCount"] == 4
    finally:
        shim._bindings_mem = None


def test_run_turn_recupera_del_limite_una_vez(monkeypatch, tmp_path):
    ops = _harness(monkeypatch, tmp_path,
                   answer="Se alcanzó el límite máximo de esta conversación.")
    try:
        b = _binding(conversationUrl="u", primed=True, deliveredCount=2,
                     deliveredSig=shim._firma("uno"))
        shim._bindings_mem["s1"] = b
        msgs = [_sys(), _u("uno"), _a("r1"), _u("dos")]
        plan = shim._plan_turn(msgs, b, None)

        async def run():
            async for _ in shim._run_turn(b, "s1", plan, None, msgs, {}):
                pass

        asyncio.run(run())
        assert ops.count("new_conversation") == 1  # exactamente un reset
        assert "register_internal" in ops           # cápsula de recuperación
    finally:
        shim._bindings_mem = None


def test_run_turn_rate_limit_no_reintenta_y_lanza(monkeypatch, tmp_path):
    ops = _harness(monkeypatch, tmp_path, answer="Rate limit exceeded. Try again later.")
    try:
        b = _binding(conversationUrl="u", primed=True, deliveredCount=2,
                     deliveredSig=shim._firma("uno"))
        shim._bindings_mem["s1"] = b
        msgs = [_sys(), _u("uno"), _a("r1"), _u("dos")]
        plan = shim._plan_turn(msgs, b, None)

        async def run():
            async for _ in shim._run_turn(b, "s1", plan, None, msgs, {}):
                pass

        import pytest
        with pytest.raises(RuntimeError, match="rate limit"):
            asyncio.run(run())
        assert "new_conversation" not in ops  # NO abre thread nuevo
    finally:
        shim._bindings_mem = None


# --- sync_thread_name ------------------------------------------------------

def test_sync_thread_name_titulo_real(monkeypatch, tmp_path):
    monkeypatch.setattr(shim, "_BINDINGS_PATH", tmp_path / "b.json")
    shim._bindings_mem = {"s1": _binding()}
    renombres = []

    async def fake_relay(binding, op, payload=None, timeout=12.0):
        return {"ok": True, "title": "Refactor del validador de pagos"}

    async def pedir(cmd):
        renombres.append(cmd)
        return {"success": True}

    monkeypatch.setattr(shim, "_relay_op", fake_relay)
    try:
        assert asyncio.run(shim.sync_thread_name("s1", pedir)) is True
        assert renombres == [{"type": "set_session_name", "name": "Refactor del validador de pagos"}]
        assert shim._load_bindings()["s1"]["nameSynced"] is True
        # segunda vez: ya sincronizado -> no repite
        assert asyncio.run(shim.sync_thread_name("s1", pedir)) is False
    finally:
        shim._bindings_mem = None


def test_relay_op_tab_usa_cdp_deliver(monkeypatch):
    llamadas = []

    async def fake_ext(cmd, params, **kwargs):
        llamadas.append((cmd, params))
        return {}

    monkeypatch.setattr(shim, "ext_cmd", fake_ext)
    tab_b = {"provider": "chatgpt", "surface": "tab", "tabId": 42,
             "urlFragment": "chatgpt.com", "conversationUrl": "https://chatgpt.com/c/1"}
    asyncio.run(shim._relay_op(tab_b, "read"))
    iframe_b = {"provider": "chatgpt", "surface": "assistant-cloud", "paneId": "cloud:x"}
    asyncio.run(shim._relay_op(iframe_b, "read"))

    assert llamadas[0][0] == "cdp_deliver"
    assert llamadas[0][1]["tabId"] == 42
    assert llamadas[0][1]["targetUrl"] == "https://chatgpt.com/c/1"
    assert "paneId" not in llamadas[0][1]
    assert llamadas[1][0] == "provider_rpc"
    assert llamadas[1][1]["paneId"] == "cloud:x"


def test_binding_for_acepta_tab(monkeypatch, tmp_path):
    monkeypatch.setattr(shim, "_BINDINGS_PATH", tmp_path / "b.json")
    shim._bindings_mem = {"s1": {"provider": "chatgpt", "surface": "tab", "tabId": 7}}
    try:
        b = shim._binding_for("s1", "chatgpt")
        assert b["surface"] == "tab" and b["tabId"] == 7
        shim._bindings_mem["s2"] = {"provider": "chatgpt", "surface": "tab"}
        import pytest
        with pytest.raises(RuntimeError, match="tabId"):
            shim._binding_for("s2", "chatgpt")
    finally:
        shim._bindings_mem = None


def test_sync_thread_name_titulo_generico_no_renombra(monkeypatch, tmp_path):
    monkeypatch.setattr(shim, "_BINDINGS_PATH", tmp_path / "b.json")
    shim._bindings_mem = {"s1": _binding()}

    async def fake_relay(binding, op, payload=None, timeout=12.0):
        return {"ok": True, "title": "DeepSeek"}

    async def pedir(cmd):
        raise AssertionError("no debería renombrar con título genérico")

    monkeypatch.setattr(shim, "_relay_op", fake_relay)
    try:
        assert asyncio.run(shim.sync_thread_name("s1", pedir)) is False
    finally:
        shim._bindings_mem = None


def test_stateful_on_por_defecto(monkeypatch):
    monkeypatch.delenv("AURORA_CLOUD_STATEFUL", raising=False)
    assert shim._stateful() is True
    for off in ("0", "false", "no", "off", "OFF"):
        monkeypatch.setenv("AURORA_CLOUD_STATEFUL", off)
        assert shim._stateful() is False
    for on in ("1", "true", "", "yes", "cualquier-cosa"):
        monkeypatch.setenv("AURORA_CLOUD_STATEFUL", on)
        assert shim._stateful() is True


def test_side_task_detectado_y_capsula_local():
    # Pi manda su prompt de summarizer -> _es_side_task True
    msgs = [
        {"role": "system", "content": "You are a context summarization assistant."},
        {"role": "user", "content": "objetivo: arreglar el modulo X"},
        {"role": "assistant", "content": "hecho parte 1"},
        {"role": "user", "content": "seguí con el paso 2"},
    ]
    assert shim._es_side_task(msgs) is True
    resp = shim._local_summary_completion(msgs, "deepseek", stream=False)
    text = resp.content["choices"][0]["message"]["content"]
    assert "[AURORA CONTEXT CAPSULE]" in text
    assert "arreglar el modulo X" in text
    # sin llamada a LLM, sin relay
    assert resp.content["choices"][0]["finish_reason"] == "stop"


if __name__ == "__main__":
    import pytest
    raise SystemExit(pytest.main([__file__, "-q"]))
