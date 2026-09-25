-- Notification center: what the user must see or decide.
-- events is the log (thousands, immutable); this is few rows, with state and actions.
-- level : action  = needs you to do something (permission, device, forge)
--         problem = something failed (MCP down, task failed, rate limit)
--         info    = heads-up (Pi finished, task done, update available)
-- kind  : origin, to filter/mute in Settings ('approval', 'mcp'...)
-- i18n  : stored as message_key + params, never as rendered text, so each
--         device shows it in its own language and switching language also
--         translates old notifications. fallback_text (English) is for logs
--         and clients without locale files.
-- link  : where a click leads ({"view":"chat","id":"..."})
-- actions: buttons ([{"id":"approve","label_key":"actions.allow"}, ...])
-- dedup_key + occurrences: the same open alert is grouped ("x50"), not repeated.
CREATE TABLE notifications (
  id            TEXT    PRIMARY KEY,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  level         TEXT    NOT NULL CHECK (level IN ('action', 'problem', 'info')),
  kind          TEXT    NOT NULL,
  message_key   TEXT    NOT NULL,
  params        TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(params)),
  fallback_text TEXT    NOT NULL,
  link          TEXT    CHECK (link IS NULL OR json_valid(link)),
  actions       TEXT    NOT NULL DEFAULT '[]' CHECK (json_valid(actions)),
  approval_id   TEXT    REFERENCES approvals(id) ON DELETE CASCADE,
  dedup_key     TEXT,
  occurrences   INTEGER NOT NULL DEFAULT 1 CHECK (occurrences >= 1),
  read_at       INTEGER,
  resolved_at   INTEGER,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);
CREATE INDEX idx_notifications_open ON notifications(user_id, resolved_at, level, updated_at DESC);
CREATE UNIQUE INDEX idx_notifications_dedup
  ON notifications(user_id, dedup_key)
  WHERE resolved_at IS NULL AND dedup_key IS NOT NULL;

-- Approving/denying from any device closes the notification everywhere.
CREATE TRIGGER notifications_resolve_approval
AFTER UPDATE OF status ON approvals WHEN NEW.status != 'pending'
BEGIN
  UPDATE notifications
     SET resolved_at = coalesce(NEW.resolved_at, CAST(strftime('%s', 'now') AS INTEGER) * 1000),
         updated_at  = coalesce(NEW.resolved_at, CAST(strftime('%s', 'now') AS INTEGER) * 1000)
   WHERE approval_id = NEW.id AND resolved_at IS NULL;
END;
