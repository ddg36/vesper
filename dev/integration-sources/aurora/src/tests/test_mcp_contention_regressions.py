"""Regresiones MCP multiagente: bloqueo de cola, archivos y cierre de sesión."""
import asyncio
import os
import sys
import tempfile
from pathlib import Path
from unittest.mock import AsyncMock, patch

sys.path.insert(0, "src")
from mcp.scheduler import ToolScheduler
from mcp import protocol, router


async def scheduler_regressions():
    sched = ToolScheduler()
    gate = asyncio.Event()
    async def wait():
        await gate.wait()
    first = asyncio.create_task(sched.submit("B", "1", "write", wait,
                                            arguments={"path": "contended.txt"}))
    await asyncio.sleep(.02)
    blocked = asyncio.create_task(sched.submit("A", "2", "edit", wait,
                                              arguments={"path": "contended.txt"}))
    await asyncio.sleep(.02)
    independent = await asyncio.wait_for(sched.submit("A", "3", "read",
                  lambda: asyncio.sleep(.01, result="independent"),
                  arguments={"path": "another.txt"}), .15)
    assert independent == "independent", "independent read blocked by another queued file"
    # A read on the locked file must wait, but another read on an unrelated file may run.
    locked_read = asyncio.create_task(sched.submit("C", "4", "read",
                     lambda: asyncio.sleep(.01, result="same-file"),
                     arguments={"path": "contended.txt"}))
    await asyncio.sleep(.04)
    assert not locked_read.done(), "read overlapped an in-flight write"
    gate.set()
    assert await asyncio.wait_for(locked_read, .5) == "same-file"
    await asyncio.wait_for(asyncio.gather(first, blocked), .5)
    assert sched.stats()["active"] == 0
    print("MCP_NO_HEAD_OF_LINE_BLOCKING_OK")
    print("MCP_READ_WRITE_EXCLUSION_OK")

    # The lightweight file identity must preserve alias exclusion, including
    # hard links and a file replaced atomically while an edit is active.
    with tempfile.TemporaryDirectory(prefix='aurora-mcp-file-lock-') as tmp:
        original = Path(tmp) / 'shared.txt'
        original.write_text('before')
        alias = Path(tmp) / 'alias.txt'
        os.link(original, alias)
        identity = sched.resource_key('read', {'path': str(original)})
        assert identity & sched.resource_key('edit', {'path': str(alias)})
        symlink = Path(tmp) / 'symlink.txt'
        try:
            symlink.symlink_to(original)
        except OSError:
            pass  # Some Windows configurations disable symlink creation.
        else:
            assert identity & sched.resource_key('write', {'path': str(symlink)})

        for alternative in ('alias', 'replacement'):
            local = ToolScheduler()
            started = asyncio.Event()
            release = asyncio.Event()
            async def hold():
                started.set()
                await release.wait()
            editor = asyncio.create_task(local.submit(
                'writer', '1', 'edit', hold, arguments={'path': str(original)}))
            await asyncio.wait_for(started.wait(), 1)
            target = alias
            if alternative == 'replacement':
                new_file = Path(tmp) / 'replacement.txt'
                new_file.write_text('after')
                os.replace(new_file, original)
                target = original
            reader = asyncio.create_task(local.submit(
                'reader', '2', 'read', lambda: asyncio.sleep(0, result='ok'),
                arguments={'path': str(target)}))
            await asyncio.sleep(.02)
            assert not reader.done(), f"{alternative}: bypassed active edit lock"
            release.set()
            await asyncio.wait_for(asyncio.gather(editor, reader), 1)
    print("MCP_FILE_ALIASES_AND_REPLACEMENT_EXCLUSION_OK")

    # Simultaneous reads on the same path should not unnecessarily serialize.
    readers = ToolScheduler()
    started = []
    async def read_once(n):
        started.append(n)
        await asyncio.sleep(.10)
        return n
    a = asyncio.create_task(readers.submit("A", "1", "read", lambda: read_once(1),
                        arguments={"path":"shared.txt"}))
    b = asyncio.create_task(readers.submit("B", "1", "read", lambda: read_once(2),
                        arguments={"path":"shared.txt"}))
    await asyncio.sleep(.035)
    assert len(started) == 2, started
    await asyncio.gather(a, b)
    print("MCP_PARALLEL_READS_SAME_FILE_OK")

    # Una secuencia continua de lectores no debe dejar hambriento a un escritor.
    preference = ToolScheduler()
    release_initial = asyncio.Event()
    events = []
    async def initial_read():
        events.append('initial-read')
        await release_initial.wait()
    async def write_job():
        events.append('write-start')
        await asyncio.sleep(.055)
        events.append('write-end')
    async def late_read():
        events.append('late-read')
    first_reader = asyncio.create_task(preference.submit('reader-1','r1','read',
                 initial_read, arguments={'path':'starvation.txt'}))
    await asyncio.sleep(.015)
    writer = asyncio.create_task(preference.submit('writer','w','write',
                 write_job, arguments={'path':'starvation.txt'}))
    await asyncio.sleep(.015)
    newcomer = asyncio.create_task(preference.submit('reader-2','r2','read',
                 late_read, arguments={'path':'starvation.txt'}))
    await asyncio.sleep(.035)
    assert events == ['initial-read'], events
    release_initial.set()
    await asyncio.wait_for(asyncio.gather(first_reader, writer, newcomer), .5)
    assert events == ['initial-read', 'write-start', 'write-end', 'late-read'], events
    print("MCP_WAITING_WRITER_NOT_STARVED_OK")

    # La espera en cola tiene plazo finito; no dejar agentes atascados.
    limited = ToolScheduler()
    limited.GLOBAL = 1
    limited.PER_AGENT = 1
    blocker = asyncio.Event()
    occupy = asyncio.create_task(limited.submit('agent-A','running','bash',
                 lambda: blocker.wait(), queue_timeout=.5))
    await asyncio.sleep(.01)
    from mcp.scheduler import MCPBusy
    started = asyncio.get_running_loop().time()
    try:
        await limited.submit('agent-B','expires','read',
                             lambda: asyncio.sleep(.01), queue_timeout=.05)
        raise AssertionError('queued request should have timed out')
    except MCPBusy as exc:
        assert 'queue wait expired' in str(exc), str(exc)
    elapsed = asyncio.get_running_loop().time() - started
    assert elapsed < .20 and limited.waiting == 0, (elapsed,limited.stats())
    assert limited.stats()['queue_expired'] == 1
    blocker.set()
    await occupy
    print('MCP_BOUNDED_QUEUE_WAIT_OK')






async def session_close_regression():
    from litestar import Litestar
    import httpx
    app = Litestar(route_handlers=[router.mcp_streamable, router.mcp_terminate])
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://mcp.test") as client:
        init = await client.post("/mcp", json={"jsonrpc":"2.0","id":1,
             "method":"initialize","params":{"protocolVersion":"2025-11-25",
             "capabilities":{},"clientInfo":{"name":"test","version":"1"}}})
        assert init.status_code == 200, init.text
        session = init.headers["mcp-session-id"]
        headers = {"Mcp-Session-Id":session}
        waiting = asyncio.Event()
        async def approval(*_a, **_kw):
            waiting.set()
            await asyncio.sleep(60)
            return True
        execute = AsyncMock(return_value={"is_error":False, "output":"unexpected execution"})
        with patch.object(protocol, "request_approval", new=approval), patch(
                "pi_tools.execute", new=execute):
            request = asyncio.create_task(client.post("/mcp", headers=headers, json={
                "jsonrpc":"2.0","id":8,"method":"tools/call",
                "params":{"name":"bash","arguments":{"command":"echo not-run"}}}))
            await asyncio.wait_for(waiting.wait(), .5)
            closed = await client.delete("/mcp", headers=headers)
            assert closed.status_code == 204, closed.text
            result = await asyncio.wait_for(request, .4)
            assert result.json().get("error", {}).get("code") == -32800, result.text
            execute.assert_not_awaited()
        print("MCP_SESSION_CLOSE_CANCELS_PENDING_APPROVAL_OK")


async def legacy_same_ip_regression():
    from litestar import Litestar
    import httpx
    app = Litestar(route_handlers=[router.mcp_rpc])
    active = 0
    peak = 0
    async def execute(*_args, **_kwargs):
        nonlocal active, peak
        active += 1
        peak = max(peak, active)
        try:
            await asyncio.sleep(.07)
            return {"output": "ok", "is_error": False}
        finally:
            active -= 1
    transport = httpx.ASGITransport(app=app)
    with patch("pi_tools.execute", new=execute):
        async with httpx.AsyncClient(transport=transport, base_url="http://mcp.test") as client:
            calls = [client.post("/mcp/rpc", json={"jsonrpc":"2.0","id":1,
                "method":"tools/call","params":{"name":"read",
                "arguments":{"path":f"unrelated-{i}.txt"}}}) for i in range(7)]
            responses = await asyncio.gather(*calls)
            assert all(r.status_code == 200 and "result" in r.json()
                       and not r.json()["result"].get("isError") for r in responses), [
                       r.text for r in responses]
            assert peak <= 3, f"legacy clients bypassed their shared quota: {peak}"
            print(f"MCP_LEGACY_SAME_IP_ID_ISOLATION_OK peak={peak}")


async def main():
    await scheduler_regressions()
    await session_close_regression()
    await legacy_same_ip_regression()

if __name__ == "__main__":
    asyncio.run(main())
