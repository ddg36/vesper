-- Terminal tab (crate/src/features/terminal). The live PTY lives in memory;
-- this is its record: what it was for, where it ran and how it ended, so a
-- user can find it again and reopen it (Aurora's "session fabric", which
-- lived in ~/.aurora/terminal/session-fabric.json with no owner).
--   running     : the shell is alive in this vesper process
--   exited      : the shell ended by itself (exit_code set)
--   closed      : the user closed it while it was running
--   interrupted : vesper stopped while it was running (set on startup)
-- A restored session is a NEW row whose parent_id is the one it came from.
CREATE TABLE terminal_sessions (
  id          TEXT    PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  parent_id   TEXT    REFERENCES terminal_sessions(id) ON DELETE SET NULL,
  title       TEXT    NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  shell       TEXT    NOT NULL,
  cwd         TEXT    NOT NULL,
  mission     TEXT    NOT NULL DEFAULT '' CHECK (length(mission) <= 1000),
  next_action TEXT    NOT NULL DEFAULT '' CHECK (length(next_action) <= 1000),
  status      TEXT    NOT NULL DEFAULT 'running'
              CHECK (status IN ('running', 'exited', 'closed', 'interrupted')),
  exit_code   INTEGER,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  ended_at    INTEGER,
  CHECK ((status = 'running') = (ended_at IS NULL))
);
CREATE INDEX idx_terminal_sessions_user ON terminal_sessions(user_id, created_at DESC);
