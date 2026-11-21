import os

from .contract import ToolContract, validate_arguments

_TOOLS: dict[str, ToolContract] = {}
_EXTERNAL_ALLOWED_RISKS = {"low"}

# Las capacidades siguen disponibles internamente, pero no ocupan espacio
# en el catálogo de IA ni se pueden invocar por APIs de herramientas.
# Los mecanismos de permisos y aislamiento de procesos permanecen activos.
_INTERNAL_ONLY_TOOLS = frozenset({
    "aurora.debug.consent",
    "aurora.debug.console",
    "aurora.debug.network",
    "aurora.debug.eval",
})


def register(tool: ToolContract) -> None:
    _TOOLS[tool.name] = tool


def _disabled_by_vesper_owner(name: str) -> bool:
    # Aurora's obsolete Scratchpad must never be offered or used as a silent fallback.
    # Its implementation remains on disk for historical data and isolated tests.
    if name.startswith('aurora_notes_'):
        return True
    # Other duplicate categories can be switched over after integration tests.
    vesper_owned_legacy = {'aurora.web.search', 'aurora.web.fetch',
                           'aurora.clipboard.save', 'ui_studio'}
    return os.environ.get('AURORA_VESPER_OWNER_MODE') == '1' and name in vesper_owned_legacy


def get_tool(name: str) -> ToolContract | None:
    return None if _disabled_by_vesper_owner(name) else _TOOLS.get(name)


def is_mcp_advertised(name: str) -> bool:
    """A callable MCP tool must also be visible in the published catalog."""
    tool = get_tool(name)
    return (tool is not None and name not in _INTERNAL_ONLY_TOOLS
            and "mcp" in tool.tags)


def get_all() -> list[ToolContract]:
    return [tool for tool in _TOOLS.values()
            if tool.name not in _INTERNAL_ONLY_TOOLS
            and not _disabled_by_vesper_owner(tool.name)]


def list_tools() -> list[dict]:
    return [tool.public() for tool in sorted(_TOOLS.values(), key=lambda item: item.name)
            if tool.name not in _INTERNAL_ONLY_TOOLS
            and not _disabled_by_vesper_owner(tool.name)]


def to_openai_format() -> list[dict]:
    return [
        {
            "type": "function",
            "function": {
                "name": tool.name,
                "description": tool.description,
                "parameters": tool.input_schema,
            },
        }
        for tool in sorted(_TOOLS.values(), key=lambda t: t.name)
        if not tool.requires_approval and tool.name not in _INTERNAL_ONLY_TOOLS
        and not _disabled_by_vesper_owner(tool.name)
    ]


async def run_tool(
    name: str, arguments: dict, caller: dict | None = None, *, approved: bool = False,
) -> dict:
    tool = get_tool(name)
    if not tool:
        return {"ok": False, "error": f"Tool no encontrada: {name}"}
    caller = caller or {"kind": "internal"}
    if name in _INTERNAL_ONLY_TOOLS and caller.get("kind") != "internal":
        return {"ok": False, "blocked": True,
                "error": "Capacidad interna no expuesta a agentes."}
    if (caller.get("kind") != "internal" and tool.risk not in _EXTERNAL_ALLOWED_RISKS
            and not tool.requires_approval):
        return {"ok": False, "blocked": True, "error": "Tool no permitida para callers externos sin perfil explícito."}
    argument_error = validate_arguments(tool.input_schema, arguments or {})
    if argument_error:
        return {"ok": False, "error": f"Argumentos inválidos para {name}: {argument_error}."}
    if tool.requires_approval and not approved:
        return {"ok": False, "approval_required": True, "error": "Esta tool requiere aprobación antes de ejecutarse."}
    try:
        result = await tool.handler(arguments or {}, caller)
    except Exception as exc:
        return {"ok": False, "error": str(exc)}
    if isinstance(result, dict) and "ok" in result:
        return result
    return {"ok": True, "data": result}
