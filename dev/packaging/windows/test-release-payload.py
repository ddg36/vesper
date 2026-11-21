"""Regression checks for the installer boundary; never part of the payload."""
import contextlib
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import tempfile
import unittest
from zipfile import ZipFile


spec = importlib.util.spec_from_file_location('release_payload', Path(__file__).with_name('release-payload.py'))
payload = importlib.util.module_from_spec(spec)
spec.loader.exec_module(payload)


class ReleaseBoundaryTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix='vesper-payload-test-', dir=os.environ['TEMP'])
        self.addCleanup(self.temporary.cleanup)
        self.stage = Path(self.temporary.name) / 'stage'
        for folder in ('runtime/pi', 'runtime/native', 'tools'):
            (self.stage / folder).mkdir(parents=True, exist_ok=True)
        self.write('Vesper.exe', b'MZ\0fixture')

    def write(self, relative, contents=b'{}'):
        path = self.stage / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(contents)
        return path

    def audit(self):
        with contextlib.redirect_stdout(io.StringIO()):
            payload.audit(self.stage)

    def test_runtime_code_named_like_data_is_preserved(self):
        self.write('runtime/pi/node_modules/@earendil-works/pi-coding-agent/node_modules/'
                   'openai/resources/admin/organization/users/index.js', b'exports.Users = class Users {};')
        self.write('runtime/pi/node_modules/@anthropic-ai/sdk/lib/sessions/accumulate.mjs',
                   b'export const accumulate = () => {};')
        self.write('runtime/pi/node_modules/@anthropic-ai/sdk/resources/beta/sessions/events.js',
                   b'exports.Events = class Events {};')
        self.write('runtime/pi/node_modules/openai/src/resources/users/index.ts',
                   b'export class Users {}')
        self.audit()

    def test_private_state_cannot_hide_in_json_or_sdk_folders(self):
        for relative in ('runtime/pi/logs/controller-restart-verified.json',
                         'runtime/pi/maintenance/console-fix-probe/result.json',
                         'runtime/pi/profiles/profile.json',
                         'runtime/pi/secrets/system.token',
                         'runtime/pi/node_modules/openai/resources/users/owner.json',
                         'runtime/pi/node_modules/@anthropic-ai/sdk/lib/sessions/owner.json',
                         'runtime/pi/backups/snapshot.json'):
            with self.subTest(relative=relative):
                path = self.write(relative)
                try:
                    with self.assertRaisesRegex(ValueError, 'Private/runtime file'):
                        self.audit()
                finally:
                    path.unlink()

    def test_database_is_rejected_even_with_a_different_extension(self):
        self.write('runtime/pi/cache.dat', b'SQLite format 3\0' + bytes(128))
        with self.assertRaisesRegex(ValueError, 'SQLite database'):
            self.audit()

    def test_unexpected_checkout_roots_and_runtime_components_fail(self):
        for relative in ('dev/repair.ps1', 'docs/private-note.md', 'runtime/old-build/result.json',
                         'browser-extension/manifest.json', 'sidecars/server.py',
                         'runtime/python/python.exe', 'runtime/tunnel/cloudflared.exe'):
            with self.subTest(relative=relative):
                path = self.write(relative)
                try:
                    with self.assertRaisesRegex(ValueError, 'Unexpected'):
                        self.audit()
                finally:
                    path.unlink()
                    path.parent.rmdir()

    def test_only_reviewed_helpers_ship(self):
        for relative in ('tools/recover-old-build.ps1', 'tools/debug.js'):
            with self.subTest(relative=relative):
                path = self.write(relative)
                try:
                    with self.assertRaisesRegex(ValueError, 'Unexpected'):
                        self.audit()
                finally:
                    path.unlink()

    def test_aurora_sidecar_browser_and_worker_are_not_installed(self):
        self.assertTrue(payload.excluded('browser-extension/manifest.json'))
        self.assertTrue(payload.excluded('sidecars/aurora/extensions/aihub/background/vesper-bridge.js'))
        self.assertTrue(payload.excluded('sidecars/aurora/extensions/suno-fix/manifest.json'))
        self.assertTrue(payload.excluded('sidecars/aurora/terminal-worker/pty-worker.js'))
        self.assertTrue(payload.excluded('sidecars/mcp-gateway/server_mcp.py'))
        self.assertTrue(payload.excluded('tools/openai-tunnel/v0.0.20/tunnel-client.exe'))

    def test_aurora_hub_is_a_separate_browser_package(self):
        sidecars = self.stage.parent / 'source'
        hub = sidecars / 'aurora/extensions/aihub'
        for name, content in {
            'manifest.json': b'{"manifest_version":3,"version":"2.1.6"}',
            'background/vesper-bridge.js': b'export {};',
            'tests/test-bridge.js': b'',
            '_metadata/verified_contents.json': b'{}',
            'download-bridge/start-windows.cmd': b'',
            'terminal-server/worker.js': b'',
        }.items():
            path = hub / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(content)
        entries = []
        for path in payload.files(sidecars):
            contents = path.read_bytes()
            entries.append({'path': path.relative_to(sidecars).as_posix(), 'bytes': len(contents),
                            'sha256': hashlib.sha256(contents).hexdigest()})
        manifest_path = sidecars / 'manifest.json'
        manifest_path.write_text(json.dumps({'files': entries}))

        with contextlib.redirect_stdout(io.StringIO()):
            payload.build_browser(sidecars, self.stage.parent)
        self.audit()
        self.assertFalse((self.stage / 'sidecars').exists())
        with ZipFile(self.stage.parent / 'Aurora-Hub-2.1.6.zip') as archive:
            self.assertIsNone(archive.testzip())
            self.assertEqual(set(archive.namelist()), {'manifest.json', 'background/vesper-bridge.js'})
        (hub / 'background/vesper-bridge.js').write_text('different')
        with self.assertRaisesRegex(ValueError, 'Unreviewed Aurora Hub asset'):
            payload.build_browser(sidecars, self.stage.parent)

    def test_examples_and_fixtures_are_excluded_without_removing_runtime_apis(self):
        for relative in ('runtime/pi/node_modules/pi/examples/extensions/doom-overlay/doom.js',
                         'runtime/python/Lib/site-packages/package/fixtures/sample.json',
                         'sidecars/aurora/benchmarks/run.py', 'sidecars/aurora/test-probe.js'):
            with self.subTest(relative=relative):
                self.assertTrue(payload.excluded(relative))
        self.assertFalse(payload.excluded('runtime/pi/node_modules/openai/src/resources/users/index.ts'))


if __name__ == '__main__':
    unittest.main()
