"""Large Pi files are permitted; Aurora must not add duplicate truncation warnings."""
import asyncio
import sys
from unittest.mock import AsyncMock, patch

sys.path.insert(0, "src")
from pi_tools import provider

async def verify():
    native = {"content": [{"type": "text", "text": "[Showing lines 1-3 of 12000 (50KB limit). Use offset=4 to continue.]"}]}
    with patch.object(provider._provider, "request", new=AsyncMock(return_value=native)) as call:
        read = await provider.execute("read", {"path": "a-12-megabyte-file.txt"})
        assert read["ok"] and not read["is_error"]
        assert read["output"] == native["content"][0]["text"], read
        grep = await provider.execute("grep", {"path": "a-12-megabyte-file.txt", "pattern": "test"})
        assert grep["output"] == native["content"][0]["text"]
        assert call.await_count == 2

    large = "x" * 300_000
    write_response = {"content": [{"type": "text", "text": "Successfully wrote to large.txt"}]}
    with patch.object(provider._provider, "request", new=AsyncMock(return_value=write_response)) as call:
        written = await provider.execute("write", {"path": "large.txt", "content": large})
        assert written["ok"] and written["output"] == "Successfully wrote to large.txt"
        assert call.await_args.kwargs["args"]["content"] == large
    print("PI_LARGE_FILE_NO_FALSE_LIMIT_OR_DUPLICATE_WARNING_OK")

asyncio.run(verify())
