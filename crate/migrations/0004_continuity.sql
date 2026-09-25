-- Where the user was. The server is the source of truth: opening vesper on
-- another device or browser resumes from here ("Continue from...").
-- session_id tells which client made the last change (sessions.label).
-- data: view details that do not deserve a column (scroll, pane, filters).
CREATE TABLE user_context (
  user_id    INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  view       TEXT    NOT NULL DEFAULT 'home',
  chat_id    TEXT    REFERENCES chats(id) ON DELETE SET NULL,
  note_id    TEXT    REFERENCES notes(id) ON DELETE SET NULL,
  block_id   TEXT,
  data       TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(data)),
  session_id TEXT    REFERENCES sessions(id) ON DELETE SET NULL,
  updated_at INTEGER NOT NULL
);
