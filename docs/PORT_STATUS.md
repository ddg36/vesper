# Aurora → vesper: port status

Every part of Aurora (`../`), what vesper has for it and what is left.
Aurora is read for intent, never for shape: "ported" means vesper does the
same job, usually redesigned (see PORTING_PLAN § Porting rules).
Priorities and the next steps: handoff §11. Keep this file current when a
piece moves.

Last updated: 2026-09-24 (session 11).

**Legend:** ✅ ported · 🟡 partly (what exists / what is left) · ⬜ not
started · ✖ dropped on purpose (why). Sizes are Aurora's lines of code.

## Summary

| Area | Aurora (lines) | State |
|---|---|---|
| Core runtime, DB, identity, approvals, shell guard, discovery | ~6k | ✅ |
| Pi: process, bridge, login, session control, models | ~5.4k | ✅ on Pi's own home (models are Pi's; cloud parts ⬜) |
| Permissions, approvals UI, notifications | ~0.8k | ✅ (wider than Aurora) |
| Terminal | ~1.9k | ✅ phases 1–2, phase 3 ⬜ |
| Tools (registry + builtin + notes + forge...) | ~7.5k | 🟡 registry, web, 10 notes tools (Aurora's 12 covered but `batch`) |
| Scratchpad | ~4.5k | ✅ |
| Chat UI | ~17k (whole of Aurora's chat) | 🟡 rich UI (slash commands, tool views, tree, panels, Mermaid, entry ids); session 10: bubbles per kind, icon actions, edit / regenerate, Canvas, Lightbox, Pi Sessions. Board: [`AI_CHAT.md`](AI_CHAT.md) (sections 1–3 of 8 done) |
| Settings | ~1.5k | 🟡 permission rules, devices, appearance |
| Themes, backgrounds, interface modifier | ~6k | 🟡 33 themes, day / night, skins (Default, Gothic), 2 of 27 scenes, ornaments |
| Browser extension aihub (relays, vigilia, side panel) | ~32k | 🟡 renamed, pairs by code, relay tool runs on the backend; its Aurora API calls ⬜ |
| Cloud shim + agentic (web AIs as Pi providers) | ~3.5k | ⬜ |
| Home / control center, MCP | ~9.5k | ⬜ |
| UI Studio + UML | ~12k | 🟡 UI Studio visual phase: workspace, Constructor, gallery, blueprints; Drawing, Code, logic ⬜; UML ⬜ |
| Music | ~9.9k | ✅ tab (library, views, player, rack, Studio, tags, move / copy / delete); playback on the machine (rodio) ⬜ |
| Captures, browser / CDP, vigilia, resources, prompts, wiki, suno, voice, other tabs | ~15k | ⬜ |

Rough progress by size: the foundation (core, Pi, permissions, terminal)
is done; of the product on top, about a fifth is in.

## Backend (`src/`)

### Top-level files

| Aurora | vesper | State |
|---|---|---|
| `main.py` | `crate/src/main.rs`, `api/`, `features::router()` | ✅ |
| `runtime_approvals.py` | `core/approvals.rs`, `core/permissions.rs`, `api/approvals.rs` | ✅ redesigned: one resolver with rules, remembered answers, confirm dialogs |
| `runtime_tasks.py` | `core/tasks.rs` | 🟡 records, caps, interrupted at startup; **execution ⬜** |
| `runtime_shell.py` | `core/shell.rs` (guard rails) | 🟡 guard ported (used for Pi's bash risk); a standalone shell-run endpoint ✖ (Pi's bash + the terminal tab cover it) |
| `runtime_discovery.py` | `core/discovery.rs` | ✅ (Windows `pi.cmd` ⬜) |
| `runtime_config.py` | `core/config.rs` | ✅ |
| `runtime_audit.py` | `core/audit.rs` | 🟡 audit log ✅; the footer's runtime view ⬜ |
| `user_paths.py`, `workspace_access.py` | `core/paths.rs` (`user_workspace`), inside-workspace checks in `core/permissions.rs` | ✅ |
| `eventos_ws.py` | `core/hub.rs` + `/api/events` (SSE) | ✅ |
| `logging_config.py` | `tracing` | ✅ |
| `tool_protocol.py` | `crate/src/tools/` | ✅ |
| `terminal_runtime.py` | `terminal/`, `features/terminal/`, `tools/terminal.rs` | 🟡 phases 1–2 ✅; phase 3: Pi tools ✅ (`terminal.list`, `terminal.read` medium, `terminal.send` high, `terminal.note` = the context bridge through each terminal's mission / next step); fleet-as-code, panic ⬜ |
| `code_runner.py` | `features/scratchpad/runs.rs` | 🟡 scratchpad code runs ✅; editor tab ⬜ |
| `audio_engine.py`, `audio_routes.py` | `audio/` (stub, `music` feature) | 🟡 stub only |
| `vscode_ws.py` | pairing (`/api/pair`) ready | ⬜ |
| `labs_studio.py`, `studio_validation.py` | tables `0008_studio`; blueprints (`dev/blueprints.ts`: check / apply / revert) | 🟡 blueprints replace artifacts-as-copies and the source editor; saving designs ⬜ |
| `ui_bundle.py` | Vite; the backend serves `dev/dist` (`VESPER_UI_DIR`) | ✅ |
| `stylecatalog_scan.py` | the UI Studio's gallery | ✖ the gallery replaces the scanned catalog |

### `src/pi/`

| Aurora | vesper | State |
|---|---|---|
| `proceso.py` | `pi/process.rs`, `pi::launch_spec` | ✅ (+ crash vs stop, respawn) |
| `bridge.py` (2.4k) | `features/ai_chat/chat/bridge.rs` | ✅ redesigned; Aurora's event translation ✖ (Pi events go untranslated) |
| `router.py` | `features/ai_chat/chat/mod.rs` | ✅ |
| `modelos.py` | — | ✖ Pi's own `models.json` (vesper runs Pi on its own home, 2026-09-24) |
| `config.py`, `interfaz.py`, `sesiones.py` | `pi-extension/pi-internals.ts`, `preferences.ts`, control actions (`tree`, `label`...) | ✅ |
| `compaction.py` (checkpoint with a local model) | — | ⬜ decide: Pi compacts by itself; Aurora's checkpoint may not be needed |
| `ocr.py` (vision model OCR) | — | ⬜ (captures) |
| `marcado.py` (bold marking with a local model) | `features/pdf`, `llm/` | ✅ local model first, Pi fallback (fresh session in the chat-less lane, a tool call aborts), the answer refused unless only `**` were added |
| `capsula_cloud.py`, `desde_cloud.py`, `provider_constraint.py` | — | ⬜ (cloud shim) |

### Other backend directories

| Aurora | vesper | State |
|---|---|---|
| `pi_tools/provider.py`, `pi-tool-host.mjs` (Pi's tools for relays, catalog, skills, warmup, process tools) | `tools/` catalog, `pi-extension/run-tool.ts`, `pi/control.rs` | 🟡 catalog ✅; Pi's 7 tools for relays ✅ (run inside Pi, no Node host); background bash tasks (process status / output / kill) ⬜ |
| `llm/cloud_shim.py` (1.7k), `llm/providers.py` | — | ⬜ web AIs as Pi providers, stateful per Pi session |
| `agentic/parser.py`, `service.py` (run tools a web AI asked for) | — | ⬜ with the cloud shim |
| `tools/registry.py`, `contract.py`, `router.py` | `tools/mod.rs`, `schema.rs`, `api/tools.rs` | ✅ (+ gate with the real resource, `tool_runs`, replay) |
| `tools/builtin.py` (1.7k, ~50 tools) | `tools/web.rs` | 🟡 `web.search`, `web.fetch` ✅; `workspace.list/read/search`, `shell.run` ✖ (Pi's own read / ls / grep / bash); **⬜:** `services.health`, `capture.page`, `youtube.capture`, `research.page`, `meeting.capture`, `tasks.from_capture`, `clipboard.save`, `forms.inspect/fill`, `browser.*` (open, read, click, type, hover, key, zoom, navigate, wait, screenshot, scroll, tabs, close...), `tabs.list/archive`, `price.watch/scan`, `debug.console/network/eval`, `process.status/output/kill` (most need the extension) |
| `tools/notes.py` (12 tools) | `tools/notes.rs` | 🟡 `list`, `read`, `search`, `append`, `current`, `update_block`, `set_task`, `move_block`, `delete_block`, `update_row` ✅; `describe`, `locate`, `insert_block` ✖ (covered by `read`, `search`, `append` with `after`); `update_row` ✅, `batch` ⬜ |
| `tools/forge.py`, `forge_build.py` | `features/toolkit/forge.rs` (tables `0005_forge`) | ✅ |
| `tools/ui_studio.py`, `svg_simplifier.py`, `ui_studio/save_component.py` | tables `0008_studio` | ⬜ (with the UI Studio's logic step) |
| `tools/view_actions.py` (AI drives UI views, duo companion) | — | ⬜ |
| `tools/aurora_session.py` (what the person is looking at) | table `user_context` (0004), `notes.current` | 🟡 the open note only |
| `tools/browser_task.py`, `cdp.py`, `cloud_ask.py` | — | ⬜ (extension / cloud) |
| `tools/pi_skill.py` | — | ⬜ decide: Pi runs skills natively |
| `web/providers/http.py`, `ddgs.py` | `tools/web.rs` | ✅ (DuckDuckGo lite instead of the ddgs library) |
| `web/providers/cdp.py`, `base.py` | — | ⬜ browser-backed search / read |
| `browser/` (agent, CDP gateway / router) | — | ⬜ |
| `vigilia/` (router 0.8k, incidents, debug capture) | `api/relay.rs` | ✅ `/api/relay/run` (feedback text, help, bash timeout, format check), cancel, multipart, incidents (audit); debug capture ⬜ |
| `ext/router.py` (extension commands, active tab, WS) | `crate/src/extension/`, `/api/extension/ws`, `api/extensions.rs` | 🟡 command channel, settings, quick prompts ✅; `endpoints` rows, tab changes, captures ⬜ |
| `mcp/approvals.py` | `core/permissions.rs` | ✅ |
| `mcp/protocol.py`, `router.py`, `resources.py`, `prompts.py`, `config.py`, `external.py` | `crate/src/mcp/` (client), `api/mcp.rs` (server + management), Settings → MCP servers | ✅ client: stdio + Streamable HTTP, tools cached with risk from the server's hints, `mcp.<server>.<tool>` in the catalog (Pi, relays), gated with scope `mcp`, secrets from `<secrets>/mcp/<user>/<server>.env`; server: `/api/mcp` for a paired `mcp` client (tools/list, tools/call through the gate). Resources / prompts ⬜ |
| `home/router.py`, `capabilities.py` | `features/home/` | ✅ links, reminders, launchers (a command + args in the DB, own process group, log in `<data>/logs/launchers/`), search; session profiles (browser tab sets) ⬜ |
| `resources/` (providers, storage, DB admin) | — | ⬜ (navigator / library) |
| `aurora_files/` (file browsing API) | — | ⬜ (wiki reader, library) |
| `musica/routes.py` | `features/music` | ✅ (move / copy; delete to vesper's trash) |
| `uml/` | — | ⬜ |
| `voz/router.py` (faster-whisper STT, edge-tts TTS — cloud) | `features/ai_chat/voice` (placeholder) | ⬜ decided: Rust `whisper-rs` + Piper, all local (AI_CHAT.md §5) |
| `comfyui/routes.py` | `features/comfyui`, `tools/comfyui.rs` | ✅ status; the open proxy dropped (the tab embeds ComfyUI's own origin; tools call it server-side) |
| `labs/` (routes, service) | — | ⬜ (grid / stats / wiki labs) |
| `jobs/cleanup_capturas.py`, `db_maintenance.py` | `core/pruning.rs` | ✅ every 6 h: tool results, events, undo, notifications, approvals, usage |

### `src/db/`

| Aurora | vesper | State |
|---|---|---|
| `connection.py`, `schema.sql` | `db/`, `crate/migrations/0001–0012` | ✅ redesigned (owned rows, JSON checks, English) |
| `auth.py` | `core/auth.rs`, `core/sessions.rs` | ✅; Aurora's fake "system user" ✖ (system token + real users) |
| `snapshot.py` (backup / restore) | — | ⬜ |
| `routes/usuarios.py`, `sesiones.py`, `tokens.py` | `api/auth.rs`, `core/sessions.rs` | ✅ |
| `routes/chats.py` | `features/ai_chat/chat/mod.rs`, `core/chats.rs` | ✅ (+ rename, pin, archive, draft) |
| `routes/eventos.py` | `core/audit.rs` | ✅ |
| `routes/scratchpad.py` | `features/scratchpad/` | ✅ |
| `routes/ajustes.py` | `settings` tab | 🟡 permission rules only |
| `routes/ash.py` (approvals ✅; downloads, captured prompts, projects ⬜) | `api/approvals.rs` | 🟡 |
| `routes/prompts.py` | `/api/quick-prompts` | ✅ (the relay's steering prompts) |
| `routes/extensions.py`, `endpoint_identidades.py`, `bc.py` | tables `extensions`, `user_extensions`, `endpoints` | ⬜ (extension) |
| `routes/llm.py` (cloud conversations, adapters) | — | ⬜ (cloud) |
| `routes/ext_capturas.py`, `nav.py`, `yt.py` | — | ⬜ (captures, webnavigator) |
| `routes/productividad.py` | `features/productivity/` (migration 0018) | ✅ captures, tasks, clips |
| `routes/stats.py` | table `pi_usage` | ⬜ screen (the data is recorded) |
| `routes/wiki.py`, `mdreader.py`, `search.py` | FTS in scratchpad only | ⬜ |
| `routes/builder_templates.py`, `creativity_ideas.py`, `team_roles.py`, `urls_custom.py` | — | ⬜ review with their tabs |
| `routes/backup.py`, `jobs.py`, `debug_permisos.py` | — | ⬜ |

## Pi extension (`extensions/pi/`)

| Aurora | vesper (`pi-extension/`) | State |
|---|---|---|
| `aurora-session-control.ts` | `vesper-session-control.ts` | ✅ every action |
| `aurora-auth.ts` | `auth.ts` | ✅ |
| `aurora-preferences.ts`, `aurora-resources.ts`, `aurora-model-refresh.ts`, `aurora-cache-notices.ts` | `preferences.ts`, `resources.ts`, `model-refresh.ts`, `cache-notices.ts` | ✅ |
| `aurora-rpc-abort.ts` | — | ✖ Pi 0.87 cancels compaction and summaries itself |
| `aurora-tools.ts` | `tools.ts` (+ `permissions.ts`, new) | 🟡 generic: every vesper tool becomes a native Pi tool; **⬜:** YouTube transcript, page capture, tabs, screenshot, browser task, ask cloud, session describe, forge list / run / build + live sync, view describe / invoke, duo companion, `--aurora-yt-transcript` / `--aurora-page` injection flags |

## Frontend

vesper rebuilds every screen from its own basics; Aurora's UI code is read
for intent only (ARCHITECTURE § The mirror rule).

### Shared (`ui/components/`)

| Aurora | vesper | State |
|---|---|---|
| `basics/` (5k) | `ui/components/basics/` (62 TSX folders with `layout/`, each with `demo.tsx`) | ✅ converted, all render; visible strings English; comments still Spanish in ~45 files |
| `shared/` api, eventos-ws, ai-chat-ws, toast, confirm-dialog, persisted-state, autosave | `ui/src/api.ts`, `events.ts`, `socket.ts`, basics (Dialog, Sonner), server-side drafts | ✅ as shell pieces |
| `shared/` runtime-approvals, mcp-approvals | navbar approvals strip | ✅ |
| `shared/` image-lightbox | basics `Lightbox` | ✅ zoom, pan, rotate, mirror, save |
| `shared/` markdown, markdown-parser, JsonBlock, FileTree, SplitPane, hscroll | basics `Markdown` (+ `CodeView` actions) | 🟡 markdown ✅; the rest ⬜ (rich chat UI, wiki reader, library; SplitPane → basics Resizable) |
| `shared/` cloud-bridge-listener, cloud-tool-primer, ext-bridge, bold-hud-native, ai-view-*, view-action-dispatch, agent-eye, pi-tool-catalog, workspace-scope, aurora-files, clipboard, fs | — | ⬜ with their features |
| `themes/` manager, time-of-day theme | `core/appearance`, `ui/src/appearance.ts`, Settings → Appearance | 🟡 themes, mode, skin, background ✅; time-of-day schedule and external accent ⬜ |
| `themes/backgrounds/` (27 scenes) | `ui/components/complex/backgrounds/` | 🟡 Castle, Starfield; 25 ⬜ (recipe: handoff §14) |
| `themes/hud/` (interface modifier) | `ui/components/complex/skins/` + `<basic>.<skin>.css`, `complex/ornaments/` | 🟡 Gothic (button, card, slider); more skins ⬜ |
| `ai-chat/` (deleted in Aurora's tree) | `ui/src/modules/ai-chat/` | ✅ rich chat UI |
| `scratchpad/destination-dialog.js` | `ai-chat/view/chat/SendToNoteDialog.tsx` | ✅ |
| `charts/`, `split/`, `home/`, `agent-eye/`, `advanced/` | basics Chart, Resizable | ⬜ with their tabs |

### Tabs (active `ui/modules/` and `ui/deactivated/modules/`)

| Aurora | vesper tab | State |
|---|---|---|
| `ai-chat` (+ deactivated 9.6k) | `ai-chat/chat` | ✅ list, live transcript merged with `get_entries` by entry id, dialogs, model picker, native login, slash commands, tool views, session tree / fork / label, resources, model scope, Pi settings, trust, resume, import, share, changelog, usage, Instructions (`SYSTEM.md`), Mermaid; session 9: composer bar (attach, `/`, folder, idle time, model + effort, mode menu, send), per-chat folder and mode, history shown at once from Pi's file, cancelled tool calls, a basics `Sidebar` for the list |
| `llmcloud` (deactivated) | `ai-chat/cloud` | ⬜ |
| voice (`voz.js`) | `ai-chat/voice` | ⬜ |
| `scratchpad` (+ deactivated) | `scratchpad` | ✅ 17 block types, shortcuts, live, Pi reads / writes / edits, server undo / redo, send from chat, images, code runs, export |
| `terminal` (deactivated) | `terminal` | 🟡 phases 1–2 ✅, phase 3 ⬜ |
| `ajustes` (+ deactivated) | `settings` | 🟡 permission rules, devices, appearance; Pi preferences, runtime ⬜ |
| `navbar` | frame `navbar` | ✅ tabs, approvals strip, bell, logout, command palette (Ctrl+K: tabs, actions, universal search) |
| `footer` | frame `footer` | ✅ Pis running / working, broken features, CPU / RAM / GPU (nvidia-smi) meter; CPU watts (RAPL) ⬜ |
| `inicio` (4.8k) + deactivated `aurora` | `home` (+ `control-center`) | 🟡 profile login; Home ✅ (universal search, links, reminders → notification once, launchers with their log; tables `0017_home`); control center (missions, orchestrator, command palette) ⬜ |
| `ui-studio` (deactivated 7.5k), `aurora-uml-studio` | `ui-studio` (+ `uml`) | 🟡 workspace ✅ (single / split, modes, sessions), Constructor ✅ (palette, layers, toolbar, canvas, inspector, code export; local state), gallery ✅ (moved in from `dev/preview.html`), blueprints ✅; Drawing, Code ⬜; UML ⬜ |
| `music` (+ deactivated) | `music` | ✅ library (instant list, background tags, disk cache), views (library, folders, albums, artists, genres, Studio), streaming, covers, tag editing, move / copy / delete to the trash, player (shuffle, repeat incl. folder, favorites, resume, keys, Media Session), WebAudio rack, Studio; playing on the machine's own speakers (rodio) ⬜ |
| `webnavigator`, `captura` (deactivated) | `webnavigator` (+ `captures`) | ⬜ |
| `navigator`, `library` (deactivated) | `navigator` (+ `library`) | ⬜ |
| `wiki`, `md-reader` (deactivated) | `wiki` (+ `reader`) | ✅ files in `<workspace>/wiki`, tree, reader / writer, autosave that never overwrites a change made elsewhere, search; md reader for other folders ⬜ |
| `comfyui`, `prompts` (deactivated) | `comfyui` (+ `prompts`) | ✅ ComfyUI embedded + `comfyui.status / queue / history / interrupt`; prompt library + chip builder + `prompts.list / save`; Aurora's builder packs / roles / creativity ideas ⬜ |
| `productividad` | `productivity` | ✅ tasks board, captures (from the extension, `capture.save`, or written), clips, agent tools; research summaries and form profiles ⬜ |
| `stats` | `stats` | ✅ Pi usage screen (totals, per day, per model) |
| `detective-tokens` | `detective-tokens` | ✅ local estimate + context-window fill (the analysis history dropped: a hash list nobody read) |
| `suno-integration` | `suno-integration` | ⬜ |
| `toolkit` | `toolkit` (+ `forge`) | ✅ catalog, Tool Forge (python / js / sh handlers, bubblewrap, tests, approval by typing name@version, retire; agents draft with `toolkit.forge_draft`) |
| `aurora-pdf` | `pdf` | ✅ pdf.js (file stays in the browser), marks aligned to the page and painted as highlights, intensity / kind / engine, Text mode |
| `editor` | `editor` | ✅ workspace files, conflicts, run (sh / python / node / pwsh / ruby) behind the gate |
| `chain` | `chain` | ⬜ |
| `grid` | `grid` | ⬜ |
| `stylecatalog` (deactivated) | the UI Studio's gallery | ✖ |
| `vtuber2d` (deactivated) | — | ✖ experiment; revisit if avatars come back |

## Browser extensions (`extensions/`)

| Aurora | vesper | State |
|---|---|---|
| `aihub/` background (8.2k), sidepanel, popup, offscreen, newtab | copy in `vesper/extensions/aihub/` | 🟡 points at vesper (7780), paired by one-time code (popup); ⬜ Aurora API calls onto vesper, TypeScript + English module by module |
| `aihub/content-scripts/relay/` (ChatGPT, DeepSeek, Gemini, Kimi, Meta, Qwen...) | tables `endpoints`, `tool_runs`, `quick_prompts` | ⬜ |
| `aihub/content-scripts/vigilia/` | — | ⬜ |
| `aihub/content-scripts/` bold HUD, YouTube captures / no-ambient, nav panes, lab preview, auth escape | — | ⬜ |
| `aihub/terminal-server/` | `terminal/` (Rust PTY) | ✖ replaced |
| `aihub/tests/` (~190) | — | ⬜ come with the port |
| `suno-fix/` | copy in `vesper/extensions/suno-fix/` | ⬜ |
| VS Code extension (`deactivated/vscode_extension/`) | pairing ready | ⬜ |

## New in vesper (no Aurora equivalent)

Pi Sessions (every Pi session of the OS account by folder, read without a
chat row, open / continue / delete: `pi --resume` only lists the current
folder); names read from Pi, never stored;

One permission resolver for every agent and client, with remembered rules,
a rules screen and live approvals on every device; notifications for Pi
waiting / crashed; one Pi per OS account, shared by the profiles (its own home and sessions per folder), own session per
lane); SSRF-safe `web.fetch`; `pi_usage` metrics; idle Pi reaper; bounded
shutdown; everything owned by a real user in one SQLite DB with frozen
migrations; English + i18n throughout.
