#!/usr/bin/env python3
"""Read-only integrity, syntax and privacy checks for Vesper's integration source snapshots."""
from __future__ import annotations

import ast
import argparse
import hashlib
import json
import shutil
from pathlib import Path, PurePosixPath

ROOT = Path(__file__).resolve().parents[1] / "integration-sources"
REQUIRED = {
    "aurora/src/main.py",
    "aurora/src/mcp/protocol.py",
    "aurora/scripts/aurora_mcp_stdio.py",
    "aurora/extensions/aihub/manifest.json",
    "aurora/requirements.txt",
    "mcp-gateway/server_mcp.py",
    "mcp-gateway/mcp-control.sh",
    "mcp-gateway/start-mcp.sh",
    "mcp-gateway/.env.example",
    "README.md",
}


def main(stage: Path | None = None, source_root: Path = ROOT) -> None:
    # The development tree may contain sidecars used by other projects.
    # Install only the reviewed, checksummed snapshot, never stray backups,
    # bytecode, test credentials or unreviewed companion additions.
    source = source_root.resolve()
    if stage is not None:
        if stage.exists() and any(stage.iterdir()):
            raise SystemExit("Sidecar staging directory must be empty")
        stage.mkdir(parents=True, exist_ok=True)
        source_data = json.loads((source / "manifest.json").read_text(encoding="utf-8"))
        paths = [entry["path"] for entry in source_data["files"]]
        if len(set(paths)) != len(paths):
            raise SystemExit("Duplicate paths in sidecar manifest")
        for relative in paths:
            rel = PurePosixPath(relative)
            if (rel.is_absolute() or not rel.parts or
                    any(part in ("", ".", "..") or ":" in part or "\\" in part
                        for part in rel.parts) or relative == "manifest.json"):
                raise SystemExit(f"Unsafe sidecar manifest path: {relative}")
            original = source.joinpath(*rel.parts)
            if (not original.is_file() or
                    not original.resolve().is_relative_to(source) or
                    original.is_symlink()):
                raise SystemExit(f"Missing or unsafe manifest entry: {relative}")
            target = stage.joinpath(*rel.parts)
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(original, target)
        shutil.copyfile(source / "manifest.json", stage / "manifest.json")
    root = stage if stage is not None else source
    manifest = root / "manifest.json"
    data = json.loads(manifest.read_text(encoding="utf-8"))
    expected = {entry["path"]: entry for entry in data["files"]}
    actual = {p.relative_to(root).as_posix(): p for p in root.rglob("*") if p.is_file() and p != manifest}
    if missing := REQUIRED - actual.keys():
        raise SystemExit(f"Missing required staged files: {sorted(missing)}")
    if set(expected) != set(actual):
        raise SystemExit(f"Manifest mismatch: missing={sorted(set(expected) - set(actual))[:8]}, extra={sorted(set(actual) - set(expected))[:8]}")

    parsed = 0
    for relative, path in actual.items():
        entry = expected[relative]
        contents = path.read_bytes()
        if len(contents) != entry["bytes"] or hashlib.sha256(contents).hexdigest() != entry["sha256"]:
            raise SystemExit(f"SHA-256 mismatch: {relative}")
        name = path.name.lower()
        if ((name.startswith(".env") and name != ".env.example")
                or name in {"service-token.txt", "auth.json", "credentials.json"}
                or path.suffix in {".db", ".sqlite", ".pyc", ".pyo"}):
            raise SystemExit(f"Private/runtime file unexpectedly staged: {relative}")
        if path.suffix == ".py":
            ast.parse(contents, filename=relative)
            parsed += 1

    gateway = actual["mcp-gateway/server_mcp.py"].read_text(encoding="utf-8")
    for expected_marker in ("MCP_GATEWAY_BEARER_TOKEN", "AURORA_MCP_TOKEN_FILE", "MCP_GATEWAY_PORT"):
        if expected_marker not in gateway:
            raise SystemExit(f"Gateway portability/security marker missing: {expected_marker}")
    if "/mnt/c/Users/Administrator/" in gateway:
        raise SystemExit("Gateway still points at a developer-specific token path")
    json.loads(actual["aurora/extensions/aihub/manifest.json"].read_text(encoding="utf-8"))
    print(f"OK: {len(actual)} staged files, {parsed} Python modules parsed, hashes and privacy checks passed")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage", nargs="?", type=Path)
    parser.add_argument("--source", type=Path, default=ROOT)
    args = parser.parse_args()
    main(args.stage, args.source)
