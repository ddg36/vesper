# terminal/scripts/ - terminal tab
Rust mirror: crate/src/features/terminal/ (engine: crate/src/terminal/).
- terminals.ts: /api/terminal/ws client, session list, output routed to each
  pane's xterm (buffered until the pane mounts), history / restore / update
  (phases 1-2 done)
- Aurora origin (reference only): ui/deactivated/modules/terminal/view/terminal.js,
  src/terminal_runtime.py. Phase 3 (fleet, context bridge, audit/panic,
  Pi tools) in docs/handoff-claude.md §11.
