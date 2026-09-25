# vesper architecture

Companion to [`handoff-claude.md`](handoff-claude.md), which holds the rules,
the current status and the database overview. This file describes the
structure: which module owns what, and how tabs mirror between Rust and TSX.

## Languages

| Language | Role | Where |
|---|---|---|
| **Rust** | The whole backend: HTTP/WS, database, processes, PTY, audio, tools | `crate/` |
| **TypeScript (TSX, Preact)** | The whole frontend | `ui/` |
| **SQL** | Schema, as sqlx migrations | `crate/migrations/` |
| **TypeScript (Pi extension)** | Code that must run *inside* Pi (it imports Pi's own package) | `pi-extension/` (loaded with `--extension`: control channel, native login, permission hook) |

No Python and no plain JavaScript anywhere in vesper. Everything is written in
English; user-visible text goes through i18n. Until the basics get i18n,
every string they show is English: defaults, `title`/`aria-label`,
placeholders and demo content. One accepted exception until
ported: `extensions/` (Aurora's browser extensions, plain JS, handoff §11.3).

## Backend modules (`crate/src/`)

Two kinds of modules:

- **Backend-only (no tab):** `api`, `core`, `db`, `pi`, `terminal`, `audio`,
  `tools`, `extension` (the browser extension's command channel), `mcp`
  (client of the person's MCP servers), `llm`, `agentic`. They serve every tab.
- **Features (visible tabs):** `features/<tab>/`, one per UI tab, each loaded
  through the airbag (`try_load_feature`): if its `init` fails, the tab is
  listed in `BROKEN_FEATURES` and vesper keeps running.

| Module | Owns |
|---|---|
| **Cross-cutting** | |
| `api/` | Router: `/health`, auth, pairing, appearance, approvals, `/api/events` (SSE), `/api/permissions/*` (check, approvals, rules), `/api/notifications`, `/api/tools`; mounts `features::router()`; `Caller` / `System` extractors, host guard, WebSocket Origin guard. |
| `state.rs` | `AppState { db, pi, system_token_hash, hub }`, cloned into every route. |
| `db/` | Pool + migrations. The schema lives only in `crate/migrations/`. |
| **core/** | |
| `core/paths` | Data layout (`VESPER_DATA_DIR`), listen address, how Pi reaches vesper, Pi's own home (`pi_home`: `~/.pi/agent`), each user's default workspace and a chat's folder (`workspace(user, chat)`). |
| `core/auth` | System token, profiles, login, pairing. |
| `core/sessions` | Client sessions, hashed tokens, token → `Caller`. |
| `core/permissions` | The one permission system: resolve a request against the user's rules (most specific wins, deny wins ties), decide without asking (`decide`) or open an approval, remember answers as rules, the risk of Pi's tools and of client commands, confirm dialogs as requests, the rules the Settings screen edits. When the rules say ask, the chat's mode (manual / edit / auto / bypass; the chat's own or the person's default) may allow it; "always" remembers the tool at that risk in that chat. |
| `core/appearance` | The person's appearance (theme, day/night, background, skin) and the theme catalog (built-in + own); served by `api/appearance.rs` (`GET/PUT /api/appearance`, `GET /api/appearance/themes`), live as `appearance_changed`. The shell paints it (`ui/src/appearance.ts`): a theme sets only `--vesper-accent`; every other shade derives from it in `tokens.css`, day and night. The scene behind the page is `complex/backgrounds/Backdrop.tsx`, following `<html data-background>`; `backgrounds.ts` finds every scene folder by itself. A scene is `complex/backgrounds/<id>/<Name>.tsx` exporting `<Name>({ mode })`, colored from `scene.css`'s tokens (its own ground per mode, never the page's), and its demo is one line: `<SceneFrame scene={Name} />` (resizable frame with its own day/night toggle). |
| `core/approvals`, `core/notifications` | DB-backed approvals (TTL, caps) and notification center rows. |
| `core/hub` | Live per-user events for every device (`/api/events`). |
| `core/chats` | Chats (title, pinned, draft, archived, mode, folder) and the Pi session file each one points at (a path in Pi's home). |
| `core/tasks`, `core/audit` | Runtime task records, audit log. |
| `core/shell`, `core/config` | Shell command guard rails (destructive / blocked). |
| `core/discovery` | Finding `pi`, `node`, other binaries on every platform. |
| **Engines (no tab)** | |
| `pi/` | One Pi child speaking RPC (`process`), launch spec (Pi's own home, the chat's folder as cwd), `PiManager` lanes per (user, chat) with a watcher each (confirm rules, notifications, usage, idle), the idle reaper and trust restarts, `usage` (`pi_usage` rows). `reload_all` after an instructions change. |
| `terminal/` | PTY engine (portable-pty: Linux, macOS, Windows ConPTY): spawn, output reader, write, resize, kill, exit code. |
| `audio/` | Shared rodio engine, behind the `music` cargo feature. |
| `tools/` | Built-in tool registry (`web.search`, `web.fetch`, `notes.list/read/search/append` today; handlers get a `ToolCtx`): schema validation, one permission gate (scope `tool`, the real resource), `tool_runs` with `request_id` replay; served by `api/tools.rs`, exposed to Pi by `pi-extension/tools.ts`. |
| `llm/` | One-shot completions from a local OpenAI-compatible model listed in Pi's own `models.json` (read, never written). |
| `agentic/` (planned) | Agent loops. |
| **Features (tabs)** | |
| `features/ai_chat/chat` | The chat tab's backend: `/api/ai-chat/chats` (+ `:id` rename / pin / draft / archive), `/api/ai-chat/ws` (bridge: attach chats, forward Pi events untranslated, allowlisted Pi commands, multi-device dialogs), on the `pi` engine. Also: `/chats/:id/entries` (history straight from Pi's `.jsonl`), `/mode` (the person's default), `/workspaces`, `/folders`, `/sessions?chat=` (Pi's sessions of the chat's folder). Also `DELETE /chats/:id` (archived only, with Pi's file), `/chats/:id/name` (Pi's `set_session_name`), `/chats/:id/run` (the Canvas' ▶, through the permission gate), `/pi-sessions/entries` (read a session without a chat row). Pi Sessions (`chat/pi_sessions.rs`, opened from the chat list's footer): `/pi-sessions` (every `.jsonl` under Pi's `sessions/` grouped by its header's `cwd`, headers only; DELETE = the file and its chat, no question asked), `/pi-sessions/open` (the session's chat, or a new one in its folder). |
| `features/terminal` | The terminal tab's backend: per-user live sessions + their records (history, reopen), `/api/terminal/ws`, on the `terminal` engine. |
| `features/scratchpad` | The scratchpad tab's backend: notes and blocks (`store.rs`), `/api/scratchpad/*`, live `note_changed`; Pi reaches it through the `notes.*` tools. |
| `features/music` | Music tab (always built; the `music` cargo feature gates only the rodio engine). |
| `features/<tab>` (rest) | Placeholders pointing at their Aurora origin (map below). |
| **Outside `crate/`** | |
| `pi-extension/` | TypeScript loaded inside every vesper Pi: `/vesper-session-control` channel (login, settings, resources, models, tree, export, trust, reload), the `tool_call` permission hook, and vesper's tools as native Pi tools (`tools.ts`). |

## The mirror rule

`crate/src/features/<tab>/` mirrors `ui/src/modules/<tab>/` (snake_case in
Rust, kebab-case in TSX, same base name).

```
ui/src/modules/<tab>/
├── scripts/            UI state hooks (*.ts); heavy logic goes to Rust
│   └── <sub>/          one folder per sub-feature
└── view/               Preact components (*.tsx) built from components/basics
    └── <sub>/

crate/src/features/<tab>/
├── mod.rs              impl Feature (id, name, init, routes)
└── <sub>/mod.rs        sub-feature with its own airbag
```

**Rules that keep the mirror honest:**

- **Code of a tab lives in its tab, on both sides.** If
  `ui/src/modules/<tab>/scripts/<sub>/` talks to the backend, the Rust side
  of that conversation is in `crate/src/features/<tab>/<sub>/`, not in
  `api/` or `core/`. Example: the chat UI (`ai-chat/{scripts,view}/chat/`)
  ⇄ `features/ai_chat/chat/` (routes + WebSocket bridge).
- **Routes of a feature live under `/api/<tab-kebab>/`** and are returned by
  `Feature::routes()`. `features::router()` inits each feature through the
  airbag and mounts only the ones that came up; a feature that fails
  (e.g. `ai_chat.chat` without the Pi CLI) is listed in `/health` →
  `broken_features` and its routes are absent.
- **Engine modules have no tab** (`pi`, `terminal`, `audio`, `core`, `db`,
  `api`, `tools`, `llm`, `agentic`). A tab is built on an engine: the chat
  tab on `pi` (processes, lanes), the terminal tab on `terminal` (PTY).
  `api/` keeps only cross-cutting routes (`/health`, auth, pairing,
  appearance, approvals, `/api/events`, `/api/permissions`).
- **The UI shell mirrors the engines, not a tab**: `ui/src/{main.tsx,
  App.tsx, api.ts, socket.ts, events.ts, appearance.ts, i18n.ts, locales/,
  app.css}` hold only what every module
  shares (login gate, frame placement, `api()` fetch helper, the
  `ModuleSocket` shape, strings). A
  module's socket, state and CSS live in its own folder.
- **Views are built from `ui/components/basics/`.** No raw HTML where a
  basic exists (tabs → `Tabs`, pickable rows → `Item`, empty states →
  `Empty`, errors → `Alert`, states/labels → `Badge`, collapsibles →
  `Accordion`, text → `Typography`, layout → `Layout`: `Stack` (column),
  `Row` (row, `wrap`, `justify`), `Grid` (auto-fit columns), `Spacer`,
  gaps as spacing tokens `gap={2}`; `grow` takes the free room and may
  shrink, `Row scroll` / `Stack scroll` scroll instead of poking out; a
  module's CSS keeps only what is not layout — padding, borders, colors).
  **A module's CSS never reaches inside a basic** (`.my-tab .vesper-card-header
  {…}`): what the basic lacks goes into the basic, or it breaks silently
  when the basic changes. `node dev/check.mjs layout` opens every tab at
  390 / 820 / 1280 px and fails on anything that scrolls sideways or pokes
  out of the window. If a basic lacks something (Item had
  no click/active state), fix the basic, don't route around it. Raw
  elements only for what no basic covers (xterm's host `div`; the terminal
  tab's close / edit controls inside a `TabsTrigger`, a `div role="tab"`
  so it may hold them). Each basic
  is `<name>/<Name>.tsx` + its own `<name>.css` (imported by the TSX) +
  `demo.tsx` (exports `Demo`, only the showcase). The gallery lives in
  the **UI Studio tab** (`ui-studio/view/gallery/`, same files as the app,
  live): it finds every `demo.tsx` under `ui/components/` (not `_shared/`)
  and `ui/src/modules/` by itself (`import.meta.glob` in
  `ui-studio/scripts/gallery.ts`), one section per demo, a demo that throws
  shows its error in its own section. A new component, generic or
  module-specific, just adds its `demo.tsx`. The UI Studio's sections:
  Workspace, then Basics, Ornaments, Backgrounds, Skins, Blueprints and one
  per module with demos; Day / Night and the skin there apply to the gallery
  area only (`data-theme-mode` / `data-skin` scope a part, tokens.css).
- **Skins are `[data-skin="<id>"]` scopes.** On `<html>` a skin dresses the
  whole app; on any element, just that part (the Skins demo compares them
  side by side). `complex/skins/<id>/<id>.css` holds the skin's tokens
  (radius, borders, `--skin-font-display`, the ornaments it uses as
  `--skin-*` urls); the look of a basic under it is `basics/<name>/<name>.<id>.css`,
  imported by the basic next to its own CSS. `complex/skins/skins.ts`
  lists them and applies one. `default` is the basics as they are.
- **Chat actions are icon buttons** (`Button iconOnly` + `title`): the chat
  is full, labels go to the tooltip (docs/AI_CHAT.md).
- **Icons are `basics/icon/Icon.tsx`**: SVG bodies on a 24×24 grid,
  stroked with `currentColor` (they take the text or accent color); its
  demo lists every icon by name. An unknown name warns in dev.
- **Ornaments are `complex/ornaments/<name>/<name>.svg`**: decorative
  one-color SVGs, still or animated (chain, padlock, gothic-frame…), any
  proportion. `Ornament.tsx` paints the file it is given (`src`, imported by
  the caller) in `currentColor` through a mask; skins use the same files
  from CSS. The component loads nothing by itself: `ornaments/demo.tsx`
  finds every file for the gallery. Layers only use the ones below them:
  basics ← ornaments ← backgrounds / skins. A skin draws nothing of its
  own; it picks tokens, ornaments and per-basic looks.
- **Toggles are `Toggle` / `ToggleGroup`, actions are `Button`.** A state
  that stays on or off (bold, day / night) is a `Toggle` (`aria-pressed`);
  picking from a set is a `ToggleGroup`. `Button`'s `active` prop does the
  same job and is to be removed once its users move to `Toggle`.
- **Aurora's UI code is not ported.** Its views mixed htm, loose CSS and
  half-built components; a tab is rebuilt from the basics, reading Aurora
  only for what the screen must do. When a screen needs more than the
  basics give, the basic grows (one improvement serves every tab).
- **Frame modules** (`navbar`, `footer`) follow the same mirror; a view may
  call a cross-cutting route directly when it has no backend of its own
  (the navbar's logout calls `/api/auth/logout`, the home profile picker
  calls `/api/auth/*`).

**Sub-features.** When a tab has a capability that can fail on its own (voice
in ai-chat needs a microphone and audio), it gets its own folder on both
sides and its own airbag, so it can break without taking the tab down. The
full list is in the sub-features table below; a new one is added there
first, then its folders.

## Tabs

This map is the single source of truth for what the UI is made of. Aurora
had 20 active modules plus 16 deactivated ones with no clear order; every
one of them was reviewed on 2026-09-23 and placed here (or explicitly left
out). A tab or sub-feature that is not in these tables does not exist.

### Frame (always visible, not tabs)

| Module (`ui/src/modules/`) | Rust (`features/`) | Aurora origin (reference only) |
|---|---|---|
| `navbar` (**built**: tabs, approvals, bell, command palette Ctrl+K) | `navbar` | tab order, command palette |
| `footer` (**built**: Pis running / working, broken features, CPU / RAM / GPU memory) | `footer` | `runtime_audit.py`, hardware meter |

### Tabs (20)

| Tab (`ui/src/modules/`) | Rust (`features/`) | Aurora origin (reference only) |
|---|---|---|
| `ai-chat` (**built**: chat) | `ai_chat` | `src/pi/`, `src/voz/`, `ui/modules/ai-chat/` |
| `chain` | `chain` | `src/labs/`, `src/agentic/` |
| `comfyui` (**built**: status, its own UI embedded when it runs, `comfyui.*` tools; Prompts sub-tab) | `comfyui` | `src/comfyui/`, `ui/modules/comfyui/` |
| `detective-tokens` (**built**: local token estimate, context-window fill) | `detective_tokens` | `src/vigilia/` token analysis |
| `editor` (**built**: the workspace folder by folder, save with conflicts, run a script behind the gate) | `editor` | `src/tools/`, `code_runner.py` |
| `grid` | `grid` | `src/labs/` |
| `home` (**built**: one search over chats / Pi sessions / notes / wiki, links, reminders that notify, launchers) | `home` | `src/home/`, `ui/modules/inicio/` |
| `music` (**built**: library, views, player, rack, Studio, tags, move / copy / delete) | `music` | `src/musica/`, `audio_engine.py` |
| `navigator` | `navigator` | `src/web/` |
| `pdf` (**built**: pdf.js viewer, key phrases marked by a local model or Pi, painted over the page; a Text mode) | `pdf` | `ui/modules/aurora-pdf/` |
| `productivity` (**built**: task board, browser captures, clips; `tasks.*`, `captures.*`, `capture.save`, `clips.*` tools) | `productivity` | `productividad_*` tables |
| `scratchpad` (**started**: notes, blocks, live, Pi tools) | `scratchpad` | `ui/modules/scratchpad/`, `src/tools/notes.py` |
| `settings` (**started**: permission rules) | `settings` | `ui/modules/ajustes/`, `runtime_config.py`, `pi/config.py` |
| `stats` (**built**: Pi usage — totals, tokens per day, by model) | `stats` | `src/labs/`, energy/usage |
| `suno-integration` | `suno_integration` | `extensions/suno-fix` (copy in `vesper/extensions/suno-fix/`) |
| `terminal` (**built**: phases 1–2) | `terminal` | `ui/deactivated/modules/terminal/`, `src/terminal_runtime.py`; engine = backend module `crate/src/terminal/` |
| `toolkit` (**built**: the tool catalog; Tool Forge — drafts, sandbox tests, approval by name@version, active tools as `forge.<name>`) | `toolkit` | `src/tools/`, forge |
| `ui-studio` (**started**, visual phase: workspace, Constructor, the component gallery, blueprints) | `ui_studio` | `ui/deactivated/modules/ui-studio/` (its `README.md` is a design contract), `src/tools/ui_studio.py`, `src/labs_studio.py`; tables `0008_studio` |
| `webnavigator` | `webnavigator` | `src/browser/`, CDP |
| `wiki` (**built**: markdown files of `<workspace>/wiki`, tree, reader / writer, autosave with conflicts, search) | `wiki` | `src/labs/` wiki |

### Sub-features (own folder on both sides, own airbag)

| Sub-feature (UI / Rust) | What it is | Aurora origin (reference only) | Folders |
|---|---|---|---|
| `ai-chat/chat` · `ai_chat/chat` | the Pi chat | `ui/modules/ai-chat/` | ✅ built (basic UI; rich UI next) |
| `ai-chat/voice` · `ai_chat/voice` | STT + TTS | `src/voz/`, `voz.js` | ✅ |
| `ai-chat/cloud` · `ai_chat/cloud` | web-AI panes through the extension relay (duo, endpoints) | `ui/deactivated/modules/llmcloud/` | ✅ (needs `extensions/aihub` ported) |
| `home/control-center` · `home/control_center` | missions, orchestrator, MCP, services, tools | `ui/modules/inicio/control-center/` + `ui/deactivated/modules/aurora/` (merge) | ✅ |
| `webnavigator/captures` · `webnavigator/captures` | page text, OCR, YouTube transcripts, capture history | `ui/modules/webnavigator/scripts/capturas.js` + `ui/deactivated/modules/captura/` (merge) | ✅ |
| `comfyui/prompts` · `comfyui/prompts` | prompt library + chip builder (`prompt_library`, 0019; `prompts.*` tools) | `ui/deactivated/modules/prompts/` | ✅ built |
| `wiki/reader` · `wiki/reader` | markdown reader over the workspace | `ui/deactivated/modules/md-reader/` | 🟡 the wiki's read mode; other workspace folders ⬜ |
| `navigator/library` · `navigator/library` | resource browser (notes, chats, prompts, captures, files) | `ui/deactivated/modules/library/` | ✅ |
| `ui-studio/uml` · `ui_studio/uml` | UML modeler (model is the truth, diagrams are views) | `ui/deactivated/modules/aurora-uml-studio/` | ✅ |
| `music/player`, `music/tags` | playback, tag editing | `src/musica/` | ✅ built (part of the Music tab) |
| `toolkit/forge` | personal forged tools | `src/tools/forge.py`; tables `0005_forge` | ✅ built (`features/toolkit/forge.rs`) |

### Left out on purpose

| Aurora module | Why |
|---|---|
| `ui/deactivated/modules/stylecatalog/` | component catalog scanned from disk: the UI Studio's gallery covers it |
| `ui/deactivated/modules/vtuber2d/` | 2D avatar experiment (a Labs component); revisit if avatars come back |
| `ui/deactivated/modules/{ai-chat,ajustes,music,scratchpad,wiki}/` | older versions of active modules |

Aurora paths show where useful code may be found, not what to reproduce.

## Data flow

```
UI module (TSX) ── HTTP /api/... ─────────► api / features ──► core ──► SQLite
                ── WS /api/<tab>/ws ──────► features/<tab> ──► engine (pi, terminal)
                ◄─ SSE /api/events ───────  core/hub (per user) ◄── every change
Pi ── tool_call hook ── POST /api/permissions/check (VESPER_TOKEN) ──► core/permissions
Pi ── vesper_* tool ─── POST /api/tools/:name/run  (VESPER_TOKEN) ──► tools ──► gate + tool_runs
```

- **One WebSocket per feature** (`/api/ai-chat/ws`, `/api/terminal/ws`),
  all with the same client shape (`ui/src/socket.ts`: queued sends,
  `request_id` replies, reconnect → attach again). A feature's live objects
  (a chat lane, a terminal session) belong to the server, not to the
  socket: any device attaches to them.
- **One event stream per user** (`/api/events`, SSE): `approval_requested`
  / `approval_resolved`, `permissions_changed`, `notifications_changed`,
  `chats_changed`, `note_changed`, `devices_changed`, `appearance_changed`. It only wakes clients; they read the
  truth from the API. The browser opens a single EventSource for every
  module (`ui/src/events.ts`): HTTP/1.1 allows 6 connections per host.
- Every change a client makes is written to the DB first and then pushed to
  the user's other clients, so all devices show the same state.
- **Where UI state lives, by whom it belongs to:**
  - **The person's** (last open chat or module, theme, skin, background):
    the DB, so it follows them to every device and survives a reinstall.
  - **This device's comfort** (a collapsed sidebar, a panel's width, the
    gallery's tab): `localStorage`, every read and write in try/catch,
    losing it must not matter. It is per origin: the dev server
    (`localhost:1420`) and a packaged Tauri app do not share it, and a
    changed Tauri identifier starts empty.
  - **Where you are inside a view**: the URL (route or `#`), which also
    works in Tauri without an address bar and makes direct links.

## Permissions

One system (`core/permissions`, table `permissions`) for everything an agent
or a client can do. A request is **scope** (`pi`, `tool`, `mcp`, `browser`,
`forge`) + **target** (tool name) + **resource** (command, path, domain) +
**client** + **chat** + **risk**. Every rule that matches competes: the most
specific wins, deny wins ties, no match asks. Users are born with three
rules: low allows, medium and high ask.

- **Pi's tools** (built): the vesper Pi extension's `tool_call` hook asks
  vesper before each tool runs. Risk: read / ls / grep / find low; edit /
  write low inside the user's workspace, high outside; bash medium, high
  when the shell guard calls it destructive. Ask → an approval shown live
  on every device (navbar strip) → allow / deny, optionally remembered as a
  rule for that chat. vesper unreachable → Pi blocks the tool.
- **What a person's client asks directly** (built): `bash`, package
  install / remove / update and exports to a path sent to the chat bridge
  (scope `pi`, the client as caller), and every new terminal (scope
  `tool`, target `terminal`, low). The request waits for the answer off
  the socket loop; refused = `permission.denied`.
- **Project trust** (built): trusting a project (or `default-project-trust
  = always`) is high risk: it lets the project's `.pi` extensions run. Any
  trust change restarts every Pi of the user.
- **Pi extension `confirm` dialogs** (built): target `confirm`, resource =
  the exact title + message, medium. The lane answers from a remembered
  rule even with no device attached; otherwise the person answers (the
  dialog offers "always / never in this chat").
- **vesper's own tools** (built): scope `tool`, target = tool name,
  resource = what the call touches (URL, query, note). Gated when they run,
  not in Pi's hook, so the rule sees the real resource.
- **Rules screen** (built): Settings → Permissions lists every rule; the
  decision is edited in place; remembered rules are deleted there; the
  three per-risk defaults can change but not go. Only app / sidebar reach
  the rules API: an agent never edits the rules that gate it.
- **Chat modes** (built): Manual / Edit automatically / Auto / Bypass, per
  chat or the person's default, set only from the person's app (an agent
  never widens its own gate). A mode answers only what the rules would ask:
  a deny rule still denies, a `confirm` dialog is never answered by a mode,
  and only requests made in a chat have one.
- **MCP tools** (built): scope `mcp`, target `mcp.<server>.<tool>`, the tool's
  risk (the server's `readOnlyHint` / `destructiveHint`, or what the person
  set in Settings), resource = the arguments.
- **Forge tools** (built): scope `forge`, target `forge.<name>`, the version's risk
  (never below what its permissions need), run in bubblewrap.
- **Next:** browser capabilities — same resolver.

## Identity

- **User:** a person (`users`). Has no token.
- **System token:** proves a process runs on this machine
  (`data/secrets/system.token`). Not a user.
- **Session:** a client acting for a user (`sessions`: app, sidebar, vscode,
  extension, mcp, pi), one token each, expiring and revocable. Pi gets a
  `pi` session per lane through `VESPER_TOKEN`, so its calls back to vesper
  act as the chat's owner.
- **Pairing:** vscode / extension / mcp read the system token, `POST
  /api/pair {user, client, label}`, and poll `GET /api/pair/:id`. The user
  approves from the app (`POST /api/approvals/:id`); the next poll returns
  the session token, once.
- **Pairing by code** (clients that cannot read `system.token`: the browser
  extension): in the app, Settings → Devices → `POST /api/pair/code
  {client}` gives a one-time code (`XXXX-XXXX`, 40 bits, 10 min; a new one
  replaces the unused one); the client sends `POST /api/pair/redeem {code,
  label}` (no auth: the code is the proof) and gets its session token,
  once. Settings → Devices lists paired clients (`GET /api/auth/devices`)
  and disconnects them (`DELETE /api/auth/devices/:id`); only app / sidebar
  reach these. A client disconnects itself with `/api/auth/logout`.
