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
