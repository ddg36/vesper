"""Fail-closed tool policies for the gateway's named MCP profiles.

Policies use Aurora's original tool names, not the underscore aliases exposed
by the gateway. Transport code must bind each session to exactly one profile.
"""

from dataclasses import dataclass
from types import MappingProxyType
from typing import Mapping


@dataclass(frozen=True)
class Profile:
    name: str
    tools: frozenset[str]
    allow_all_tools: bool = False

    def resolve_tool(self, advertised_name: str, aliases: Mapping[str, str], tools) -> str | None:
        """Return an allowed upstream name only while it is in the live catalog."""
        upstream_name = aliases.get(advertised_name)
        if upstream_name is not None and (self.allow_all_tools or upstream_name in self.tools) and any(
            aliases.get(tool.name) == upstream_name for tool in tools
        ):
            return upstream_name
        return None

    def filter_tools(self, tools, aliases: Mapping[str, str]):
        """Filter the actual catalog using the very same check as dispatch."""
        return [tool for tool in tools if self.resolve_tool(tool.name, aliases, tools) is not None]


# These are exact Aurora names confirmed in its MCP protocol/registered tools.
# Music names are fixed Aurora aliases for Vesper's ComfyUI tools.
# Resources and prompts are deliberately not exposed to restricted profiles.
PROFILES = MappingProxyType({
    "coder": Profile("coder", frozenset({"read", "write", "edit", "bash", "grep", "tgrep", "find", "ls"})),
    "research": Profile("research", frozenset({
        "aurora.web.search", "aurora.web.fetch", "vesper_scratchpad_list",
        "vesper_scratchpad_current", "vesper_scratchpad_read", "vesper_scratchpad_search",
    })),
    "music": Profile("music", frozenset({
        "vesper_comfyui_status", "vesper_comfyui_history",
        "vesper_comfyui_queue", "vesper_comfyui_interrupt",
    })),
    # Arbitrary file readers can expose the gateway's admin token, escalating
    # a paired credential into unrestricted control. Limit this scope to the
    # user-bound status tool until stronger data isolation exists. Older
    # upstreams lacking this tool produce an empty catalog for this profile.
    "read": Profile("read", frozenset({"aurora.control.user_status"})),
    "full": Profile("full", frozenset(), allow_all_tools=True),
})


def get_profile(name: str) -> Profile | None:
    """Unknown profile names never fall back to an unrestricted policy."""
    return PROFILES.get(name)
