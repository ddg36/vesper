"""Fase 2 del cloud_shim: pi ejecuta tools a través de un LLM de la nube.

El LLM (DeepSeek por relay web) no tiene function-calling nativo: el shim le
inyecta el catálogo de tools como texto y le pide que termine su mensaje con
un bloque ```json, que después parsea de vuelta a `tool_calls` OpenAI.
"""
import sys
import pathlib

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

from llm.cloud_shim import (  # noqa: E402
    _extraer_tool_calls, _tc_openai, _tools_prompt, _sin_tool_block, _tc_as_text,
    _es_side_task, _render_prompt, _available_skills_block, _skill_expansion,
)


def test_extraer_tool_calls():
    fence = '```json\n{"tool":"read","args":{"path":"/x"}}\n```'
    assert _extraer_tool_calls(f"blah\n{fence}") == [{"name": "read", "args": {"path": "/x"}}]
    assert _extraer_tool_calls("nada") == []
    assert _extraer_tool_calls('```json\n{"sin":"tool"}\n```') == []
    # MULTI: todos los bloques, en orden
    doble = ('```json\n{"tool":"a","args":{}}\n```\ntxt\n'
             '```json\n{"tool":"bash","args":{"command":"ls"}}\n```')
    got = _extraer_tool_calls(doble)
    assert [c["name"] for c in got] == ["a", "bash"]
    # args mal tipado -> dict vacío, no revienta
    assert _extraer_tool_calls('```json\n{"tool":"x","args":"nope"}\n```') == [{"name": "x", "args": {}}]
    # un ```json DENTRO de un valor de string no abre ni cierra un bloque: la
    # tool sale entera, no truncada en ese ``` interno.
    incrustado = ('```json\n{"tool":"write","args":{"path":"/d.md","content":'
                  '"ejemplo:\\n```json\\n{lo que sea}\\n```\\nfin"}}\n```')
    got = _extraer_tool_calls(incrustado)
    assert [c["name"] for c in got] == ["write"]
    assert got[0]["args"]["content"] == "ejemplo:\n```json\n{lo que sea}\n```\nfin"

    # El nombre no está hardcodeado: proviene del catálogo dinámico de Pi.
    tools = [{"type": "function", "function": {"name": "future_tool", "parameters": {}}}]
    xml = ('texto\n<tool_call><name>future_tool</name><arguments>'
           '{"value":42}</arguments></tool_call>')
    assert _extraer_tool_calls(xml, tools) == [{"name": "future_tool", "args": {"value": 42}}]
    assert _extraer_tool_calls(xml, [{"function": {"name": "otra"}}]) == []
    assert "<tool_call>" not in _sin_tool_block(xml)


def test_tc_openai():
    tcs = [{"name": "read", "args": {"path": "/x"}}, {"name": "bash", "args": {"command": "ls"}}]
    oa = _tc_openai(tcs)
    assert [c["index"] for c in oa] == [0, 1]
    assert len({c["id"] for c in oa}) == 2
    assert oa[0]["type"] == "function"
    assert oa[1]["function"]["name"] == "bash"
    assert '"command": "ls"' in oa[1]["function"]["arguments"]


def test_tools_prompt():
    tools = [{"type": "function", "function": {
        "name": "read", "description": "Lee un archivo.\notra linea",
        "parameters": {"properties": {"path": {"type": "string"}}, "required": ["path"]},
    }}]
    tp = _tools_prompt(tools)
    assert "read {path:string}" in tp
    assert "Lee un archivo." in tp and "otra linea" not in tp   # solo la 1ra línea
    assert '{"tool":"nombre","args":{...}}' in tp
    assert "CONTRATO EXCLUSIVO DEL RPC DE AURORA" in tp
    assert "<tool_call>" in tp and "no imites el formato interno de Pi" in tp
    assert _tools_prompt([]) == "" and _tools_prompt(None) == ""


def test_tool_format_is_explicit_and_default_stays_compatible():
    tools = [{"type": "function", "function": {
        "name": "write", "description": "Escribe.",
        "parameters": {"properties": {"content": {"type": "string"}}},
    }}]
    json_call = '```json\n{"tool":"write","args":{"content":"x"}}\n```'
    xml_call = ('```xml\n<tool_call name="write"><arguments>'
                '<arg name="content"><![CDATA[x\ny]]></arg>'
                '</arguments></tool_call>\n```')

    # Default conserva el rescate histórico de ambos formatos.
    assert _extraer_tool_calls(json_call, tools, "default")[0]["name"] == "write"
    assert _extraer_tool_calls(xml_call, tools, "default")[0]["args"]["content"] == "x\ny"
    # Los modos forzados no mezclan contratos.
    assert _extraer_tool_calls(xml_call, tools, "json") == []
    assert _extraer_tool_calls(json_call, tools, "xml") == []

    xml_prompt = _tools_prompt(tools, "xml")
    assert '```xml' in xml_prompt and '<![CDATA[valor]]>' in xml_prompt
    assert '```json' not in xml_prompt
    rendered = _render_prompt(
        [{"role": "user", "content": "crea el archivo"}],
        "replay", tools, tool_format="xml",
    )
    assert '<tool_call name="nombre">' in rendered
    assert 'bloque ```json' not in rendered


def test_primer_convierte_system_nativo_de_pi_sin_perder_contexto():
    native = (
        "PI_AGENT_BEHAVIOR\nAvailable tools:\n- read: native tool\n\n"
        "In addition to the tools above, more may exist.\n\nGuidelines:\n- conserva contexto"
    )
    messages = [
        {"role": "system", "content": native},
        {"role": "user", "content": "revisa el proyecto"},
    ]
    prompt = _render_prompt(messages, "primer", [{
        "type": "function", "function": {"name": "read", "parameters": {}},
    }])
    assert "PI_AGENT_BEHAVIOR" in prompt
    assert "Available tools:\n- read" not in prompt
    assert "native tool" not in prompt
    assert "conserva contexto" in prompt
    assert "RPC DE AURORA" in prompt
    assert '```json\n{"tool":"nombre"' in prompt


def test_descubrimiento_de_skills_xml_a_json_sin_hardcode():
    system = '''<available_skills>
  <skill><name>future-skill</name><description>Hace algo nuevo</description><location>/x/SKILL.md</location></skill>
</available_skills>'''
    discovered = _available_skills_block([{"role": "system", "content": system}])
    assert '"name": "future-skill"' in discovered
    assert '"location": "/x/SKILL.md"' in discovered
    assert "<skill>" not in discovered
    expanded = _skill_expansion([{"role": "user", "content":
        '<skill name="future-skill" location="/x/SKILL.md">\nInstrucciones nuevas\n</skill>\n\núsala'}])
    assert '"name": "future-skill"' in expanded
    assert '"instructions": "Instrucciones nuevas"' in expanded
    assert '"request": "úsala"' in expanded
    replay = _render_prompt([
        {"role": "user", "content":
         '<skill name="future-skill" location="/x/SKILL.md">\nInstrucciones nuevas\n</skill>\n\núsala'},
    ], "primer")
    assert "AURORA CAPABILITY EXPANSION" in replay
    assert '<skill name="future-skill"' not in replay


def test_sin_tool_block():
    assert _sin_tool_block('hola\n```json\n{"tool":"x","args":{}}\n```') == "hola"


def test_tc_as_text_para_replay():
    msg = {"tool_calls": [{"function": {"name": "read", "arguments": '{"path":"/x"}'}}]}
    txt = _tc_as_text(msg)
    assert '"tool":"read"' in txt and '"path":"/x"' in txt


def test_side_task_compact():
    summ = [
        {"role": "system", "content": "You are a context summarization assistant. Tarea..."},
        {"role": "user", "content": "<conversation>\nhola\n</conversation>\n\nCreate a structured..."},
    ]
    assert _es_side_task(summ) is True
    assert _es_side_task([{"role": "user", "content": "hola"}]) is False
    # el prompt de un side_task va pelado: system + user, sin primer de Aurora
    p = _render_prompt(summ, "primer", None, side_task=True)
    assert "context summarization assistant" in p
    assert "aurora-system" not in p and "aurora help" not in p
    assert "<conversation>" in p


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print(f"ok {name}")
    print("CLOUD_SHIM_TOOLS_OK")
