# ai-chat/scripts/chat/ - chat sub-feature of ai-chat
Rust mirror: crate/src/features/ai_chat/chat/ (routes /api/ai-chat/chats,
/api/ai-chat/chats/:id, /api/ai-chat/ws).
- socket.ts: the chat WebSocket (/api/ai-chat/ws); protocol at the top of
  crate/src/features/ai_chat/chat/bridge.rs
- useChats.ts: chat list, archived list, rename / pin / archive / restore,
  server-side draft; refreshes on `chats_changed` (/api/events)
- useChat.ts: one attached chat (Pi state, transcript, dialogs, setStatus
  lines, commands)
- transcript.ts: Pi records (get_messages + live events, Pi docs json.md) to a
  transcript. Test: `node --experimental-strip-types transcript.test.ts`
- next: the rich chat UI (docs/handoff-claude.md §11), rebuilt from the
  basics; Aurora's chat views are read for intent only, not ported.

## Pi extensions are native plugins, Vesper is their RPC client

Pi loads the person's extensions from PI_CODING_AGENT_DIR on startup or reload.
Never copy a Pi plugin into Vesper, patch Pi, or create a plugin-specific
renderer for ordinary Pi RPC extension UI methods.

- Rust PiProcess LiveReplay.ui saves setStatus, setWidget and setTitle before
  browser attach. The attached event carries extension_ui to reconnecting
  clients. Transient notify events are deliberately not replayed.
- piExtensionUi.ts handles arbitrary extension_ui_request notifications,
  statuses, widgets and titles; useChat.ts owns per-chat UI state.
- PiExtensionUi.tsx renders plain-text widgets above/below the editor,
  indicators, titles, and dismissible notices using shared basics.
- Existing select/confirm/input/editor dialogs and get_commands discovery
  remain implemented through Pi RPC. No duplicate Vesper plugin catalog.
- Bound text and key sizes. Never execute extension-supplied HTML or CSS.
  Internal vesper-prefixed status keys must not be rendered as plugin pills.
- Pi TUI-only custom(), setFooter(), setHeader(), setEditorComponent() etc
  do not emit RPC visual UI; cannot be automatically inherited by a client.
  A plugin must use Pi's supported RPC UI calls to show its data in Vesper.
- Existing running Pi sessions may need a normal Pi reload to load a new
  extension; Vesper itself does not need any plugin-specific code changes.

Test: node --experimental-strip-types piExtensionUi.test.ts
