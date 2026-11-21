-- The Canvas's control actions, run by vesper's Pi extension
-- (pi-extension/canvas.ts): read a canvas's files, save the person's edits,
-- answer the model's requests (a picture, the console, a pick) and shape
-- the next turn (thinking off, the scope lock).
INSERT INTO pi_operations (id, channel, method, command, usage, requires_session, description) VALUES
  ('canvas.files', 'extension', 'canvas-files', NULL, NULL, 1, 'A canvas''s files, proposals, variants, brief and notes'),
  ('canvas.write', 'extension', 'canvas-write', NULL, NULL, 1, 'Save the person''s edit to a canvas file'),
  ('canvas.reply', 'extension', 'canvas-reply', NULL, NULL, 1, 'Answer the model''s canvas request (look, console, pick)'),
  ('canvas.turn', 'extension', 'canvas-turn', NULL, NULL, 1, 'The next turn: thinking off, the scope lock');
