-- End the model's thinking mid-answer: llama.cpp's reasoning control, armed
-- by vesper's Pi extension on every request to a llama.cpp server
-- (pi-extension/reasoning-control.ts).
INSERT INTO pi_operations (id, channel, method, command, usage, requires_session, description) VALUES
  ('turn.end_thinking', 'extension', 'reasoning-end', NULL, NULL, 1, 'End the model''s thinking now and let it answer (llama.cpp)');
