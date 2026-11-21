-- Server-owned visual chat references. One versioned snapshot per chat; deletion follows its chat.
-- Revision prevents a second device from silently overwriting newer edits.
CREATE TABLE chat_visual_references (
  chat_id TEXT PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK (revision > 0),
  refs TEXT NOT NULL CHECK (json_valid(refs) AND json_type(refs) = 'array'),
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_chat_visual_references_owner ON chat_visual_references(user_id);
