-- Canvas mode (pi-extension/canvas.ts): list the chat's canvases, and what
-- the person has open, said right before each prompt so the model is told
-- when it changed.
INSERT INTO pi_operations (id, channel, method, command, usage, requires_session, description) VALUES
  ('canvas.list',  'extension', 'canvas-list',  NULL, NULL, 1, 'The canvases of the chat''s folder'),
  ('canvas.state', 'extension', 'canvas-state', NULL, NULL, 1, 'What the canvas panel shows, told to the model when it changes');
