import unittest
from types import SimpleNamespace

from gateway_profiles import get_profile


class ProfilePolicyTests(unittest.TestCase):
    def setUp(self):
        self.aliases = {
            "read": "read",
            "bash": "bash",
            "aurora_web_search": "aurora.web.search",
            "aurora.web.search": "aurora.web.search",
            "aurora_control_status": "aurora.control.status",
            "aurora_control_user_status": "aurora.control.user_status",
        }
        self.catalog = [SimpleNamespace(name=name) for name in (
            "read", "bash", "aurora_web_search", "aurora_control_status", "aurora_control_user_status")]

    def test_listing_and_call_share_allowlist(self):
        coder = get_profile("coder")
        self.assertEqual([t.name for t in coder.filter_tools(self.catalog, self.aliases)], ["read", "bash"])
        self.assertEqual(coder.resolve_tool("read", self.aliases, self.catalog), "read")
        self.assertEqual(coder.resolve_tool("bash", self.aliases, self.catalog), "bash")
        self.assertIsNone(coder.resolve_tool("aurora_web_search", self.aliases, self.catalog))

        research = get_profile("research")
        self.assertEqual([t.name for t in research.filter_tools(self.catalog, self.aliases)], ["aurora_web_search"])
        self.assertEqual(research.resolve_tool("aurora_web_search", self.aliases, self.catalog), "aurora.web.search")
        self.assertEqual(research.resolve_tool("aurora.web.search", self.aliases, self.catalog), "aurora.web.search")
        self.assertIsNone(research.resolve_tool("read", self.aliases, self.catalog))

    def test_catalog_membership_is_required(self):
        self.assertIsNone(get_profile("coder").resolve_tool("read", {}, self.catalog))
        self.assertIsNone(get_profile("research").resolve_tool("aurora_web_search", {}, self.catalog))
        self.assertIsNone(get_profile("coder").resolve_tool("read", self.aliases, []))

    def test_empty_and_unknown_profiles_fail_closed(self):
        self.assertEqual(get_profile("music").filter_tools(self.catalog, self.aliases), [])
        self.assertIsNone(get_profile("music").resolve_tool("read", self.aliases, self.catalog))
        self.assertIsNone(get_profile("unknown"))
        self.assertIsNone(get_profile(""))

    def test_read_is_conservative_and_full_still_requires_catalog(self):
        read = get_profile("read")
        full = get_profile("full")
        self.assertEqual([t.name for t in read.filter_tools(self.catalog, self.aliases)], ["aurora_control_user_status"])
        self.assertIsNone(read.resolve_tool("aurora_control_status", self.aliases, self.catalog))
        self.assertEqual(read.filter_tools(self.catalog[:-1], self.aliases), [])
        self.assertIsNone(read.resolve_tool("read", self.aliases, self.catalog))
        self.assertIsNone(read.resolve_tool("bash", self.aliases, self.catalog))
        self.assertEqual(full.resolve_tool("bash", self.aliases, self.catalog), "bash")
        self.assertIsNone(full.resolve_tool("bash", self.aliases, []))

    def test_music_exposes_only_explicit_comfyui_aliases(self):
        music = get_profile("music")
        names = ["vesper_comfyui_status", "vesper_comfyui_history",
                 "vesper_comfyui_queue", "vesper_comfyui_interrupt", "aurora_vesper_call"]
        aliases = {name: name for name in names}
        catalog = [SimpleNamespace(name=name) for name in names]
        self.assertEqual([tool.name for tool in music.filter_tools(catalog, aliases)], names[:4])
        self.assertIsNone(music.resolve_tool("aurora_vesper_call", aliases, catalog))
        self.assertEqual(music.resolve_tool("vesper_comfyui_queue", aliases, catalog), "vesper_comfyui_queue")

    def test_research_includes_note_reading_but_not_note_writes(self):
        names = ["vesper_scratchpad_list", "vesper_scratchpad_read", "vesper_scratchpad_search",
                 "vesper_scratchpad_append", "aurora_vesper_call"]
        aliases = {name: name for name in names}
        catalog = [SimpleNamespace(name=name) for name in names]
        research = get_profile("research")
        self.assertEqual([tool.name for tool in research.filter_tools(catalog, aliases)], names[:3])
        self.assertIsNone(research.resolve_tool("vesper_scratchpad_append", aliases, catalog))
        self.assertIsNone(research.resolve_tool("aurora_vesper_call", aliases, catalog))


if __name__ == "__main__":
    unittest.main()
