# Integration sources

`aurora/extensions/aihub/` is the reviewed source for the Aurora Hub browser
extension. The [Windows release build](../packaging/windows/README.md) checks
its files against `manifest.json` and produces a standalone `Aurora-Hub-<version>.zip`.
The Vesper Windows installer updates the native Rust app and MCP server.

The rest of `aurora/` and `mcp-gateway/` retain the separate Aurora and legacy
gateway source, tooling, and development fixtures. `gemini_full/` and
`gemini_status/` belong to independent development integrations. Runtime data,
credentials, workspaces, and logs belong outside these snapshots.

Use `python dev/tools/check_sidecars.py tmp/build/integration-sources-review` from the
repository root to stage the reviewed inventory in an empty directory and
verify its hashes, Python syntax, and private-file exclusions.
`dev/tools/stage_sidecars.py` records the initial snapshot process. Review
upstream changes against Vesper's browser bridge before updating the inventory.
