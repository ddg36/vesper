"""Puente de skills de Pi al contrato JSON nativo de Aurora."""

import json

from pi_tools import skills as pi_skills

from .contract import ToolContract, schema
from .registry import register


async def pi_skill(args: dict, caller: dict) -> dict:
    action = str(args.get("action") or "list")
    result = await pi_skills(
        action,
        name=str(args.get("name") or "").strip() or None,
        query=str(args.get("query") or "").strip() or None,
    )
    return {
        "ok": True,
        "data": result,
        # Vigilia usa text para construir [tool:pi-skill OK ...]. Mantener el
        # payload como JSON hace que ni catálogo ni instrucciones vuelvan a XML.
        "text": json.dumps(result, ensure_ascii=False, indent=2),
    }


register(ToolContract(
    name="pi-skill",
    description=(
        "Discovers and loads Pi skills through Aurora JSON. Use action=list "
        "to discover them, describe for metadata, and load to receive the "
        "selected skill instructions as JSON before following them."
    ),
    input_schema=schema({
        "action": {
            "type": "string", "enum": ["list", "describe", "load"],
            "default": "list",
        },
        "name": {
            "type": "string",
            "description": "Nombre exacto de la skill; requerido para describe/load.",
        },
        "query": {
            "type": "string",
            "description": "Filtro opcional por nombre/descripción para list.",
        },
    }),
    handler=pi_skill,
    scopes=["skills:read"],
    tags=["pi", "skills", "discovery", "mcp"],
))
