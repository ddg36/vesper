import asyncio

import tools.builtin as builtin
from tools.registry import get_tool, get_all, list_tools, to_openai_format, run_tool


async def main() -> None:
    builtin.register_builtin_tools()
    by_name = {t["name"]: t for t in list_tools()}
    hidden = ("aurora.debug.consent", "aurora.debug.console",
              "aurora.debug.network", "aurora.debug.eval",
              "aurora.process.status", "aurora.process.output",
              "aurora.process.kill")
    for name in hidden:
        assert name not in by_name, f"Tool interna expuesta: {name}"
        assert get_tool(name) is not None, f"Falta mecanismo interno: {name}"
        assert name not in [t.name for t in get_all()]
        assert name not in [t["function"]["name"] for t in to_openai_format()]
        result = await run_tool(name, {}, {"kind": "external"})
        assert result.get("blocked"), (name, result)

    status_schema = get_tool("aurora.process.status").input_schema
    assert status_schema["required"] == [], "task_id debe ser opcional en aurora.process.status"
    assert "task_id" in status_schema["properties"]

    output_schema = get_tool("aurora.process.output").input_schema
    assert output_schema["required"] == ["task_id"], "aurora.process.output debe exigir task_id"
    assert "offset" in output_schema["properties"]

    kill_schema = get_tool("aurora.process.kill").input_schema
    assert kill_schema["required"] == ["task_id"], "aurora.process.kill debe exigir task_id"

    # _session_key(): prioriza owner.instancia (UUID estable por pane, el
    # mismo que ya usa el resto del sistema), cae a tabId, y por último 'anon'.
    assert builtin._session_key({"owner": {"instancia": "abc-123"}}) == "abc-123"
    assert builtin._session_key({"owner": {"tabId": 42}}) == "tab:42"
    assert builtin._session_key({"owner": {}}) == "anon"
    assert builtin._session_key({}) == "anon"

    # aurora.process.output/kill exigen task_id explícito — no hay "sesión
    # actual" implícita para estas dos (a diferencia de status).
    sin_task = await builtin.aurora_process_output({}, {})
    assert sin_task == {"ok": False, "error": "Falta task_id."}
    sin_task2 = await builtin.aurora_process_kill({}, {})
    assert sin_task2 == {"ok": False, "error": "Falta task_id."}

    print("AURORA_SEVEN_TOOLS_HIDDEN_FROM_ALL_PUBLIC_CATALOGS_OK")


if __name__ == "__main__":
    asyncio.run(main())
