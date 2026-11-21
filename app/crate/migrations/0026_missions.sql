-- Missions (the chat grid's Mission Control): an objective split into steps,
-- each step for one of the person's chats, with its status and what came of
-- it. The steps are one JSON list: only the person's app writes them.
CREATE TABLE missions (
  id         TEXT    PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title      TEXT    NOT NULL DEFAULT '',
  objective  TEXT    NOT NULL DEFAULT '',
  steps      TEXT    NOT NULL DEFAULT '[]' CHECK (json_valid(steps)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_missions_user ON missions(user_id, updated_at DESC);
