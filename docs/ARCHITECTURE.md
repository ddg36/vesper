# vesper architecture

**Local-first AI workspace.** One Rust binary (axum + SQLite) + Preact/TSX frontend + Pi coding agent.  
Companion to handoff-claude.md (rules, status, DB). This file defines structure: module ownership and the Rust/TSX mirror.

Related integration notes: [Aurora–Vesper bridge status](AURORA_VESPER_BRIDGE_STATUS.md) and the [Colab emergency provider](ai-chat/COLAB_EMERGENCY_PROVIDER.md).

## Non-negotiable rules

- **Rust backend only** (no Python/Node in server).
- **TSX frontend only** (Preact).
- **English everywhere** (code, comments, DB, commits). User-visible text through i18n.
- **Pi owns content & extensibility** (sessions, skills, SYSTEM.md in `~/.pi/agent`).
- **Server = source of truth**. Owned data (`users.id` CASCADE).
- **Airbag** for optional features. Secure defaults (loopback, ask-when-in-doubt).
- **Minimal code**. Cross-platform. No Aurora shape copying.

## Architecture (one-liner)

Clients → HTTP/WS/SSE → vesper binary → Pi (JSONL RPC) + SQLite  
Chat history comes straight from Pi’s `.jsonl`. Tools go through permission gate.

## Languages

| Language | Role | Where |
|---|---|---|
| **Rust** | Full backend (HTTP/WS, DB, processes, PTY, audio, tools) | `app/crate/` |
| **TypeScript (TSX, Preact)** | Full frontend | `app/ui/` |
| **SQL** | Schema via sqlx migrations | `app/crate/migrations/` |
| **TypeScript (Pi extension)** | Code that runs inside Pi | `app/pi-extension/` |

No Python. No plain JavaScript. English only. User-visible text through i18n. Exception until ported: `extensions/` (Aurora browser extensions).

## Backend modules (`app/crate/src/`)

Two kinds:

- **Backend-only (no tab):** `api`, `core`, `db`, `pi`, `terminal`, `audio`, `tools`, `extension`, `mcp`, `llm`, `agentic`.
- **Features (tabs):** `features/<tab>/`, loaded through airbag. Failed init → listed in `BROKEN_FEATURES`, vesper keeps running.

### Cross-cutting
- **api/** — Router: `/health`, auth, pairing, appearance, approvals, `/api/events` (SSE), permissions, notifications, tools. Mounts `features::router()`. Caller/System extractors, host/WS Origin guards.
- **state.rs** — `AppState { db, pi, system_token_hash, hub }`.
- **db/** — Pool + migrations only.

### core/
- **paths** — Data layout, listen address, Pi home (`~/.pi/agent`), workspaces.
- **auth / sessions** — System token, profiles, login, pairing, hashed tokens → Caller.
- **permissions** — Single resolver (most specific wins, deny wins ties). Scopes: pi/tool/mcp/browser/forge. Chat modes (manual/edit/auto/bypass) answer only “ask” cases. Remembered rules per chat.
- **appearance** — Theme, day/night, skin, background. Accent drives all derived tokens.
- **approvals / notifications / hub** — DB-backed, live per-user SSE.
- **chats** — Title, pin, draft, archive, mode, folder → Pi session file.
- **Pi compatibility** — [Pi model/auth API compatibility and Windows/WSL credential homes](ai-chat/PI_COMPATIBILITY.md); Pi internals evolve between releases, so keep adapters and test against the installed binary.
- **tasks / audit / shell / config / discovery** — Runtime records, guard rails, binary finding.

### Engines (no tab)
- **pi/** — Lanes per (user, chat), RPC, watcher, idle reaper, usage, trust restart.
- **terminal/** — Portable PTY (Linux/macOS/Windows ConPTY).
- **audio/** — rodio (gated by cargo feature).
- **tools/** — Registry, schema validation, permission gate, `tool_runs` with replay. `codex.image_generate` uses only Codex's subscription-backed built-in `image_gen` (never an API-key fallback); its isolated job asks for a raster without shell file-copy commands. After Codex exits, Vesper imports a PNG exclusively from that invocation's matching Codex session under `CODEX_HOME/generated_images/<session-id>` (Windows Codex launched from WSL resolves the Windows profile), then saves it in Vesper's file store. CLI failures distinguish path/auth/quota/tool/permission/network problems without emitting prompts or credentials.
- **llm/** — One-shot local OpenAI-compatible completions from Pi’s models.json.
- **agentic/** — Planned agent loops.

### Features (tabs)
- **ai_chat/chat** — Full chat backend + WS bridge, entries from Pi `.jsonl`, run, Pi Sessions. Versioned visual references belong to the chat in SQLite (`0031_visual_references.sql`, `chat/visual_references.rs`), with revision-checked updates and SSE refresh across devices. The client imports legacy IndexedDB images once; Pi still receives the displayed raster and explicit change/exclusion metadata.
- **ai_chat/characters** — SillyTavern's characters on the Pi chat: characters, groups, personas, lorebooks, tags, chat binding (Author's Note, language), the turn's prompt for Pi, Data Bank (FTS5), cards from the web (`docs/ai-chat/CHARACTERS.md`).
- **terminal** — Live sessions + history.
- **scratchpad** — Notes/blocks + live events. A drawing's text grid is edited by Pi by coordinates (`notes.grid`; its pure rules are `tools/grid.rs`, the Rust twin of `dotgrid.ts`), and `notes.read` says which row a drawing starts at.
  Text remains the primary exchange format for drawing blocks: the canvas stores blank
  cells as spaces and `basics/textarea` paints non-editable dot guides behind
  those cells. **Copy with dots** serializes one visible marker per empty cell
  in a monospaced Markdown fence (`Vesper Grid`), preserving full row/column
  positions when pasted into a text-only AI. The marker is chosen outside the
  drawing's characters so that literal middots remain ink. Pasting a labeled
  Vesper Grid back into the Dot Grid restores its spaces and rows; ordinary
  pasted text (including dots) stays literal. `Copy with coordinates` and
  `Copy structure` remain available, and `notes.grid`/`notes.read` continue to
  use the unmodified text storage. `dotgrid.test.ts` checks the export/import
  round trip and confirms that no visible markers are stored in the grid.
- **music** — Library and playback; always built, rodio gated.
- **comfyui/music** — Music / Audio generator, driven through ComfyUI with Rust routes under `/api/comfyui/music/`. Legacy `/api/suno-integration/` routes remain temporarily compatible.
- Remaining tabs are placeholders pointing at Aurora origin.

### Outside app/crate/
- **dev/packaging/** — The single source of installer and release tooling. Build a new versioned `Vesper-Setup-<version>-x64.exe` for Windows updates. The same installer handles fresh installs and upgrades, with `%LOCALAPPDATA%\Programs\Vesper` as the default installation directory. The Vesper update feed points to that installer and verifies its published SHA-256. Generated releases belong in `tmp/releases/`. See the [Windows release workflow](../dev/packaging/windows/README.md).
- **dev/packaging/windows/scripts/** — Windows launch, supervision, tunnel and installer shutdown scripts. Packaging stages them into the installed `tools/` directory; they are not application source under `app/`.
- **dev/integration-sources/** — Source snapshots for Aurora Hub, the legacy Aurora and MCP gateway, and Gemini development integrations. The Windows release build reads `dev/integration-sources/manifest.json` to verify the Aurora Hub files it packages.
- **Aurora Hub** — The browser extension. Its pairing and browser bridge live in `dev/integration-sources/aurora/extensions/aihub/`, and Vesper's Rust transport lives in `app/crate/src/extension/`. Windows releases include a separate `Aurora-Hub-<version>.zip` built from that source. Install or reload that extension in the browser independently of the Vesper EXE update. The paired extension can set a per-profile MCP workspace through Vesper's main API. Rust validates and stores the directory, and Pi loads the project's `AGENTS.md` from its workspace at startup.
  - **Live browser shell (initial migration)** — The extension sidepanel now hosts a *single* iframe from the selected local Vesper URL (`/?vesper_embed=1`). `app/ui/src/browser/BrowserShell.tsx` renders with the exact same Vesper Basics and Scratchpad source as the desktop; `extension-bridge.ts` provides scoped RPC to its extension parent. The extension `sidepanel.js` is a small origin-bound Chromium capability adapter. Paired tokens remain in the extension background and are checked before native operations. Backend UI responses add a `frame-ancestors chrome-extension:` policy only for this surface. The sidepanel checks `/health` and automatically opens the bundled compatible Scratchpad editor if the local Vesper version predates the live UI, or if the iframe handshake fails. It exposes a retry button after the backend updates, and never leaves the user stuck in a loading state. The legacy extension popup, capture picker and download picker remain separately packaged until their UI and full parity are migrated. Never remove these compatibility assets prematurely; the initial shell lacks full remote-folder selection and the standalone note chat.

- **users/** — Private repository runtime state: databases, secrets, files, workspaces, profiles, backups and development logs. Git-ignored and never part of a release payload. `VESPER_DATA_DIR` can override the backend default; installed desktop applications retain the OS app-data directory.
- **dev/** — Vite, development entry points, previews, checks and build tooling. Vesper application source stays in `app/`, external integration sources in `dev/integration-sources/`, and persistent development user state in `users/`.
- **tmp/** — Disposable build outputs, isolated runtime snapshots and archived repair residue. Git-ignored and never part of a release payload.
- **tmp/build/rust/** — Cargo's default target directory, configured in `.cargo/config.toml`; Rust dependencies, binaries and incremental caches stay outside `app/crate/`. Development tools stay in `dev/`, while `app/crate/` retains source, migrations, workflow assets and desktop build inputs.
- **dev/mobile/** — the Android app: this same backend as an executable inside an APK, and the same UI in a WebView, all local to the phone (its own database, scratchpad, home, settings). `api/pc.rs` links a phone to a PC: the AI routes (chat, Pi, images, ComfyUI, the permission gate) are forwarded there with the PC session the phone holds, and the PC's live events replay into the phone's hub. See `dev/mobile/README.md`.
- **app/pi-extension/** — Control channel, permission hook, native tools inside every Pi; characters (prompt, depth notes, speaker turns, sampling); agents' lanes (`claims.ts`).

## The mirror rule

`app/crate/src/features/<tab>/` ↔ `app/ui/src/modules/<tab>/` (snake_case ↔ kebab-case).

```
app/ui/src/modules/<tab>/
├── scripts/          # UI state (heavy logic stays in Rust)
└── view/             # Preact components from basics/

app/crate/src/features/<tab>/
├── mod.rs            # Feature trait (id, name, init, routes)
└── <sub>/            # Sub-feature with own airbag
```

### Rules that keep the mirror honest
- Tab code lives only inside its tab on both sides.
- Feature routes under `/api/<tab-kebab>/` returned by `Feature::routes()`.
- Engines have no tab. Tabs are built on engines.
- UI shell (`main.tsx`, `App.tsx`, `api.ts`, `socket.ts`, `events.ts`, `appearance.ts`, `i18n.ts`) holds only shared pieces.
- **Views are built exclusively from `app/ui/components/basics/`**. No raw HTML where a basic exists. Layout uses `Stack`/`Row`/`Grid`/`Screen` with explicit `w`/`h` (`hug`/`fill`/fixed) + `overflow`. Floating elements use `--vesper-layer-*` tokens + Portal/FloatingPanel.
- **Zero invented props or inline styles**. Every prop must exist in the real basic (`Button.tsx`, `Card.tsx`, `Item.tsx`, `Input.tsx`, `InputGroup.tsx`, `Badge.tsx`, `Icon.tsx`, `Layout.tsx`). Check `button.css`/`badge.css`/`card.css`/`item.css` for valid `variant` values (`default` `secondary` `destructive` `outline` `blue` `green` `sky` `purple` `red`). `ItemMedia icon="..."` is the only way to show an icon (svg from `icon/` folder), never emoji or custom divs. `TypographyMuted` for secondary text, `Spacer` for fill, `Row as="form"` for forms. No `style={}` inventado — if it is not `w`/`h`/`minW`/`maxW` from Layout, it does not exist.
- **Reuse first → variant → new basic last**. Everything visual lives in `app/ui/components/`; a module only passes data and wires events. Four homes there:
  - `basics/`: one reusable piece with one job (a button, a slider, the `board` surface). A thing two places need goes here once, never copied: `board/` owns pan, zoom, the grid and `visibleArea`; its maths is `board.ts`.
  - `complex/`: backgrounds, skins, ornaments (theme decoration).
  - `demo_uistudio/`: visuals assembled by hand from basics, shown in the UI Studio gallery (the editors in `toolkits/`, the views of ai-chat and scratchpad). No API calls: data in as props, events out.
  - **A module holds no `demo.tsx`**: a demo is a visual, so it lives in `demo_uistudio/` (the ones of ai-chat, scratchpad and settings are there, importing the views they show) and the gallery reads only `components/`. What two tabs need goes to `components/` (the drawing model is `demo_uistudio/toolkits/model.ts`) or, when it knows the app, to `app/ui/src/shared/`.
  - `app/ui/src/shared/`: what two or more tabs need and is neither a basic nor one tab's logic: the drawing board with voice and chat (`Drawing.tsx`), the `DrawingBlock` (a board or the dot grid, which lives in `demo_uistudio/toolkits/`), the `constructor/`, `dictation.ts` and `edits.ts`, each with its own CSS (`drawing.css`, `constructor/constructor.css`). A tab may import another tab's scripts (shared data and state) or embed its main view on purpose (the scratchpad's note chat, the settings' console preview, the footer's sprint disc); a view or style that two tabs share lives here, not inside one of them.
  - `demo_constructor/`: what the UI Studio Constructor builds (no code). Each folder: `layout.json` (a tree: a container's blocks nested in `children`) and a `demo.tsx` that draws it with `Rendered`. The Constructor saves and opens them through the dev server (`dev/layouts.ts`, same Origin rule as the blueprints).
  - A basic joins the Constructor with a `meta.tsx` next to it (starting props, the fields that edit them, how it is drawn, `container` if it takes blocks). `demo_constructor/registry.ts` finds them by itself: there is no list to keep.
  - A basic never imports a higher home. When a basic needs one (every `Lightbox` should open the image editor), the app registers it at start: `main.tsx` passes `deferLightboxEditor(() => import(...))` to `setLightboxEditor`. The editor code loads on first opening; the basic shows the image and closing controls during loading, and falls back to `PlainLightbox` if loading fails. Once loaded, every image opens with the image bar and the wrench that shows or hides the drawing tools. Remove the registration and the plain lightbox comes back.
  - **Image viewer standard:** All image-opening paths use the basics in `components/basics/lightbox/`: `LightboxBar` owns the Copy and Compare controls, `CompareCurtain` owns the before/after interaction, `clipboard.ts` handles PNG clipboard writes and feedback, and `compare.ts` owns compositing and zoom-aware divider mapping. The registered editor, fallback `PlainLightbox`, and `basics/image/ImageViewer` reuse these; no tab should duplicate their controls or clipboard logic. The clipboard copies original, edited, or the exact divided composition chosen in the viewer, without the toolbar.
  - `demo_uistudio/toolkits/`: `model.ts` (the drawing's data and geometry, no UI), `export.ts` (PNG, download, colors), `toolkits.tsx` (the editors), `ImageLightbox.tsx`, and the dot grid: `dotgrid.ts` (its engine, pure and tested), `DotGrid.tsx` (the editor: select any cells, a key or a shape fills them; rulers, named regions, ready-made pieces, copies with coordinates or as structure, a picture or the block's sketch turned into shaded text) with `dotgrid.css`; its look as a textarea is `basics/textarea` (`is-grid`). `ui-studio/scripts/drawing.ts` only re-exports the model.
- Skins are `[data-skin]` scopes. Ornaments are one-color SVGs used by skins.
- Chat actions = icon-only buttons. Right-click = vesper’s own menu system.
- **Local voice dictation.** `app/ui/src/shared/dictation.ts` captures a complete mono PCM WAV at 16 kHz and preflights the selected model before opening the microphone. `app/crate/src/features/ai_chat/voice/` decodes the WAV in memory and runs Moonshine V2 inference in Rust with Candle on a blocking thread. Accurate uses Spanish Small Streaming or English Medium Streaming. Fast uses Tiny Streaming in either language. The first use of each model downloads its pinned files into the Vesper data directory under `voice/moonshine` and verifies their SHA-256 hashes. The installer carries the inference code, and the user cache holds the weights. Vesper keeps one model warm and reports its name after a successful inference probe. An inference error leaves the recording available in browser memory for retry with either profile.
- **Chat activity dock:** `ComposerBar` hosts one compact `ToolActivity` in the footer instead of the old stacked tool strip and duplicate Pi-status clock. It displays elapsed turn time and the current tool’s independently measured time; click for a bounded, scrollable tool timeline and specialized run details. `scripts/chat/toolTimeline.ts` merges live timing events with persisted Pi tool calls/results, treating missing historical durations as unknown rather than fabricating them. `PulseClock` remains the separate cache/connection-health control. The conversation's inline tool calls remain the authoritative full record.
- **Codex subscription quota:** `ComposerBar` shows `CodexQuotaIndicator` alongside Pi’s independent context meter only for `openai-codex` models. Backend `GET /api/ai-chat/codex-usage` uses the locally authenticated Codex app-server JSON-RPC `account/rateLimits/read`, converts reported consumption into remaining percentage for the 5-hour and weekly windows, returns reset dates and caches successful reads for two minutes. It never reads or returns OAuth tokens or account IDs. Missing data is unknown, not 100% free; manual refresh is available.
- Aurora UI code is never ported; only intent is read.

## Pi reasoning: capabilities, not a shared effort slider

- Codex/Gemini/other API providers use Pi's native `thinkingLevel`, but
  **do not blindly display the permissive Pi RPC choices**. The `provider`
  reasoning capability in `app/pi-extension/reasoning-levels.ts` intersects Pi's
  supported levels with documented, real API levels for known GPT models;
  equivalent aliases (for example `minimal -> low`) are displayed only once.
  For other providers, use Pi's model registry and explicit mappings without
  inventing undocumented capabilities. A level such as `high` is an API
  setting, never an assumed number of thinking tokens. Pi's internal `off`
  maps to OpenAI API `none` only on models documented as supporting it.
- A verified llama.cpp server uses `reasoning_budget` per completion; only
  `app/pi-extension/reasoning-control.ts` may inject that server-specific field.
  Probe `/health` and its `Server: llama.cpp` header instead of treating all
  OpenAI-compatible or loopback servers as llama.cpp.
- Keep the visible Pi effort control independent of the mode governing
  permission approvals. Reuse `Popover`, `NativeSelect` and `Slider` basics.
  Persist each API level / local budget by chat and model; never propagate
  a local budget into the cloud API. `reasoning_end`/QuickAnswer is local only.
- See [Pi compatibility & reasoning contracts](ai-chat/PI_COMPATIBILITY.md)
  for field names, tests, and the local-vs-remote verification requirements.

## Notifications: dismissible chat errors and persistent Pi timeouts

- `app/ui/src/modules/ai-chat/scripts/chat/useChat.ts` owns the **ephemeral** Pi
  error state. `ChatView.tsx` draws it with the existing `basics/alert/Alert`,
  including its `onDismiss` button, which only clears the inline error.
  Closing the banner must never call `abort`, resend a command or hide a
  separate notification in the bell.
- `app/crate/src/features/ai_chat/chat/bridge.rs` publishes an actual
  `PiError::Timeout` through `core/notifications` as a persistent `problem`
  notice, deduplicated by chat and linked back to that chat. Both attach and
  command responses are covered. Unexpected process exits and interactive
  dialogs remain owned by `pi::watch_lane`.
- `app/ui/src/modules/navbar/view/Notifications.tsx` already provides **Open**
  and **Dismiss** controls with cross-device updates. Do not add an isolated
  notifications list or create an alert from every rerender. A small inline
  error is context; the bell is the durable record.
- Test the inline `×` in the browser with a simulated chat error (no real Pi
  timeout required). The Rust notification path takes effect after rebuilding
  and restarting the backend, without forcing that restart in the middle of
  active Pi / terminal sessions.

## Color composition: theme accent, void, chrome, and reading surfaces

- The selected appearance theme owns `--vesper-accent` (painted by
  `app/ui/src/appearance.ts`); do not hardcode red, green, violet, etc. in module
  layouts. The Vesper Dusk background follows the same theme accent.
- Dark mode restores **pure black** (`--vesper-bg: #000`) for the scene's
  ground and blank workspace. This is NOT the background of text inputs.
- The chrome (navbar, sidebar, footer and other framing furniture) uses
  `--vesper-shell` / `--vesper-shell-raised`: translucent materials through
  which the selected backdrop is visible, including behind the side rail.
  The app backdrop is a shared `backgrounds/` scene, not a per-module image.
- Text-bearing controls use **opaque reading surfaces**:
  `--vesper-reading-surface` for Input, Textarea and chat composer, while
  Cards use `--vesper-surface`. They must remain readable when bright ambient
  streaks pass beneath the rest of the workspace. Avoid making a text input
  transparent just because its parent is translucent.
- Surface roles are distinct from semantic accents: `--vesper-accent` still
  controls selection, focus and primary actions; `--vesper-accent-ink` is the
  contrast-safe color for accent-colored text. Error, warning and success
  are independent semantic colors, not shades of the chosen theme.
- Light mode has its own opaque white reading material and translucent light
  shell. Font, spacing, shape, motion stay shared across modes, and legacy
  color aliases remain scoped to each mode for previews.
- Edit these choices in the matching **basic**, global token or background
  component; never scatter visual-material rules throughout feature modules.
  Verify light/dark, two contrasting theme accents, and a scene with an
  active sidebar, input and card after any visual-token change.

## CSS: one prefix per module & strict basics centralization

Each module's CSS sits next to its view and starts its rules strictly with its own prefix
(`.vesper-chat-*`, `.vesper-char-*`, `.vesper-pics-*`, `.vesper-uistudio-*`, `.vesper-atelier-*`, `.vesper-music-*`, `.vesper-settings-*`, `.vesper-suno-*`…);
the components keep theirs (`.vesper-badge`, `.vesper-dialog`, `.vesper-waveform`, `.vesper-piano-roll`…). A class that starts rules in two
modules leaks one module's look into the other (`.vesper-studio` once was both the chat's studio and
the UI Studio; `.vesper-canvas` both the chat's canvas and the constructor's). `make check-ui` fails
on it (`dev/css-roots.mjs`), and on what breaks the UI at runtime (`dev/check-ui.mjs`).

### Strict rules to prevent recurring CSS & component anti-patterns:
1. **ZERO visual primitive CSS in `modules/`**:
   - Visual and graphical primitives (waveforms, piano-rolls, audio meters, chips, dials, custom toggle bars) **NEVER** belong in a module's CSS.
   - If a visual primitive is reusable or present in more than one place (e.g. `Waveform`, `PianoRoll`), it **MUST live in `app/ui/components/basics/`** with its own `.css` imported in `app/ui/components/ui.css`.
   - Module CSS is **strictly for layout positioning and container sizing** specific to that module's view.
2. **Never reinvent what a basic already does — Enhance the basic instead**:
   - Do NOT invent custom CSS classes or raw HTML elements to mimic existing basics (e.g. NEVER write `<button class="vesper-lane-badge">`, `<div class="vesper-chip">`, or `<div class="vesper-aspect-presets"><button>`). Use `<Badge>` or `<ToggleGroup>` / `<ToggleGroupItem>`.
   - If an existing basic needs a new capability or variant (e.g. `Item` needing `muted`, `Badge` needing an outline interactive button, `Select` needing image thumbs), **potenciar el basic en `app/ui/components/basics/`** (`Item.tsx`, `item.css`, `Badge.tsx`), add the prop, and normalize it there so the entire application benefits.
3. **Strict prefix naming per file**:
   - Sub-features and views within a module MUST include the module's namespace prefix.
   - ❌ FORBIDDEN: `.vesper-rack-*` inside `music.css` (violates prefix ownership). ✅ USE: `.vesper-music-rack-*`.
   - ❌ FORBIDDEN: `.vesper-text-modes-*` inside `settings/`. ✅ USE: `.vesper-settings-text-modes-*`.
   - ❌ FORBIDDEN: Leaking `.vesper-sidebar-section` in `atelier.css`. ✅ USE: `.vesper-atelier-section`.
   - ❌ FORBIDDEN: Styling `.vesper-item` or `.vesper-button` directly inside a module stylesheet.
4. **Zero duplicate or orphaned stylesheets**:
   - NEVER duplicate an existing component stylesheet in a module (e.g. `scratchpad-select.css` duplicating `select-image.css`). Delete the duplicate and import the shared basic.
   - Delete orphaned stylesheets and stubs (`persona.css`, legacy Aurora dirs like `app/ui/modules/inicio/`).
5. **Always verify with `make check-ui`**:
   - Runs `dev/check-ui.mjs` (verifies TypeScript types and zero runtime syntax breaks) and `dev/css-roots.mjs` (verifies single ownership of CSS prefixes across modules). Both must return OK.

### Basics performance

- **Cross-module input contract:** Every text-entry performance fix must start in
  `components/basics/input` and `components/basics/textarea`, not be duplicated
  in Chat or another tab. Keep native editing, selection, IME composition, undo,
  paste, drop, and input callbacks immediate. Memoize native input VNodes with
  current callbacks, coalesce only derived visual measurements (e.g. auto-grow),
  cancel queued measurements on unmount, and avoid redundant attachment events.
  Expensive feature-level rendering remains the responsibility of its owner:
  split or memoize it rather than suppressing input events globally. Test
  standalone Basics and at least two distinct consumers, including a lengthy
  document. Never claim all textboxes inherit a feature-local optimization.
- High-frequency input and observer notifications use `_shared/frameTask.ts`
  to coalesce visual work before paint. Cancel pending work and detach gesture
  listeners on unmount; commit the final pointer position on release.
- Resizing and sorting retain panel contents and batch geometry/target reads.
  Gesture listeners track one pointer and remain valid outside the handle;
  cancellation, capture loss, blur and unmount release their resources.
  Drawers also cancel active gestures immediately when externally closed.
- Closed `CollapsibleLine` output does not observe mutations for auto-scroll.
  An open line still respects the reader's scrollback position.
- `Waveform` reuses peak geometry while its selection overlay changes. Treat
  peak arrays as immutable and replace the array when samples change.
- Tooltip context owns each trigger, timer and accessible description. Never
  resolve a tooltip through a document-wide selector for the first trigger.
- `CodeEditor` retains highlighted line nodes when only the cursor changes;
  update the previous and current line classes without replacing the document.
  Measure marker positions only when markers are rendered. Gutter selection
  searches ordered line positions and batches pointer movement before paint.
- Footer status shares one pending request across readers. Stop its timer while
  the document is hidden, refresh on return, and ignore results belonging to a
  disposed subscription. Do not accumulate requests behind a slow backend.
- The lightbox editor is registered through an injected, deferred loader.
  Share its code request, keep image state local, and preserve close/Escape and
  a plain-viewer fallback while the optional editor is unavailable.
  Image loading and initial fit frames belong to the editor's lifetime: abort
  pending fetches and cancel queued fit work when changing images or closing.
- Vite uses explicit manual chunk membership: shared preload helpers must not
  pull optional diagram or terminal vendors into the startup import graph.
- Reproducible measurements and browser checks: [Basics performance](BASICS_PERFORMANCE.md).


## Tabs (single source of truth)

### Frame (always visible)
- **navbar** — tabs, approvals strip, bell, Ctrl+K palette
- **footer** — running Pis, broken features, CPU/RAM/GPU, a warning when the disk chokes (threads stuck on it, and who holds them)

### Tabs (20)
| Tab | Status | Notes |
|---|---|---|
| ai-chat | built (chat) | rich UI + Canvas visual (board: `docs/ai-chat/aichat_canvas.md`) + Characters (`docs/ai-chat/CHARACTERS.md`, next phase `docs/ai-chat/CHARACTER_SYSTEM.md`) |
| chain | placeholder | |
| comfyui | built | Atelier, Cinema, Prompts, embedded ComfyUI, Music / Audio (`docs/musics/SUNO_INTEGRATION.md`) |
| detective-tokens | built | local estimate |
| editor | built | workspace + gated run |
| files | started | compact local file explorer (Rust backend + Preact Basics), Vite-only interactive preview at `/files/` |
| grid | placeholder | |
| home | built | universal search, links, reminders, launchers |
| music | built | library, player, tags, Studio |
| navigator | placeholder | |
| pdf | built | pdf.js + key-phrase marks |
| productivity | built | tasks, captures, clips |
| scratchpad | started | notes, blocks, live, Pi tools |
| settings | started | permission rules, devices, appearance |
| stats | built | Pi usage |
| terminal | built (phases 1-2) | |
| toolkit | built | catalog + Tool Forge |
| ui-studio | started (visual) | Workspace, Constructor, Drawing, Code, Gallery, Blueprints |
| webnavigator | placeholder | |
| wiki | built | markdown tree + reader/writer |

### Sub-features (own airbag)
ai-chat/{chat,characters,voice,canvas,cloud} · home/control-center · webnavigator/captures · comfyui/{atelier,cinema,prompts,music} · wiki/reader · navigator/library · ui-studio/uml · music/{player,tags} · toolkit/forge

### Left out on purpose
stylecatalog (replaced by gallery), vtuber2d (experiment), old deactivated module versions.

## Data flow

```
UI ── HTTP /api/... ──► api/features ──► core ──► SQLite
   ── WS /api/<tab>/ws ──► features/<tab> ──► engine (pi/terminal)
   ◄─ SSE /api/events ── core/hub (per user)
Pi ── tool_call ── POST /api/permissions/check ──► permissions
Pi ── vesper_*  ── POST /api/tools/:name/run ──► tools + gate
```

- One WebSocket per feature, shared client shape, server-owned live objects.
- One SSE stream per user; clients always re-read truth from API.
- State ownership:
  - Person’s data → DB
  - Surface position (tab, panes, open files) → `place.ts` (sessionStorage + localStorage per surface)
  - Device comfort → localStorage
  - In-view location → URL hash

## Permissions

Single system for every agent and client action.

Request = scope + target + resource + client + chat + risk.  
Most specific rule wins, deny wins ties, no match → ask.

Users start with three rules (low allow, medium/high ask).

Chat modes only answer “ask” cases; deny and confirm stay absolute.

Rules screen is reachable only from the person’s app/sidebar.

## Identity

- **User** — person (no token)
- **System token** — proves process is on this machine
- **Session** — client acting for a user (app, sidebar, vscode, extension, mcp, pi). Pi receives a per-lane `VESPER_TOKEN`.
- **Pairing** — by system token or one-time code (browser extension). Devices listed and revocable in Settings.

