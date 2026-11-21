"""Skills de Pi se descubren/cargan como una tool JSON nativa de Aurora."""

import asyncio
import json
import sys
from unittest.mock import AsyncMock, patch

sys.path.insert(0, "src")

from tools import pi_skill as pi_skill_module  # noqa: E402
from tools.registry import get_tool, run_tool  # noqa: E402
from vigilia.router import _aurora_help, _feedback  # noqa: E402


DISCOVERY = {
    "action": "list",
    "count": 1,
    "skills": [{
        "name": "future-skill",
        "description": "Descubierta dinámicamente",
        "location": "/tmp/future-skill/SKILL.md",
        "baseDir": "/tmp/future-skill",
        "source": "user",
        "scope": "user",
        "origin": "top-level",
        "modelInvocable": True,
    }],
    "diagnostics": [],
}


async def main():
    definition = get_tool("pi-skill")
    assert definition is not None
    assert definition.input_schema["properties"]["action"]["enum"] == [
        "list", "describe", "load",
    ]

    with patch.object(pi_skill_module, "pi_skills", new=AsyncMock(return_value=DISCOVERY)):
        result = await run_tool("pi-skill", {"action": "list"})
    assert result["ok"]
    payload = json.loads(result["text"])
    assert payload["skills"][0]["name"] == "future-skill"
    assert "<skill" not in result["text"] and "<available_skills" not in result["text"]
    feedback = _feedback("pi-skill", result, 3)
    assert feedback.startswith("[tool:pi-skill OK")
    assert "[Aurora Extension:on]" in feedback

    with (
        patch("pi_tools.catalog", new=AsyncMock(return_value={"tools": []})),
        patch("pi_tools.skills", new=AsyncMock(return_value=DISCOVERY)),
    ):
        detail = await _aurora_help({"tool": "pi-skill"})
    assert detail["ok"]
    help_payload = json.loads(detail["output"])
    assert help_payload["wire_format"] == "aurora-json-only"
    assert help_payload["discovered_skills"][0]["name"] == "future-skill"
    assert help_payload["usage"][1]["args"]["action"] == "load"


asyncio.run(main())
print("PI_SKILL_BRIDGE_OK")
