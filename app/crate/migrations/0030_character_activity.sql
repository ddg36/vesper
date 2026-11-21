-- What a character did with its tools and routines (a command, a file read or written, a
-- picture, a routine run): its sheet's Activity, newest first.
CREATE TABLE IF NOT EXISTS character_activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  character_id TEXT NOT NULL,
  chat_id TEXT,
  at INTEGER NOT NULL,
  kind TEXT NOT NULL,
  what TEXT NOT NULL,
  failed INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS character_activity_by ON character_activity (user_id, character_id, at DESC);
