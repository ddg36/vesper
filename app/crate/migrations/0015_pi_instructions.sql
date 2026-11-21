-- Which instruction files Pi actually loaded for a session (context files
-- AGENTS.md / CLAUDE.md up the folder tree, SYSTEM.md, APPEND_SYSTEM.md), asked
-- to Pi through vesper's extension: the Instructions panel shows and edits
-- those, never a guess.
INSERT INTO pi_operations (id, channel, method, command, usage, requires_session, description) VALUES
  ('instructions.loaded', 'extension', 'instructions', NULL, NULL, 0, 'Instruction files Pi loaded (context files, system prompt)');
