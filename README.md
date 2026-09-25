# vesper

A local-first AI workspace: one Rust binary that gives each user a chat with a
coding agent ([Pi](https://pi.dev)), a terminal, notes, a UI studio, tools,
web-AI relays and browser/VS Code integration, all on one database with one
permission system. Runs on Linux, Windows and macOS. Successor of Aurora.

- Backend: Rust (axum, tokio, sqlx/SQLite) in `crate/`
- Frontend: Preact + TSX in `ui/`
- Agent: the Pi CLI, driven over RPC, one isolated agent dir per user; a
  vesper extension inside Pi asks vesper's permissions before every tool

**Status:** dev only (served by Vite). Working: chat with Pi (per-user
lanes, native login, rename / pin / archive / drafts, usage metrics), one
permission system with live approvals and a rules screen, notifications,
built-in tools for Pi (web search / fetch, notes), terminal, scratchpad
(phase 1). Aurora's other features are being brought in (see
`docs/PORTING_PLAN.md` § What is left from Aurora); `docs/handoff-claude.md`
§10 has what is built and how it was verified.

## Quick start (development)

```bash
cd crate
~/.cargo/bin/cargo test        # backend tests
~/.cargo/bin/cargo run         # serves http://127.0.0.1:7780 (creates data/)
curl 127.0.0.1:7780/health

cd ../dev                      # in another terminal: the UI
npx vite --config ./vite.config.ts
# open http://localhost:1420 (app) or http://localhost:1420/preview.html (components)
```

`dev/start.sh` starts both. Data lives in `data/` (or `VESPER_DATA_DIR`).
The Pi CLI must be installed for the chat (`VESPER_PI_BIN` overrides
discovery); connect an AI provider from the chat's **Providers** panel.

## Docs

- [`docs/handoff-claude.md`](docs/handoff-claude.md) — start here: rules,
  what works, database, what's next.
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — modules, the mirror rule,
  the map of tabs, data flow, permissions.
- [`docs/PORTING_PLAN.md`](docs/PORTING_PLAN.md) — phases, what is left from
  Aurora, porting rules.
- [`docs/PORT_STATUS.md`](docs/PORT_STATUS.md) — every part of Aurora: ported,
  partly, left or dropped.

## Layout

```
crate/         Rust backend (migrations/ + src/)
ui/            TSX frontend
pi-extension/  TypeScript that runs inside Pi
extensions/    browser extensions copied from Aurora, being ported
dev/           developer tools (app + component gallery via Vite, DB viewer, ER diagram)
tools/         justfile (cross-platform build/test recipes)
data/          runtime data, git-ignored
docs/          documentation
node_modules   symlink to dev/node_modules
```

Aurora's archive (old docs, legacy stubs, experiments) lives in the parent
folder, `../deactivated/`, not in vesper.
