# scratchpad/scripts/ - scratchpad tab
Rust mirror: crate/src/features/scratchpad/ (routes /api/scratchpad/*,
store.rs). Pi writes here through the notes.* tools (crate/src/tools/notes.rs).
- notes.ts: useNotes (note list) and useNote (one note's blocks: text saved
  per block after 500 ms, structure right away; `note_changed` from another
  session reloads, keeping the block being typed in)
- Phase 2 (undo/redo, send from chat, images, tables, kanban, code runs) in
  docs/handoff-claude.md §11.

## Text-first dot grid drawing

`ui/components/demo_uistudio/toolkits/DotGrid.tsx` uses the shared `Textarea`
`is-grid` variant. Empty cells are stored as ordinary spaces; the dots in the
editor are CSS guides only. **Copy with dots** generates a labeled Markdown
code block (`Vesper Grid (· = empty cell)`) in which every empty cell occupies
one visible character, even at line edges. This preserves the drawing's
geometry for text-only LLMs. The editor and Pi `notes.grid` never store those
dots. If `·` was actually drawn, another unused marker is chosen automatically.
Pasting the labeled block into the grid converts the markers back to spaces
and maintains real row breaks; pasting unrelated text never converts dots.

Use `node --experimental-strip-types ui/components/demo_uistudio/toolkits/dotgrid.test.ts`
to verify lossless round-trips, including when ink touches the grid border.
A monospaced destination (the supplied Markdown code fence) is still important:
proportional text fonts cannot guarantee any character-based drawing's alignment.
