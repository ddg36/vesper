#!/usr/bin/env python3
"""Stage Aurora and MCP gateway sources under Vesper, without private data.

A source-export from Debian/WSL is historical Linux interoperability and
requires explicit --from-wsl. Native Windows uses --gateway-local instead.
This is not a runnable release and never stops active processes.
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import shutil
import subprocess
import tarfile
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
AURORA = ROOT.parent / "aurora"
DEST = ROOT / "dev" / "integration-sources"
GATEWAY_FILES = ("server_mcp.py", "mcp-control.sh", "start-mcp.sh", "README.md", ".env.example")
AURORA_DIRS = ("src", "scripts", "extensions", "ui")
EXCLUDED_DIRS = {
    ".git", ".venv", ".venv-windows", "__pycache__", "node_modules", ".tgrep",
    ".aurora-state", "user", "logs", "runtime", "cache", "tmp", "dist",
}
EXCLUDED_SUFFIXES = (
    ".bak", ".log", ".pyc", ".pyo", ".sqlite", ".sqlite3", ".db", ".db-wal",
    ".db-shm", ".tmp", ".swp", ".swo", ".zip", ".7z", ".exe", ".dll",
)
EXCLUDED_NAMES = {"nul", "auth.json", "service-token.txt", "credentials.json"}


def ignored(_directory: str, names: list[str]) -> set[str]:
    ignore = set()
    for name in names:
        lowered = name.lower()
        if (name in EXCLUDED_DIRS
                or lowered in EXCLUDED_NAMES
                or (name.startswith(".env") and name != ".env.example")
                or name.endswith(EXCLUDED_SUFFIXES)
                or name.startswith(".secret")):
            ignore.add(name)
    return ignore


def fetch_gateway(target: Path, distro: str, source: str) -> None:
    # Read only an explicit allowlist. Never transfer .env, logs, tokens, or venv.
    cmd = ["wsl.exe", "-d", distro, "--", "tar", "-C", source, "-cf", "-", *GATEWAY_FILES]
    result = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=35)
    if result.returncode:
        raise RuntimeError(f"WSL gateway export failed ({result.returncode}): {result.stderr.decode(errors='replace')[-500:]}")
    with tarfile.open(fileobj=io.BytesIO(result.stdout), mode="r:") as archive:
        members = archive.getmembers()
        if sorted(m.name for m in members) != sorted(GATEWAY_FILES):
            raise RuntimeError("Unexpected gateway tar members")
        for member in members:
            if not member.isfile() or member.name not in GATEWAY_FILES:
                raise RuntimeError(f"Unsafe gateway entry: {member.name}")
            source_file = archive.extractfile(member)
            if source_file is None:
                raise RuntimeError(f"Missing gateway entry: {member.name}")
            (target / member.name).write_bytes(source_file.read())


def manifest_files(target: Path) -> dict[str, object]:
    entries = []
    for file in sorted(target.rglob("*")):
        if not file.is_file():
            continue
        rel = file.relative_to(target).as_posix()
        if rel == "manifest.json":
            continue
        digest = hashlib.sha256()
        with file.open("rb") as stream:
            for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                digest.update(chunk)
        entries.append({"path": rel, "sha256": digest.hexdigest(), "bytes": file.stat().st_size})
    return {
        "version": 1,
        "description": "Vendored Aurora and app-base gateway sources. No personal state or runtime binaries.",
        "files": entries,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--distro", default="Debian")
    parser.add_argument("--gateway-source", default="/home/deml-lap/workspace/app-base")
    parser.add_argument("--gateway-local", type=Path, help="Reuse an already verified portable gateway snapshot")
    parser.add_argument("--from-wsl", action="store_true", help="Explicitly opt into the historical Linux/WSL source export")
    args = parser.parse_args()
    if not args.gateway_local and not args.from_wsl:
        parser.error("Native Windows staging requires --gateway-local; use --from-wsl only for legacy Linux sources")

    if not AURORA.is_dir() or any(not (AURORA / name).is_dir() for name in AURORA_DIRS):
        raise SystemExit(f"Aurora sources missing: {AURORA}")
    if (DEST / "aurora").exists() or (DEST / "mcp-gateway").exists():
        raise SystemExit("Sidecars already staged. Refusing to overwrite existing changes.")
    DEST.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".sidecars-stage-", dir=DEST) as temporary:
        temp = Path(temporary)
        aurora = temp / "aurora"
        gateway = temp / "mcp-gateway"
        aurora.mkdir()
        gateway.mkdir()
        for name in AURORA_DIRS:
            shutil.copytree(AURORA / name, aurora / name, ignore=ignored, symlinks=False)
        for name in ("requirements.txt", "requirements-audio.txt"):
            shutil.copy2(AURORA / name, aurora / name)
        (aurora / "config").mkdir()
        for name in ("mcp.toml", "extensions.toml", "workspaces.toml.example"):
            source = AURORA / "config" / name
            if source.exists():
                shutil.copy2(source, aurora / "config" / name)
        if args.gateway_local:
            if not (args.gateway_local / "server_mcp.py").is_file():
                raise SystemExit("Local gateway snapshot lacks server_mcp.py")
            shutil.copytree(args.gateway_local, gateway, ignore=ignored, dirs_exist_ok=True)
        else:
            fetch_gateway(gateway, args.distro, args.gateway_source)
        manifest = manifest_files(temp)
        # README.md already lives at DEST and is retained when sources are refreshed.
        readme = DEST / "README.md"
        if readme.is_file():
            contents = readme.read_bytes()
            manifest["files"].append({"path": "README.md", "sha256": hashlib.sha256(contents).hexdigest(), "bytes": len(contents)})
        (temp / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")

        # Install separately, only after both source trees and all hashes are complete.
        aurora.rename(DEST / "aurora")
        gateway.rename(DEST / "mcp-gateway")
        (temp / "manifest.json").rename(DEST / "manifest.json")
    print(f"Staged {len(manifest['files'])} source files in {DEST}")
    print(f"Total {sum(f['bytes'] for f in manifest['files']) / (1024 * 1024):.1f} MiB")
    print("Original runtimes and credentials unchanged.")


if __name__ == "__main__":
    main()
