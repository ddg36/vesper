# Porting plan: Aurora → vesper

Aurora (Python + htm JS) is inoperative. vesper takes its useful code and
evolves it; it does not reproduce Aurora's structure. Status and priorities
are tracked in [`handoff-claude.md`](handoff-claude.md) §10–§11; this file
lists the phases and the porting rules.

## Phases

| # | Phase | Status | Scope | What is left |
|---|---|---|---|---|
| 0 | Foundation | ✅ | Cargo crate, axum server, airbag, Vite dev proxy. | — |
| 1 | Core runtime | ✅ | DB + migrations, sessions, approvals, tasks, audit, shell guard rails, discovery, Pi RPC process and lanes. | Task execution (records exist, nothing runs them). |
| 2 | API + auth + live channels | ✅ | System token, login, session middleware, pairing for VS Code / extension / MCP, one WebSocket per feature, per-user event stream (`/api/events`: approvals, rules, notifications, chats, notes), notification center. | More notification sources (MCP down, task failed). |
| 3 | Pi bridge | ✅ | Chat turns, steering, dialogs, Pi on its own home (`~/.pi/agent`, sessions per folder, shared with the terminal), per-chat folder and mode, allowlisted commands (`pi_operations`), native login, vesper Pi extension (all of Aurora's session-control actions), lane watcher, `pi_usage`, idle reaper, trust restart, chat rename / pin / archive / draft. | — (rich chat UI done, session 8). |
| 4 | Tools + permissions | 🟡 | One permission resolver for everything (Pi tools, client commands, trust, confirm dialogs, terminals, vesper tools) + rules screen. Tool registry (validation, gate, `tool_runs`, replay) with `web.*` and `notes.*`, native in Pi. | Aurora's other tools (Chrome-backed ones with phase 5), MCP client bridge, forge runtime. |
| 5 | Relays + extensions | ⬜ | Browser extension talking to vesper: endpoints, relay cycle, per-endpoint config, quick prompts; Chrome-backed tools. The cloud shim (web AIs as Pi providers) is the very last piece of the port (handoff §11, item 12). | Everything; Aurora's extensions are copied in `extensions/` as source to port. |
| 6 | Tabs | 🟡 | One tab at a time following the mirror rule and the map (ARCHITECTURE § Tabs), views from the basics. Started: ai-chat (rich chat, composer bar; Aurora's whole chat coming in by the board AI_CHAT.md: messages, Canvas, images done), terminal (phases 1–2), scratchpad (phases 1–2), settings (rules, devices, appearance), ui-studio (visual phase: workspace, Constructor, gallery, blueprints). | Terminal phase 3, UI Studio's Drawing / Code / logic, home, the other 14. |
| 7 | Frontend foundation | 🟡 | 62 basics in TSX with demos (English strings), `Layout` (Stack / Row / Grid / Spacer: every layout div), a layout detector at three widths, `dev/check.mjs`, component layers (ornaments, backgrounds, skins), gallery studio, appearance from the DB (themes, day / night, skin, scene), i18n (en / es), app shell, shared `api()` / `ModuleSocket` / `onEvent` / `navigate`. | Basics' comments to English, typed props, 25 scenes and more skins, serve the built UI from the backend, Vite 6+. |
| 8 | Packaging | 🟡 | AppImage (Linux, 8.6 MB; `appimagetool`, `AppRun`, `.desktop`, `vesper.png`); `.exe` (Windows), macOS app; packaged data dir default; cross-platform dev recipes. | `.exe`, macOS app, data dir packaging, `just` recipes for all platforms. |

Each phase leaves a compiling binary and tests (`cargo test`).

## What is left from Aurora

Inventory of Aurora (`../`) against vesper, 2026-09-23, in lines of code.
The order to bring it in is the handoff §11; the file-by-file status
(ported / partly / left / dropped) is [`PORT_STATUS.md`](PORT_STATUS.md).

| Area | Aurora | Size | vesper |
|---|---|---|---|
| Core, identity, DB, approvals, tasks, shell | `src/db`, `runtime_*.py`, `user_paths.py` | ~6k | ✅ rebuilt |
| Pi process, bridge, login, session control | `src/pi`, `extensions/pi` (not `aurora-tools.ts`) | ~5.4k | ✅ rebuilt |
| Terminal | `terminal_runtime.py`, deactivated terminal view | ~1.9k | ✅ phases 1–2 |
| Permissions / approvals / notifications | `runtime_approvals.py`, `src/mcp/approvals.py` | ~0.8k | ✅ rebuilt, wider |
| Tools | `src/tools/` (~50 builtin tools, notes, forge, browser task, cloud ask, cdp, ui_studio, view actions), `src/pi_tools/`, `aurora-tools.ts` | ~7.5k | 🟡 registry + web + notes |
| Chat UI (rich) | `ui/deactivated/modules/ai-chat`, deleted `ui/components/ai-chat` | ~9.6k | ✅ |
| Scratchpad | `ui/modules/scratchpad` + deactivated, `tools/notes.py` | ~4.5k | 🟡 phase 1 |
| Settings | `ui/deactivated/modules/ajustes`, `ui/modules/ajustes`, `runtime_config.py` | ~1.5k | 🟡 permission rules only |
| Browser extension (relays, vigilia, side panel) | `extensions/aihub` (`background.js` 8.2k) | ~32k | ⬜ copied, not ported |
| Cloud shim | `src/llm` | ~2k | ⬜ |
| Home / control center | `ui/modules/inicio`, `deactivated/aurora`, `src/home` | ~8.9k | ⬜ |
| UI Studio + UML | `labs_studio.py`, `deactivated/ui-studio`, `aurora-uml-studio`, `src/uml`, `src/ui_studio` | ~12k | ⬜ (DB ready) |
| Music | `src/musica`, `audio_engine.py`, `ui/modules/music` + deactivated | ~9.9k | ⬜ (audio stub) |
| Captures / webnavigator / CDP browser | `src/browser`, `src/web`, `deactivated/captura` | ~3.3k | ⬜ |
| MCP client | `src/mcp` | ~0.6k | ⬜ (DB ready) |
| Vigilia (detective-tokens) | `src/vigilia` | ~1.1k | ⬜ |
| Resources / library / md-reader / wiki | `src/resources`, `deactivated/{library,md-reader}`, `ui/modules/wiki` | ~2.2k | ⬜ |
| Prompts | `deactivated/prompts` | ~1.9k | ⬜ (DB ready) |
| Suno | `ui/modules/suno-integration`, `extensions/suno-fix` | ~2.3k | ⬜ |
| Productivity, stats, chain, toolkit, pdf, editor, comfyui, grid, footer | `ui/modules/*`, `src/labs`, `src/agentic`, `code_runner.py` | ~3.5k | ⬜ |
| Voice | `src/voz` | ~0.1k (+ models) | ⬜ |
| VS Code | `vscode_ws.py`, deactivated extension | ~0.3k+ | ⬜ (pairing ready) |
| Maintenance jobs | `src/jobs` | ~0.2k | ⬜ (handoff §11 pruning) |

Aurora's UI code is not ported (ARCHITECTURE § The mirror rule): each tab
is rebuilt from vesper's basics, reading Aurora only for what the screen
must do.

## Porting rules

1. **Read Aurora for intent, not shape.** Understand why the code exists
   (the relay README and the handoff §13 map are good starting points), then
   write the vesper version with the rules of the handoff §3.
2. **State goes to the DB, content stays with its owner.** Pi content stays
   in Pi, web chat content stays on the provider's site, secrets stay in
   `data/secrets/`.
3. **Replace, don't wrap.** No Python and no Node in the backend. Code that
   must run inside Pi is a TypeScript Pi extension, the only JS-family code
   outside `ui/`.
4. **English and i18n from the first line.** No Spanish identifiers,
   comments or hardcoded UI strings.
5. **Cross-platform from the first line.** No `sudo`, no Linux-only paths or
   commands, `PathBuf` everywhere.
6. **Test what can break.** One runnable test for every non-trivial piece.
7. **Respect the mirror.** A tab's backend goes in `features/<tab>/`, its UI
   in `ui/src/modules/<tab>/`, built on an engine module when it needs one
   (ARCHITECTURE § The mirror rule). A new tab or sub-feature goes into the
   map (ARCHITECTURE § Tabs) before its folders.
8. **Views from basics, never Aurora's views.** Use `ui/components/basics/`;
   if one lacks something, improve it there instead of writing raw HTML or
   porting Aurora's component.
9. **Aurora's view is the spec of its protocol.** Before porting a backend,
   read what its UI sends and expects (the terminal protocol was much
   richer than a PTY); port it in phases.
10. **Verify against the real thing.** Real Pi (`cargo test real_pi --
    --ignored`), a real backend on a throwaway data dir, real shells, the
    real local model, the real browser over CDP with real input (handoff
    §9); say plainly what could not be verified.

## Frontend: htm JS → TSX

Aurora components used Preact + htm through globals. The conversion rules:

| htm (Aurora) | TSX (vesper) |
|---|---|
| `const { html } = globalThis; html\`...\`` | JSX with `import { h } from 'preact'` |
| `<${Icon} ... />` | `<Icon ... />` |
| `<//>` | `</Tag>` |
| `class=${cls}` | `class={cls}` |
| `onClick=${fn}` | `onClick={fn}` |
| `${cond && html\`...\`}` | `{cond && (...)}` |
| `...${rest}` | `{...rest}` |
| `globalThis.preactHooks.useState` | `import { useState } from 'preact/hooks'` |
| `--aurora-*`, `au-*` | `--vesper-*`, `vesper-*` |

- Type every prop; prefer union types over `any`.
- Each component folder has a `demo.tsx` exporting `Demo()`; the gallery
  finds it by itself (ARCHITECTURE § The mirror rule).
- Conversion order (by dependency): shared (Icon, Portal, floating panel) →
  simple basics (button, badge, spinner, label...) → inputs → containers
  (card, dialog, tabs...) → data (table, pagination...) → charts, advanced,
  tab views.
- Status: `ui/components/basics/` has 62 components, each with its
  `demo.tsx`; every demo renders in the UI Studio's gallery (handoff §8). Visible
  strings are English; about 45 files still have Spanish comments, and the
  props are not typed yet (~470 `tsc` errors).
- htm leftovers to look for: `${x}` that lost its `$` inside template
  literals, style strings turned into `style={width:{pct}%}` (must become an
  object or a template string), stray backticks after `/>`, imports inside
  functions, `<${Ctx.Provider}>` turned into `<{Ctx.Provider}>`, `.map(`
  left unclosed, closing tags shifted one level, and a backtick right after
  JSX (`</span>\``): it parses as a tagged template and only fails at
  runtime, so parsing is not enough — open the UI Studio's gallery and check the
  console.
