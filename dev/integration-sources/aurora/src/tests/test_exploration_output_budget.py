"""MCP exploration regressions: no duplicate raw data; paginated CDP/web.

No user tabs, credentials, database rows or remote CDP commands are modified.
"""
import asyncio
import re
import sys
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tools import builtin, cdp

CALLER = {"instancia": "audit-agent-a", "usuario_id": 14, "kind": "external"}
OTHER = {"instancia": "audit-agent-b", "usuario_id": 14, "kind": "external"}


class FakeCursor:
    lastrowid = 417


class FakeDb:
    def __init__(self):
        self.values = None
        self.items = None

    async def executemany(self, _query, values):
        self.items = values

    async def execute(self, _query, values):
        self.values = values
        return FakeCursor()

    async def commit(self):
        pass


async def main():
    calls = []
    async def search(query, *_):
        return {"ok": True, "proveedor": "cdp", "resultados": [{
            "position": 1, "title": "Sample\nInjected heading",
            "url": "https://example.test/", "description": "short result",
        }]}
    with patch("web.buscar", new=search):
        result = await builtin.web_search({"query": "testing"}, CALLER)
        assert result["ok"] and "data" not in result
        assert "Sample Injected heading" in result["text"]
        assert "Sample\nInjected" not in result["text"]

    async def extract(url, **kwargs):
        calls.append(url)
        return {"ok": True, "paginas": [{"title": "Page", "url": url,
                 "content": "P" * 44000, "metadata": {"unnecessary": "data"}}],
                "tools_desactivadas": 0}
    with patch("web.extraer", new=extract):
        first = await builtin.web_fetch({"url": "https://example.test/"}, CALLER)
        assert first["ok"] and "data" not in first
        assert len(first["text"]) < 10000
        match = re.search(r"result_id=([^,]+), offset=(\d+)", first["text"])
        assert match, first
        key, offset = match.group(1), int(match.group(2))
        second = await builtin.web_fetch({"result_id": key, "offset": offset}, CALLER)
        assert second["ok"] and len(calls) == 1
        assert not (await builtin.web_fetch({"result_id": key, "offset": offset}, OTHER))["ok"]

    db = FakeDb()
    async def get_db():
        return db

    async def extension(command, params, **kwargs):
        if command == "capture_page_context":
            return {"titulo": "Page title", "url": "https://example.test/",
                    "contenido": "Z" * 18000, "contenido_truncado": False,
                    "metadata": {"lang": "es"}}
        if command == "capture_youtube":
            return {"content": "T" * 35000, "title": "Video title"}
        raise AssertionError(command)
    with patch.object(builtin, "ext_cmd", new=extension), patch.object(
            builtin, "get_db", new=get_db):
        saved = await builtin.productividad_capture_page(
            {"tab_id": 7}, CALLER)
        assert saved["ok"] and "data" not in saved
        assert len(saved["text"]) < 7500
        assert db.values[6] == "Z" * 18000, "full content must still be archived"
        yt = await builtin.productividad_youtube_capture({"tab_id": 7}, CALLER)
        assert yt["ok"] and "data" not in yt and len(yt["text"]) < 10500
        match = re.search(r"result_id=([^,]+), offset=(\d+)", yt["text"])
        assert match
        next_part = await builtin.productividad_youtube_capture(
            {"result_id": match.group(1), "offset": int(match.group(2))},
            CALLER)
        assert next_part["ok"] and "TTTTTT" in next_part["text"]

    sent = []
    async def fake_cdp(method, *_args, **_kwargs):
        sent.append(method)
        return {"result": {"value": "Y" * 30000}}
    with patch.object(cdp.gateway, "call", new=fake_cdp):
        result = await cdp.call({"method": "Runtime.evaluate", "max_chars": 2800}, CALLER)
        assert result["ok"] and "data" not in result
        assert len(result["text"]) < 3100
        match = re.search(r"response_id=([^,]+), offset=(\d+)", result["text"])
        assert match
        nxt = await cdp.result({"response_id": match.group(1),
                                "offset": int(match.group(2)),
                                "max_chars": 2800}, CALLER)
        assert nxt["ok"] and "YYYY" in nxt["text"] and len(sent) == 1
        foreign = await cdp.result({"response_id": match.group(1)}, OTHER)
        assert not foreign["ok"]

    safe_url = builtin._formatear_debug_network([{
        "method": "GET", "status": 200,
        "url": "https://bob:SECRET_PASSWORD@example.test/feed?token=PRIVATE_SECRET#auth"}])
    assert "SECRET_PASSWORD" not in safe_url and "PRIVATE_SECRET" not in safe_url
    assert "https://example.test/feed" in safe_url

    async def tabs_extension(_cmd, _params, **_kwargs):
        return {"tabs": [{"id": n, "title": f"Tab {n}",
                          "url": f"https://example.test/{n}", "windowId": 1}
                         for n in range(85)]}
    with patch.object(builtin, "ext_cmd", new=tabs_extension), patch.object(
            builtin, "get_db", new=get_db):
        tabs_list = await builtin.productividad_tabs_list({"offset": 35, "limit": 10}, CALLER)
        assert tabs_list["ok"] and "data" not in tabs_list
        assert "Tab 35" in tabs_list["text"] and "Tab 34" not in tabs_list["text"]
        archived = await builtin.productividad_tabs_archive({}, CALLER)
        assert archived["ok"] and len(db.items) == 85

    async def targets():
        return [{"targetId": str(i), "title": f"Tab {i}",
                 "type": "page", "url": f"https://example.test/{i}", "irrelevant": "Z" * 1000}
                for i in range(85)]
    with patch.object(cdp.gateway, "targets", new=targets):
        page = await cdp.targets({"offset": 30, "limit": 20}, CALLER)
        assert page["ok"] and "data" not in page
        assert '"next_offset": 50' in page["text"]
        assert "irrelevant" not in page["text"]

    print("EXPLORATION_OUTPUT_BUDGET_OK",
          "web_fetch_cached", "archive_complete", "cdp_no_replay", "owner_isolated")


if __name__ == "__main__":
    asyncio.run(main())
