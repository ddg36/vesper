-- Message tools (pi-extension/messages.ts), as SillyTavern has them: edit a
-- message in place (a reply's thinking too), hide it from the prompt, delete
-- it, regenerate a reply from the same message, continue a reply, insert a
-- system message, a comment or a line as the character.
INSERT OR IGNORE INTO pi_operations (id, channel, method, command, usage, requires_session, description) VALUES
  ('message.edit', 'extension', 'message-edit', NULL, NULL, 1, 'Edit a message for the model, in place (a reply''s thinking too)'),
  ('message.hide', 'extension', 'message-hide', NULL, NULL, 1, 'Hide a message from the prompt, or show it again'),
  ('message.delete', 'extension', 'message-delete', NULL, NULL, 1, 'Delete a message from the conversation'),
  ('message.regenerate', 'extension', 'message-regenerate', NULL, NULL, 1, 'A new reply to the same message, the old one kept as a branch'),
  ('message.continue', 'extension', 'message-continue', NULL, NULL, 1, 'The model goes on with its last reply'),
  ('message.insert', 'extension', 'message-insert', NULL, NULL, 1, 'Insert a system message, a comment or a line as the character');
