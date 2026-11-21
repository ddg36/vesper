-- Productivity tab (Aurora's productividad_*): pages the person or an agent
-- captured from the browser, tasks (from a capture or not), and clips kept
-- for later. Agents reach them through the tasks.* / captures.* / clips.*
-- tools, gated like every tool.

CREATE TABLE captures (
  id         TEXT    PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       TEXT    NOT NULL DEFAULT 'page' CHECK (kind IN ('page', 'selection', 'youtube', 'note')),
  title      TEXT    NOT NULL DEFAULT '' CHECK (length(title) <= 500),
  url        TEXT,
  selection  TEXT    NOT NULL DEFAULT '',
  content    TEXT    NOT NULL DEFAULT '' CHECK (length(content) <= 200000),
  meta       TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(meta)),
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_captures_user ON captures(user_id, created_at DESC);

CREATE TABLE tasks_board (
  id          TEXT    PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  capture_id  TEXT    REFERENCES captures(id) ON DELETE SET NULL,
  title       TEXT    NOT NULL CHECK (length(title) BETWEEN 1 AND 300),
  description TEXT    NOT NULL DEFAULT '' CHECK (length(description) <= 5000),
  url         TEXT,
  status      TEXT    NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'doing', 'done')),
  priority    TEXT    NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high')),
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX idx_tasks_board_user ON tasks_board(user_id, status, updated_at DESC);

CREATE TABLE clips (
  id         TEXT    PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content    TEXT    NOT NULL CHECK (length(content) BETWEEN 1 AND 50000),
  tags       TEXT    NOT NULL DEFAULT '[]' CHECK (json_valid(tags)),
  url        TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_clips_user ON clips(user_id, created_at DESC);
