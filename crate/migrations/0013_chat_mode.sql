-- Chat modes: how much Pi may do without asking when the rules say ask
-- (a deny rule still denies). manual = ask; edit = file edits allowed;
-- auto = everything but high risk; bypass = everything. The person's
-- default is on `users`; a chat may override it (NULL = the default).
ALTER TABLE users ADD COLUMN chat_mode TEXT NOT NULL DEFAULT 'manual'
  CHECK (chat_mode IN ('manual', 'edit', 'auto', 'bypass'));
ALTER TABLE chats ADD COLUMN mode TEXT
  CHECK (mode IN ('manual', 'edit', 'auto', 'bypass'));
