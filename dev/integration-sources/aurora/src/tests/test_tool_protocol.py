import asyncio
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

import tool_protocol as protocol  # noqa: E402


class _Cursor:
    def __init__(self, value):
        self.value = value

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_):
        return None

    async def fetchone(self):
        return None if self.value is None else {"valor": self.value}


class _Db:
    def __init__(self, value):
        self.value = value
        self.query = None

    def execute(self, sql, args):
        self.query = (sql, args)
        return _Cursor(self.value)


def test_normalize_tool_format_is_fail_closed():
    assert protocol.normalize_tool_format(" XML ") == "xml"
    assert protocol.normalize_tool_format("json") == "json"
    assert protocol.normalize_tool_format("otro") == "default"
    assert protocol.normalize_tool_format(None) == "default"


def test_tool_format_is_read_per_user_and_channel(monkeypatch):
    db = _Db("xml")

    async def fake_db():
        return db

    monkeypatch.setattr(protocol, "get_db", fake_db)
    assert asyncio.run(protocol.get_tool_format(7, "cloud")) == "xml"
    assert db.query[1] == (7, "cloudToolFormat")
    assert asyncio.run(protocol.get_tool_format(7, "unknown")) == "default"
    assert asyncio.run(protocol.get_tool_format(None, "local")) == "default"
