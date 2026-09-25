-- UI Studio: components, pages and whiteboards.
-- Aurora stored them as global files (no owner), without revisions and with
-- 1s polling: if the AI or VS Code saved while you were editing, the change
-- was silently lost. Here they are personal and every save is a new
-- revision that declares its base: if someone saved first, the DB rejects
-- it with a visible conflict instead of overwriting.
-- Exporting to files (the old "promote") is an explicit action, never a
-- direct write into the app's source code.

CREATE TABLE studio_artifacts (
  id               TEXT    PRIMARY KEY,
  user_id          INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind             TEXT    NOT NULL CHECK (kind IN ('component', 'page', 'whiteboard')),
  slug             TEXT    NOT NULL CHECK (slug GLOB '[a-z0-9]*' AND slug NOT GLOB '*[^a-z0-9-]*'),
  title            TEXT    NOT NULL DEFAULT '',
  current_revision INTEGER NOT NULL DEFAULT 0,
  archived_at      INTEGER,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL,
  UNIQUE (user_id, kind, slug)
);
CREATE INDEX idx_studio_artifacts_user ON studio_artifacts(user_id, archived_at, updated_at DESC);

-- Immutable. component: js + css | page: html | whiteboard: data (JSON).
-- session_id tells who saved it: app, pi (the AI) or vscode.
CREATE TABLE studio_revisions (
  artifact_id TEXT    NOT NULL REFERENCES studio_artifacts(id) ON DELETE CASCADE,
  revision    INTEGER NOT NULL CHECK (revision >= 1),
  js          TEXT,
  css         TEXT,
  html        TEXT,
  data        TEXT    CHECK (data IS NULL OR json_valid(data)),
  message     TEXT    NOT NULL DEFAULT '',
  session_id  TEXT    REFERENCES sessions(id) ON DELETE SET NULL,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (artifact_id, revision),
  CHECK (js IS NOT NULL OR css IS NOT NULL OR html IS NOT NULL OR data IS NOT NULL)
);

-- Optimistic concurrency: only current revision + 1 gets in.
CREATE TRIGGER studio_next_revision BEFORE INSERT ON studio_revisions
BEGIN
  SELECT RAISE(ABORT, 'studio.revision_conflict')
  WHERE NEW.revision != (SELECT current_revision + 1 FROM studio_artifacts WHERE id = NEW.artifact_id);
END;

CREATE TRIGGER studio_advance_revision AFTER INSERT ON studio_revisions
BEGIN
  UPDATE studio_artifacts
     SET current_revision = NEW.revision, updated_at = NEW.created_at
   WHERE id = NEW.artifact_id;
END;

CREATE TRIGGER studio_revisions_immutable BEFORE UPDATE ON studio_revisions
BEGIN
  SELECT RAISE(ABORT, 'studio.revision_immutable');
END;
