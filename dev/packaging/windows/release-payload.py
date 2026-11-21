"""Build-time release filtering. Never installed or run on the user's app tree."""
import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import shutil
import re
from zipfile import ZIP_DEFLATED, ZipFile


AURORA_HUB = Path('aurora/extensions/aihub')
TOOL_FILES = {'stop-managed.ps1', 'vesper-unified.ps1'}
RETIRED_TOOLS = {'tools/launch-aurora.ps1', 'tools/start-vesper-unified.bat'}
SDK_CODE_ROOTS = (
    ('node_modules', 'openai', 'resources'),
    ('node_modules', 'openai', 'src', 'resources'),
    ('node_modules', '@anthropic-ai', 'sdk', 'lib'),
    ('node_modules', '@anthropic-ai', 'sdk', 'resources'),
    ('node_modules', '@anthropic-ai', 'sdk', 'src', 'lib'),
    ('node_modules', '@anthropic-ai', 'sdk', 'src', 'resources'),
)


def private_path(relative):
    parts = relative.replace('\\', '/').lower().split('/')
    name = parts[-1]
    # SDK modules named users/profiles/sessions are code, not private state.
    sdk_module = (parts[:3] == ['runtime', 'pi', 'node_modules']
                  and any(tuple(parts[i:i + len(root)]) == root
                          for i, part in enumerate(parts) if part == 'node_modules'
                          for root in SDK_CODE_ROOTS)
                  and name.endswith(('.js', '.mjs', '.cjs', '.ts', '.mts', '.cts')))
    if any(p in {'.pi', '.codex', '.aws', '.ssh', 'secrets', 'tmp', 'user-data', 'user data',
                 'browser-profile', 'browser-profiles', 'logs', 'maintenance', 'backups',
                 '.cache'} for p in parts):
        return True
    if not sdk_module and any(p in {'profiles', 'users', 'sessions'} for p in parts):
        return True
    if name.startswith('.env') and name != '.env.example':
        return True
    if name in {'auth.json', 'credentials.json', 'service-token.txt', 'system.token',
                'mcp-gateway-token.txt', 'mcp-host.json', 'ngrok.json', 'ngrok.yml', 'ngrok.yaml',
                '.npmrc', '.netrc', 'cookies', 'cookies-journal', 'login data',
                'web data', 'local state', 'preferences', 'secure preferences'}:
        return True
    return bool(re.search(r'\.(?:db|sqlite|sqlite3)(?:-(?:wal|shm|journal))?$|'
                          r'\.(?:dpapi|jsonl|log|key|p12|pfx)$', name))


def audit_private(stage, paths=None):
    count = 0
    for path in files(stage) if paths is None else paths:
        relative = path.relative_to(stage).as_posix()
        if private_path(relative):
            raise ValueError(f'Private/runtime file in release: {relative}')
        with path.open('rb') as stream:
            head = stream.read(32)
            if head.startswith(b'SQLite format 3\0'):
                raise ValueError(f'SQLite database in release: {relative}')
            # Scan text assets, including scripts and configuration. Never log
            # a matching value. Executable/library bytes are not text assets.
            if head.startswith((b'\xff\xfe', b'\xfe\xff')):
                contents = (head + stream.read()).decode('utf-16').encode('utf-8')
            elif b'\0' not in head:
                contents = head + stream.read()
            else:
                contents = b''
            if contents:
                if (re.search(rb'-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----\s+[A-Za-z0-9+/=\r\n]{64,}', contents)
                        or re.search(rb'\bsk-[A-Za-z0-9_-]{32,}', contents)):
                    raise ValueError(f'Credential-like content in release: {relative}')
                if re.search(rb'\btunnel_[a-z0-9]{24,}\b', contents):
                    raise ValueError(f'Personal tunnel identifier in release: {relative}')
        count += 1
    print(f'RELEASE_PRIVACY_AUDIT_OK files={count}', flush=True)


def excluded(relative):
    parts = relative.replace('\\', '/').lower().split('/')
    name = parts[-1]
    if (parts[0] in {'browser-extension', 'sidecars'} or parts[:2] in (
            ['runtime', 'python'], ['runtime', 'tunnel'], ['tools', 'openai-tunnel'])
            or '/'.join(parts) in RETIRED_TOOLS):
        return True
    # Keep runtime modules such as unittest, numpy.testing and yaml/test-events.
    if any(p in {'test', 'tests', '__tests__', '__pycache__', '.pytest_cache',
                 '.mypy_cache', '.ruff_cache', '.git', '.github', '.history',
                 'coverage', 'htmlcov', 'idle_test', 'examples', 'fixtures',
                 '__fixtures__', 'benchmarks', 'benches', 'demos'} for p in parts):
        return True
    if name.endswith(('.pyc', '.pyo', '.map', '.tsbuildinfo', '.bak')) or '.backup-' in name:
        return True
    if name in {'pytest.ini', 'conftest.py', '.coverage'}:
        return True
    if name.startswith(('test_', 'test-', 'bench_', 'benchmark_')) and name.endswith(
            ('.py', '.ps1', '.mjs', '.cjs', '.js', '.ts', '.tsx', '.sh', '.bat', '.cmd', '.rs')):
        return True
    if name.endswith(('.test.js', '.test.ts', '.test.tsx', '.spec.js', '.spec.ts', '.spec.tsx')):
        return True
    return name.endswith(('.py', '.pyw')) or name in {'python.exe', 'pythonw.exe', 'cloudflared.exe', 'tunnel-client.exe', 'ngrok.exe'}


def files(root):
    # Win32 directory enumeration already supplies attributes; reuse them.
    with os.scandir(root) as entries:
        for entry in entries:
            if entry.is_symlink() or entry.stat(follow_symlinks=False).st_file_attributes & 1024:
                raise ValueError(f'Linked release input is not allowed: {entry.path}')
            if entry.is_dir(follow_symlinks=False):
                yield from files(Path(entry.path))
            else:
                yield Path(entry.path)


def copy(source, destination, prefix):
    if source.resolve() == destination.resolve() or destination.exists():
        raise ValueError('Release copy requires a new destination')
    destination.mkdir(parents=True)
    copied = skipped = 0
    for directory, dirs, names in os.walk(source):
        relative = Path(directory).relative_to(source)
        for name in list(dirs):
            path = Path(directory) / name
            if path.is_symlink() or path.is_junction():
                raise ValueError(f'Linked release input: {path}')
            if excluded(f'{prefix}/{(relative / name).as_posix()}'):
                dirs.remove(name)
        for name in names:
            src = Path(directory) / name
            if src.is_symlink():
                raise ValueError(f'Linked release input: {src}')
            rel = relative / name
            if excluded(f'{prefix}/{rel.as_posix()}'):
                skipped += 1
                continue
            dest = destination / rel
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, dest)
            copied += 1
    print(f'RELEASE_COPY prefix={prefix} files={copied} skipped_files={skipped}', flush=True)


def build_browser(source, output):
    source = source.resolve()
    hub = source / AURORA_HUB
    manifest_path = source / 'manifest.json'
    reviewed = json.loads(manifest_path.read_text(encoding='utf-8'))['files']
    prefix = AURORA_HUB.as_posix() + '/'
    entries = {}
    for entry in reviewed:
        if not entry['path'].startswith(prefix):
            continue
        raw = entry['path'].removeprefix(prefix)
        relative = PurePosixPath(raw)
        if (relative.is_absolute() or relative.as_posix() != raw or not relative.parts
                or any(part == '..' or '\\' in part or ':' in part for part in relative.parts)):
            raise ValueError(f'Unsafe Aurora Hub path: {raw}')
        if relative.parts[0] in {'_metadata', 'download-bridge', 'terminal-server', 'MCP_VESPER_MIGRATION.md'}:
            continue
        if excluded(raw):
            continue
        key = raw.casefold()
        if key in entries:
            raise ValueError(f'Duplicate Aurora Hub path: {raw}')
        path = hub.joinpath(*relative.parts)
        if not path.is_file() or path.resolve() != path.absolute():
            raise ValueError(f'Missing or linked Aurora Hub asset: {raw}')
        content = path.read_bytes()
        if len(content) != entry['bytes'] or hashlib.sha256(content).hexdigest() != entry['sha256']:
            raise ValueError(f'Unreviewed Aurora Hub asset: {raw}')
        entries[key] = (path, raw)
    manifest = json.loads(entries['manifest.json'][0].read_text(encoding='utf-8'))
    version = manifest['version']
    if manifest['manifest_version'] != 3 or not re.fullmatch(r'\d+(?:\.\d+){0,3}', version):
        raise ValueError('Invalid Aurora Hub release manifest')
    references = [
        manifest.get('background', {}).get('service_worker'),
        manifest.get('side_panel', {}).get('default_path'),
        manifest.get('action', {}).get('default_popup'),
        *manifest.get('chrome_url_overrides', {}).values(),
        *(file for script in manifest.get('content_scripts', [])
          for key in ('js', 'css') for file in script.get(key, [])),
        *(rule['path'] for rule in manifest.get('declarative_net_request', {}).get('rule_resources', [])),
    ]
    for file in filter(None, references):
        if file.casefold() not in entries:
            raise ValueError(f'Aurora Hub manifest points at a missing file: {file}')
    audit_private(hub, [path for path, _ in entries.values()])
    with ZipFile(output / f'Aurora-Hub-{version}.zip', 'w', ZIP_DEFLATED) as archive:
        for path, name in sorted(entries.values()):
            archive.write(path, name)


def prune(stage):
    stage = stage.resolve()
    temp = (Path(os.environ['LOCALAPPDATA']) / 'Temp').resolve()
    if not stage.is_relative_to(temp) or not (stage / 'Vesper.exe').is_file() or not (stage / 'runtime').is_dir():
        raise ValueError('Pruning is restricted to a temporary Vesper staging tree')
    report_path = stage.parent / (stage.name + '-release-filter.json')
    previous = json.loads(report_path.read_text()) if report_path.is_file() else {}
    removed = previous.get('paths', [])
    removed_bytes = previous.get('removed_bytes', 0)
    for path in files(stage):
        relative = path.relative_to(stage).as_posix()
        if excluded(relative):
            # Every target is an enumerated regular staging file, never a glob
            # or a recursive deletion of an installation/source directory.
            if not path.resolve().is_relative_to(stage):
                raise ValueError('Release path escaped staging')
            removed_bytes += path.stat().st_size
            path.unlink()
            removed.append(relative)
    # Do not include empty test/cache directory names through createallsubdirs.
    for directory, dirs, names in os.walk(stage, topdown=False):
        path = Path(directory)
        if path != stage and not any(path.iterdir()):
            path.rmdir()
    report = {'removed_files': len(removed), 'removed_bytes': removed_bytes, 'paths': removed}
    report_path.write_text(json.dumps(report, indent=2))
    print(json.dumps({k: v for k, v in report.items() if k != 'paths'}), flush=True)


def audit(stage):
    allowed_roots = {'vesper.exe', 'runtime', 'tools'}
    runtime_roots = {'pi', 'native', 'webview2-installer.exe',
                     'install-manifest.json', 'install-files.json', 'retired-files.json'}
    for path in stage.iterdir():
        if path.name.lower() not in allowed_roots:
            raise ValueError(f'Unexpected release root: {path.name}')
    for path in (stage / 'runtime').iterdir():
        if path.name.lower() not in runtime_roots:
            raise ValueError(f'Unexpected runtime component: {path.name}')
    for path in files(stage / 'tools'):
        relative = path.relative_to(stage / 'tools').as_posix().lower()
        if relative not in TOOL_FILES:
            raise ValueError(f'Unexpected installed helper: {relative}')
    audit_private(stage)
    bad = [p.relative_to(stage).as_posix() for p in files(stage) if excluded(p.relative_to(stage).as_posix())]
    if bad:
        raise ValueError(f'Development files in release payload: {bad[:10]}')
    ledger = stage / 'runtime/retired-files.json'
    if ledger.is_file():
        for entry in json.loads(ledger.read_text(encoding='utf-8'))['files']:
            rel = Path(entry['path'])
            if (rel.is_absolute() or '..' in rel.parts or not excluded(entry['path']) or
                    not re.fullmatch('[a-fA-F0-9]{64}', entry['sha256']) or (stage / rel).exists()):
                raise ValueError(f'Unsafe or current retired payload entry: {entry["path"]}')
    # Packaging/verification helpers are build-only, even if a future copy rule expands.
    for path in files(stage / 'tools'):
        if path.name.startswith(('test-', 'check-', 'build-', 'prepare-')):
            raise ValueError(f'Build helper in release: {path.name}')
    print('RELEASE_PAYLOAD_AUDIT_OK', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='action', required=True)
    cp = sub.add_parser('copy')
    cp.add_argument('source', type=Path)
    cp.add_argument('destination', type=Path)
    cp.add_argument('prefix')
    browser = sub.add_parser('build-browser')
    browser.add_argument('source', type=Path)
    browser.add_argument('output', type=Path)
    for action in ('prune', 'audit', 'audit-private'):
        sub.add_parser(action).add_argument('stage', type=Path)
    args = parser.parse_args()
    if args.action == 'copy':
        copy(args.source, args.destination, args.prefix)
    elif args.action == 'build-browser':
        build_browser(args.source, args.output)
    elif args.action == 'prune':
        prune(args.stage)
    elif args.action == 'audit-private':
        audit_private(args.stage)
    else:
        audit(args.stage)
