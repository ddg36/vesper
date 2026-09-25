# vesper — agent handoff

> Read this file first, before touching any code. It is the single entry point
> for any agent (Claude or other) working on vesper. Keep it current: when you
> finish a unit of work, update **§10 Where we are**, **§11 What's next** and
> append to **§14 Log**. If something here contradicts the code, the code wins
> and this file must be fixed in the same change.

Last updated: 2026-09-24

**Where to pick up:** the chat port board [`AI_CHAT.md`](AI_CHAT.md) (Aurora's whole chat, rebuilt from the basics; all but voice (§5), duo and cloud (§8, with the cloud shim) done in session 11), then §11 → "Next session starts here" (UI Studio's Drawing and Code tools, vesper's Pi extension in Pi's home). What was done last: §14, Session 10 (deleting chats, Pi Sessions, names from Pi, reading a session without a row, message bubbles and actions, Canvas, Lightbox). What works and
how it was verified: §10. What of Aurora is ported, partly ported or left,
piece by piece: [`PORT_STATUS.md`](PORT_STATUS.md).

---

## 1. What vesper is

vesper is a **local-first AI workspace**: one Rust binary that runs on the
user's machine and gives them a chat with a coding agent (Pi), notes, a UI
studio, tools, web-AI relays and a browser/editor integration — all sharing
one database, one permission system and one identity model.

- **Backend**: a single Rust binary (`vesper`, axum + tokio + SQLite).
- **Frontend**: Preact + TSX, served by the backend in production, by Vite in dev.
- **Agent**: [Pi](https://pi.dev) (`@earendil-works/pi-coding-agent`), an external
  Node CLI that vesper drives over RPC. Pi owns conversations, skills and its
  own settings; vesper owns identity, lanes, permissions and UI.
- **Clients**: the app, a browser side panel, a browser extension (web-AI
  relays), VS Code, MCP clients. All are sessions of one user.
- **Multi-user, one Pi**: several vesper profiles can use one install; every vesper row is owned (notes, appearance, rules, chat metadata...). Pi is **one per OS account** (`~/.pi/agent`), shared by every profile: the OS account is the real security boundary (anyone with a terminal on it runs the same Pi), so vesper never pretends to isolate Pi's data. A person who needs privacy uses their own OS account (own Pi, own vesper).
- **Cross-platform**: Linux, Windows and macOS. Ships as `.exe` / AppImage / app.

## 2. vesper and Aurora

vesper is the successor of **Aurora** (`../` — the parent folder, Python +
htm JS). Aurora is **inoperative** and is kept only as a **quarry of useful
code and hard-won lessons**, not as a spec:

- Take what works, **evolve it**, and fix its structural mistakes. Never copy
  Aurora's shape just because it existed.
- Aurora's recurring failures, all fixed by design in vesper: global state
  with no owner, config scattered in loose key/value blobs, silent overwrite
  on concurrent edits, state kept only in memory or browser storage,
  permissions that asked all the time, a fake "system user", Python + JS
  glue everywhere, Spanish/English mix.
- `vesper/` is its **own git repository** (Aurora's `.gitignore` ignores it).
  No commit has been made yet — commits happen only when the user asks.

## 3. Non-negotiable rules

| Rule | Meaning |
|---|---|
| **Rust backend** | Everything server-side is Rust in `crate/`. No Python and no Node in the backend. |
| **TSX frontend** | `ui/` is 100% TypeScript/TSX (Preact). No plain JS, no htm, no `globalThis.html`. |
| **No Python** | vesper never depends on Python at runtime, build time or for any feature (audio/music included: Rust `rodio` does it). Aurora-era Python helpers live in `../deactivated/experiments/`, outside vesper. |
| **English everywhere** | Code, comments, identifiers, DB tables/columns/values, error codes, commit messages and agent docs are English. User-visible text goes through i18n (`ui/src/locales/*.json`), never hardcoded. Accepted exception until ported: `extensions/` (Aurora JS, §11.3). |
| **Cross-platform** | No `sudo`, no distro package commands, no hardcoded `/` or `:` separators, no Linux-only paths. Use `PathBuf`, `std::env::split_paths`, `cfg(windows)`. Scripts in `dev/` are conveniences; the product must not need them. |
| **Pi owns its extensibility** | Extensions, skills, packages, prompt templates, presets, subagents, `SYSTEM.md` / `AGENTS.md`: Pi's own mechanisms, never re-implemented in vesper (decided with the user 2026-09-24). vesper only installs / shows / edits them where Pi keeps them, and adds what Pi cannot do alone: users, shared permissions, per-chat workspaces, multi-device UI. vesper's own Pi extension (permission gate, control channel) stays, loaded so every `pi` of the user gets it (subagents too, §11). |
| **Pi owns its content** | Pi keeps conversations, login, models, settings, `SYSTEM.md`, extensions and skills in its own home (`~/.pi/agent`, sessions in one folder per working directory) — the same home the terminal's Pi uses. vesper never copies them and never gives Pi another home: it reads them (chats = Pi's sessions of the chat's folder) and stores only pointers and its own layer (title, pinned, draft, mode, folder). Decided with the user 2026-09-24. |
| **Server is the source of truth** | Anything the user expects to find on another device (where they were, drafts, undo, extension config) lives in the DB. Browser storage is only for cosmetic, disposable state. |
| **Owned data** | Every user row references `users(id) ON DELETE CASCADE`. No global user data. |
| **Airbag** | An optional feature that fails to init lands in `BROKEN_FEATURES` (visible in `/health`) and never takes vesper down. The DB is not optional: without it vesper exits with a clear error. |
| **Secure defaults** | Loopback bind by default (LAN access needs §11.11 first); only token hashes stored; secrets outside the DB; one permission system; when in doubt ask, never allow by accident (no matching rule = ask; vesper unreachable = Pi blocks the tool). |
| **Minimal code** | Smallest change that is correct. Reuse before writing. Mark deliberate shortcuts with a `ponytail:` comment naming the ceiling and the upgrade path. Leave one runnable test for non-trivial logic. |

## 4. Architecture

```
            ┌──────────── clients (all are `sessions` of one user) ─────────────┐
            │ app · sidebar · browser extension (relays) · VS Code · MCP · Pi   │
            └──────────────────────────────┬─────────────────────────────────────┘
                                           │ HTTP + WebSocket + SSE (axum)
┌──────────────────────────────── vesper (one Rust binary) ─────────────────────────┐
│ api/        /health, /api/{auth,pair,approvals,events,permissions,notifications,   │
│             tools} + every feature's own routes                                    │
│ state.rs    AppState { db, pi: Arc<PiManager>, system_token_hash, hub }            │
│ core/       paths · auth · sessions · chats · permissions · approvals · hub ·      │
│             notifications · tasks · audit · shell · config · discovery             │
│ pi/         engine: PiManager (one lane per user+chat, watch_lane, reaper,         │
│             restart_user, reload_all) → PiProcess (JSONL) · control · usage        │
│ tools/      built-in tool registry (web.*, notes.*): validate → gate → tool_runs   │
│ features/   tabs, mirror of ui/src/modules/ (airbag + routes /api/<tab>/ each):    │
│             ai_chat/chat (on pi/), terminal (on terminal/), scratchpad             │
│             (ui-studio: UI only so far, visual phase)                              │
│ terminal/   PTY engine (portable-pty)          audio/  rodio engine (optional)     │
│ db/         sqlx pool + migrations (crate/migrations/*.sql)                        │
└───────────────┬───────────────────────────────────────────┬────────────────────────┘
                │ spawn per lane                             │
        ┌───────▼─────────┐                          ┌──────▼──────────┐
        │ Pi (Node CLI)   │  PI_CODING_AGENT_DIR =   │ SQLite (WAL)    │
        │ --mode rpc      │  ~/.pi/agent (Pi's own)  │ data/db/vesper.db│
        │ + pi-extension/ │                          └─────────────────┘
        └─────────────────┘
```

**Opening a chat:** its history is read straight from Pi's `.jsonl`
(`GET /api/ai-chat/chats/:id/entries`, ~15 ms) and shown at once; the view
attaches to Pi for what is live. The chat's Pi runs in the chat's folder
(`chats.workspace`, else the person's default), so Pi finds that project's
`AGENTS.md` / `.pi/` and keeps the session in its own per-folder sessions.

**A chat turn:** UI → `/api/ai-chat/ws` `attach` → `PiManager::lane(user, chat)` +
`ensure_session` → `{"type":"pi","command":{"type":"prompt",...}}` (allowlisted
by `pi_operations`; `ensure_bound` first switches the chat's `.jsonl` back in
if Pi died or respawned) → Pi streams events → the bridge forwards them
**untranslated** (`pi_event`, Pi's own schema) to every attached client of
that chat. `pi::watch_lane` follows every lane, attached or not: answers
`confirm` dialogs from the rules, notifies "Pi is waiting for you" /
"Pi stopped unexpectedly", writes one `pi_usage` row per run, feeds the idle
reaper.

**Every tool Pi runs:** Pi's `tool_call` → the vesper Pi extension
(`pi-extension/permissions.ts`) → `POST /api/permissions/check` with its
`VESPER_TOKEN` (the lane's `pi` session: same user, chat from the session label)
→ `core::permissions::check` (risk from `pi_tool_risk`, most specific rule wins,
deny wins ties; when the rules say ask, the chat's mode — manual / edit /
auto / bypass, the chat's own or the person's default — may allow it)
→ allow / deny / ask: an approval +
`approval_requested` on `/api/events` for every device → the person answers
`POST /api/approvals/:id` (optionally "always / never in this chat" → a
`remembered` rule for that tool at that risk; high risk and `confirm` stay
exact) → the extension, polling `/api/permissions/approvals/:id`,
runs or blocks it. vesper unreachable → the hook throws → Pi blocks the
tool.

**vesper's own tools** (`vesper_web_fetch`, `vesper_notes_append`...): registered
in Pi by `pi-extension/tools.ts` from `GET /api/tools`; the hook lets catalog
names through, and the gate happens where they run: `POST /api/tools/:name/run`
→ `tools::run` (schema validation → permission check with scope `tool` and the
real resource, e.g. the URL → `tool_runs` row, Pi's tool call id as
`request_id` so a retry is not run twice).

**Live state on every device:** a change is written to the DB, then the hub
publishes a wake-up on the user's `/api/events` (SSE): `approval_*`,
`permissions_changed`, `notifications_changed`, `chats_changed`, `note_changed`.
Clients reload the truth from the API; the browser opens one EventSource
for all modules (`ui/src/events.ts`).

**Mirror rule:** `crate/src/features/<tab>/` ⇄ `ui/src/modules/<tab>/` (snake_case
vs kebab-case, same base name); each UI tab has `scripts/` (state) and `view/`
(components built from `ui/components/basics/`; Aurora's UI code is not
ported). Backend-only modules (`core`, `pi`, `db`, `api`, `terminal`, `audio`,
`tools`, `llm`, `agentic`) have no tab. **The map of tabs is
`docs/ARCHITECTURE.md` § Tabs**: 2 frame modules, 20 tabs, 9 sub-features with
folders (+2 planned), and the Aurora modules left out on purpose. The
mirror is complete (22 folders each side). Built so far: frame (navbar with
approvals strip + bell, home login), `ai-chat/chat`, `terminal`, `scratchpad`,
`settings` (permission rules, devices, appearance), `ui-studio` (visual
phase: workspace, Constructor, the component gallery, blueprints); `music`
has a backend stub; the rest are placeholders pointing at their Aurora
origin.

## 5. Layout

```
vesper/
├── crate/                Rust backend (Cargo package `vesper`)
│   ├── migrations/       0001..0014 *.sql — the only source of the DB schema (all run on the real DB: frozen, §6)
│   └── src/              see §7
├── pi-extension/         TypeScript loaded INSIDE Pi (`--extension`): vesper-session-control.ts
│                         (entry: control channel) + permissions.ts (tool gate) + tools.ts (vesper's
│                         tools as native Pi tools) + one module per control concern
├── extensions/           browser extensions from Aurora (plain JS, Spanish): aihub renamed vesper, on :7780, pairs by code; the rest of its API not ported
│   ├── aihub/            web-AI relays, vigilia, side panel, CDP delivery (background.js: 8.2k lines, 359 KB)
│   └── suno-fix/         Suno extension
├── ui/
│   ├── src/              shell: main.tsx, App.tsx, api.ts, socket.ts, events.ts, appearance.ts, navigate.ts,
│   │                     i18n.ts, locales/, app.css; modules/<tab>/{scripts,view}
│   ├── vesper-globals/   tokens.css (day / night, everything derived from the accent), ui.css (entry + reset)
│   ├── components/       basics/ (62 with layout/, each with demo.tsx) · complex/{ornaments,backgrounds,skins}/ (§8)
│   └── blueprints/       UI Studio blueprints: a view's variant as edits (docs/UI_STUDIO.md); applied/ once kept
├── dev/                  developer tools only, never data
│   ├── db/               view-db.sh, db-diagram.sh, vesper-db.desktop
│   ├── check.mjs         the whole verification in one command (§9)
│   ├── blueprints.ts     Vite plugin: `?bp=<name>` pages with a blueprint's edits in memory; apply / revert / check
│   ├── blueprint.ts      the same three from the command line
│   ├── start.sh          Vite :1420 + cargo watch (bash, dev only)
│   ├── index.html        the app (imports /ui/src/main.tsx); the component gallery is its UI Studio tab
│   └── vite.config.ts    proxies /api (HTTP + WebSocket) → 127.0.0.1:7780; fs.allow = dev/ + ui/ only
├── data/                 runtime data, git-ignored (VESPER_DATA_DIR moves it)
│   ├── db/vesper.db      the real database (created on first run)
│   ├── pi/<user>/agent/  unused since 2026-09-24 (Pi runs on ~/.pi/agent); holds 12 old test sessions
│   ├── workspaces/<user>/ default Pi and terminal cwd when the user has no workspace_root
│   └── secrets/          system.token (0600, created on first run); per-user MCP env files (planned)
├── docs/                 handoff-claude.md (this), ARCHITECTURE.md, PORTING_PLAN.md, PORT_STATUS.md, UI_STUDIO.md, AI_CHAT.md
├── tools/justfile        cross-platform build/test recipes
└── node_modules          symlink to dev/node_modules
```

Aurora's archive is NOT inside vesper: old vesper docs, legacy stubs and
experiments are in the parent folder, `../deactivated/` (`docs-legacy/`,
`legacy-stubs/`, `experiments/`).

Environment variables read by vesper: `VESPER_DATA_DIR` (data root),
`VESPER_ADDR` (bind address, default `127.0.0.1:7780`), `VESPER_PI_BIN` (Pi
CLI path), `VESPER_PI_EXTENSION` (entry `.ts` of the vesper Pi extension;
dev default `<vesper>/pi-extension/vesper-session-control.ts`),
`VESPER_SHELL_READONLY`, `RUST_LOG`.
Set by vesper for each Pi process (`pi::launch_spec`):
`PI_CODING_AGENT_DIR` (Pi's own home, `core::paths::pi_home()`: the one set
for vesper, else `~/.pi/agent`), `VESPER_TOKEN` (the lane's
`pi` session), `VESPER_URL` (`core::paths::local_url()`, always loopback),
`PATH` (plus the dirs of the discovered `pi` / `node`). Read by the Pi
extension: `VESPER_PI_PACKAGE_DIR` (overrides where Pi's own package is).

## 6. Database

SQLite through `sqlx` (WAL, `foreign_keys=ON`, `busy_timeout=5s`,
`synchronous=NORMAL`). `db::open(url)` creates the file and runs every
migration in `crate/migrations/` on startup.

### Conventions
- English snake_case identifiers and values; timestamps are **unix ms**, suffix `_at`.
- JSON in `TEXT` columns, always guarded by `CHECK (json_valid(...))`.
- Enumerations are `CHECK (x IN (...))`; invalid states are unrepresentable.
- IDs: `users.id` is `INTEGER`; everything else is `TEXT` (UUID or a stable logical key).
- i18n: catalogs keep an English fallback and are localized by id; notifications
  store `message_key` + `params`; trigger errors are stable codes
  (`studio.revision_conflict`, `forge.version_immutable`, `appearance.foreign_theme`...).
- New users get defaults from `AFTER INSERT ON users` triggers (3 permission
  rules, `user_appearance`, all `user_extensions`).
- **Migration rule:** a migration that has run against a real DB is frozen;
  changes go in a new file. **The real DB exists since 2026-09-23**
  (`data/db/vesper.db`, the user's profile lives there): **0001–0014 have
  run against it and are frozen**. Every schema change is a new `0015_*.sql`
  onward. (In dev, the
  user may still choose to delete `data/db/` and start over; never do it
  without asking.)

### Schema (36 tables, 16 triggers)

| Migration | Tables | Purpose |
|---|---|---|
| `0001_core` | `users`, `sessions`, `app_state`, `user_settings`, `pi_resource_types`, `pi_resources`, `chats`, `events`, `approvals`, `tasks` | People (with `locale`, `timezone`); one hashed token per client session; Pi catalog (13 resource types) and index of what exists (paths only); chats as vesper's layer over a Pi session (`pi_session_id`, title, lineage, pinned, draft); append-only audit log; approvals; runtime tasks. |
| `0002_notes` | `notes`, `note_blocks`, `note_runs`, `note_history`, `note_files`, `note_search` (FTS5) | Scratchpad: one row per block (AI and user edit different blocks without colliding), per-note revision, block provenance (`source_chat_id`, `source_entry_id`) and last editor session, notebook runs, server-side undo/redo grouped by action, accent-insensitive search kept in sync by triggers. `notes.chat_id` is UNIQUE (a note has its own thread). |
| `0003_pi_control` | `pi_settings_catalog` (68), `pi_operations` (59), `pi_usage` | Everything vesper can do to Pi and through which channel (`rpc` 33, `extension` 15, `file`, `package`, `process`, `ui`), with the 24 slash commands; the Pi settings catalog (from Pi docs) to render a settings UI — values stay in Pi's `settings.json`; per-turn usage metrics (tokens, cost, context). |
| `0004_continuity` | `user_context` | Where the user was (view, chat, note, block, from which session) → "continue from desktop" on any device. |
| `0005_forge` | `forge_packages`, `forge_versions` | Personal forged tools. Versions are immutable (trigger), only an approved version of the same package can be active (triggers), approval is tied to the code hash, retiring the active version deactivates it. Code lives in `data/forge/`. |
| `0006_permissions_mcp` | `permissions`, `mcp_servers`, `mcp_tools` (+ `approvals.permission_id`) | One permission system: rule = scope + target glob + resource glob + client + chat + risk → allow/ask/deny; most specific wins, deny wins ties; answered prompts can become `remembered` rules. MCP client servers per user (secrets never in the DB, only `env_keys` names) and a tools cache. |
| `0007_notifications` | `notifications` | Notification center: level (`action`/`problem`/`info`), i18n key + params, link, buttons, dedup with `occurrences`, auto-resolved when its approval is answered on any device. |
| `0008_studio` | `studio_artifacts`, `studio_revisions` | UI Studio components/pages/whiteboards, personal, immutable revisions with optimistic concurrency enforced by trigger (only `current_revision + 1` is accepted). |
| `0009_appearance` | `themes` (32 built-in), `user_appearance` | Theme catalog as the single source of truth (tokens JSON, hex-validated), per-user appearance (theme, mode, background, auto theme schedule, external accent for VS Code/extension). A personal theme can only be used by its owner. |
| `0010_extensions_relay` | `extensions` (6), `user_extensions`, `endpoints`, `tool_runs`, `quick_prompts` (15) | Per-user extension config (relay, bold, youtube, suno, sidebar, vscode). Relay endpoints: logical identity of each web-AI surface separated from its physical `tab_id` — how 5–6 ChatGPT tabs coexist — with per-endpoint tool delay, auto-continue and pending steering attachment. `tool_runs`: idempotency (`request_id`) and recent history; the full result is kept only until delivered. Built-in quick prompts. |
| `0011_terminal` | `terminal_sessions` | Terminal tab: one record per session a user opened (title, mission, next action, shell, cwd) and how it ended (`running` / `exited` + code / `closed` / `interrupted` on startup); `parent_id` links a reopened session to the one it came from; newest 200 per user kept. The live PTY is in memory. |
| `0012_vesper_theme_and_skin` | (+ `user_appearance.skin`) | Built-in theme `vesper` (#c2182a, accent only) as the default: untouched `aurora` rows moved to it, new users start on it (trigger recreated). `skin` = interface skin id (`default`, `gothic`…; the catalog is UI code). The column default of `theme_id` stays `aurora` (SQLite cannot alter it): deleting a personal theme falls back to it. |
| `0013_chat_mode` | (+ `users.chat_mode`, `chats.mode`) | Chat modes (`manual` / `edit` / `auto` / `bypass`): what Pi may do without asking when the rules say ask. The person's default on `users`, a chat's own on `chats` (NULL = the default). |
| `0014_chat_workspace` | (+ `chats.workspace`) | The folder a chat's Pi works in (its cwd) and what "inside the workspace" means for its permissions; NULL = `users.workspace_root`. Chosen while the chat is empty, fixed after. |

### What is deliberately NOT stored
Pi conversation content (it is in Pi's `.jsonl`), web-AI conversation content
(it is on the provider's site), secrets (`data/secrets/`), relay heartbeats
(memory; only state changes are written), UI strings (locale files), the
background scene catalog and built-in tool definitions (code).

### Known DB follow-ups
- Pruning jobs are needed for append-heavy tables: `events`, `tool_runs`
  (and its `pending_result`, kept for `request_id` replay),
  `note_runs`, `note_history`, `pi_usage`, resolved `notifications`.
- `chats.model` is a display snapshot; the truth is Pi's `get_state`.
- `pi_resources` session paths are relative to Pi's home. Chats bound before
  2026-09-24 point at sessions of the old per-profile dirs (`data/pi/`), so
  they open empty; the chat list built from Pi's sessions (§11) replaces
  that binding.
- Permission resolution exists (`core/permissions`); extension config
  validation and MCP secret files are application code that does not exist
  yet.
- `tasks` rows exist but nothing executes them yet.

Tools: `dev/db/view-db.sh` (DB Browser for SQLite, read-only by default,
`--schema` rebuilds a preview DB from the migrations) and
`dev/db/db-diagram.sh` (ER diagram in the browser, arrows go column → column).

## 7. Backend code (`crate/src/`)

| Module | Status | Notes |
|---|---|---|
| `main.rs` | ✅ | Opens the DB (exit if it cannot); cleans up what no restart survives (running tasks → interrupted, stale `pi` sessions revoked, running terminal records → interrupted, pending `permission` approvals → expired: their waiter died); prepares the system token; builds `AppState` (the hub is created first and shared with `PiManager`); starts the idle-Pi reaper (every minute, 15 min quiet); serves on `core::paths::listen_addr()`. Shutdown on Ctrl+C **and** SIGTERM: stops every Pi, then gives open SSE / WebSocket connections 3 s (`SHUTDOWN_GRACE`) and exits anyway (they never hang up on their own). |
| `state.rs` | ✅ | `AppState { db, pi, system_token_hash, hub }`. |
| `api/` | ✅ | Cross-cutting routes only; also mounts `features::router()`. `/health`; `auth` (`/api/auth/{profiles,login,logout,me}`, `me` returns the caller's `session_id`); `pair` (`/api/pair`, `/api/pair/:id`); `approvals` (`/api/approvals`, `/:id` answer `{approved, remember?}`); `events` (`/api/events`, SSE of the hub, app / sidebar, Origin guard, starts with a `ready` comment so proxies release the headers at once); `permissions` (`/check` and `/approvals/:id` for Pi sessions; `/rules`, `/rules/:id` PATCH / DELETE for app / sidebar); `notifications` (list open, `/:id/read`, `/:id/dismiss`; app / sidebar); `tools` (`GET /api/tools`, `POST /api/tools/:name/run`; for the `extension` client also Pi's own `read` / `bash` / `edit` / `write` / `grep` / `find` / `ls`: gated with scope `pi` and `pi_tool_risk` like Pi's model, run by the user's chat-less lane through `pi::control::run("run-tool")`, 16 min). `Caller` extractor (Bearer or `vesper_session` HttpOnly cookie); `System` extractor (system token). Host guard (DNS rebinding) while bound to loopback. Errors are `{error: code, detail?}` (`ApiError::new` is `pub(crate)` so features return their own codes). `/health` carries `started_at` (the process start: `dev/check.mjs` tells a backend running older code than `crate/`). |
| `features/` | 🟡 | `Feature` trait (id, name, init, routes) + airbag; `features::router()` mounts the routes of every feature that inits. Built: `ai_chat/chat`, `terminal`, `scratchpad`; `music` (always built; the `music` cargo feature gates only the rodio engine). The rest are placeholders (map: ARCHITECTURE § Tabs). |
| `db/` | ✅ | `open()` + migrations; `db::testing::TestDb` helper for tests. |
| `core/paths` | ✅ | `data_dir()` (`VESPER_DATA_DIR`, dev default `<vesper>/data` via `dev_root()`), `db_file()`, `secrets_dir()`, `pi_extension()`, `listen_addr()`, `local_url()` (how Pi reaches vesper), `user_workspace()` (`users.workspace_root` or `data/workspaces/<user>`). `pi_home()` (Pi's own home: `PI_CODING_AGENT_DIR` or `~/.pi/agent`), `home_dir()`, `workspace(user, chat)` (the chat's folder, else `user_workspace`; a chosen folder that is gone is `chat.workspace_missing`, never recreated). |
| `core/sessions` | ✅ | Create (token returned once, SHA-256 stored, `hash_token`), `resolve` token → `Caller` (touches `last_used_at` at most once a minute), revoke, revoke stale `pi` sessions. |
| `core/auth` | ✅ | System token file; profiles (first one is free, then only a logged-in app / sidebar creates more); login with optional argon2 password, 30-day app sessions; pairing = approval + notification, token handed out once; pairing by one-time code (`create_pair_code`, `redeem_pair_code`: an `approvals` row `session.pair_code` born approved, code hash in `command`, 10 min, consumed like a pairing), `devices` / `revoke_device` (paired clients only). Routes `/api/pair/code`, `/api/pair/redeem`, `/api/auth/devices[/:id]`; `devices_changed` on the hub. |
| `core/permissions` | ✅ | The one permission system over `permissions` (0006). `resolve` (every matching rule competes; specificity chat 64 > client 32 > scope 16 > exact target 8 > target glob 4 > resource 2 > risk 1; deny wins ties; no match = ask); `glob_match`; `remember` (one `remembered` rule per capability); `decide` (rules only, audited, no approval); `check` (decide, or open an approval + notification + hub event; too big to show = refused); `check_and_wait` (poll the approval every 500 ms); `pi_tool_risk` (read / ls / grep / find low; edit / write low inside the workspace, high outside; bash / powershell medium, high when `core/shell` calls it destructive); `client_command_risk` (what a person's client sends Pi: `bash`; `export*` to a path; `resources` package install / update high, remove medium; `trust` with a `decision: true` and `default-project-trust = always` high; the rest not gated); `confirm_request` (a Pi extension's `confirm` as scope `pi`, target `confirm`, resource = exact title + message, risk medium); rules for the Settings screen: `list_rules`, `set_rule_decision`, `delete_rule` (the three `default-*` rules can change, not go). `remember` covers the tool at that risk in that chat (high risk and `confirm` stay exact). `decide` applies the chat's mode when the rules say ask (`chat_mode`: the chat's `mode`, else `users.chat_mode`; manual / edit = edit + write / auto = not high / bypass; never a `confirm`; only requests made in a chat; a deny rule still denies). |
| `core/notifications` | ✅ | `create` (i18n key + params, actions, link, `dedup_key` → `occurrences` on the same open alert), `notify` (+ `notifications_changed` on the hub), `resolve_key`, `list_open` (approvals left out: the strip answers them), `update` (read / dismiss). |
| `core/hub` | ✅ | Per-user broadcast of live events (served by `/api/events`); a wake-up channel only, the DB stays the truth. |
| `core/chats` | ✅ | Create, `list(archived)`, ownership, `update(ChatPatch{title, pinned, draft, archived})` (a draft does not move the chat up the list); `session_path` / `bind_session`: the chat's Pi `.jsonl` lives in `pi_resources`, one chat per session. `mode` and `workspace` columns (0013, 0014) in `Chat` / `ChatPatch` ("" = back to the default); a new chat starts in the folder of the last one; `recent_workspaces`. |
| `core/approvals` | ✅ | DB-backed; validation, TTL 30 min, max 32 active per user, errors as codes; other users' approvals read as not found; `expire_orphans` at startup. |
| `core/tasks` | ✅ | DB-backed records; max 4 active; `normalize_origin`; `mark_interrupted` at startup. Execution not implemented. |
| `core/audit` | ✅ | Appends to `events`; keeps `meta` valid JSON when truncating. |
| `core/shell`, `core/config` | ✅ | Command segmentation and guard rails; sees through wrappers (`sudo rm` is destructive). Known gap: option values of wrappers (`sudo -u bob rm`). |
| `core/discovery` | ✅ | `find_pi()`, `find_node()` (Node ≥ 20.10; nvm / fnm / volta / bun; falls back to bun). Windows `pi.cmd` not handled yet. |
| `pi/process` | ✅ | One Pi child in RPC mode: strict LF JSONL framing (never splits on U+2028), id → response, events broadcast, pending waiters bound to the process generation, respawn on demand, BrokenPipe retry, orderly stop. `vesper_process_exit` carries `expected` (true when `stop()` ended that generation, false = a crash). |
| `pi/mod` | ✅ | `launch_spec` (`PI_CODING_AGENT_DIR` = Pi's own home, no `--session-dir` so Pi keeps sessions per folder, `--extension`, `VESPER_TOKEN`, `VESPER_URL`, PATH sharing, node for node scripts). `PiManager` (holds the hub): lanes per (user, chat), each with its own `pi` session; `restart_user` (stops every lane of a user; each respawns on its next command), `reap_idle` (stops Pis quiet for longer than N ms, never in a run or with an open dialog), `stop`, `stop_all`. `Lane`: process generation its chat session is bound to, open dialogs, `last_active`, `busy`. `watch_lane` (one task per lane, holds it weakly): confirm dialogs answered from the rules; "Pi is waiting for you" notification per open dialog (closed on answer, timeout or exit); "Pi stopped unexpectedly" on a crash; `busy` / `last_active`; one `pi_usage` row per `agent_end`. The lane's cwd is `paths::workspace(user, chat)` (a missing folder is `LaneError::WorkspaceMissing`). `reload_all` makes every idle running Pi reload its resources (after a `SYSTEM.md` save). |
| `pi/models` | ✖ | Removed 2026-09-24: it seeded per-profile copies of `models.json`; Pi now runs on its own home, whose `models.json` is Pi's (edit it there or through Pi). |
| `pi/control` | ✅ | The extension's control channel (`run`: `prompt "/vesper-session-control {json}"` → the `setStatus` reply with our requestId, per-call deadline); used by the chat bridge and by relay tool runs. |
| `pi/usage` | ✅ | `of_run` sums a run's assistant messages (tokens, cache, cost, tool calls, last provider / model); `record` writes `pi_usage` with the context from `get_session_stats` and the duration from `agent_start`. `thinking` stays NULL. |
| `tools/` | ✅ | Built-in tool registry. `Tool { name, description, input_schema, risk(args) → (risk, resource), run(ToolCtx, args) }`; `schema::validate` (JSON-schema subset: object / required / additionalProperties / array / string lengths / enum / number ranges); `run` = validate → `run_gated` (shared with Pi's tools for relays: replay, permission check with the given scope / risk / resource, `tool_runs` row, deadline) (source pi / relay / mcp / vscode; app and sidebar are not tool callers) → 60 s timeout; `request_id` replays the first answer (`pending_result` kept until pruning). `pi_name` = `vesper_<name with _>`; `by_pi_name` lets the Pi hook recognise catalog tools. Tools: `web.search` (DuckDuckGo lite; the html endpoint answers bots with a challenge), `web.fetch` (public addresses only: resolve, refuse loopback / private / link-local / CGNAT / ULA / mapped, pin the checked address, re-check every redirect; 2 MB, text / json / xml; HTML → readable text), `notes.list`, `notes.read`, `notes.search`, `notes.append` (markdown → blocks, marked with Pi's session and chat), `notes.current` (the note open in the scratchpad, `user_context`), and, medium because they change what the person wrote: `notes.update_block` (text / type), `notes.set_task`, `notes.move_block`, `notes.delete_block`, `notes.update_row` (one row of a table; appends at `row = rows`) (all undoable with Ctrl+Z). |
| `features/ai_chat/chat` | 🟡 | `ChatFeature` (init fails with `pi.not_installed` without the Pi CLI → routes not mounted). `/api/ai-chat/chats` (list, `?archived=true`, create), `/api/ai-chat/chats/:id` (PATCH title / pinned / draft / archived; `chats_changed` with `draft_only`; DELETE an archived chat: its row, its `pi_resources` row and Pi's `.jsonl` when it is inside Pi's home; app / sidebar only), `/api/ai-chat/ws` → `bridge.rs` (protocol at the top of the file). Pi events forwarded untranslated. Commands allowlisted by `pi_operations`: `rpc` straight to Pi, `extension` through `run_control` (`prompt "/vesper-session-control {json}"`, reply = `setStatus` with the same `requestId`); `extension_ui_response` (with `remember: true` on a confirm → a rule); `switch_session` must stay inside the user's agent dir; session-changing commands rebind the chat; `ensure_bound` before every command. Client risky commands go through `authorize` (scope `pi`, the caller's client, the chat) off the socket loop; refused = `permission.denied`. A project-trust change restarts every lane of the user (`changes_project_trust` → `restart_user`). WS clients: app, sidebar, vscode; browser Origin must be loopback. `/api/ai-chat/chats/:id/usage` (sums of `pi_usage`), `/api/ai-chat/commands` (`pi_operations` with a command). `sessions.rs`: `/api/ai-chat/sessions` (the user's Pi `.jsonl` files, named, newest first), `/changelog` (installed Pi's CHANGELOG.md), `/system-prompt` GET / PUT (the user's Pi `SYSTEM.md`; empty = removed), `chats/:id/import` (copy a `.jsonl` in, medium), `chats/:id/share` (private gist through `gh`, high; only files in the agent dir or workspace). Missing: `thinking` in usage. Since session 9: `/api/ai-chat/chats/:id/entries` (the chat's history straight from Pi's `.jsonl`, leaf = last entry, as Pi restores it); `/api/ai-chat/mode` GET / PUT (the person's default mode) and `mode` / `workspace` on `PATCH chats/:id` (app / sidebar only; a folder only while Pi has not written the session file: `chat.workspace_locked`; changing it stops the lane); `/api/ai-chat/workspaces` (default + recent), `/api/ai-chat/folders?path=` (folder browser, hidden folders left out); `/api/ai-chat/sessions?chat=|workspace=` (Pi's sessions of a folder, by the real path of each header's `cwd`); saving `SYSTEM.md` writes Pi's real one and reloads the running Pis. Since session 10: `DELETE chats/:id` (archived only; its row, its `pi_resources` row and Pi's `.jsonl` inside Pi's home); the list's `name` is Pi's (`sessions::label`: `session_info` name, else the first message; cached per file by size + mtime, never stored); `POST chats/:id/name` (Pi's `set_session_name`, spawns the lane); `POST chats/:id/run` (the Canvas' ▶: the scratchpad's runner in the chat's folder, scope `tool` target `chat.run`, medium, the chat's mode applies); Pi Sessions in `pi_sessions.rs` (row below). `BridgeError` converts into `ApiError`. |
| `terminal/` | ✅ | Engine: `PtySession::spawn(Spawn{shell,cwd,cols,rows})` → session + blocking output reader, write / resize / kill / wait; `default_shell()`; `Utf8Stream` keeps a UTF-8 char split across reads whole. |
| `features/terminal` | 🟡 | Phases 1–2. `TerminalFeature` + `/api/terminal/ws` (protocol at the top of `mod.rs`); `sessions.rs` = per-user live registry (max 8, 256 KB scrollback, snapshot + subscribe under one lock) + each session's `terminal_sessions` row (`exited` + code / `closed` / `interrupted`; `history`, `restore`, `update`, prune to 200). Shell starts in the user's workspace (shared with Pi). Clients: app, sidebar; every new shell passes `authorize` (scope `tool`, target `terminal`, resource = cwd, low). Phase 3 in §11. |
| `features/ai_chat/chat/pi_sessions.rs` | ✅ | Pi Sessions, a dialog from the chat list's footer (2026-09-24, with the user; first a tab, moved into the chat): every Pi session of the OS account grouped by its header's `cwd` (vesper's and the terminal's), folder gone = flagged, the vesper chat bound to each (title, archived); only each file's first line is read (317 sessions in ~60 ms). `POST /api/ai-chat/pi-sessions/open {file}` (app / sidebar; a path inside Pi's `sessions/` only): the bound chat (restored if archived), else a new chat in the session's folder bound to it. `GET /api/ai-chat/pi-sessions/entries?file=` reads a session that is not a chat (the UI's `SessionPreview`: no row, no Pi; "Continue this conversation" = `open`, the only moment a row is made). `DELETE /api/ai-chat/pi-sessions {file}`: the file and the person's chat bound to it, open or archived; the UI does not ask (the person's choice). Left: the session's own name (it lives in `session_info`, inside the file). |
| `features/scratchpad` | ✅ | Phases 1–2. `store.rs`: notes (list / create / update / archive), blocks (insert after a block, at the top or the end with fractional positions; update type / text / data / move; delete), per-note `revision`, `note_changed { note_id, revision, by: session }` on the hub, FTS search (accent-insensitive, the person's words quoted so FTS operators are plain text), `markdown_to_blocks` / `blocks_to_markdown`; server undo / redo (`undo`): every block mutation writes `note_history` rows (one `group_id` per store call, full block state as JSON before / after; a new edit drops what was undone), undo applies the newest group's before states, redo the oldest undone group's after states (a deleted block comes back with its id and place). Title / icon are not in the history (browser undo). `set_current` / `current` (`user_context`: the UI writes the open note, `PUT /api/scratchpad/current`). Markdown tables ⇄ `mini_table` (`data {columns, rows}`); a table's and a board's (`mini_kanban`, `data {columns: [{title, cards}]}`) `text` is derived server-side from their data on insert and update (`derived_text`), so search finds cells and cards; every block type reads as markdown for Pi (toggle as `<details>`, board, field, bookmark link, drawing summary). `runs.rs`: code runs (`POST blocks/:id/run`: permission gate scope `tool`, target `notes.run`, medium, resource = language + code start; the language's installed interpreter (sh/bash, python, node, pwsh, ruby) reads the code on stdin in the user's workspace, 60 s timeout, 64k chars of output; `note_runs`, newest 20 per block; `GET notes/:id/runs` = last run per block). `POST notes/:id/export` writes `<workspace>/scratchpad/<safe title>.md` (one-way copy). `POST blocks/:id/bookmark {url}` (http(s) only; title and first words through `web::page_summary`, the SSRF-safe fetch of `web.fetch`; an unreadable page still keeps its link). `files.rs`: images for image blocks (`POST notes/:id/files` raw body ≤ 10 MB, type from the bytes: PNG / JPEG / GIF / WebP only, never SVG; `note_files` + `<data>/files/<user>/`; `GET files/:id` owner only, `nosniff`). `notes/:id/blocks` also takes `{markdown, source_chat_id}` (split server-side; the chat must be the caller's). Routes `/api/scratchpad/{notes, notes/:id, notes/:id/blocks, notes/:id/undo, notes/:id/redo, blocks/:id, blocks/:id/bookmark, blocks/:id/run, notes/:id/runs, notes/:id/export, search, current, notes/:id/files, files/:id}`. Rest of phase 2 in §11. |
| `audio/` | 🟡 | `AudioEngine` stub behind the `music` cargo feature. |
| `llm/`, `agentic/` | ⬜ | One-line placeholders, not compiled. |

**Tests:** `cargo test` → 80 pass (session 9: chat modes, a chat's folder, Pi sessions per folder, reading a session file; `pi/models`' three went with it): DB invariants; core stores (auth, sessions,
approvals, tasks, chats, notifications, permissions incl. rules / confirm /
trust); Pi protocol, lanes, watcher, reaper and bridge session binding
against fake Pis written in `sh`; real `/bin/sh` terminal sessions; UTF-8
streaming; tools (schema, gate, replay, SSRF refusals, HTML → text, DuckDuckGo
parsing); scratchpad store and `notes.*`; `pi/usage`; Pi sessions per folder. UI and dev tests (`node dev/check.mjs ui`): the chat transcript, the markdown parser, the Constructor's pure logic, the blueprints plugin.
`cargo test real_pi -- --ignored` → 4 more against the real Pi: get_state;
login through the extension (provider list, a login dialog cancelled →
`auth.cancelled`); every read-only control action + `reload`; `run-tool`
(write, bash, a failing read, unknown tool, bad args).

**Pi extension (`pi-extension/`):** port of Aurora's `extensions/pi/`, same
shape (one module per concern), English, stable error codes
(`auth.cancelled`, `preferences.unknown_setting`, `resources.not_found`...).
The entry `vesper-session-control.ts` (an async factory: Pi waits for it)
installs the permission hook (`permissions.ts`: every `tool_call` asks
`/api/permissions/check`; allow / block / poll the approval every second;
only under vesper, i.e. with `VESPER_URL` + `VESPER_TOKEN`), registers
vesper's tools (`tools.ts`: the catalog as native Pi tools; each call is
`POST /api/tools/:name/run` with Pi's tool call id as `request_id` and Pi's
abort signal) and the internal command that dispatches every
`pi_operations` action with `channel = 'extension'`: `auth`, `auth-cancel`,
`refresh-models`, `preferences`, `resources`, `cache-notices`,
`model-config`, `cycle-backward`, `label`, `default-model`, `tree`,
`export`, `trust`, `reload`, and `run-tool` (`run-tool.ts`: one of Pi's 7 tools through Pi's own `createTool` in the lane's cwd, no model and no hook — vesper gated it; a thrown error is `isError: true`, 15 min cap; replaces Aurora's Node `pi-tool-host.mjs`). `pi-internals.ts` (`importPi()`) loads Pi's own
`dist/...` modules from the running Pi package (`VESPER_PI_PACKAGE_DIR`
overrides). Status keys the UI reads: `vesper-auth-event`,
`vesper-auth-secret` (`"true"` = mask the next input dialog). Not ported:
`aurora-rpc-abort.ts` (Pi 0.87's `AgentSession.abort` already cancels
compaction and summaries); from `aurora-tools.ts`, the Chrome-backed tools
(they come with the extension), Forge sync and the injection flags.

**Warnings:** ~28 `never used` warnings are expected: some `core/` and
`pi/` APIs exist before their routes (tasks, parts of approvals, audio...).
Do not silence them with `#[allow(dead_code)]`; they disappear as routes
land.

**Build notes:** `--features music` needs the platform audio backend that
`rodio` / `cpal` uses (ALSA headers on Linux, nothing extra on Windows /
macOS). That is a build-machine prerequisite, never something vesper installs.

## 8. Frontend (`ui/`)

Dev only for now (served by Vite, §9). Seen and driven in a real browser
(the user's Chrome over CDP, §9): profile login → navbar (tabs Chat,
Scratchpad, Terminal, UI Studio, Settings — they scroll sideways when the
window is narrow; the bell; user; logout) with the live
approvals strip under it → each tab mounts on first open and stays mounted,
hidden.

Shell vs modules follows the mirror (ARCHITECTURE § The mirror rule): the
shell only has what every module shares; each module keeps its own
scripts, views and CSS. **Views are built from `ui/components/basics/`;
Aurora's UI code is not ported; a basic that falls short is improved.**

**Shell (`ui/src/`)**
- `main.tsx` → `App.tsx`: login gate, navbar frame, approvals strip, tabs
  (`TABS`: ai-chat, scratchpad, terminal, ui-studio, settings); follows `navigate()`
  links to switch tab. `app.css`: shell layout only, on top of
  `ui/vesper-globals/ui.css`.
- `api.ts`: `api(path, body?, method?)` (throws `ApiError` with the backend
  code; `backend.unreachable` when the server is down).
- `socket.ts`: `ModuleSocket(path)`, the one reconnecting WebSocket shape
  (queues until open, `request()` by `request_id`, emits `{type:"open"}` on
  every reconnect so modules attach again).
- `events.ts`: `onEvent()`, the one `EventSource('/api/events')` for every
  module (a browser allows 6 HTTP/1.1 connections per host); emits
  `{type:"open"}` on every (re)connect.
- `navigate.ts`: `navigate({view, id})` between modules; the target module
  takes the id now or on its first mount (`takeLink`).
- `appearance.ts`: `paint` (accent + rgb, `data-theme-mode`, `data-skin`,
  `data-background` on `<html>`), `useAppearance`, `useThemes`,
  `AppearancePainter` (mounted by App after login; renders the `Backdrop`).
- `i18n.ts` + `locales/en.json`, `es.json`: `t(key, params)`, `errorText(code)`
  for backend codes (`error.<code>`). Language = browser for now (switch to
  `users.locale`).

**Modules (`ui/src/modules/`)**
- `navbar/`: `Navbar.tsx`; `approvals.ts` + `Approvals.tsx` (pending
  approvals on every tab: sentence per target — `approval.target.<target>`,
  else "Pi wants to run {tool}" —, risk Badge, resource; Allow / Always in
  this chat / Deny / Never in this chat); `notifications.ts` +
  `Notifications.tsx` (the bell: Popover of open alerts, unread count, click
  = read + open the linked chat, dismiss).
- `home/`: `ProfileLogin.tsx` (first run creates the profile).
- `ai-chat/`: `AiChat.tsx` (list + open chat; the chat view remounts when
  its folder changes); `scripts/chat/useChats.ts`
  (list, archived list, rename, pin, archive / restore, server-side draft,
  mode, folder, a new chat in another folder, `chats_changed`), `mode.ts`
  (the person's default mode, live), `useChat.ts` (one attached chat: the
  history from Pi's session file first — `/entries`, instant —, then from
  `get_entries` once attached, live events buffered while it loads and applied on top
  without doubles, reloaded from `get_entries` on every `agent_settled` so
  every message ends with its entry id), `socket.ts`, `transcript.ts`
  (pure: `fromEntries` = the active branch leaf → root, `withLive`,
  `applyEvent`; a delta never edits a saved message; Node test
  `transcript.test.ts`), `commands.ts` (slash commands: vesper's catalog
  + Pi's own from `get_commands`; `runSlash` runs ours or opens a panel);
  `view/chat/ChatList.tsx` (a basics `Sidebar`: groups Pinned / Chats /
  Archived, each row with its folder and actions on hover — rename, pin,
  archive / restore; collapsible), `ChatView.tsx` (Providers /
  Instructions, transcript, composer: Enter sends, steer while busy, slash
  menu with ↑ ↓ Tab, attachments — images as Pi images, other files as text
  —; debounced draft save), `ComposerBar.tsx` (attach, `/`, the chat's
  folder, time since the chat was last used, the model with its effort, the
  mode menu — this chat / all chats, Manual / Edit automatically / Auto /
  Bypass, effort slider —, stop, send), `WorkspacePicker.tsx` (recent
  folders, the default, a folder browser; a chat with messages offers "new
  chat in another folder"),
  `TranscriptView.tsx`, `ToolCallView.tsx` (green when done, red when
  failed or cancelled — a call with no result outside a live turn —; per
  tool, in `CodeView`: bash command + output, edit diff, write content, web search results, fetched page,
  `vesper_notes_*` → open the note; JSON otherwise), `Mermaid.tsx`
  (```mermaid → diagram, mermaid loaded lazily, `securityLevel: strict`,
  code on a parse error), `ChatPanels.tsx` (Dialogs: session stats +
  usage, tree with fork / go / label, Pi resources and packages, model
  scope + thinking per model, Pi settings, trust, resume, changelog,
  shortcuts, Instructions = `SYSTEM.md`), `PiDialog.tsx` (select / confirm
  / input / editor; confirm adds "always / never in this chat"),
  `SendToNoteDialog.tsx` ("send to scratchpad" on every assistant message,
  with its `source_entry_id` once loaded from `get_entries`),
  `ProvidersPanel.tsx` (Pi native login).
  Session 10 (docs/AI_CHAT.md): `TranscriptView` draws one shape per kind
  — the person's bubble right, a local model's bubble left, a cloud model
  as an accent bar (`isLocalUrl` on the provider's `baseUrl`, in
  `transcript.ts`) —, a header (role icon or spinner, who, time), icon-only
  actions on hover (copy, edit and regenerate through Pi's tree, send to
  scratchpad, tokens), long messages of the person folded, images drawn
  (thumbnail → `Lightbox`), "go to the bottom" and auto-scroll only at the
  bottom; `useChat` gains `edit` / `regenerate` and handles Pi's
  `set_editor_text`; `Canvas.tsx` + `scripts/chat/canvas.ts` (code blocks
  get "open in the Canvas" / ▶ through `CodeView`'s new `actions`; HTML /
  SVG preview in `sandbox="allow-scripts"` with a no-network CSP, open in a
  window, run output); `PiSessionsDialog.tsx` + `scripts/chat/piSessions.ts`
  (every Pi session by folder, from the chat list's footer; trash deletes
  without asking); `SessionPreview.tsx` (a session read without making it a
  chat; "Continue this conversation" adopts it); the chat list deletes
  archived chats (per row or all, after an `AlertDialog`); attachments show
  image thumbnails (edit in the Lightbox), "remove all".
- `scratchpad/`: `scripts/notes.ts` (`useNotes`, `useNote`: text saved per
  block after 500 ms, structure right away; `note_changed` from another
  session reloads, keeping the block being typed in); `view/Scratchpad.tsx`
  (note list in a basics `Sidebar`), `NoteEditor.tsx` (title; blocks as auto-growing Textareas
  styled by type: paragraph, heading 1–3, bullet, todo with Checkbox,
  quote, code, callout, divider; Enter / Backspace / markdown shortcuts;
  type selector and delete in the left gutter; focus moves through state
  + effect, not requestAnimationFrame); `MiniTable.tsx` (basics Table with
  Input cells, add / delete row, add / remove column; saved like text,
  one undo per burst), `ImageBlock.tsx` (file picker until it has an
  image, then image + caption; pasting an image into a block makes one),
  `MoreBlocks.tsx` (toggle on basics Collapsible, board on Cards, form
  field, bookmark on the new basics `TypographyLink`, drawing as SVG
  strokes, one undo per stroke), `CodeRun.tsx` (language, Run, last
  output; the run waits for the approval); Export in the note header.
  `useNote` saves any pending change (text or data) after a 500 ms pause;
  a structure change merges what was pending.
- `terminal/`: `terminals.ts` (sessions over `/api/terminal/ws`, history,
  restore, update); `TerminalTab.tsx`, `TerminalPane.tsx` (xterm.js 5.5 +
  fit addon 0.10), `HistoryDialog.tsx`, `DetailsDialog.tsx`.
- `settings/`: `scripts/rules.ts` + `view/Settings.tsx`, `view/Rules.tsx`
  (every permission rule, decision editable, delete; live across devices);
  `scripts/devices.ts` + `view/Devices.tsx` (make a pairing code for the
  extension / VS Code / MCP, paired clients with last use, disconnect);
  `view/appearance/` (`Appearance` on the API, pure `AppearanceView`:
  Night / Day, Interface = skin, Background = scene, themes by category
  with swatches; its gallery demo repaints the page, never saves).
- `ui-studio/` (visual phase, docs/UI_STUDIO.md): `view/UiStudio.tsx` (bar
  with the sections — Workspace, then the gallery's —), `scripts/
  workspace.ts` + `view/workspace/Pane.tsx` (single / split A and B, a
  `Resizable` 18–82 %, stacked on phones; each pane's tool — Constructor,
  Code, Drawing — and session; local state), `scripts/constructor.ts` +
  `view/constructor/` (the Constructor: palette of every basic, layers,
  toolbar, canvas of real basics with snap, inspector; sheets under 900
  px; tested pure logic), `scripts/gallery.ts` + `view/gallery/`
  (`Gallery.tsx`: every demo, per group; `Blueprints.tsx`: original vs
  variants in app frames, "I like it" / revert, needs the dev server, not
  drawn inside a frame of itself).

**Components (`ui/components/`)**, in layers; each layer uses only the ones
below it (ARCHITECTURE § The mirror rule, § Ornaments):
- `basics/` (62 folders): static primitives, each `<name>/<Name>.tsx` +
  `<name>.css` + `demo.tsx`. All visible strings are English (defaults,
  `title` / `aria-label`, placeholders, demos); **comments are still
  Spanish in about 45 files** (the other AI translates them). `icon/` is
  the icon set (81+ names, the other AI keeps adding; the file hands its
  hot updates to its importers). `layout/`: `Stack`, `Row`, `Grid`,
  `Spacer` (`gap` = spacing token, `grow`, `Row wrap` / `scroll`, `Stack
  scroll`, `as`, `elRef`) — every layout div in the app, the gallery and
  the demos; a module's CSS keeps only what is not layout and never
  reaches inside a basic. `_shared/`: `Portal`, `FloatingPanel`,
  `keepInView` (small anchored bits flip / slide back into view: slider
  value, tooltip), `useWheelHorizontalScroll` (only while there is room to
  scroll that way), `useMediaQuery`. Global reset `box-sizing: border-box` in `ui.css`
  (Aurora had it from twind). Reworked with the user: Slider (round thumb,
  wheel, keys, value bubble), Tabs (context, roving focus), Sidebar,
  Toggle (passes attributes through), Checkbox, Card border, Button
  (inherits the font). Grown in session 9: Sidebar (description, row
  actions, `useSidebar`, remembers collapsed per device, starts collapsed
  under 640 px), Item (`ItemGroup`, `draggable`), Badge (`onRemove`),
  CodeView (`diff`), Resizable (controlled, bounds, touch, keyboard,
  `role="separator"`), RadioGroup (`orientation`), AccordionTrigger (a row
  label), TabsTrigger (`nowrap`), icons for the studio. Session 10: `lightbox/` (new: zoom, pan,
  rotate, mirror, save; `edit.ts` + test), `CodeView` `actions`, icons
  (arrow / chevrons, zoom, rotate, flip).
- `complex/ornaments/`: decorative one-color SVGs, still or animated
  (chain, padlock, gothic-frame, candle, bats); `Ornament.tsx` paints the
  `src` it is given; the demo finds the files.
- `complex/backgrounds/`: scenes behind the page (`castle`, `starfield`;
  25 more to port, recipe in §14), `backgrounds.ts` (finds them, lazy),
  `Backdrop.tsx` (fixed layer following `<html data-background>`),
  `scene.css` (scene tokens, own ground per mode), `SceneFrame.tsx`
  (demo frame: resizable, own day / night toggle).
- `complex/skins/`: `skins.ts` (catalog + `applySkin`), `gothic/`
  (tokens: square, accent borders, Noto Serif titles, ornament urls). The
  look of a basic under a skin is `basics/<name>/<name>.<skin>.css`
  (today: button, card = wrought frame, slider = chain + padlock).

**Gallery** (the UI Studio tab; it was `dev/preview.html`): sections
Basics / Ornaments / Backgrounds / Skins / Blueprints / one per module with
demos; sidebar nav with filter and scroll marker; Default / Gothic skin and
Night / Day, applied to the gallery area only (`data-skin` /
`data-theme-mode` on it; `tokens.css` scopes a mode to any element);
animation timeline (play / pause / scrub CSS animations) on Ornaments and
Backgrounds. Not carried over: the section in the URL and the look kept in
`localStorage`.

**Not done:** the backend does not serve the built UI yet (production);
live draft sync while
two devices type the same chat.

**Known dev-only issue:** `npm audit` flags esbuild ≤ 0.24.2 (from Vite 5):
while `vite` dev runs, any website can send requests to the dev server and
read the answer (GHSA-67mh-4wv8-2f99). Fix = Vite 6+ (a breaking upgrade);
does not affect vesper itself, which will serve the built UI. Vite's
`server.fs.allow` is `dev/` + `ui/` only: never widen it to `vesper/`
(`data/` holds the DB and secrets).

## 9. Dev workflow

```bash
cd crate
cargo build                         # debug build
cargo test                          # 80 tests (node dev/check.mjs runs everything)
cargo test real_pi -- --ignored     # needs the Pi CLI installed
VESPER_DATA_DIR=/tmp/v cargo run    # run against a throwaway data dir
curl 127.0.0.1:7780/health
../dev/db/db-diagram.sh             # ER diagram of the current migrations
../dev/db/view-db.sh --schema       # browse a DB built from the migrations
```

**One check for everything:** `node dev/check.mjs` (or only some: `rust`,
`ui`, `build`, `blueprints`, `gallery`, `app`) runs `cargo test`, every
`ui/**/*.test.ts` and `dev/*.test.ts`, the production `vite build`, every
blueprint's `check` and, when Chrome (:9222) and Vite (:1420) are up, the
gallery and the app logged in as `test` (it refuses any other profile), each
in an isolated browser context. `servers` always runs and warns: backend /
Vite / Chrome down, a backend running code older than `crate/` (`/health`
has `started_at`), migrations not run, a busy machine. One line per check,
only the failing lines otherwise, exit 1 on failure, every step killed
after 5 min. Run it before saying a change works.

**Servers in the background of an agent session** (backend with `cargo
run`, Vite with `npx vite --config ./vite.config.ts` in `dev/`) stop when
that session ends; `node dev/check.mjs servers` says which are up and
whether the backend runs older code than `crate/`. A killed script can leave
an isolated Chrome context open: close only contexts whose pages are
`localhost:1420`.

**The machine can be slow for reasons outside vesper:** the project is on
an NTFS disk through FUSE (`/media/almacen`, `ntfs-3g`, single-threaded),
and VS Code's extension host once ran 238 `rg` over it (load 144).
`aurora/.vscode/settings.json` now keeps `target/`, `data/`,
`node_modules/` out of VS Code's watchers and searches; `check.mjs servers`
warns when the load is high.

UI (dev): run the backend (`cargo run`) and Vite (`cd dev && npx vite
--config ./vite.config.ts`, or `dev/start.sh` for both), open
`http://localhost:1420` (the app; the component gallery is its UI Studio tab). Vite
hot-reloads `ui/` and restarts on config changes.

Frontend check: `node --experimental-strip-types
ui/src/modules/ai-chat/scripts/chat/transcript.test.ts`; `cd dev && npx vite
build --config ./vite.config.ts --outDir <tmp>` must pass; before using a
basics component, `dev/node_modules/.bin/esbuild --jsx=automatic
--jsx-import-source=preact <file>` must parse it.

**Agent test profile (real DB):** `test` / password `test` (user id 2),
created by the user for agents to experiment with. Log in with
`POST /api/auth/login {"name":"test","password":"test","client":"sidebar"}`
(token in the body → `Authorization: Bearer`, works for the WebSockets
too). Never use the user's own profile (`deml`, id 1, has a password).

**Local model:** an OpenAI-compatible exl3 server runs on
`127.0.0.1:8888` (model `qwen3.8-27b-exl3-2.0bpw`, started by the user
outside vesper). Since session 9 vesper's Pi is the user's own Pi
(`~/.pi/agent`), so its `models.json` / `settings.json` are the ones the
terminal's Pi uses; vesper no longer seeds copies. A chat on a model whose
server is down never answers: pick one that is up (llama.cpp on :8080 is
usually off). Pi's CLI is `~/.bun/bin/pi` (run through node). Pi reads
those files only at startup: after editing them, restart the lane (a
running lane keeps the old config).

`cargo` may not be in `PATH` on the user's machine: use `~/.cargo/bin/cargo`.
To test the server from a script, give it its own `VESPER_DATA_DIR` (a temp
dir, never the real `data/`) and its own `VESPER_ADDR` port, start it and
stop it by PID with SIGTERM (a background job in a non-interactive shell
ignores SIGINT). A `pi` session for a test can be inserted with `sqlite3`
(`client = 'pi'`, `label = 'pi:<chat_id>'`, `token_hash` = SHA-256 of the
token) to exercise `/api/permissions/*` without a model.

**Testing in the real browser:** the user's Chrome listens on CDP
`127.0.0.1:9222` and has their own tabs open: never drive those. Open a
window in a **new browser context** (`Target.createBrowserContext` +
`Target.createTarget`, `background: true`) so cookies and sessions stay
isolated, log in as `test`, close the target when done. A background
window gets no keyboard events and no `requestAnimationFrame`: enable
`Emulation.setFocusEmulationEnabled` and use `Input.dispatchKeyEvent` /
`Input.insertText` / `Input.dispatchMouseEvent` for real input (a
synthetic `dispatchEvent` does not exercise native behaviour). Read the
DOM and the console (`Runtime.exceptionThrown`); screenshots go to files
the user opens, the agent does not read them. `Log.enable` replays old
entries (a 401 on `/api/auth/me` before login is normal).

## 10. Where we are right now

A snapshot, kept current. The session-by-session story is in §14.

### What works

| Area | State | Where |
|---|---|---|
| DB | ✅ 0001–0014, real DB in `data/db/vesper.db` (**frozen**, §6) | `crate/migrations/` |
| Identity | ✅ profiles, login (optional argon2 password), sessions per client, system token, pairing for vscode / extension / mcp (system token or one-time code from Settings → Devices) | `core/auth`, `api/auth` |
| Chat with Pi | ✅ the user's own Pi (`~/.pi/agent`, sessions per folder, shared with the terminal), one lane per (user, chat) running in the chat's folder, history shown at once from Pi's file, events untranslated, dialogs on every device, allowlisted commands, native login, all of Aurora's session-control actions; rename / pin / archive / draft; per-chat folder and mode; composer bar (attach, model + effort, mode, idle time); instructions = Pi's real `SYSTEM.md`, reloaded live; usage per run; idle Pis reaped; names from Pi (`/name`); delete archived chats; Pi Sessions (every session by folder, read without a row, open, delete); message bubbles per kind with icon actions (copy, edit, regenerate); Canvas (HTML / SVG preview, run code); images in messages and the Lightbox | `features/ai_chat/chat`, `pi/`, `pi-extension/` |
| Permissions | ✅ one resolver for Pi's tools, client-sent bash / packages / exports / project trust, new terminals, vesper's tools, Pi extension `confirm` dialogs; approvals on every device; "always / never in this chat" rules (the tool at that risk); chat modes Manual / Edit / Auto / Bypass, per chat or the person's default, changed only from the person's app; Settings screen to edit / delete rules | `core/permissions`, `pi-extension/permissions.ts`, navbar strip, `settings` |
| Notifications | ✅ bell on every tab: Pi waiting for you, Pi stopped unexpectedly; grouped, read / dismiss, click opens the chat | `core/notifications`, `pi::watch_lane`, navbar bell |
| Tools | ✅ registry, gate, records, replay; `web.search`, `web.fetch` (no local network), `notes.*` (10 tools: read, write, edit the open note); native in Pi as `vesper_*` | `tools/`, `api/tools`, `pi-extension/tools.ts` |
| Terminal | ✅ phases 1–2: Rust PTY, sessions per user that survive the socket, history / reopen / details | `terminal/`, `features/terminal`, `ui/src/modules/terminal/` |
| Scratchpad | 🟡 phase 1 + undo / redo, send from chat, done: notes, 17 block types, code runs, export, shortcuts, live across devices, Pi writes into it, Ctrl+Z / Ctrl+Shift+Z across blocks, devices and Pi | `features/scratchpad`, `ui/src/modules/scratchpad/` |
| Live events | ✅ `/api/events` (SSE) per user, one EventSource per browser tab | `core/hub`, `api/events`, `ui/src/events.ts` |
| Appearance | ✅ 33 themes (accent only; shades derived day and night), Night / Day, skin (Default, Gothic), background scene (Castle, Starfield); saved per person, live on every device; Settings → Appearance | `core/appearance`, `api/appearance`, `ui/src/appearance.ts`, `ui/components/complex/` |
| Music | ✅ library (instant list, tags read in the background, disk cache); views Library / Folders / Albums / Artists / Genres / Studio; player (shuffle, repeat off / all / one / folder, favorites, resume where each track was left, keys Space / ← → / N P, Media Session); WebAudio rack (compressor, makeup, limiter, meters, presets); Studio (waveform, rack preview, transfer curve); tags; move / copy / delete to vesper's trash; per-person state in `user_settings` | `features/music`, `ui/src/modules/music/` |
| UI | 🟡 dev only (Vite); 5 of 20 tabs started + frame; en / es; every view on basics + `Layout`, nothing sideways at 390 / 820 / 1280 px; component layers (§8) | `ui/src/`, `ui/components/`, `dev/` |
| UI Studio | 🟡 visual phase: workspace (single / split), Constructor (complete menu, local state), the component gallery, blueprints (variants as edits, compare in app frames, keep / revert); Code and Drawing next; no saving until the logic step | `ui/src/modules/ui-studio/`, `dev/blueprints.ts`, `ui/blueprints/`, docs/UI_STUDIO.md |
| Dev tooling | ✅ `node dev/check.mjs`: servers, Rust tests, UI tests, build, blueprints, gallery and app as `test`, the layout detector | `dev/check.mjs` |
| Browser extensions | 🟡 renamed vesper, points at :7780, pairs by code; still calls Aurora's API | `extensions/aihub/` |

### Verified, and how

- `node dev/check.mjs` → all OK (80 Rust tests; 6 UI / dev test files;
  build; 2 blueprints apply; the UI Studio gallery: 6 sections, 68 demos,
  no error, blueprint frames styled; the app as `test`; every tab and UI
  Studio section at 390 / 820 / 1280 px, nothing sideways).
  `cargo test real_pi -- --ignored` → 3 pass against the real Pi 0.87.1.
- UI: every demo renders without runtime errors (checked over CDP after
  every change). `tsc` over the root `tsconfig.json`:
  ~470 errors left, all untyped basics props.
- In the real browser (the user's Chrome over CDP :9222, isolated browser
  contexts, profile `test`; real mouse / keyboard events with focus
  emulation): login, chat, approvals strip (allow / deny), trust approval,
  confirm dialog with "never", Settings rules (edit, delete, two windows
  live), bell (waiting dialog → click → chat → cancel; crash), chat list
  (rename, pin, draft on a second window, archive, restore), scratchpad
  (typing, shortcuts, Enter / Backspace, todo), FlyoutMenu (cascade,
  diagonal moves). Session 9: chat modes and folder picker (API and Pi's
  cwd), history from the file (~15 ms vs 1.5 s), the composer bar, the
  basics' Sidebar in chat and scratchpad, every tab at three widths, the
  UI Studio workspace (split, keyboard handle, phone stacking), the
  Constructor with real mouse and keys, blueprints compared / kept /
  reverted from the Studio (file byte-identical after revert), the
  gallery's scoped day / skin.
- Session 10, in the user's Chrome (isolated context, `test`, throwaway
  session files removed after): bubbles per kind (a listed local provider =
  local, an unlisted one = cloud), folded long message, icon actions, edit
  (a branch in the same session, text back in the composer); the Canvas'
  preview runs its script but its `fetch` is blocked, origin `null`,
  cookies blocked; ▶ python printed 42; Lightbox rotate / zoom / Esc, an
  attachment rotated and saved (64×32 → 32×64), remove all. Over the API:
  8 simultaneous deletes all 204 (was `database is locked`), Pi Sessions
  over the real 317 sessions (~60 ms), rename through the real Pi. **Not
  run end to end: regenerate against a model.** `layout` flags the
  Breadcrumb demo at 390 px (UI Studio › Basics; not touched this session).
- With the real local model (exl3 qwen 27b): a `bash` call gated and run;
  `web.search` + `web.fetch` of tokio.rs summarized; `notes.list` +
  `notes.append` into a note open in the browser (appeared live); usage row
  per run.
- Server lifecycle: SIGTERM with open SSE + WebSocket exits in 3.1 s with
  code 0; orphan approvals expired at startup; a normal shutdown notifies
  no crash; `kill -9` of a real Pi notifies one; trust from one chat loads /
  unloads a project extension in another without a restart.
- Music (Session 12): `node dev/check.mjs` all OK (108 Rust tests, 12 UI
  test files, layout); in the user's Chrome, isolated context as `test`,
  muted, on copies in `/tmp` (never ~/Music), a CDP script run by hand: play
  by real click, Space / N, rack preset, Folders / Albums / Studio, tags from
  the context menu, delete with confirmation — 15 / 15, no exception.

### Not verified yet

- The idle reaper at its real 15 minutes (unit-tested with a short limit).
- Everything on Windows and macOS (§11).
- Visual review of most basics' demos (the user reviewed Slider, Tabs,
  Card, Checkbox, Separator, Icon, the skins and the scenes).

### Running state

- The backend (127.0.0.1:7780, real data dir) and Vite (:1420) run **in
  the background of the agent session**; ending that session stops them
  (`cd crate && ~/.cargo/bin/cargo run`; `cd dev && npx vite --config
  ./vite.config.ts`). `node dev/check.mjs servers` says what is up.
- No git commit exists yet: commits only when the user asks (the user
  wants Aurora's features in first).

### Decisions taken (and why)

| Decision | Why |
|---|---|
| Pi events reach the UI untranslated | Aurora spent ~1000 lines translating them; a new Pi event needs no backend change. |
| Pi credentials through Pi's native login | Pi writes each user's `auth.json` itself; vesper never sees keys. |
| `aurora-rpc-abort.ts` not ported | Pi 0.87's `AgentSession.abort` already cancels compaction and summaries. |
| Aurora's `terminal-server` (Node / Python + node-pty) not ported | portable-pty in Rust covers Linux, macOS and Windows ConPTY. |
| Terminal output is not persisted | A reopened session starts empty; store a bounded tail on exit if that matters. |
| Pi tools gated by a `tool_call` hook in the vesper Pi extension | The only place to decide before Pi runs a tool; vesper unreachable → Pi blocks it. |
| vesper's own tools gated where they run, not in the hook | The run knows the real resource (URL, query); asking in the hook too would ask twice. |
| "Always / never" remember per chat, for the tool at that risk (high risk and `confirm` stay exact) | The request carries its chat; wider rules come from Settings. An exact-command rule asked again on every new `ls` (seen 2026-09-24); high stays exact so one `rm` never allows the next. |
| A `confirm` rule matches the exact title + message | "Always" for "Delete a.txt?" must never answer "Delete b.txt?". |
| Project trust change restarts every lane of the user | Pi decides trust only at startup and all lanes share the workspace; revoking must unload extensions. |
| Aurora's UI code is not ported; tabs are rebuilt from the basics | Aurora's views mixed htm, loose CSS and half-built components; improving a basic serves every tab. |
| Shutdown waits 3 s for open connections, then exits | Graceful shutdown waited forever for SSE / WebSocket clients (Aurora's aiohttp had `shutdown_timeout`). |
| `web.fetch` never reaches this machine or its network | A model (or a fetched page) must not use vesper to read the router, vesper itself or local model servers (SSRF). |
| One block per row in the scratchpad | Aurora's one-JSON-blob page lost edits when Pi and the person typed at once. |
| Pi runs on its own home, one per OS account | Per-profile agent dirs were no protection (anyone with a terminal on the account runs the same Pi) and cut Pi off from its SYSTEM.md, extensions, packages and sessions. vesper profiles keep what is vesper's (notes, appearance, rules, chat metadata). |
| A chat's folder is chosen while it is empty, fixed after | Pi fixes its cwd when it starts and the conversation talks about that project's files; another folder = another chat. |
| Chat modes act only when the rules say ask, never on `confirm`, never from Pi | A deny rule stays a deny; a dialog is the person's question; an agent must never widen its own gate (DeepSeek Harness had exactly that hole). |
| A chat's history is read from Pi's `.jsonl` | Waiting for a Pi to spawn to show a conversation took up to 1.5 s; the file is Pi's own record, read, never copied. |
| Deleting a chat deletes Pi's session file too, only once archived, after a confirm | Decided with the user 2026-09-24: a deleted chat is gone everywhere (also from `pi --resume`); archiving first + the dialog keep it from happening by accident. Only a `.jsonl` inside Pi's home is removed. |
| A chat's name is Pi's session name | Decided with the user 2026-09-24: renaming sends Pi `set_session_name` (`POST /api/ai-chat/chats/:id/name`), so `pi --resume` and vesper show one name, found by the same search; unnamed = the first message, like `pi --resume`. Read from Pi's file (`sessions::label`, cached per file by size + mtime), never stored: `chats.title` is only an old fallback. Archive / pin stay vesper-only (Pi has no such thing). |
| `core::chats::delete` writes before it reads | A transaction that reads then writes fails at once with SQLITE_BUSY when another wrote in between (busy_timeout does not cover it): "delete all archived" sent one DELETE per chat at once and most failed. Start write transactions with the write. |
| A Pi session is read without a row; a row exists only when vesper adds something | Decided with the user 2026-09-24 (151 sessions in one folder): the list and the preview read Pi's files; a chat row is made when the person continues, archives or pins (and permissions per chat need one). |
| Previews run in a sandboxed iframe, not a Rust renderer | The browser is the full engine (scripts, animations, clicks) and adds nothing to the binary; `sandbox` without `allow-same-origin` + a no-network CSP keep a model's page away from vesper and the network. A Rust renderer (Blitz) only for static thumbnails, if ever. |
| Voice in Rust: `whisper-rs` + Piper (ONNX) | Decided with the user: no Python runtime; Aurora's `edge-tts` sent text to Microsoft. Models downloaded on first use, cargo feature `voice`. |
| New chat actions are small icon buttons | The user's rule: the chat is full; labels go to `title`. |
| Visual first, logic after (UI Studio) | Seeing and picking a design is cheaper than describing it; the Rust logic is wired once the screen is agreed. |
| Blueprints are edits, never copies | Aurora's Live Code edited copies that drifted; an edit either lands exactly as seen or reports a conflict. |
| Layout lives in the TSX (`Layout` basics) | One small anchored edit changes it (a blueprint, a small model); module CSS keeps only what is not layout. |
| The gallery lives in the UI Studio | The place to look at and design components is one tab of the app, not a separate dev page. |

## 11. What's next (in order)

**Done** (details in §7 / §14): permissions end to end (§ old 11.1 a–d:
client commands, project trust, confirm dialogs, rules screen,
notifications); first real use in a browser (old 11.2); bridge follow-ups
(old 11.3: trust restart, `pi_usage`, idle reaper, chat rename / pin /
archive / draft); tool registry (old 11.4) with web and notes tools;
scratchpad phase 1; every basics component repaired; scratchpad server undo / redo, more `notes.*` tools, send to scratchpad from the chat (steps 1.1–1.3); rich chat UI (step 2); extension pairing and relay tool runs (3.1, 3.2); the appearance layer (themes, day / night, skins, ornaments, backgrounds, gallery studio — Session 8, §14); the Music tab (Session 12).

### Next session starts here

Agreed with the user (2026-09-23): bring all of Aurora in, with vesper's
architecture, **before the first commit**; tabs are rebuilt from the basics
(Aurora's UI code is not ported). Each step finished, checked with `node
dev/check.mjs` and verified in the real browser / with the real model (§9)
before the next; update §7, §8, §10, §11 and §14 as you go.

Steps 1 (scratchpad phase 2) and 2 (rich chat UI) are done (§14, sessions 7
and 8). Session 9 re-ordered what comes next with the user:

**A — UI Studio, visual phase** (`ui/src/modules/ui-studio/`, docs/UI_STUDIO.md;
the user's rule: visuals first, make them pretty, then the Rust logic; UML
Studio is a separate tab):
1. ~~Workspace~~ ✅, 2. ~~Constructor~~ ✅ (Aurora's whole menu),
   ~~the gallery moved in~~ ✅.
3. **Drawing** (Aurora's Pizarrón, `../ui/deactivated/modules/ui-studio/
   view/pizarron.js`): canvas with pages and frames; tools — select, lasso,
   hand, zoom; pencil, marker, brush, crayon, calligraphy, pen; line,
   arrow, rectangle, ellipse, triangle, polygon, star, rhombus, heart,
   spiral; text; dashed stroke; eraser, eyedropper, smooth; rotate; glow;
   export to SVG / PNG; "drawing → component" (path simplification).
4. **Code** (Aurora's Live Code): editor + live preview side by side,
   preview widths 375 / 768 / 1366 / 1440 / 1920, layers and components
   panels, move layers with the mouse, version history, files, AI assistant,
   syntax check. In vesper it edits **blueprints** (edits on the real
   files), never copies.
5. Make it pretty with the user (blueprints of the Studio itself).
6. Logic: save the workspace and designs (tables `0008_studio`), the
   Studio's AI tools (Aurora's `ui_studio` tool: read / write / edit /
   preview / control / status / history / revert / validate / promote).

**B — Pi-first follow-ups** (§ "The full list" → "Pi-first follow-ups"):
1. ~~**Security first:** load vesper's Pi extension from Pi's home~~ ✅
   (Session 11: a loader in `~/.pi/agent/extensions/vesper.ts`, active only
   with `VESPER_URL` + `VESPER_TOKEN`).
2. **The chat list from Pi's sessions** of the chosen folder (vesper's rows
   = the person's layer over them); fixes chats bound to the old
   per-profile sessions. 🟡 Session 10: names come from Pi, every session
   is reachable in Pi Sessions (read without a row, continued as a chat);
   the sidebar still lists vesper's rows only.
3. **Do not spawn a Pi just to look at a chat** (attach on the first
   command when its lane is asleep). 🟡 A session that is not a chat is
   read without Pi (`SessionPreview`); an open chat still attaches.
4. ~~**Instructions follow Pi**~~ ✅ (Session 11: extension action
   `instructions` = Pi's own `getSystemPromptOptions()`; panel lists them,
   offers the usual missing ones, edits through `/api/ai-chat/instructions-file`,
   reloads idle Pis; migration 0015).

**C — Browser extension** (below, parts 3–5), then **5 — Home / control
center + MCP**, **6 — Terminal phase 3**, **7 — the other tabs**, **8–11**
of the full list, and last the cloud shim (item 12).

**Step 3 — Browser extension** (in parts):

1. ~~Pairing and pointing at vesper~~ ✅ (Session 8). The extension cannot
   read `system.token`, so it pairs with a one-time code (ARCHITECTURE §
   Identity); every `7779` is `7780`; `background.js` takes the token from
   `chrome.storage.local` (`vesper_token`, set by the popup), never from
   Aurora's public `/db/usuarios/activo`. Not verified in a browser: loading
   this copy needs the user (their Chrome has Aurora Hub installed).
   The extension still calls Aurora's API (`/vigilia/*`, `/db/ajustes`,
   `/db/prompts`, `/db/endpoint-identidades`, `/ext/ws`, `/llm/history`):
   each is ported below. Its tests: run from `vesper/`; 93 pass, 81 fail
   the same in Aurora, 14 read Aurora files vesper does not have (`ui/`,
   `src/`): port or drop each with its feature.
2. ~~Relay tool runs, backend~~ ✅ (Session 8; decided with the user: Pi
   runs its own tools). `POST /api/tools/:name/run` from the `extension`
   client: vesper tools as before (source `relay`), Pi's 7 tools through
   the user's chat-less lane (`run-tool`), same gate as Pi's model (scope
   `pi`, `pi_tool_risk`: a `rm` asks as high), `tool_runs` + `request_id`
   replay. Left for 3.3: the extension still posts to Aurora's
   `/vigilia/ejecutar` and expects its `feedback` text (Aurora formatted it
   server side: `[tool:x OK · 1.2s · exit 0]` + a continuation line, per
   `toolFormat`); the approval strip says "Pi wants to run bash" for a
   relay (say which web AI); Aurora's background bash tasks
   (`process_status / output / kill`) are not ported; relay runs share one
   lane per user, so they queue behind each other.
3. ~~Extension settings and data; the extension socket~~ ✅ (Session 11):
   `/api/extensions` (list, `:id` read / enable, `:id/config` merge,
   `:id/settings/:key` = Aurora's `/db/ajustes/<key>`, now keys of
   `user_extensions.config`), `/api/quick-prompts` (built-ins + own; editing
   or deleting a built-in hides it via `hidden_prompts`), the relay protocol
   `/api/relay/run` (Aurora's `/vigilia/ejecutar`: `[tool:x OK · 1.2 s · exit
   0]` + `[Vesper Extension…]` continuation, `vesper_help`, bash timeout
   30–900 s, format mismatch), `/relay/cancel` (aborts the run's task),
   `/relay/incident` (audit row), `/relay/multipart/{load,save,clear}` (in
   memory, 10 min), and the command channel `/api/extension/ws` (engine
   `crate/src/extension/`: `EXT_HELLO/ACK`, `EXT_PING/PONG`, `EXT_CMD` →
   `EXT_RESULT` + ack). The extension's `background.js` calls these now.
   Verified with a fake extension in Node (paired by code): browser tools
   round-trip, screenshot as an image, settings, prompts, multipart. Left:
   `endpoints` rows (the registry still lives in the extension), `/ext/tab-change`,
   `/ext/capture`, `/db/llm/history` (cloud), a real Chrome run by the user.
4. TypeScript + English, module by module (split `background.js`).
5. 🟡 Chrome-backed tools (Session 11, `tools/browser.rs`, 21 tools, also
   native in Pi): `browser.open / tabs / close / read / click /
   click_confirm / type / hover / key / key_confirm / navigate / history /
   wait / zoom / screenshot / click_xy / click_xy_confirm / scroll`,
   `capture.page`, `tabs.list`, `youtube.capture`; the agent works in its own
   workspace (`pi` or `llm`), reading the person's tabs asks (medium),
   irreversible actions are `*_confirm` (high). Left: forms, clipboard,
   price watch, meeting capture, debug.* (CDP). (`ai_chat/cloud` and the
   cloud shim moved to the very end, item 12 of the full list: decided with
   the user 2026-09-24.)

**In parallel (the other AI, briefed by the user):** port the other 25
background scenes with the recipe in §14 (folder, `<Name>({ mode })`,
`--scene-*` colors, demo = `<SceneFrame>`), more skins and the Gothic look
of more basics, the icon set, the basics' Spanish comments.

**Appearance leftovers:** `auto_theme` + `schedule` (theme by hour) and
`external_accent` (VS Code / extension) have columns but no UI; Castle's
bats → the `bats` ornament; wavy side hills in wide windows; decide the
Tabs look; remove `Button`'s `active` (use `Toggle`); type every basic's
props; the gallery's section in the URL (lost when it moved into the UI
Studio).

Order after the extension: see "C" above.

### The full list

**Agreed order with the user** (2026-09-23): bring all of Aurora in, with
vesper's architecture, before the first commit. Aurora's inventory and
sizes: PORTING_PLAN § What is left from Aurora.

1. **Scratchpad phase 2**: server undo / redo on `note_history` (one group
   per action, from any device, including what Pi wrote); "send to
   scratchpad" from a chat message (`source_chat_id`, `source_entry_id`);
   image blocks (`note_files`, `data/files/`); toggle, mini table, mini
   kanban, form field, drawing blocks; code runs (`note_runs`, through the
   permission gate); export to markdown. Notes' own chat thread
   (`notes.chat_id`).
2. **Rich chat UI, from the basics**: slash commands from `pi_operations`,
   tool call views (diff, bash output, web results), session tree / fork,
   Pi resources and model scope screens on top of the extension actions,
   usage per chat (`pi_usage`), Mermaid, history and live events merged by
   entry id. Aurora reference (intent only):
   `ui/deactivated/modules/ai-chat/`, deleted `ui/components/ai-chat/`.
3. **Browser extension** (big: `extensions/aihub` ~32k lines):
   point it at vesper (23 `7779` references, `manifest.json`), pairing
   through `/api/pair`, `vesper-bridge.js` (was `aurora-bridge.js`) onto `endpoints` / `tool_runs` /
   `user_extensions` / `quick_prompts`, then TypeScript + English module by
   module (split `background.js`); its ~190 tests come along. Then
   the Chrome-backed tools (YouTube transcript, page capture, tabs,
   screenshot, browser task, CDP, forms, debug). The cloud shim is item 12.
4. **UI Studio + UML** (DB ready, 0008; Aurora's
   `ui/deactivated/modules/ui-studio/README.md` is the design contract).
5. **Home / control center** (missions, orchestrator, MCP client —
   `mcp_servers`, `mcp_tools` —, services, tools), footer (runtime and
   hardware).
6. **Terminal phase 3**: fleet, context bridge between sessions, audit /
   panic, exposed to Pi as tools. Aurora's design:
   `../deactivated/experiments/lyria/terminal-migration-plan.md`.
7. **The other tabs** (review Aurora first, design new tables in 0012+):
   music, webnavigator (+ captures), navigator (+ library), wiki (+ reader),
   comfyui (+ prompts), productivity, stats (a `pi_usage` screen),
   detective-tokens (vigilia), suno-integration, toolkit (+ forge),
   editor, pdf, grid, chain; ai-chat voice.
8. **Frontend foundation**: translate the basics' comments (visible
   strings ✅); serve the built UI from the backend (production); Vite 6+
   (esbuild advisory, §8); language from `users.locale`; appearance ✅
   (leftovers above).
9. **Pruning jobs** for append-heavy tables (`events`, `tool_runs` incl.
   `pending_result`, `note_runs`, `note_history`, `pi_usage`, resolved
   `notifications`, consumed pairings).
10. **Cross-platform pass**: Windows `pi.cmd`, secrets file ACL on Windows,
    terminal exit on ConPTY, cross-platform recipes instead of
    `dev/start.sh`, packaging (`.exe`, AppImage, macOS app), packaged data
    dir default.
11. **Beyond loopback** (only if LAN access becomes a goal): login attempt
    limiter, `VESPER_HOSTS` allowlist for the host guard, TLS.
12. **Last: `ai_chat/cloud` + cloud shim** (decided with the user
    2026-09-24: vesper must first work as intended and be well integrated
    with Pi; the shim is then a small addition). Web-AI panes, duo, and
    Aurora's `src/llm/cloud_shim.py` (web AIs as Pi providers over an
    OpenAI-compatible endpoint, stateful per Pi session: primer / delta,
    local compaction capsule, text tool protocol → `tool_calls`). Most of
    it already exists: provider entry via `pi/models`, tools run by Pi
    through the permission gate, bindings in `endpoints`.

**Pi-first follow-ups** (2026-09-24, from reviewing DeepSeek Harness and Pi's example extensions):
- **Security, before installing any extension that spawns `pi`** (e.g. Pi's `subagent` example runs `pi --mode json` without `--extension`): vesper's permission gate is loaded with `--extension`, so those child Pis would run tools ungated. Install vesper's extension into each user's agent dir (`agent/extensions/`) instead, so every `pi` with that `PI_CODING_AGENT_DIR` loads it.
- ~~Per-chat workspace~~ ✅ (Session 9). Left: favorites, the terminal opening in the chat's folder, a default-folder setting in Settings (`users.workspace_root` has no UI yet).
- **Instructions panel follows Pi**: show which `SYSTEM.md` / `AGENTS.md` Pi actually loaded (ask Pi through the extension, never guess), edit them in place, create when missing, `reload` the user's lanes on save (Pi reads them only at startup / reload).
- Presets, subagents, git checkpoints, plan mode: Pi extensions (`examples/extensions/{preset.ts,subagent/,git-checkpoint.ts,plan-mode/}`); vesper only installs them and renders them well.
- DeepSeek Harness (`dsh`, JSON-RPC stdio + ACP): not an engine for vesper; maybe later as a delegated agent over ACP.

**Small open items:** after a provider login, other running lanes of the
same user may keep old credentials until respawn (check whether Pi reloads
`auth.json`, else `restart_user` idle lanes); creating a permission rule by
hand in Settings; more notification sources (MCP down, task failed, turn
done while away); `thinking` in `pi_usage`; live draft sync while two
devices type; a very fast typist (≈15 ms per key) can outrun the
scratchpad's markdown shortcut.

## 12. Open decisions

- ~~Import of `~/.pi/agent` into a per-user agent dir~~: moot since
  session 9, vesper runs Pi on `~/.pi/agent` itself.
- The 12 old test sessions in `data/pi/` (per-profile dirs, unused now):
  leave them, import one when needed, or delete the folder (ask the user).
- The project lives on an NTFS disk through FUSE (slow, no Unix modes, so
  `data/secrets/` is world-readable there): move it to an ext4 disk?
  Suggested to the user, not decided.
- Whether a chat can pin specific Pi resources (a `chats_pi_resources` table).
- Default packaged location of `data/` (AppImage is read-only).
- Default risk of Pi's `bash` is medium (= ask with the defaults). If asking
  for every new command is too much in daily use: treat read-only commands
  (`ls`, `git status`, `cat`...) as low, or ship a default "allow `git *` /
  `cargo *` in the workspace" rule. Decide with the user after real use.
- `web.fetch` is low risk (allowed by default, like Aurora). A model could
  leak data through a fetched URL's query string; if that matters, make
  long query strings medium.
- Global "always" (every chat) from the approvals strip, or only from the
  Settings screen (which cannot create rules yet). The chat modes (session
  9) cover much of it: "Auto" for all chats is one click.
- When to move the dev tooling to Vite 6+ (esbuild advisory, §8). The
  blueprints endpoint already guards on `Origin` because of it.
- Test profiles: two agents testing as `test` at once overwrite each
  other's appearance and state (seen in Session 8). Give each agent its own
  test profile (`test`, `test2`).

## 13. Where to look in Aurora (`../`)

Read Aurora for intent, never for shape (PORTING_PLAN § Porting rules).

| Topic | Aurora path |
|---|---|
| Pi process / bridge / router | `src/pi/proceso.py`, `src/pi/bridge.py`, `src/pi/router.py` |
| Pi extensions (non-RPC control) | `extensions/pi/aurora-session-control.ts`, `aurora-tools.ts`; loaded by `src/pi/proceso.py:39` (`--extension`) |
| Pi credentials (native login) | `extensions/pi/aurora-auth.ts`; UI side: `bridge.py` `_ui_request`, `_control_sesion` |
| Pi models / cloud shim | `src/pi/modelos.py` (was ported as `pi/models`, removed in session 9: Pi's own `models.json`), `src/llm/cloud_shim.py`, `src/llm/providers.py` |
| Tools | `src/tools/` (registry, contract, builtin ~50 tools, notes, forge, browser_task, cloud_ask, cdp, ui_studio, view_actions), `src/pi_tools/`, `extensions/pi/aurora-tools.ts` |
| Web search / fetch | `src/web/providers/` (http, ddgs, cdp) |
| Old DB | `src/db/schema.sql`, `src/db/connection.py`, `src/db/routes/*` |
| Auth (anti-pattern: fake system user) | `src/db/auth.py` |
| Approvals / MCP | `src/mcp/approvals.py`, `src/mcp/*` |
| Scratchpad | `ui/modules/scratchpad/`, `ui/deactivated/modules/scratchpad/`, `src/tools/notes.py`, `src/db/routes/scratchpad.py` |
| Chat UI (rich) | `ui/deactivated/modules/ai-chat/`, the deleted `ui/components/ai-chat/` (git history of Aurora) |
| Home / control center | `ui/modules/inicio/`, `ui/deactivated/modules/aurora/`, `src/home/` |
| UI Studio + VS Code | `ui/deactivated/modules/ui-studio/` (README = design contract; `view/style-builder.js` = workspace + Constructor, `pizarron.js` = Drawing, `live-code.js` = Code), `src/tools/ui_studio.py` (the AI tool), `src/labs_studio.py` (routes), `src/studio_validation.py`, `src/ui_studio/save_component.py`, `src/tools/svg_simplifier.py`, `src/vscode_ws.py`, `deactivated/vscode_extension/aurora-in-vscode/`; UML Studio is separate: `ui/deactivated/modules/aurora-uml-studio/`, `src/uml/` |
| Themes, backgrounds, HUD | `ui/components/themes/index.js`, `manager.js`, `themes/backgrounds/*.js` (git HEAD; 27 scenes, `loaders.js` lists them), `themes/hud/` (Aurora's interface modifier) |
| Web relays | `extensions/aihub/content-scripts/relay/` (read `README.md`), `vigilia/`, `background.js` (`_messageTiming`, auto-continue, endpoint registry); a copy lives in `vesper/extensions/aihub/` |
| Terminal | view `ui/deactivated/modules/terminal/view/terminal.js`, server `src/terminal_runtime.py`, worker `extensions/aihub/terminal-server/` |
| Forge | `src/tools/forge.py`, `forge_build.py` |
| Music | `src/musica/`, `src/audio_engine.py`, `ui/modules/music/` |

## 14. Log

- 2026-09-22 — Session 1: DB designed (0001–0010), core + Pi RPC ported and
  tested, crate translated to English, legacy stubs archived, docs rewritten.
- 2026-09-22 — Session 2: auth + sessions + pairing over HTTP (`core/auth`,
  `core/notifications`, `api/auth`, `api/approvals`), argon2 dependency,
  host guard, 30 tests. Smoke-tested end to end with curl.
- 2026-09-22 — Session 3: Pi bridge over WebSocket (`pi/bridge.rs`,
  `core/chats`, `api/chats`), untranslated Pi events, `pi_operations`
  allowlist, multi-device dialogs, 33 tests. Smoke-tested with the real Pi.
  Reviewed how Aurora handled Pi credentials (native login through its Pi
  extension) and ported it: `pi-extension/` (English TS inside Pi),
  `--extension` in `launch_spec`, `extension` channel in the bridge. 33
  tests + 2 real-Pi tests (provider list, login dialog cancelled).
  Then ported the rest of Aurora's Pi extension (session-control family,
  same module layout); rpc-abort dropped (fixed upstream in Pi 0.87);
  tools deferred to the tool registry. 3 real-Pi tests.
- 2026-09-23 — Session 4: first UI slice (login, chats, live Pi chat,
  dialogs, provider login, model picker, i18n en/es); found 28 basics
  components that do not parse (fixed only the ones used). Not seen in a
  browser yet. Copied Aurora's browser extensions (aihub, suno-fix) into
  `vesper/extensions/` to port; mapped Aurora's terminal app (terminal phase 3 in §11).
  Reviewed every Aurora module and wrote the tab map (ARCHITECTURE § Tabs):
  +`terminal`, +`ui-studio`, 7 sub-features, mirror complete (22 ⇄ 22).
  Then made the built code respect the mirror: chat backend moved into
  `features/ai_chat/chat/` (`/api/ai-chat/*`), features mount their own
  routes through the airbag, UI shell reduced to shared pieces.
  Terminal phase 1: full Rust backend (engine + `features/terminal`), xterm
  UI, tab switching in the navbar; 36 tests, end-to-end WS verified.
  Replaced raw HTML in the app views with vesper's basics (Tabs, Item,
  Empty, Alert, Badge, Accordion, Typography); fixed `Item` in basics to be
  clickable instead of routing around it; rule added to ARCHITECTURE.
  First real DB (user profile); migrations frozen. Terminal phase 2:
  `0011_terminal`, history / restore / update / interrupted, History and
  Details dialogs; 37 tests, verified across a server restart.
  Permissions: resolver + Pi tool gate (extension `tool_call` hook →
  `/api/permissions/check` → allow / deny / ask on every device with
  "always/never in this chat"), `/api/events`, approvals strip; 43 tests,
  end-to-end with the real hook.
- 2026-09-23 — Session 5: agent profile `test` / `test` and local exl3
  model configured (§9); first real model turn through vesper, with a
  `bash` call gated, approved and run. The `deml` chat's model `unknown`
  was a lane whose Pi started before its `models.json` existed (Pi reads
  it only at startup). Reviewed how Aurora wired models into Pi
  (`modelos.py`, `cloud_shim.py`); ported the `models.json` part as
  `pi/models` (seed loopback providers, sync `contextWindow` with the
  server); 45 tests, verified live (seed + 100000 → 229376). Found the
  graceful-shutdown hang (§10). Permissions §11.1(a): client-sent `bash`,
  package install/remove/update and exports to a path, and every new
  terminal, through the same resolver (`client_command_risk`,
  `check_and_wait`); 47 tests; verified live (bash approved runs / denied
  → `permission.denied`; terminal allowed by default / denied by a rule).
- 2026-09-23 — Session 6 (with the user; driven in their Chrome over CDP
  and with the local exl3 model). 48 → 66 tests.
  - **First browser use — why a gated turn looked frozen.** The approvals
    strip never showed: (1) Vite's `server.fs.allow` covered only `dev/`,
    `Typography.tsx` got a 403 and Vite dropped its import, so the strip
    threw on render (fix: `dev/vite.config.ts` `fs.allow: [".", "../ui"]`,
    never `vesper/` because of `data/`); (2) the Vite proxy held
    `/api/events` headers until the first keep-alive, 20 s, losing events
    (fix: `api/events.rs` starts the stream with a `ready` comment).
  - **Server lifecycle** (`main.rs`, `core/approvals.rs`): pending
    `permission` approvals expired at startup (`expire_orphans`; pairings
    kept); SIGTERM no longer hangs with open SSE / WebSocket clients (3 s
    `SHUTDOWN_GRACE`, like aiohttp's `shutdown_timeout` in Aurora).
  - **Basics** (`ui/components/basics/`): repaired the last 20 (19 did not
    compile: `style={width:{pct}%}`, unclosed `.map(`, shifted closing
    tags, imports inside functions; Calendar threw at runtime from a stray
    backtick = tagged template). FlyoutMenu: hover intent (a sibling folder
    opens only once the pointer rests 100 ms) so diagonal moves work. Item:
    `div role="button"`, keyboard, focus ring, can hold ItemActions.
  - **Permissions finished** (`core/permissions.rs`, `api/permissions.rs`,
    bridge, `pi/mod.rs`, UI): project trust gated (`trust` decision true,
    `default-project-trust = always` → high) with its own sentence in the
    strip (`approval.target.<target>`); a trust change restarts every lane
    of the user (`restart_user`: Pi decides trust only at startup, lanes
    share the workspace); Pi extension `confirm` dialogs through the
    resolver (`confirm_request`, `decide`; the lane answers from rules even
    with no device; "always / never in this chat" in `PiDialog`); Settings
    → Permissions (`list_rules`, `set_rule_decision`, `delete_rule`,
    `/api/permissions/rules*`, app / sidebar only, `permissions_changed`).
  - **Notifications** (`core/notifications.rs`, `api/notifications.rs`,
    `pi::watch_lane`, navbar bell): dedup → occurrences, read / dismiss,
    click opens the chat (`ui/src/navigate.ts`); sources: "Pi is waiting
    for you" (open dialog), "Pi stopped unexpectedly" (`vesper_process_exit.expected`
    tells a crash from a stop). One shared EventSource (`ui/src/events.ts`).
  - **Pi / bridge** (`pi/`, `features/ai_chat/chat/`): bug found and fixed —
    the chat's session was re-bound only on attach, so after a crash the
    next prompt went to a fresh session (`ensure_bound` before every
    command); new profiles get a default model on a live local server
    (`pi/models::seed_default_model`: a chat on llama.cpp :8080, usually
    off, never answered); `pi/usage.rs` (one `pi_usage` row per run); idle
    reaper (15 min); `PATCH /api/ai-chat/chats/:id` + list actions (rename,
    pin, archive / restore) + server-side draft.
  - **Tools** (`crate/src/tools/`, `api/tools.rs`, `pi-extension/tools.ts`):
    registry (schema validation, gate with the real resource, `tool_runs`,
    `request_id` replay), native in Pi as `vesper_*` (the hook lets catalog
    tools through; the gate is at run time); `web.search` (DuckDuckGo lite),
    `web.fetch` (SSRF-safe: public addresses only, pinned, redirects
    re-checked), `notes.list/read/search/append`.
  - **Scratchpad phase 1** (`features/scratchpad/`, `ui/src/modules/scratchpad/`):
    notes + blocks (fractional positions, per-note revision, FTS search,
    markdown ⇄ blocks, `note_changed`), tab from basics with 10 block
    types and Enter / Backspace / markdown shortcuts. Found while testing:
    `requestAnimationFrame` does not run in background tabs (focus moved
    through state + effect instead); a background CDP window gets no key
    events without focus emulation (test harness, §9).
  - **Docs**: Aurora inventory with sizes (PORTING_PLAN § What is left from
    Aurora); rule "Aurora's UI code is not ported, tabs are rebuilt from the
    basics" (ARCHITECTURE, PORTING_PLAN rule 8); handoff §4–§14 rewritten
    to match the code; §11 "Next session starts here"; README and module
    READMEs updated.
  - Left as it was: profile `test` data (test chats remain, test notes
    remain in "Vesper plan"), no commit (the user wants Aurora in first).
- 2026-09-23 — Session 7: scratchpad server undo / redo, more `notes.*` tools, send to scratchpad from the chat (steps 1.1–1.3).
  `store.rs`: `note_history` rows in every block mutation (one group per
  store call: pasting blocks or a Pi `notes.append` = one undo), `undo()`
  restores full block states (upsert, so a deleted block returns with its
  id and place; gone chats / sessions become NULL), a new edit drops redo;
  routes `notes/:id/undo`, `/redo`. UI: Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y in
  the blocks save pending text first, then undo; found in the browser that
  undoing a new block lost the focus (the next Ctrl+Z went nowhere): the
  nearest block takes it. 67 tests; verified over the live API (profile
  `test`) and in Chrome over CDP (type, undo unsaved text, undo a block,
  redo twice). Test notes archived.
  Then step 1.2: `notes.current` (the UI writes the open note to
  `user_context` through `PUT /api/scratchpad/current`), `notes.update_block`,
  `set_task`, `move_block`, `delete_block` (medium: they ask by default);
  approval sentences for them (en / es). 68 tests; verified on a throwaway
  server with an inserted `pi` session: the tools listed, `current` before /
  after opening a note, `set_task` asked → approved → ran, `delete_block`
  asked → denied → `permission.denied`, Ctrl+Z undid Pi's change; and in
  Chrome that opening a note writes `user_context`. The real model was not
  running (:8888 and :8080 down): a real Pi turn with these tools is left.
  Then step 1.3, send to scratchpad from the chat: each assistant message
  with text has a "Send to scratchpad" action → `SendToNoteDialog` (notes
  from `listNotes`, or a new title) → `POST notes/:id/blocks {markdown,
  source_chat_id}` (the route splits the markdown; a chat that is not the
  caller's → `chat.not_found`, nothing to add → `scratchpad.invalid_block`)
  → "Open note" navigates to the scratchpad (it now takes links:
  `takeLink` / `onNavigate`). Verified over the live API (refusals) and in
  Chrome on the `test` chat "notes test": dialog, new note, open, blocks
  marked with the chat. The harness needs `text: "\r"` on Enter for a
  form to submit. Test notes archived.
  Then step 1.4 (part): mini table and image blocks. Backend: markdown
  tables ⇄ `mini_table` both ways (Pi reads and writes tables), table text
  derived for search, `files.rs` (bytes sniffed, SVG refused, 10 MB,
  owner-only reads) + `BadFile` error. UI: `MiniTable`, `ImageBlock`,
  paste to image, shared `upload()` in `api.ts`; fixed on the way: a type
  change within 500 ms of typing dropped the pending text on the server.
  70 tests; verified in Chrome (`test`): paragraph → table keeps its text
  as the first header, cell typing + add row saved and searchable, image
  picked through the file input shows (8 px PNG served with the cookie),
  SVG upload → `scratchpad.bad_file`. Not verified: pasting an image (CDP
  cannot fill a real clipboard easily). Test note archived.
  Then the rest of step 1.4: toggle, mini kanban, form field, bookmark,
  drawing, and `notes.update_row`. Basics improved: `TypographyLink` (only
  http(s) becomes a link, new tab, `noopener noreferrer`),
  `CollapsibleTrigger` passes extra props (aria-label). 71 tests; verified
  in Chrome (`test`): each block created from a paragraph, toggle folds,
  board card moved to the next column and found by search, checkbox field
  saved, bookmark of example.com titled "Example Domain",
  `javascript:` URL → `web.invalid_url`, a mouse stroke saved as points.
  Test note archived.
  Then steps 1.5–1.6: code runs (`runs.rs`, gate `notes.run` medium) and
  export to `<workspace>/scratchpad/`. 73 tests; verified in Chrome
  (`test`): a `sh` block asked (approval with the code), approved, ran in
  the user's workspace (stdout + stderr shown, kept after reload), export
  wrote the markdown file (removed after). Scratchpad phase 2 done.

- 2026-09-23 — Session 8: rich chat UI (step 2) finished. Found that most
  of it had been written after session 7 without docs (slash commands,
  `ToolCallView`, `ChatPanels`, `sessions.rs` routes: resume, import,
  share, changelog, system prompt, usage); checked it (74 tests, `vite
  build`) and documented it. Added: Mermaid diagrams in assistant messages
  (the basics `Markdown` `code` renderer; lazy chunk); the Instructions
  panel on `/api/ai-chat/system-prompt`; history from `get_entries` (active
  branch, entry ids), live events buffered during the load, a reload on
  `agent_settled`, and two guards that fix a real bug: attaching mid-answer
  used to stream deltas into the previous saved message and `message_end`
  replaced it. "Send to scratchpad" now sends `source_entry_id`. Verified:
  transcript test; `get_entries` over the live WebSocket (profile `test`,
  chat "notes test": 9 entries, 7 on the branch, all with ids); in Chrome
  over CDP (isolated context): the chat loads with its tool calls, the
  Instructions panel opens, a Mermaid block renders an SVG and a broken
  one falls back to code, no exceptions. Then with the real model (exl3
  qwen 27b, real keyboard input): a new chat asked for a flowchart, Pi
  answered in 11 s, the diagram rendered as SVG; "send to scratchpad" on
  it made a note whose blocks carry `source_entry_id`. Not verified:
  saving `SYSTEM.md` from the panel (route predates this session). Known:
  a diagram re-renders on every streamed delta (fine so far; render only
  after `message_end` if it ever costs).
  Then step 3.1, the extension paired with vesper. Found: pairing needed
  the system token, which a browser extension cannot read; added pairing by
  one-time code (`core/auth`, `/api/pair/code`, `/api/pair/redeem`,
  `/api/auth/devices`), Settings → Devices, and the extension side (popup
  form, token in `chrome.storage.local`, 7779 → 7780, Aurora's public
  token endpoint gone; one extension test updated to the new rule). 75
  tests; verified live in Chrome (profile `test`): code made in Settings,
  redeemed lowercase by a client, a second redeem = 404, the device listed
  live, the paired client refused `/api/auth/devices` (403), disconnect
  → its token 401. Not verified: the popup itself in a browser.
  Then step 3.2 (decided with the user: Pi runs its own tools for relays):
  `pi/control.rs` (the control channel, moved out of the chat bridge),
  `run-tool` in the Pi extension (`run-tool.ts`, Pi's `createTool`),
  `tools::run_gated` (the shared gate / record / replay path), Pi's 7
  tools on `/api/tools/:name/run` for the extension client. 75 tests + 4
  real-Pi; verified live (profile `test`, a client paired by code): `ls`,
  `write`, `read` allowed at once (Pi up in 570 ms), a missing file =
  `isError`, `bash` with `rm` asked as high → approved → `relay 42`, the
  same `request_id` replayed without running, an `app` client refused.
  Then, asked by the user: the extension renamed from Aurora to vesper
  inside (manifest name `vesper`, every identifier, message type, storage
  key, tool name — `aurora_help` → `vesper_help`, `aurora.web.fetch` →
  `vesper.web.fetch` — comment and string; `aurora-bridge.js` →
  `vesper-bridge.js`, `aurora-visibility-shim.js` → `vesper-visibility-shim.js`;
  `_metadata/` removed, Chrome rebuilds it). 2662 replacements in 229
  files; paths to Aurora's own sources read by tests (`ui/modules/aurora/…`,
  `../../pi/aurora-*.ts`) kept. Every file parses; extension tests
  unchanged (93 pass, the same 95 fail). A copy of the folder before the
  rename was kept only in the session scratchpad.
  Then, from the user noticing the Card border was not the accent: the
  whole accent was dead. `ui/vesper-globals/tokens.css` had
  `--vesper-accent: var(--vesper-accent)` (Aurora's `--aurora-accent`
  alias turned into a self-reference by the rename), declared after the
  real value: a cycle makes the property invalid, so all 111 uses of
  `--vesper-accent` and everything derived (`--vesper-edge`,
  `--vesper-accent-dim`, the focus ring) were empty and borders fell back
  to the text color. Line removed; no other self-referencing custom
  property in `ui/`. Verified in the gallery: accent `#c2182a`, Card
  border `rgb(194, 24, 42)`.
  Then Checkbox and Separator (the user thought them broken). Checkbox:
  its visual box (`position: relative`, after the input) sat over the
  transparent input, so a click only worked through a wrapping `<label>`;
  a bare Checkbox (the chat's Models panel, the Demo's table) never
  toggled. Fixed with `pointer-events: none` on the box (Switch and Radio
  are fine: their visuals are not positioned). Separator: the component
  was right; 41 Demos use Aurora's layout utilities (`flex`, `flex-col`,
  `gap-*`, `items-center`...) that vesper never had, so Demos lost their
  layout and vertical separators measured 1×0. Added the ~15 helpers the
  Demos use to `dev/preview.html` only (the app does not use them).
  Verified in the gallery with real clicks: table row → indeterminate →
  all → none, labels, disabled; vertical separators 1×20.
  Then, from the user: the gallery discovers demos. Every basic's `Demo`
  (and its demo-only data and helpers) moved to `<basic>/demo.tsx` (59, by
  a script; imports only the demo used were dropped from the component,
  e.g. Checkbox no longer imports Field); `dev/preview.tsx` is
  `import.meta.glob` over `ui/components/**/demo.tsx` (not `_shared`) and
  `ui/src/modules/**/demo.tsx`, grouped by folder, each demo inside an
  error boundary. Globs take relative patterns (the `/ui` alias does not
  apply); `dev/vite.config.ts` watches `../ui` so a new `demo.tsx` shows
  up without a restart (verified: a demo added under
  `modules/scratchpad` appeared live). Also `tsconfig.json` at the root
  for the editor (`/ui/*` paths, Preact JSX, Vite types): the missing
  module / JSX errors are gone; 434 errors remain because the basics'
  props are untyped (destructured props read as required) — typing every
  basic's props is the fix (PORTING_PLAN, still open).
  Tabs rewritten earlier this session (the user did not like it): parts
  find their Tabs through context (nested Tabs and wrapped triggers work;
  before, the outer Tabs cloned into the inner one), arrows / Home / End
  with a roving tabindex, `aria-controls` / `aria-labelledby`, a
  `forceMount` panel stays mounted hidden, triggers are `div role="tab"`
  (they may hold controls). Verified in the gallery and the navbar. Its
  look is still to decide with the user. Slider redesigned with the user:
  pointer events (press on the track jumps the nearest thumb), wheel
  (one step per notch, Shift ×10, touchpad deltas add up, the page does
  not scroll), PageUp / PageDown / Home / End, steps from `min` without
  float noise, value bubble, `format`; look "evening star" (hairline,
  crimson fill, diamond thumb). Next with the user: appearance — themes
  from the DB are global tokens; an interface style is chosen by
  `<html data-interface>` but each basic owns its look for it
  (`<basic>/<basic>.<style>.css`); backgrounds are components.
  Then day mode, before backgrounds (the user asked whether the basics
  were ready for day / night). The basics were: no fixed color in any
  basic's CSS or TSX, only tokens. The tokens were not: the light block
  only changed the text, leaving a black background and white-alpha
  borders (Aurora papered over the same gap with ~100 `!important`
  overrides of Tailwind classes). `tokens.css` now flips the whole
  material scale under `html[data-theme-mode="light"]` (background,
  surfaces, field, overlay, borders and shadows as ink on paper, glass,
  state colors, `color-scheme`); derived tokens follow. The gallery has a
  Night / Day switch (a basics ToggleGroup, remembered in the browser: a
  dev tool, not the person's appearance). Checked in the gallery: the
  only dark fills in day mode are the accent's own (checked, progress,
  switch on, slider fill). Open: the 32 DB themes carry dark-only
  `surface2` / `accentDim`; applying a theme must leave those to the mode
  (or the themes need day values).
  Then the gallery as a small UI Studio (the user's idea): tabs per layer
  (`Basics`, `Backgrounds`, `Skins`, then modules with demos; counts on
  each) on the basics Tabs, and a Day / Night `Toggle` beside them (emoji
  until the icon set has sun / moon). The icon set moved from
  `basics/_shared/Icon.tsx` to its own basic `basics/icon/` (29 imports
  updated) with a demo grid of all 57 names and a dev warning for an
  unknown name (before, it drew an empty box silently). Agreed layout:
  `ui/components/complex/backgrounds/` (scenes are components, each with
  `mode`) and `ui/components/complex/skins/` (a skin's own tokens and SVG
  ornaments; the look of a basic under a skin stays next to the basic).
  Found: `Button`'s `active` duplicates `Toggle` (to remove).
  Then a navigation for the gallery, built from basics (the user asked
  whether they could compose it): `SidebarProvider` + `Sidebar` with an
  `Input` filter (Enter jumps to the first match), one `SidebarMenuButton`
  per demo of the open tab, the one on screen marked while scrolling
  (IntersectionObserver over every section, the first visible in page
  order wins; reading only the changed entries marked the wrong one), and
  70vh of room at the end so the last demos can reach the top. Sidebar
  basic improved on the way: collapsed, a button shows its label as the
  tooltip (it passed `undefined` either way) and its initial when it has
  no icon; its demo asked for a `grid` icon that does not exist.
  Verified with real clicks, typing and wheel: jumps land 64 px under the
  bar, the marker follows.
- First background: `ui/components/complex/backgrounds/castle/` (Castle.tsx,
  castle.css, silhouette + moon SVGs, demo.tsx), ported from Aurora's vector
  Castle. `mode` dark/light is a class on the root, not the html attribute,
  so both can show side by side; the shared scene tones (`--scene-ink`,
  `--scene-ink-soft`, `--scene-ground`, from the accent) live in
  `backgrounds/scene.css` for every scene to reuse. SVG ids come from
  `useId` so two instances do not share a gradient or mask. Pending: user
  review, then the other 26 scenes.
- Gallery timeline (Backgrounds tab only): a play/pause Toggle and a 0–60 s
  Slider in the studio bar driving every CSS keyframe animation inside
  `.preview-demo` via the Web Animations API (transitions of the studio's
  own controls are left alone). Dragging the time pauses and seeks all of
  them to that second. `Toggle` basic now passes extra attributes through
  (an icon-only toggle needs `aria-label`).
- `_shared/keepInView.ts`: small anchored bits (slider value bubble,
  tooltip) flip to the other side (`data-flip`, CSS swaps top/bottom) when
  the viewport or a clipping ancestor has no room, and slide sideways back
  in (`--vesper-fit-x` through the `translate` property, so it composes
  with their animated `transform`). Slider re-checks on every render and
  on thumb hover; TooltipContent when it opens. Found because the gallery
  timeline's bubble went off the top of the page. Occlusion by a sticky
  bar is not clipping and is not handled. Tooltip demo text now English.
- Basics are English only (user rule until i18n reaches them): ~150
  strings in ~50 files translated -- component defaults (Close, Loading,
  Previous/Next, Pagination, Search..., Pick an option, (empty)), Calendar
  weekdays/months (Monday first kept), and every demo (Aurora mentions
  now vesper, `es-AR` date → `en-US`). Checked in the gallery: 60 demos,
  0 errors, no accented Spanish left in text, titles, aria-labels or
  placeholders. Comments inside basics are still Spanish (not visible).
  Found on the way: Calendar asks for `chevronLeft`/`chevronRight` icons
  that do not exist yet (for the icon brief).
- First skin, Gothic: `[data-skin="gothic"]` (on <html> or any element).
  `complex/skins/gothic/gothic.css` (radius 0, accent-tinted borders, serif
  display font stack, four corner-filigree SVGs as `--skin-corner-*`),
  `complex/skins/skins.ts` (SKINS + applySkin), `card/card.gothic.css`
  (hairline + inner rule, corner ornaments masked in the accent, small-caps
  serif title), `button/button.gothic.css` (small-caps serif, accent
  underline on hover). Skins demo: the same specimen card (input, checkbox,
  slider, buttons) under Default and Gothic side by side. Gallery bar:
  a Default / Gothic ToggleGroup applying the skin to the whole gallery
  (stored as `vesper-preview-skin`). Known: with the global skin on
  Gothic, the demo's Default side inherits it too. Pending: user review,
  the Gothic look for the rest of the basics, DB column for the skin.
- After the user's review of Gothic v1: default Slider thumb and finials
  are now round dots (the diamond goes). New basic piece `icon/Drawing.tsx`
  + `icon/drawings/*.svg` (chain, padlock, gothic-frame), shown under the
  icons in the Icon demo ("Drawings"). Gothic v2: Card frame is a 9-slice
  mask (`mask-border` / `-webkit-mask-box-image`, gothic-frame.svg: double
  rule, chamfered corners, studs along the edges) replacing the corner
  filigree files; display font now Noto Serif 600 (Noto Serif Display was
  hard to read), buttons keep the default font; Slider is a chain (track
  masked with chain.svg, lit in the accent up to the value, cold iron
  after) with a padlock thumb. Slider exposes `--slider-start/--slider-end`
  on its root so a skin can paint the fill without the range element.
- Live reload of the icon set: Icon.tsx was hot-swapped alone (Prefresh),
  the demo kept the old `ICON_NAMES`, so icons the other AI added did not
  show until a reload. Icon.tsx and Drawing.tsx now pass their updates to
  their importers (`import.meta.hot.accept(() => invalidate())`); checked:
  a drawing added/removed with the page open shows 3 → 4 → 3, same window.
- Gothic frame covered text: gothic-frame.svg had no width/height, so the
  9-slice numbers were scaled ~3×. Fixed with width/height 72.
- Global `*, *::before, *::after { box-sizing: border-box }` added to
  ui.css: Aurora got it from twind's preflight and the basics assume it
  (Input at width:100% + padding overflowed its card). Buttons now
  `font-family: inherit` (they rendered in the UA's Arial).
- Layering decided with the user: basics keep only static primitives (the
  icon set and its demo); decorative SVGs, still or animated, are
  `complex/ornaments/<name>/<name>.svg` (chain, padlock, gothic-frame moved
  there; `Drawing` became `complex/ornaments/Ornament.tsx`, which takes a
  `src` and loads nothing; `ornaments/demo.tsx` globs the files for the
  gallery). Gothic's CSS points at the ornaments. Gallery tabs: Basics,
  Ornaments, Backgrounds, Skins; the animation timeline shows on Ornaments
  and Backgrounds. Next: first animated ornament (candle), bats taken out
  of Castle as an ornament.
- Gallery remembers where you were: the section on screen is written to
  the address (`preview.html#basics-Slider`, replaceState while
  scrolling); on load, or when the hash is edited by hand (hashchange),
  the gallery opens that tab and scrolls to it. Links to one component can
  be shared. Unknown hashes fall back to the stored tab. No DB: a dev tool.
- First animated ornaments: `ornaments/candle/candle.svg` (flame flickers:
  scale/skew keyframes inside the SVG) and `ornaments/bats/bats.svg` (four
  bats with ears and scalloped wings, flapping + drifting, delays apart).
  Animations live in the SVG's own <style> (with prefers-reduced-motion),
  so they run as a mask too (checked: two captures apart differ); the
  gallery timeline cannot pause them (they are images). Demo cell label
  no longer overrides the ornament's color. Castle still has its own bats
  (to switch to the ornament later).
- Themes are live. Migration 0012: built-in theme `vesper` (#c2182a,
  accent only) as the default (the untouched 'aurora' rows moved to it,
  new users start on it via the recreated trigger) and
  `user_appearance.skin` (default 'default'). Column default of theme_id is
  still 'aurora' (SQLite cannot alter it): deleting a personal theme falls
  back to 'aurora'. `core/appearance` (themes, get, update with checks:
  mode, slug background/skin, theme visible to the person) + test;
  `api/appearance` (GET/PUT /appearance, GET /appearance/themes, PUT only
  from app/sidebar, hub `appearance_changed`). UI shell
  `ui/src/appearance.ts`: `paint` (accent + rgb, data-theme-mode, skin),
  `useAppearance`, `useThemes`, `AppearancePainter` mounted by App after
  login. Settings → Appearance (`view/appearance/`): Night/Day, Interface
  (skins), themes by category as ToggleGroups with swatches; the pure
  `AppearanceView` also has a gallery demo on local state (never saves).
  The DB themes' accentDim/surface2/edgeGlow are ignored on purpose: the
  tokens derive them from the accent in both modes. tokens.css:
  `--vesper-surface-2` and `--vesper-link` now derive from the accent too
  (they were fixed crimson). Checked as `test`: load paints #c2182a, Jade /
  Day / Gothic apply and persist across reload, a PUT from elsewhere
  repaints live; deml's row moved to vesper/dark/default. cargo test: 76
  pass. tsconfig: dropped the deprecated `baseUrl` (paths are relative to
  the tsconfig since TS 4.1).
- Gallery Settings demo now paints the whole gallery like the app (accent,
  day/night, skin via `paint`), still never saving to the DB. The gallery
  watches <html> (MutationObserver on data-theme-mode, data-skin, style)
  so its own Night/Skin toggles follow any demo that repaints the page, and
  it stores the accent (`vesper-preview-accent[-rgb]`) to restore it on
  load. Checked: Amber + Day + Gothic repaint everything, survive reload,
  the bar's toggles follow both ways. Seen during the checks: the `test`
  profile's saved theme changed to themes nobody here picked (Lime, then
  Biolum): another client is using `test` at the same time.
- Background picker: `complex/backgrounds/backgrounds.ts` finds every
  scene by itself (`<id>/<Name>.tsx` exporting `<Name>`, lazy import:
  only the chosen scene loads) plus `none`. `Backdrop.tsx` draws the scene
  fixed behind the page (z-index -1) from <html>'s `data-background` and
  `data-theme-mode` (MutationObserver), so app and gallery share it:
  `paint` now sets `data-background`, `AppearancePainter` renders the
  Backdrop, the gallery renders one too and stores
  `vesper-preview-background`. Settings → Appearance has a Background row
  (None, Castle…). The DB default `starfield` shows nothing until that
  scene is ported. Checked in the gallery (Castle night/day, reload,
  None) and in the app via PUTs (castle dark → light live, starfield →
  none). Castle crops a lot on tall windows (viewBox 1600×900 + slice).
- Starfield ported (`backgrounds/starfield/`): canvas stars rising and
  twinkling + accent sparks every 2.5 s; colors read from CSS (canvas
  `color` = scene ink, `border-color` = accent, background = ground), a
  mode change restarts the field, reduced motion draws one still frame,
  32 stars on ≤4 cores. It is the DB default, so the app shows it now.
- Castle no longer crops: the 1600×900 stage grows toward the spare side
  (ResizeObserver → viewBox): tall windows get sky above (moon and stars
  stay near the top), wide ones get sky and flat hills to the sides; the
  castle keeps its size on the bottom.
- Scene demos (user's idea): `backgrounds/SceneFrame.tsx`, one resizable
  frame (drag the corner) with its own day/night Toggle, starting from the
  page's mode. Scenes now use their own ground per mode (`scene.css`:
  #050304 / #f8f6f6), not the page's `--vesper-bg`, so a day scene looks
  right inside a night page; Castle's light-mode dimming removed.
  For the other AI porting the remaining 25 scenes: folder `<id>/`,
  `<Name>.tsx` exporting `<Name>({ mode })`, colors from `--scene-*`,
  demo = `<SceneFrame scene={Name} />`; it shows up in Settings by itself.
- Ornaments demo: click a cell to copy its import line; `Ornament` gained
  `repeat` (tiles along the width: chain, border strips), and the chain is
  shown as a strip instead of one link (it looked like a magnifier).
- 2026-09-24 — Session 9 (with the user):
  - **"Always in this chat" asked again for every new command**: the rule
    kept the exact command. `permissions::remember` now covers the tool at
    that risk in that chat; high risk and `confirm` stay exact.
  - **Chat modes** (`0013_chat_mode`): Manual / Edit automatically / Auto /
    Bypass, in `permissions::decide` only when the rules say ask (a deny
    rule still denies; a `confirm` is never answered by a mode; only
    requests made in a chat have one). Default per person (`GET/PUT
    /api/ai-chat/mode`), override per chat (`PATCH chats/:id {mode}`, ""
    = back to the default); only app / sidebar change them (an agent never
    widens its own gate). 77 tests.
  - **Composer bar** (`view/chat/ComposerBar.tsx`, `scripts/chat/mode.ts`):
    attach (images as Pi images, other files as text in the message), `/`
    opens the slash menu, time since the chat was last used, model picker
    (moved out of the header) with the effort level, mode menu (This chat /
    All chats, the four modes, effort slider on `set_thinking_level`),
    stop, send. `vite build` passes. **Not verified in the browser yet**:
    the running backend (started by another agent session) needs a
    restart to run 0013.
  - **Tool calls cut short** (aborted, Pi stopped) no longer spin forever:
    no result and no live turn = `cancelled`; border green when done, red
    when failed or cancelled; long tool summaries ellipsize (Accordion's
    label got `min-width: 0`).
  - **Per-chat workspace** (`0014_chat_workspace`, decided with the user:
    chosen only while the chat is empty, any folder for now):
    `paths::workspace(user, chat)` (the chat's folder, else the person's
    default; a missing chosen folder is `chat.workspace_missing`, never
    recreated) now feeds the lane's cwd, `/api/permissions/check`, the
    bridge's `authorize` and share. `PATCH chats/:id {workspace}` (app /
    sidebar only; `chat.workspace_locked` once Pi wrote the session file;
    stops the lane so the next attach spawns it there), `GET
    /api/ai-chat/workspaces` (default + recent), `GET
    /api/ai-chat/folders?path=` (folder browser, hidden ones left out). A
    new chat starts in the folder of the last one. UI: `WorkspacePicker`
    chip in the composer bar (recent, default, browse; locked chat = "new
    chat in another folder"), folder name in the chat list; the chat view
    remounts on a folder change so every device re-attaches. 78 tests;
    verified with the real backend: a chat set to `aurora/` spawned Pi with
    that cwd; invalid / locked answered with their codes. **Not yet
    driven in the browser.**
  - **Basics audit** (with the user: "everything from the basics; a basic
    that falls short gets better"). Raw HTML in `ui/src` went from 25
    places to the 3 accepted ones (hidden native file input, a note
    image's `<img>`, the terminal's `div role=tab`). Basics improved, each
    in its demo: `Sidebar` (`description`, `SidebarMenuActions` /
    `SidebarMenuAction` as siblings of the row button, `useSidebar`,
    `storageKey` remembers collapsed per device, English labels, 240px);
    `Item` (`ItemGroup`: a scrollable list); `Badge` (`onRemove` chip);
    `CodeView` (`diff` colors +/- lines, `className`). Moved onto them: the
    chat list and the scratchpad note list (`Sidebar`, groups Pinned /
    Chats / Archived, collapsible), slash menu, note and folder pickers
    (`ItemGroup`), attachments (`Badge onRemove`), every tool view and
    code-run output (`CodeView`), web results (`TypographyList`), login
    links (`TypographyLink`); their hand-made CSS deleted. Checked over
    CDP: the gallery's 60 sections render with no error, the app's chat
    tab shows the new sidebar and composer bar, no exceptions.
  - **Opening a chat is instant**: its history used to wait for the
    chat's Pi to spawn and switch session (0.4–1.5 s cold). `GET
    /api/ai-chat/chats/:id/entries` reads Pi's own `.jsonl` (the path in
    `pi_resources`; leaf = last entry, as Pi restores it; header and broken
    lines skipped): ~15 ms for 137 entries, same entries as `get_entries`.
    `useChat` shows it at once and Pi's answer replaces it once attached.
    Next: do not spawn a Pi just to look at a chat (attach lazily on the
    first command when its lane is asleep).
  - **`dev/check.mjs`** (asked by the user): the whole verification in one
    command (§9).
  - **Pi runs on its own home** (decided with the user: "Pi manda"; the
    per-profile agent dirs were security theater, the OS account is the
    boundary, and they cut Pi off from its SYSTEM.md, extensions, packages
    and sessions). `paths::pi_home()` (`PI_CODING_AGENT_DIR` or
    `~/.pi/agent`) is `PiManager::agent_dir()` for every profile; no
    `--session-dir`, so Pi keeps sessions per folder as in the terminal;
    `pi/models.rs` removed (Pi's `models.json` is Pi's). `GET
    /api/ai-chat/sessions` reads every folder of Pi's sessions; `?chat=` /
    `?workspace=` keep the ones whose header `cwd` is that folder by real
    path (a symlinked path lands in another session folder and still
    belongs); Resume lists the chat's folder. Saving Instructions writes
    Pi's real `SYSTEM.md` and `reload`s every idle running Pi
    (`PiManager::reload_all`). Verified: Instructions shows the user's own
    SYSTEM.md; 316 Pi sessions seen, 201 for `aurora/` (both paths); a new
    lane spawned with `PI_CODING_AGENT_DIR=~/.pi/agent`, no
    `--session-dir`, its session file in Pi's `aurora` folder. The 12
    sessions of the old per-profile dirs stay in `data/pi/` (tests; import
    one if needed). **Next:** the chat list built from Pi's sessions of the
    chosen folder (vesper's rows = the person's layer over them);
    `restart_user` / trust now concern the one shared Pi.
  - **vesper UI Studio, blueprints** (`docs/UI_STUDIO.md`, the idea board):
    a view's variant is a list of exact edits (`ui/blueprints/<name>.json`),
    never a copy. `dev/blueprints.ts` (Vite plugin) serves `?bp=<name>`
    pages with the edits applied in memory (imports carry the query; the
    HTML hook runs `order: 'pre'` and gives the entry its own `src`, since
    Vite's inline-script proxy is one module shared by every copy of the
    page); the gallery's Blueprints tab shows original vs variant in real
    app frames at three widths; `dev/blueprint.ts check|apply|revert`
    ("I like it" lands exactly what was seen; revert restores a snapshot
    only while the file is untouched — inverse edits failed on deletions,
    found and fixed in this session). Verified over CDP: the variant frame
    showed the labeled Send without the clock, the original frame the icon
    and the clock; apply + revert left `ComposerBar.tsx` byte-identical.
  - **Slowness found**: VS Code's extension host had 238 `rg --files
    --no-ignore --follow` running over `aurora/` (into `crate/target/`,
    `data/`) on `/media/almacen`, an NTFS disk through FUSE (`ntfs-3g`,
    single-threaded): load 144, every command and build crawled. Reloading
    the VS Code window ended it. Suggested to the user: exclude `target/`
    and `data/` in `.vscode/settings.json`; move the project to an ext4
    disk (also fixes the world-readable `data/`, NTFS has no Unix modes).
  - **Studio buttons and variants**: `applyBlueprint` / `revertBlueprint` /
    `checkBlueprint` live in `dev/blueprints.ts` (the CLI `dev/blueprint.ts`
    wraps them); the dev server answers `POST /__blueprints/<action>/<name>`
    only for `Origin: http://localhost:1420` / `127.0.0.1:1420` (checked:
    another origin, no origin and GET refused; `../x` refused). The tab
    groups blueprints by `page` (original + A / B / C… side by side), "I
    like it" under each variant, an **Applied** list with Revert. Verified
    over CDP: original / A (labeled send, no clock) / B (model first); "I
    like it" on B changed the file and listed it as applied; Revert put
    `ComposerBar.tsx` back byte-identical. `aurora/.vscode/settings.json`
    now excludes `target/`, `data/`, `node_modules/` (git-ignored).
  - **Layout basics** (`basics/layout/`: `Stack`, `Row`, `Grid`, `Spacer`;
    `as` for header / form / nav; `gap={n}` = `var(--vesper-space-n)`; demo
    with a live gap slider). Asked by the user ("kinds of div"): the modules
    had 45 hand-made layout divs and 58 flex / grid rules, mostly three
    patterns. Migrated by a script (nesting-aware tag matching, backup in
    the scratchpad): 46 elements in 23 files are `Row` / `Stack`, their
    layout declarations left 8 CSS files, a class stays only for what is
    not layout. Small visual shifts accepted: 8 rows without `align-items`
    are now centered (`Row`'s default), gaps of 10px → 12px and 2px → 4px
    (token scale). Checked: `dev/check.mjs` all OK; every app tab (Chat,
    Scratchpad, Terminal, Settings) opened over CDP as `test`, no exception.
  - **Layout, second pass + "desfase" detector**: `dev/check.mjs layout`
    (every tab as `test` at 390 / 820 / 1280 px; the page scrolling
    sideways, boxes that scroll sideways or poke out of the window —
    outermost one only, grouped by tab; code, tables, terminals, frames
    and `Row scroll` are meant to). First run: at 390 px the navbar pushed
    the page to 514 px and the chat transcript scrolled sideways. Fixed in
    the basics: `Row scroll` (one line, sideways, wheel), `grow`, `Stack
    justify` / `scroll`, `elRef`; `Sidebar` starts collapsed under 640 px
    (a choice the device stored wins); `useWheelHorizontalScroll` no
    longer traps the page's scroll when the row has nothing to scroll;
    `AccordionTrigger`'s label is a row; `TabsTrigger` does not wrap. The
    navbar's tabs sit in a `Row scroll grow`. The remaining 18 layout
    rules moved to `Stack` / `Row` (chat message, composer form, popover
    and dialog contents, login, note, image, form field, bookmark,
    terminal); the kanban header uses `CardAction` instead of restyling
    `CardHeader`. Module CSS now has one `display: flex` left
    (`.vesper-terminal-control`, the tab's inner control). Checked: all of
    `dev/check.mjs` OK, every tab opened over CDP, no exception.
  - **Gallery, Studio and demos on `Layout` too** (the user noticed the
    Studio did not use it): `preview.html` carried its own Tailwind-like
    utilities (`flex`, `flex-col`, `gap-N`, `items-center`...) that only
    the demos used — a second layout system, gallery-only. 103 demo
    elements moved to `Stack` / `Row` (script, backup in the scratchpad),
    22 demo layout classes too (two auto-fill grids → `Grid min`), the
    alert-dialog scene by hand; the utilities are gone from
    `preview.html`, and so are its rules reaching into basics (the nav's
    search box now simply is not drawn when the sidebar is collapsed,
    `useSidebar`). `RadioGroup` lays out its own options (`orientation`,
    vertical by default) instead of expecting a class from outside.
    `BlueprintsTab` and the gallery's bar use `Row` / `Stack` / `Spacer`.
    Left on purpose: navigation-menu's demo grid of 2 fixed columns.
    `dev/check.mjs gallery` now walks every gallery tab (6 tabs, 67
    sections).
  - **Blueprint frames fixed** (the user saw black serif text and wasted
    room): the plugin added `?bp=` to CSS `@import`s too, so Vite no longer
    inlined them and every blueprint page lost its styles (tokens, fonts) —
    my earlier check only read the DOM. CSS now keeps its `@import`s. The
    Blueprints tab uses the full width; frames scale down to fit (phone
    1, tablet ~0.5, desktop ~0.33 at 1600 px, all three inside the row) and
    follow the window's height. `Row` merges the caller's `elRef` with its
    own (the wheel). `dev/check.mjs gallery` now fails when a blueprint
    frame is drawn in the browser's default font. Measured over CDP: every
    frame in Inter, white on black at night; gallery captions readable day
    and night.
  - **UI Studio tab, visual phase, step 1: the workspace** (order agreed
    with the user: Aurora's UI Studio visuals first — UML Studio is a
    separate thing —, then make them pretty, then the Rust logic; tools in
    this order: workspace, Constructor, Drawing, Code). `ui/src/modules/
    ui-studio/`: `scripts/workspace.ts` (single / split, ratio, active
    pane, each pane's mode — constructor, code, drawing — and session;
    local state for now, the DB when the logic lands), `view/UiStudio.tsx`
    (bar with Single / Split; the panes in a `ResizablePanelGroup` bound
    18–82 %; stacked on phones via the new `_shared/useMediaQuery`),
    `view/workspace/Pane.tsx` (A / B badge, mode `ToggleGroup`, hint,
    session, New session; each tool is an `Empty` placeholder until
    built), demo in the gallery, tab registered in `App.tsx`, en / es.
    `Resizable` grew: controlled `ratio` / `onRatioChange`, `min` / `max`,
    pointer events (touch), keyboard (arrows, Home / End) on a focusable
    `role="separator"` with aria values. Checked over CDP at 1400 and 390
    px: split, handle 50 → 56 → 82 with keys, pane B to Drawing, New
    session only in B, stacked panes on the phone, nothing sideways, no
    exception; `dev/check.mjs` all OK.
  - **UI Studio step 2: the Constructor** (all of Aurora's Constructor menu,
    rebuilt from basics, local state): left panel Components (vesper's
    basics found by folder like the gallery: 10 with editable props + a
    frame, every other basic by name; search; drag onto the canvas or click
    to drop it in the middle) / Layers (drawing order, front / forward /
    backward / back); toolbar (zoom, center, undo / redo, Snap, align ×6,
    spread H / V from three, + Frame with Full HD / Laptop / Desktop /
    Tablet / Phone, Clear, Code); canvas (blocks are the real basics, drag
    with snap to the 8px grid and to frames, shift-click multi-select);
    inspector (position and size, "its own size", the basic's props,
    duplicate, delete, multi-selection actions, shortcuts Ctrl+Z / Y / D,
    Delete, Esc). Under 900px the palette and inspector are `Sheet`s opened
    from the toolbar. Pure logic in `scripts/constructor.ts` (align,
    distribute, reorder, snap, `toCode` exporting real components), tested
    by `constructor.test.ts`. Basics grew: `Item` `draggable` /
    `onDragStart`; icons undo, redo, zoomIn, zoomOut, magnet, frame, toTop,
    toBottom, grid, crosshair. The canvas world is hand-positioned markup
    (no basic covers a canvas); `.vesper-canvas` is on the layout
    detector's "meant to scroll" list. Checked over CDP with real mouse and
    keys: select, drag 72,380 → 160,424 (snapped), Ctrl+Z back, shift
    multi + align, palette add, Code dialog, sheets at 700px, no exception.
    The UI Studio demo left the gallery (the user: the gallery moves into
    UI Studio next).
  - **The gallery moved into the UI Studio tab** (asked by the user: "that
    is where I will look at the components"): `dev/preview.html`,
    `preview.tsx`, `BlueprintsTab.tsx` deleted; `ui-studio/scripts/
    gallery.ts` (demo and blueprint globs, groups), `view/gallery/
    Gallery.tsx` (nav with filter, sections with a per-demo error guard,
    timeline for ornaments / backgrounds, Day / Night and skin scoped to
    the gallery area), `view/gallery/Blueprints.tsx` (shows a notice inside
    a blueprint frame — the app in a frame would open frames of itself —
    and without the dev server). The UI Studio bar: Workspace, Basics,
    Ornaments, Backgrounds, Skins, Blueprints, modules; the workspace stays
    mounted while a gallery section is open. `tokens.css`: `:root,
    [data-theme-mode="dark"]` and `…, [data-theme-mode="light"]`, so a mode
    can be scoped to any element (checked: gallery in day + gothic, navbar
    and `<html>` still night / default). `dev/check.mjs gallery` walks the
    UI Studio's gallery as `test`; `layout` walks every UI Studio section
    too and now reports a box poking out only when no ancestor clips it
    (`ButtonGroup`, `ScrollArea` scroll on purpose). All checks OK.
- 2026-09-24 — Session 10 (with the user):
  - **Delete archived chats** (per row or all, `AlertDialog` first): the
    row, its `pi_resources` row and Pi's `.jsonl` (inside Pi's home only).
    "Delete all" sent one DELETE per chat at once and most failed with
    `database is locked`: `core::chats::delete` read, then wrote, and a
    deferred transaction that upgrades to a writer gets SQLITE_BUSY with no
    busy_timeout. Fixed by writing first (`DELETE … RETURNING`); test with
    12 deletes at once.
  - **Pi Sessions** (a dialog from the chat list's footer; first a tab,
    moved into the chat by the user): every `.jsonl` under Pi's
    `sessions/` grouped by its header's `cwd`, only the first line read;
    folder gone = flagged; trash deletes without asking (the user's
    choice). A session that is not a chat opens read-only
    (`SessionPreview`, `GET pi-sessions/entries`): no row, no Pi; a row is
    made only on "Continue this conversation".
  - **Names from Pi**: the list shows Pi's session name (`session_info`,
    else the first message, as `pi --resume`); renaming = Pi's
    `set_session_name`. vesper stores no name (`chats.title` is only an old
    fallback). `/resume` shares the name cache.
  - **Chat port board** `docs/AI_CHAT.md`: Aurora's ~17k-line chat
    inventoried (from Aurora's git `HEAD`) against vesper, in 8 sections.
    Done: 1 messages (bubbles per kind, header, icon actions, edit /
    regenerate through Pi's tree, fold, go to bottom, tokens), 2 Canvas
    (preview in a sandboxed frame, run code), 3 images (Lightbox basic,
    images in messages, attachment edit, remove all). Pi's extension
    `navigateTree` returns only `{cancelled}`: vesper's `tree` action now
    returns the message's `editorText`; the UI also handles Pi's
    `set_editor_text`.
  - Voice engine decided (Rust `whisper-rs` + Piper); previews stay in the
    browser (sandboxed iframe), not a Rust renderer.
  - 80 Rust tests, 6 UI test files (`canvas.test.ts`, `lightbox/edit.test.ts`
    new), build, app, gallery (68 demos) OK.
- 2026-09-24 — Session 11 (goal from the user: port everything possible of
  Aurora except the cloud shim):
  - **Chat board sections 4, 6, 7, 8** (docs/AI_CHAT.md): two queues (steer
    = Enter while busy, follow-up = Alt+Enter; Pi's `queue_update` shown over
    the composer, cancel one = `clear_queue` + the rest re-queued, back to the
    editor; Esc = queue back + stop), Markdown preview, token meter (branch
    tokens, context %, tok/s of the last turn), big editor (Ctrl+G), ↑
    history, Ctrl+T / Ctrl+O, `!command` / `!!command` (Pi's `bash`,
    amber, streamed), compaction / branch-summary marks, tool activity bar,
    Pi runtime overview (queue delivery, auto compaction, compact now) in
    Session stats, fork from a message, settings filter, export to PDF
    (print of the transcript alone), session deck (4 chats mounted).
  - **Full-text search** over every Pi session (`GET
    /api/ai-chat/pi-sessions/search`, ~0.2 s over 52 MB) in Pi Sessions.
  - **Trash** (`features/ai_chat/chat/trash.rs`): deleting a chat or a Pi
    session moves its file to `<data>/trash/<user>/` for 30 days; restore
    puts it back in Pi and opens it as a chat. Routes `/api/ai-chat/trash`,
    `/trash/:id/restore`, `DELETE /trash/:id`.
  - **Security B1 done**: vesper's Pi extension is loaded from Pi's home: a
    loader `~/.pi/agent/extensions/vesper.ts` (written on every lane start,
    `pi::install_extension`) imports it only when `VESPER_URL` +
    `VESPER_TOKEN` are set, so a subagent `pi` inherits the gate and the
    terminal's Pi loads nothing. `--extension` only as a fallback when the
    loader cannot be written; `Launch.extension` says whether the control
    channel exists. Verified with the real Pi (4 `real_pi` tests) and by
    hand (no vesper command without the variables).
  - Breadcrumb basic wraps instead of scrolling sideways (layout check OK).
  - Later in the session: **instructions follow Pi** (B4; migration 0015),
    the **browser extension on vesper** (settings, quick prompts, relay
    protocol, command channel `crate/src/extension/`, 21 browser tools in
    `tools/browser.rs`; §11 step 3), the **built UI served by the backend**
    (`VESPER_UI_DIR`, default `dev/dist`, `just ui`), the **person's language**
    in `users.locale` (`auto` = the browser's; migration 0016; Settings →
    Language, live on every device), **pruning** (`core/pruning.rs`, every
    6 h), the **Stats tab** (`features/stats`, Pi usage) and the **Wiki tab**
    (`features/wiki`: files in `<workspace>/wiki`, saves carry their base
    version → 409 `wiki.changed` instead of an overwrite; symlinks are never
    followed). An agent can no longer rewrite `SYSTEM.md` (the save is
    app / sidebar only).
  - **MCP** (`crate/src/mcp/` + `api/mcp.rs` + Settings → MCP servers):
    the person's servers (stdio / Streamable HTTP) and their tools as
    `mcp.<server>.<tool>` for Pi and the relays (scope `mcp`; idle Pis
    reload when the list changes); vesper as an MCP server at `/api/mcp` for
    a paired `mcp` client. Verified with a stdio server written in `sh` and
    a JSON-RPC client in Node. The basic `Switch` passes attributes
    (`aria-label`) and is `role="switch"`.
  - **Terminal phase 3, agent side** (`tools/terminal.rs`): `terminal.list`,
    `terminal.read` (escapes removed; medium), `terminal.send` (high),
    `terminal.note` (mission / next step, live in the tab); the registry is
    process-wide (`sessions::registry()`). Tested against a real `/bin/sh`.
  - **Home tab** (`features/home`, migration 0017): universal search (chats,
    Pi sessions, notes, wiki → links into each tab), links, reminders
    (checked every 30 s; a due one notifies once, done resolves it),
    launchers (the person's commands, started / stopped in their own process
    group, output in `<data>/logs/launchers/<user>/<id>.log`, audit row per
    start). Wiki takes links. `Checkbox` passes attributes like `Switch`.
  - **Command palette** (Ctrl+K; the basic `Command` grew `onQueryChange` and
    `always` items), **footer** (`features/footer`: Pis, broken features,
    CPU / RAM via `sysinfo` (new dependency) and GPU memory via `nvidia-smi`),
    **Productivity tab** (`features/productivity`, migration 0018: tasks board,
    captures, clips; 8 agent tools; the extension's `/ext/capture` now posts
    to `/api/productivity/captures/browser`).
  - **Detective (tokens)**, **Editor** (`features/editor`: workspace, lazy
    folders, save with base version, run behind the gate — verified: run
    asked, approved, printed 42), **ComfyUI** (`features/comfyui`,
    `tools/comfyui.rs`: 4 tools; `VESPER_COMFYUI_URL`) with its **Prompts**
    sub-tab (`comfyui/prompts`, migration 0019, `prompts.list / save`).
  - **PDF tab** (`features/pdf` + `llm/`; `pdfjs-dist` added to dev/): a PDF
    read in the browser, a page's key phrases marked by a local model from
    Pi's `models.json` (else Pi), aligned back to the page (`marks.ts`, test)
    and painted as highlights; Text mode for any pasted text. Verified with
    the real local model (qwen exl3, 1.2 s) and a generated PDF in Chrome.
    Note: the layout check once flagged Terminal at 390 px sideways under a
    heavy machine load; a rerun passed (xterm's fit timing).
  - **Toolkit tab + Tool Forge** (`features/toolkit`): versions immutable in
    `<data>/forge/<user>/<name>/<version>/` (DB 0005 = index), tests in
    bubblewrap (no network / workspace unless the manifest's permissions
    say so), approval only from the person's app typing `name@version`,
    active tools in the catalog (`forge.<name>`, scope `forge`) for Pi,
    relays and MCP; agents draft through `toolkit.forge_draft` (medium).
    Verified: a draft by the extension (approved by the person), its test,
    403 when the extension tried to approve, run through the relay.
  - **Music tab** (`features/music`, always built; `lofty` added; the `music`
    cargo feature now gates only the rodio engine): the person's folder
    (`user_settings` `music.root`, else ~/Music), tracks listed at once and
    tagged in the background (8 threads, progress in the tab, cache in
    `<data>/cache/music-tags.json` by path + size + mtime), Range streaming
    (tower-http `ServeFile`), cover art, tag editing, browser playback with
    Media Session. On the user's library (1485 tracks on NTFS/FUSE): first
    answer 0.57 s, tags read in under 10 s, then 0.05 s. The first version
    waited for every tag (76 s of spinner): the person saw it "never load".
  - 106 Rust tests + 4 real Pi, 10 UI test files, build, gallery, app, layout
    OK. Seen in the user's Chrome (isolated context, `test`): composer keys,
    preview, big editor, `!!echo`, PDF export (17 messages, styled), deck.
    **Not run against a model** (no local server up): the queues.
- 2026-09-25 — Session 12 (Music tab finished; driven on the user's PC
  through Aurora's tool blocks):
  - **Music.tsx** rewritten as the tab's container: views Library / Folders
    / Albums / Artists / Genres / Studio; top bar (search, order, only
    favorites, summary); player (previous / play / next, position, volume +
    mute, shuffle, repeat off / all / one / folder — folder keeps the queue
    to the current track's folder: `nextInQueue` / `previousInQueue` in
    `queue.ts`, tested), favorite, the rack in a popover; engine built on
    the first play; each track's position kept every 5 s and on pause,
    resumed between 5 s and length − 5 s; keys Space / ← → / N P only while
    the tab is in view and nothing is being typed; play next, tags, open in
    Studio, move / copy (drop on a folder, Ctrl copies), delete a track or
    folder with confirmation. 64 i18n keys (en / es); music.css for every class.
  - Studio's classes renamed `vesper-music-studio*`: `.vesper-studio` is UI
    Studio's root, and styling it broke UI Studio's layout (the layout check
    caught it).
  - Backend: `library()` diagnostics removed; `move_or_copy` (off the async
    runtime), `move_to` (any trash folder) and `deletable_folder` extracted
    and tested with temp folders (2 tests); a tag edit refreshes that file's
    cache entry (the list showed the old tags until a restart — found by the
    browser check).
  - Verified: `node dev/check.mjs` all OK; the backend restarted on the new
    code (it ran code older than crate/); in the user's Chrome (isolated
    context, `test`, muted, copies in /tmp) 15 / 15 steps, no exception.
