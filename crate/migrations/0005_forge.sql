-- Tool Forge: tools created by the user or the AI. It is code that runs on
-- the machine, so tools are PERSONAL: a tool only runs for its owner.
-- Code lives in data/forge/<user_id>/<name>/<version>/ (the runtime needs
-- files); the DB is the index and the lifecycle.
-- Future sharing = publish a version and install a copy pinned by hash
-- (new columns published_at / origin_version_id), without redoing this.

CREATE TABLE forge_packages (
  id                TEXT    PRIMARY KEY,
  user_id           INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name              TEXT    NOT NULL CHECK (name GLOB 'forge.[a-z]*'),
  active_version_id TEXT    REFERENCES forge_versions(id) ON DELETE SET NULL,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL,
  UNIQUE (user_id, name)
);

-- A version is immutable: same hash = same code = same approval.
-- Status: draft -> tested | failed -> approved -> retired.
-- risk is never lower than what the permissions require (computed by the app).
CREATE TABLE forge_versions (
  id                     TEXT    PRIMARY KEY,
  package_id             TEXT    NOT NULL REFERENCES forge_packages(id) ON DELETE CASCADE,
  version                TEXT    NOT NULL,
  hash                   TEXT    NOT NULL,
  path                   TEXT    NOT NULL UNIQUE,
  description            TEXT    NOT NULL DEFAULT '',
  permissions            TEXT    NOT NULL DEFAULT '[]' CHECK (json_valid(permissions)),
  risk                   TEXT    NOT NULL CHECK (risk IN ('low', 'medium', 'high')),
  requires_approval      INTEGER NOT NULL CHECK (requires_approval IN (0, 1)),
  timeout_s              INTEGER NOT NULL DEFAULT 15 CHECK (timeout_s BETWEEN 1 AND 120),
  status                 TEXT    NOT NULL DEFAULT 'draft'
                         CHECK (status IN ('draft', 'tested', 'failed', 'approved', 'retired')),
  test_report            TEXT    CHECK (test_report IS NULL OR json_valid(test_report)),
  created_by_session_id  TEXT    REFERENCES sessions(id) ON DELETE SET NULL,
  approved_by_session_id TEXT    REFERENCES sessions(id) ON DELETE SET NULL,
  approved_at            INTEGER,
  created_at             INTEGER NOT NULL,
  UNIQUE (package_id, version),
  UNIQUE (package_id, hash),
  CHECK (risk != 'high' OR requires_approval = 1),
  CHECK ((status = 'approved') <= (approved_at IS NOT NULL))
);
CREATE INDEX idx_forge_versions_package ON forge_versions(package_id, created_at DESC);

-- Error messages are stable codes; the UI translates them.
CREATE TRIGGER forge_versions_immutable
BEFORE UPDATE OF package_id, version, hash, path, permissions, risk, requires_approval, timeout_s ON forge_versions
BEGIN
  SELECT RAISE(ABORT, 'forge.version_immutable');
END;

CREATE TRIGGER forge_active_must_be_approved_insert
BEFORE INSERT ON forge_packages WHEN NEW.active_version_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'forge.active_not_approved')
  WHERE NOT EXISTS (SELECT 1 FROM forge_versions v
                    WHERE v.id = NEW.active_version_id AND v.package_id = NEW.id AND v.status = 'approved');
END;

CREATE TRIGGER forge_active_must_be_approved_update
BEFORE UPDATE OF active_version_id ON forge_packages WHEN NEW.active_version_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'forge.active_not_approved')
  WHERE NOT EXISTS (SELECT 1 FROM forge_versions v
                    WHERE v.id = NEW.active_version_id AND v.package_id = NEW.id AND v.status = 'approved');
END;

-- Retiring the active version deactivates it.
CREATE TRIGGER forge_retire_active
AFTER UPDATE OF status ON forge_versions WHEN NEW.status != 'approved'
BEGIN
  UPDATE forge_packages SET active_version_id = NULL WHERE active_version_id = NEW.id;
END;
