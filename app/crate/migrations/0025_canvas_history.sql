-- Canvas history (pi-extension/canvas.ts): one version's files, a named
-- checkpoint, and putting a version back.
INSERT INTO pi_operations (id, channel, method, command, usage, requires_session, description) VALUES
  ('canvas.version',    'extension', 'canvas-version',    NULL, NULL, 1, 'One saved version of a canvas'),
  ('canvas.checkpoint', 'extension', 'canvas-checkpoint', NULL, NULL, 1, 'Save the canvas as a named version'),
  ('canvas.restore',    'extension', 'canvas-restore',    NULL, NULL, 1, 'Put a saved version of the canvas back');
