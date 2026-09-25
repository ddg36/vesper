# vesper chat: bringing Aurora's in

Previews stay in the browser's own engine (a sandboxed iframe), not a Rust
renderer: full fidelity with scripts, nothing added to the binary (decided
with the user 2026-09-24; a Rust renderer such as Blitz only if static
thumbnails are ever wanted).

Aurora's chat (`../ui/modules/ai-chat/`, `../ui/components/ai-chat/`,
`../ui/components/ai-chat.views/`, `../ui/components/shared/`; the deleted
ones are in Aurora's git `HEAD`, ~17k lines) had far more than vesper's. Its
features come in, rebuilt from vesper's basics (Aurora's code is read for
intent only, never copied): English + i18n, no `aurora` in any name. A basic
that falls short gets better. Decided with the user on 2026-09-24.

## Rules for the chat's look

- **New actions are small SVG icon buttons** (`Button iconOnly` + `title`),
  never labeled buttons: the chat is already full. Message actions show on
  hover / focus.
- **Each kind of message has its own shape** (Aurora's, kept):
  - the person: bubble on the right, accent tint, square bottom-right corner;
  - a local model (Pi on a loopback / private server): bubble on the left,
    neutral field, border;
  - a cloud model: no box, an accent bar on the left, the provider named in
    the accent;
  - the person's `!bash`: amber tint, `$` prompt;
  - tools: green bar (red on error), monospace.
- A small header per message: role icon, who (you / the model), time on the
  right; the role icon spins while the turn is live.
- Long messages of the person fold with a fade and a floating toggle.

## Checklist

✅ in vesper · 🟡 partly · ⬜ not yet. In order of work.

### 1. Messages
| Feature | State |
|---|---|
| Markdown, tables, code copy, Mermaid, tool views, send to scratchpad | ✅ |
| Bubbles per kind (you / local / cloud), header with role, model, time | ✅ |
| Copy a whole message | ✅ |
| Edit a sent message (Pi `navigateTree` → a branch in the same session; the extension returns the message's text, since an extension's `navigateTree` only says `{cancelled}`) | ✅ |
| Regenerate an answer (same, resending the person's message) | ✅ (not yet run against a model end to end) |
| Go to the bottom (floating; auto-scroll only when already at the bottom) | ✅ |
| Fold long messages of the person | ✅ |
| Tokens per answer (hover) | ✅ |
| tok/s of the last turn (composer meter; `transcript.ts` times `agent_start` → `agent_settled`) | ✅ |
| "Continued through compaction" mark (and the summary of a branch left behind), from Pi's `compaction` / `branch_summary` entries | ✅ (unit-tested; no real compaction seen yet) |
| `!command` / `!!command` (Pi's `bash`, `excludeFromContext`), amber with a `$` prompt, output streamed, "outside the context" mark | ✅ |
| Unsafe links blocked (`TypographyLink`: only http(s) become links) | ✅ |
| Pi's `set_editor_text` (an extension writes into the composer) | ✅ |

### 2. Code blocks and Canvas
| Feature | State |
|---|---|
| Open in Canvas (resizable panel beside the chat; stacked on narrow screens) | ✅ |
| HTML / SVG viewer: `sandbox="allow-scripts"` (no origin: no cookies, no vesper API) + a CSP with no network (`scripts/chat/canvas.ts`); open in a window | ✅ |
| Run python / bash / node / ruby / pwsh (`POST /api/ai-chat/chats/:id/run`: the scratchpad's runner, the chat's folder, scope `tool` target `chat.run`, medium, the chat's mode applies) | ✅ |
| Canvas linked to a scratchpad block | ⬜ |

### 3. Images
| Feature | State |
|---|---|
| Several images attached | ✅ |
| Images inside messages (thumbnails; they were not drawn before) | ✅ |
| Remove all at once | ✅ |
| Lightbox: zoom (wheel, buttons, real size), pan, rotate, mirror, save the edit — the new basic `lightbox/` (pure edit math in `edit.ts` + test). In messages save = download; on an attachment it replaces the attachment | ✅ |

### 4. Composer
| Feature | State |
|---|---|
| Slash menu, attachments, model, effort, mode, stop | ✅ |
| Two queues: steer (Enter while busy) and follow-up (Alt+Enter or the clock button), shown over the composer from Pi's `queue_update` | ✅ (not yet run against a model) |
| Cancel a queued message (Pi's `clear_queue`, the rest re-queued in order), take the queue back into the editor; Esc = queue back + stop, as in Pi | ✅ (not yet run against a model) |
| Markdown preview (eye toggle) | ✅ |
| Session token counter (input + output of the branch, context % of the model's window) | ✅ |
| Big draft editor (Ctrl+G, or the maximize button) | ✅ |
| Prompt history with ↑ / ↓ on an empty composer | ✅ |
| Pi's keys: Ctrl+T thinking, Ctrl+O expand tools | ✅ |
| Drag to resize the composer (the textarea's own handle) | ✅ |

### 5. Voice and avatar
Engine decided with the user: **Rust**. STT `whisper-rs` (whisper.cpp, GPU
optional), TTS Piper over ONNX (`ort`; replaces Aurora's `edge-tts`, which
sent text to Microsoft). Models downloaded on first use, cargo feature
`voice`, sub-feature `ai_chat/voice` with its own airbag.

| Feature | State |
|---|---|
| Dictation (microphone → STT) | ⬜ |
| Read a message aloud, voices, auto-voice | ⬜ |
| Voice wave while speaking | ⬜ |
| Animated avatar with presence states, custom assistant identity | ⬜ |

### 6. Activity and metrics
| Feature | State |
|---|---|
| Session stats and usage (panel) | ✅ |
| Tool activity bar over the composer (state, time, detail on click, copy, clear) | ✅ |
| Prompt metrics: context used, tokens, model | 🟡 in the composer meter; a detailed panel ⬜ |
| Pi runtime overview (in Session stats: model, session file, state, steer / follow-up delivery, automatic compaction, compact now) | ✅ |

### 7. One command overlay
| Feature | State |
|---|---|
| Tree, fork, labels, resume, models (as separate dialogs) | ✅ |
| Full-text search over every conversation (Pi Sessions dialog; `GET /api/ai-chat/pi-sessions/search`, every session file, ~0.2 s over 52 MB) | ✅ |
| Pick a message to branch from (fork icon on the person's messages; Pi's `fork`, its text back in the composer) | ✅ |
| Trash (deleted chats / Pi sessions wait 30 days in `<data>/trash/<user>/`; restore = back in Pi + opened as a chat) | ✅ |
| Search Pi's settings (filter in the settings panel) | ✅ |

### 8. Export and several sessions
| Feature | State |
|---|---|
| Export a conversation to PDF (the transcript alone in a window with the app's styles → the browser's print → Save as PDF) | ✅ |
| Session deck (the last 4 chats opened stay mounted and attached, a tab each; a running turn goes on while you look at another) | ✅ |
| Duo (two models reviewing each other) | ⬜ |
| Cloud web AIs | ⬜ (last, handoff §11 item 12) |
| Notice of scratchpad notes with their own thread | ⬜ |
