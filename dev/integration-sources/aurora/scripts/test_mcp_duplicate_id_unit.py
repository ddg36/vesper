"""Per-AI MCP identity and cancellation regression tests, no user files touched."""
import asyncio
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
from mcp import protocol

def call(ident, path, client="qa", request_scope=None):
    return protocol.handle_rpc({
        "jsonrpc": "2.0", "id": ident, "method": "tools/call",
        "params": {"name": "read", "arguments": {"path": path}}
    }, client_id=client, request_scope=request_scope)

async def until_count(seen, expected):
    for _ in range(300):
        if len(seen) == expected:
            return
        await asyncio.sleep(.01)
    raise AssertionError(("Wrong number of dispatched calls", seen, expected))

async def main():
    trigger = asyncio.Event()
    seen = []
    original = protocol._call_pi_tool

    async def read_mock(name, args, user_id, client_id):
        seen.append((client_id, args["path"]))
        await trigger.wait()
        return {"isError": False, "content": [{"type": "text", "text": args["path"]}]}

    protocol._call_pi_tool = read_mock
    try:
        # Mismo agente + mismo ID + mismos argumentos = reintento deduplicado.
        calls = [asyncio.create_task(call(1, "first.txt")),
                 asyncio.create_task(call(1, "second.txt")),
                 asyncio.create_task(call(1, "first.txt"))]
        await until_count(seen, 2)
        trigger.set()
        values = await asyncio.gather(*calls)
        assert [x["result"]["content"][0]["text"] for x in values] == [
            "first.txt", "second.txt", "first.txt"]
        assert not protocol._ACTIVE_CALLS and not protocol._ACTIVE_WIRE
        assert not protocol._ACTIVE_REQUESTS
        print("SAME_AI_RETRY_IS_DEDUPLICATED_PASS")

        # Dos consultas desde la misma sesión, ID y payload idénticos:
        # ambas deben ejecutarse, pues pueden venir de dos IAs en una URL.
        trigger.clear()
        seen.clear()
        calls = [asyncio.create_task(call(42, "same.txt", request_scope="request-A")),
                 asyncio.create_task(call(42, "same.txt", request_scope="request-B"))]
        await until_count(seen, 2)
        ambiguous = await protocol.handle_rpc({
            "jsonrpc": "2.0", "method": "notifications/cancelled",
            "params": {"requestId": 42}
        }, client_id="qa")
        assert ambiguous is None
        trigger.set()
        values = await asyncio.gather(*calls)
        assert all("result" in value for value in values), values
        print("SAME_SESSION_DIFFERENT_QUERIES_ARE_INDEPENDENT_PASS")
        print("AMBIGUOUS_CANCELLATION_DOES_NOT_KILL_OTHER_AI_PASS")

        # IA-A e IA-B comparten sesión original, pero tienen scopes propios:
        # cancelar IA-A no debe tocar IA-B.
        trigger.clear()
        seen.clear()
        a = asyncio.create_task(call(77, "a.txt", client="parent:ai:A"))
        b = asyncio.create_task(call(77, "b.txt", client="parent:ai:B"))
        await until_count(seen, 2)
        result = await protocol.handle_rpc({
            "jsonrpc": "2.0", "method": "notifications/cancelled",
            "params": {"requestId": 77}
        }, client_id="parent:ai:A")
        assert result is None
        trigger.set()
        ra, rb = await asyncio.gather(a, b)
        assert ra.get("error", {}).get("code") == -32800, ra
        assert "result" in rb, rb
        assert not protocol._ACTIVE_CALLS and not protocol._ACTIVE_WIRE
        assert not protocol._ACTIVE_REQUESTS
        print("CANCEL_ONE_AI_NOT_THE_OTHER_PASS")

        # CANCEL de sesión cierra las operaciones de todos sus agentes.
        trigger.clear()
        seen.clear()
        tasks = [asyncio.create_task(call(12, "x", client="parent:ai:A")),
                 asyncio.create_task(call(13, "y", client="parent:ai:B"))]
        await until_count(seen, 2)
        protocol.cancel_client("parent")
        values = await asyncio.gather(*tasks)
        assert all(v.get("error", {}).get("code") == -32800 for v in values), values
        assert not protocol._ACTIVE_REQUESTS
        print("SESSION_TERMINATION_CLEANS_ALL_ITS_AI_SCOPES_PASS")
    finally:
        trigger.set()
        protocol._call_pi_tool = original

if __name__ == "__main__":
    asyncio.run(main())
