-- Home tab (Aurora's inicio): the person's links, reminders and launchers.
-- A launcher is a command the person set up to start and stop from vesper
-- (a local model server, a dev server...); its output goes to a log file,
-- the running process lives in memory.

CREATE TABLE home_links (
  id         TEXT    PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title      TEXT    NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  url        TEXT    NOT NULL CHECK (url GLOB 'http://*' OR url GLOB 'https://*'),
  position   REAL    NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_home_links_user ON home_links(user_id, position);

CREATE TABLE home_reminders (
  id          TEXT    PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text        TEXT    NOT NULL CHECK (length(text) BETWEEN 1 AND 500),
  due_at      INTEGER,
  done_at     INTEGER,
  -- when its "it is time" notification went out (once)
  notified_at INTEGER,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX idx_home_reminders_user ON home_reminders(user_id, done_at, due_at);
CREATE INDEX idx_home_reminders_due  ON home_reminders(due_at) WHERE done_at IS NULL AND notified_at IS NULL AND due_at IS NOT NULL;

CREATE TABLE home_launchers (
  id          TEXT    PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name        TEXT    NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  description TEXT    NOT NULL DEFAULT '' CHECK (length(description) <= 240),
  command     TEXT    NOT NULL CHECK (length(command) BETWEEN 1 AND 1000),
  args        TEXT    NOT NULL DEFAULT '[]' CHECK (json_valid(args)),
  cwd         TEXT,
  -- what it serves, opened from Home once it runs (a local UI)
  url         TEXT    CHECK (url IS NULL OR url GLOB 'http://*' OR url GLOB 'https://*'),
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  UNIQUE (user_id, name)
);
