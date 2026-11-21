"""Real HTTP integration of the gateway delegation client and Aurora checkout.

The child hosts only Aurora's real delegation handlers and global auth guard;
its state, SQLite database and service token all live in a temporary directory.
"""
import asyncio
import contextlib
import json
import os
import queue
import sqlite3
import subprocess
import sys
import tempfile
import threading
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from gateway_delegated import DelegatedAuroraClient, DelegationError


async def serve():
    import uvicorn
    from litestar import Litestar
    from db.auth import auth_guard_global
    from db.connection import close_all_dbs, get_db, _mig_delegation_epoch
    from mcp.delegated import delegated_mcp, issue_delegation, revoke_delegation

    db = await get_db()
    await _mig_delegation_epoch(db)
    await db.commit()
    app = Litestar(route_handlers=[delegated_mcp, issue_delegation, revoke_delegation],
                   guards=[auth_guard_global])
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=0,
                                           log_level="critical", access_log=False))
    task = asyncio.create_task(server.serve())
    while not server.started:
        if task.done():
            await task
            raise RuntimeError("Aurora did not start")
        await asyncio.sleep(.01)
    port = server.servers[0].sockets[0].getsockname()[1]
    print(f"READY {port}", flush=True)
    try:
        await asyncio.to_thread(sys.stdin.readline)
    finally:
        server.should_exit = True
        await task
        await close_all_dbs()


class DelegatedAuroraIntegrationTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        root = Path(self.temp.name)
        self.db_path = root / "test.sqlite"
        with contextlib.closing(sqlite3.connect(self.db_path)) as db, db:
            db.executescript("""
                CREATE TABLE usuarios (id INTEGER PRIMARY KEY, token TEXT, es_sistema INTEGER);
                INSERT INTO usuarios VALUES (1, 'human-one', 0), (2, 'human-two', 0), (3, 'system-row', 1);
                CREATE TABLE ajustes (usuario_id INTEGER, clave TEXT, valor TEXT);
                INSERT INTO ajustes VALUES
                  (1, 'toolApprovalMode', 'ask'), (1, 'debugCdpMode', 'blocked'),
                  (2, 'toolApprovalMode', 'deny'), (2, 'debugCdpMode', 'ask');
                CREATE TABLE aurora_estado (clave TEXT, valor TEXT);
                INSERT INTO aurora_estado VALUES ('usuario_activo_id', '1');
            """)
        env = dict(os.environ, AURORA_DB_PATH=str(self.db_path),
                   AURORA_STATE_DIR=str(root / "state"), AURORA_USER_DIR=str(root / "user"))
        self.process = subprocess.Popen([sys.executable, "-B", str(Path(__file__).resolve()), "--serve"],
                                        stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                        stderr=subprocess.PIPE, text=True, env=env)
        self.addCleanup(self.stop_server)
        lines = queue.Queue()
        threading.Thread(target=lambda: lines.put(self.process.stdout.readline()), daemon=True).start()
        try:
            line = lines.get(timeout=30).strip()
        except queue.Empty:
            self.fail("Aurora HTTP server did not become ready")
        if not line.startswith("READY "):
            self.fail(f"Aurora HTTP server failed to start: {line!r}")
        self.client = DelegatedAuroraClient(f"http://127.0.0.1:{int(line.split()[1])}")

    def stop_server(self):
        if self.process.poll() is None:
            try:
                self.process.communicate(input="stop\n", timeout=10)
            except subprocess.TimeoutExpired:
                self.process.kill()
                self.process.communicate(timeout=5)

    def rpc(self, token, method, params=None):
        message = {"jsonrpc": "2.0", "id": 1, "method": method}
        if params is not None:
            message["params"] = params
        return self.client.rpc(token, message)

    def status(self, token):
        response = self.rpc(token, "tools/call", {"name": "aurora.control.user_status", "arguments": {}})
        self.assertFalse(response["result"]["isError"])
        return json.loads(response["result"]["content"][0]["text"])

    def test_two_users_rotation_revocation_and_cross_user_rejection(self):
        first = self.client.issue("human-one", ttl_seconds=60)["token"]
        second = self.client.issue("human-two", ttl_seconds=60)["token"]
        aba = self.client.issue("human-one", ttl_seconds=60)["token"]
        self.assertNotEqual(first, second)
        initialized = self.rpc(first, "initialize", {"protocolVersion": "2025-11-25",
                                                       "capabilities": {},
                                                       "clientInfo": {"name": "integration", "version": "1"}})
        self.assertEqual(initialized["result"]["serverInfo"]["name"], "aurora-delegated-read")
        listing = self.rpc(first, "tools/list")
        self.assertEqual([t["name"] for t in listing["result"]["tools"]], ["aurora.control.user_status"])
        one = {"tool_approval_mode": "ask", "debug_cdp_mode": "blocked", "pending_count": 0, "read_only": True}
        two = {"tool_approval_mode": "deny", "debug_cdp_mode": "ask", "pending_count": 0, "read_only": True}
        self.assertEqual(self.status(first), one)
        self.assertEqual(self.status(second), two)

        with contextlib.closing(sqlite3.connect(self.db_path)) as db, db:
            db.execute("UPDATE aurora_estado SET valor = '2' WHERE clave = 'usuario_activo_id'")
        self.assertEqual(self.status(first), one)
        self.assertEqual(self.status(second), two)
        forged = self.rpc(first, "tools/call", {"name": "aurora.control.user_status",
                                                "arguments": {"usuario_id": 2}})
        self.assertIn("error", forged)

        # Revoking another user's credential is intentionally indistinguishable
        # from success, but must not change its authorization.
        self.client.revoke("human-two", first)
        self.assertEqual(self.status(first), one)
        self.client.revoke("human-two", second)
        with self.assertRaises(DelegationError):
            self.status(second)

        with contextlib.closing(sqlite3.connect(self.db_path)) as db, db:
            db.execute("UPDATE usuarios SET token = 'human-one-rotated' WHERE id = 1")
        with self.assertRaises(DelegationError):
            self.status(first)
        with self.assertRaises(DelegationError):
            self.client.issue("human-one")

        # An unused delegation cannot revive if its source token returns to
        # the same value after being rotated away.
        with contextlib.closing(sqlite3.connect(self.db_path)) as db, db:
            db.execute("UPDATE usuarios SET token = 'human-one' WHERE id = 1")
        with self.assertRaises(DelegationError):
            self.status(aba)
        with contextlib.closing(sqlite3.connect(self.db_path)) as db, db:
            db.execute("UPDATE usuarios SET token = 'human-one-rotated' WHERE id = 1")
        rotated = self.client.issue("human-one-rotated", ttl_seconds=60)["token"]
        self.assertEqual(self.status(rotated), one)

        # Reassigning the old human bearer to a different account must not
        # transfer any previously issued delegation to that account.
        with contextlib.closing(sqlite3.connect(self.db_path)) as db, db:
            db.execute("UPDATE usuarios SET token = 'human-one' WHERE id = 2")
        with self.assertRaises(DelegationError):
            self.status(first)
        self.assertEqual(self.status(rotated), one)
        self.client.revoke("human-one-rotated", rotated)
        with self.assertRaises(DelegationError):
            self.status(rotated)


if __name__ == "__main__":
    if sys.argv[1:] == ["--serve"]:
        sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "aurora" / "src"))
        asyncio.run(serve())
    else:
        unittest.main()
