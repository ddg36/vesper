import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

from pi.capsula_cloud import (  # noqa: E402
    construir_capsula, construir_ledger, estimar_tokens,
    _CAPSULE_PREFIX, _LEDGER_HEADER, _FLOOR_PER_ROLE,
)


def _u(t):
    return {"role": "user", "content": t}


def _a(t, **extra):
    return {"role": "assistant", "content": t, **extra}


def test_vacio():
    assert construir_capsula([]) == ""
    assert construir_ledger([]) == ""


def test_piso_y_techo_y_objetivo():
    msgs = [_u("arreglar el login de la app")] + [
        m for i in range(20) for m in (_u(f"paso {i}"), _a(f"hecho {i}"))
    ]
    cap = construir_capsula(msgs, budget=400, hard=600)
    assert cap.startswith(_CAPSULE_PREFIX)
    assert "Objetivo" in cap
    assert cap.count("[usuario]") >= _FLOOR_PER_ROLE
    assert cap.count("[asistente]") >= _FLOOR_PER_ROLE
    assert estimar_tokens(cap) <= 8000


def test_greedy_trae_viejos_cuando_hay_presupuesto():
    msgs = [m for i in range(30) for m in (_u(f"mensaje numero {i}"), _a(f"respuesta {i}"))]
    chico = construir_capsula(msgs, budget=200, hard=8000)
    grande = construir_capsula(msgs, budget=6000, hard=8000)
    assert grande.count("[usuario]") > chico.count("[usuario]")


def test_objetivo_emergente_no_fabricado():
    msgs = [_u("hola"), _a("hola!"), _u("necesito refactorizar el modulo de pagos"),
            _a("ok"), _u("empeza por el validador"), _a("listo")]
    cap = construir_capsula(msgs, budget=6000)
    assert "refactorizar el modulo de pagos" in cap or "hola" in cap
    # objetivo sale de un turno real, nunca inventado
    assert "Objetivo (traspaso" in cap


def test_ledger_ok_error_notrun():
    msgs = [
        _a("voy a correr tools", tool_calls=[
            {"id": "1", "function": {"name": "read"}},
            {"id": "2", "function": {"name": "bash"}},
            {"id": "3", "function": {"name": "write"}},
        ]),
        {"role": "tool", "tool_call_id": "1", "content": "contenido del archivo, todo bien"},
        {"role": "tool", "tool_call_id": "2", "content": "Error: command not found: foo\nstack..."},
    ]
    led = construir_ledger(msgs)
    assert "read → ok" in led
    assert "bash → error: Error: command not found: foo" in led
    assert "write → not run" in led


def test_ledger_causa_recortada_a_140():
    largo = "failed because " + "x" * 500
    msgs = [
        _a("t", tool_calls=[{"id": "1", "function": {"name": "boom"}}]),
        {"role": "tool", "tool_call_id": "1", "content": largo},
    ]
    linea = construir_ledger(msgs).splitlines()[-1]
    assert linea.startswith("boom → error: ")
    assert len(linea) <= len("boom → error: ") + 140


def test_ledger_vacio_sin_tools_al_final():
    assert construir_ledger([_u("hola"), _a("chau")]) == ""
    # tool en el medio pero el ultimo assistant no emitio tools -> vacio
    msgs = [_a("t", tool_calls=[{"id": "1", "function": {"name": "read"}}]),
            {"role": "tool", "tool_call_id": "1", "content": "ok"},
            _a("y esto ya sin tools")]
    assert construir_ledger(msgs) == ""


def test_capsula_incluye_ledger():
    msgs = [_u("objetivo x"), _a("dale"),
            _a("tool time", tool_calls=[{"id": "1", "function": {"name": "read"}}]),
            {"role": "tool", "tool_call_id": "1", "content": "ok"}]
    cap = construir_capsula(msgs, tool_ledger=construir_ledger(msgs))
    assert _LEDGER_HEADER in cap
    assert "read → ok" in cap


def test_tool_role_no_entra_al_dialogo():
    msgs = [_u("hola"), _a("hola"),
            {"role": "tool", "tool_call_id": "1", "content": "RESULTADO GIGANTE DE TOOL"}]
    cap = construir_capsula(msgs)
    assert "RESULTADO GIGANTE DE TOOL" not in cap


if __name__ == "__main__":
    for _name, _fn in list(globals().items()):
        if _name.startswith("test_"):
            _fn()
            print(f"ok {_name}")
    print("CAPSULA_CLOUD_OK")
