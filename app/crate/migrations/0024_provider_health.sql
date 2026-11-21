-- Pulse (vesper-session-control.ts): whether the chat model's server answers,
-- asked through the chat's own Pi (llama.cpp or a cloud provider alike).
INSERT INTO pi_operations (id, channel, method, command, usage, requires_session, description) VALUES
  ('provider.health', 'extension', 'provider', NULL, NULL, 1, 'Whether the chat model''s server answers');
