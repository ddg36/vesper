-- The prompt inspector (pi-extension/messages.ts): the last request the model
-- got, as it went (system, notes at their depth, tools, sampling).
INSERT OR IGNORE INTO pi_operations (id, channel, method, command, usage, requires_session, description) VALUES
  ('prompt.last', 'extension', 'prompt-last', NULL, NULL, 1, 'The last request the model got, as it went');
