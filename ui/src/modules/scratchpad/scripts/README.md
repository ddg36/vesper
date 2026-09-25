# scratchpad/scripts/ - scratchpad tab
Rust mirror: crate/src/features/scratchpad/ (routes /api/scratchpad/*,
store.rs). Pi writes here through the notes.* tools (crate/src/tools/notes.rs).
- notes.ts: useNotes (note list) and useNote (one note's blocks: text saved
  per block after 500 ms, structure right away; `note_changed` from another
  session reloads, keeping the block being typed in)
- Phase 2 (undo/redo, send from chat, images, tables, kanban, code runs) in
  docs/handoff-claude.md §11.
