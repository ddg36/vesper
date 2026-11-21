"""Regression: service MCP token caches only its stable system user ID."""
import asyncio
import sys
import time
from pathlib import Path
from unittest.mock import AsyncMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from db import auth


class Cursor:
    async def __aenter__(self):
        return self

    async def __aexit__(self, *_args):
        return False

    async def fetchone(self):
        return {"id": 17}


class DB:
    def __init__(self):
        self.queries = []

    def execute(self, sql, params):
        self.queries.append((sql, params))
        return Cursor()


async def verify():
    db = DB()
    auth._SERVICE_USER_CACHE = None
    with patch.object(auth, "get_db", new=AsyncMock(return_value=db)):
        assert await auth.usuario_id_for_token(auth.SERVICE_TOKEN) == 17
        assert await auth.usuario_id_for_token(auth.SERVICE_TOKEN) == 17
        assert len(db.queries) == 1, db.queries
        assert await auth.usuario_id_for_token("user-token-test") == 17
        assert await auth.usuario_id_for_token("user-token-test") == 17
        assert len(db.queries) == 3, "User tokens must not be cached"
        auth._SERVICE_USER_CACHE = (time.monotonic() - 1, 17)
        assert await auth.usuario_id_for_token(auth.SERVICE_TOKEN) == 17
        assert len(db.queries) == 4, "Expired system cache must refresh"
    auth._SERVICE_USER_CACHE = None
    print("SERVICE_TOKEN_CACHE_ONLY_NONUSER_TOKENS_UNCACHED_OK")


if __name__ == "__main__":
    asyncio.run(verify())
