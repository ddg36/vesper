-- vesper core. Conventions:
--   * English identifiers and values, snake_case
--   * timestamps are unix milliseconds (INTEGER), suffix _at
--   * JSON lives in TEXT columns validated with json_valid
--   * every user-owned row hangs from users(id) with ON DELETE CASCADE
--   * human-facing text is NOT stored translated: catalogs keep an English
--     fallback and the UI localizes by id (ui/src/locales/*.json)
-- Single source of the schema: new changes = new migration, never edit a
-- migration that has already been applied somewhere.

-- People only. The machine identity is the system token
-- (data/secrets/system.token), which is not a user and never lives here.
CREATE TABLE users (
  id             INTEGER PRIMARY KEY,
  name           TEXT    NOT NULL UNIQUE,
  password_hash  TEXT,
  workspace_root TEXT,
  locale         TEXT    NOT NULL DEFAULT 'en' CHECK (locale GLOB '[a-z][a-z]*'),
  timezone       TEXT    NOT NULL DEFAULT 'UTC',
  created_at     INTEGER NOT NULL
);

-- A client connected on behalf of a user. Each client has its own token
-- (only the hash is stored); it expires and is revoked without touching others.
--   app / sidebar           : user login
--   vscode / extension / mcp: exchange the system token for a session
--   pi                      : created by vesper when it spawns the chat's
--                             Pi process, revoked when the process dies
CREATE TABLE sessions (
  id           TEXT    PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client       TEXT    NOT NULL
               CHECK (client IN ('app', 'sidebar', 'vscode', 'extension', 'mcp', 'pi')),
  label        TEXT,
  token_hash   TEXT    NOT NULL UNIQUE,
  created_at   INTEGER NOT NULL,
  last_used_at INTEGER NOT NULL,
  expires_at   INTEGER,
  revoked_at   INTEGER
);
CREATE INDEX idx_sessions_user ON sessions(user_id, client, revoked_at);

-- Global app state (e.g. active user). Not owned by any user.
CREATE TABLE app_state (
  key        TEXT    PRIMARY KEY,
  value      TEXT    NOT NULL CHECK (json_valid(value)),
  updated_at INTEGER NOT NULL
);

CREATE TABLE user_settings (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key        TEXT    NOT NULL,
  value      TEXT    NOT NULL CHECK (json_valid(value)),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, key)
) WITHOUT ROWID;

-- ── PI ────────────────────────────────────
-- Pi owns its content (conversations, skills, config...). vesper never
-- copies it: it only knows WHAT Pi can store and WHERE each thing is.
-- Each user runs Pi with their own PI_CODING_AGENT_DIR
-- (data/pi/<user_id>/agent): auth, settings, skills and sessions isolated.

-- Fixed catalog of what Pi can store (Pi docs/configuration.md).
-- agent_path / project_path: relative to <agent-dir> or <project>/.pi;
-- NULL = the type does not exist at that scope.
CREATE TABLE pi_resource_types (
  type         TEXT    PRIMARY KEY,
  name         TEXT    NOT NULL,
  agent_path   TEXT,
  project_path TEXT,
  is_directory INTEGER NOT NULL CHECK (is_directory IN (0, 1)),
  sensitive    INTEGER NOT NULL DEFAULT 0 CHECK (sensitive IN (0, 1)),
  doc          TEXT,
  description  TEXT    NOT NULL
) WITHOUT ROWID;

INSERT INTO pi_resource_types VALUES
  ('session',       'Sessions',             'sessions/',        NULL,               1, 0, 'sessions.md',         'Conversations as .jsonl (entry tree, forks, compactions)'),
  ('settings',      'Settings',             'settings.json',    'settings.json',    0, 0, 'settings.md',         'Preferences, default model, resource paths and packages'),
  ('models',        'Models',               'models.json',      NULL,               0, 0, 'models.md',           'Compatible endpoints, models and overrides'),
  ('auth',          'Credentials',          'auth.json',        NULL,               0, 1, 'providers.md',        'API keys and OAuth. Never read or exposed by vesper'),
  ('keybindings',   'Keybindings',          'keybindings.json', NULL,               0, 0, 'keybindings.md',      'Keyboard shortcuts'),
  ('system',        'System prompt',        'SYSTEM.md',        'SYSTEM.md',        0, 0, 'configuration.md',    'Replaces the default system prompt'),
  ('append_system', 'System prompt append', 'APPEND_SYSTEM.md', 'APPEND_SYSTEM.md', 0, 0, 'configuration.md',    'Instructions appended to the system prompt'),
  ('context',       'Context',              'AGENTS.md',        NULL,               0, 0, 'configuration.md',    'AGENTS.md / CLAUDE.md: per-directory instructions'),
  ('extension',     'Extensions',           'extensions/',      'extensions/',      1, 0, 'extensions.md',       'Pi TypeScript extensions'),
  ('skill',         'Skills',               'skills/',          'skills/',          1, 0, 'skills.md',           'Skills and their support files'),
  ('prompt',        'Prompt templates',     'prompts/',         'prompts/',         1, 0, 'prompt-templates.md', 'Templates exposed as slash commands'),
  ('theme',         'Themes',               'themes/',          'themes/',          1, 0, 'themes.md',           'TUI themes'),
  ('package',       'Packages',             'settings.json',    'settings.json',    0, 0, 'packages.md',         'Pi packages declared in settings (npm/git)');

-- Index of what exists. Pointers and metadata only, never content.
-- project_path = '' for agent scope (UNIQUE does not compare NULLs).
CREATE TABLE pi_resources (
  id           TEXT    PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type         TEXT    NOT NULL REFERENCES pi_resource_types(type),
  scope        TEXT    NOT NULL CHECK (scope IN ('agent', 'project')),
  project_path TEXT    NOT NULL DEFAULT '',
  name         TEXT    NOT NULL,
  path         TEXT    NOT NULL,
  data         TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(data)),
  mtime_ms     INTEGER,
  seen_at      INTEGER NOT NULL,
  CHECK ((scope = 'agent') = (project_path = '')),
  UNIQUE (user_id, scope, project_path, path)
);
CREATE INDEX idx_pi_resources_type ON pi_resources(user_id, type, name);

-- ── CHATS ─────────────────────────────────
-- Content lives in the Pi session (pi_resources type 'session').
-- This table is what vesper adds: title, lineage, pinned, archived, draft.
CREATE TABLE chats (
  id             TEXT    PRIMARY KEY,
  user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title          TEXT    NOT NULL DEFAULT '',
  pi_session_id  TEXT    UNIQUE REFERENCES pi_resources(id) ON DELETE SET NULL,
  model          TEXT,
  parent_chat_id TEXT    REFERENCES chats(id) ON DELETE SET NULL,
  pinned         INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),
  -- Unsent composer text: resumes on any device.
  draft          TEXT    NOT NULL DEFAULT '',
  archived_at    INTEGER,
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL
);
CREATE INDEX idx_chats_user_recent ON chats(user_id, archived_at, updated_at DESC);

-- Audit and diagnostics log (core/audit.rs). Append-only.
-- What the user must see goes to notifications (0007), not here.
CREATE TABLE events (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER REFERENCES users(id) ON DELETE CASCADE,
  session_id TEXT    REFERENCES sessions(id) ON DELETE SET NULL,
  kind       TEXT    NOT NULL CHECK (kind IN ('audit', 'info', 'warn', 'error')),
  action     TEXT    NOT NULL,
  source     TEXT    NOT NULL,
  message    TEXT,
  meta       TEXT    CHECK (meta IS NULL OR json_valid(meta)),
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_events_user ON events(user_id, created_at DESC);
CREATE INDEX idx_events_kind ON events(user_id, kind, created_at DESC);

-- core/approvals.rs.
CREATE TABLE approvals (
  id          TEXT    PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  chat_id     TEXT    REFERENCES chats(id) ON DELETE SET NULL,
  session_id  TEXT    REFERENCES sessions(id) ON DELETE SET NULL,
  action      TEXT    NOT NULL,
  command     TEXT    NOT NULL CHECK (json_valid(command)),
  reason      TEXT,
  status      TEXT    NOT NULL DEFAULT 'pending'
              CHECK (status IN ('pending', 'approved', 'denied', 'expired')),
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,
  resolved_at INTEGER
);
CREATE INDEX idx_approvals_pending ON approvals(user_id, status, expires_at);

-- core/tasks.rs. output keeps only the tail, not the whole stream.
-- On restart, rows still 'running' become 'interrupted'.
CREATE TABLE tasks (
  id          TEXT    PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id  TEXT    REFERENCES sessions(id) ON DELETE SET NULL,
  command     TEXT    NOT NULL,
  origin      TEXT    NOT NULL CHECK (json_valid(origin)),
  timeout_ms  INTEGER NOT NULL,
  status      TEXT    NOT NULL DEFAULT 'pending'
              CHECK (status IN ('pending', 'running', 'done', 'failed', 'timeout', 'killed', 'interrupted')),
  exit_code   INTEGER,
  output      TEXT    NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL,
  finished_at INTEGER
);
CREATE INDEX idx_tasks_user ON tasks(user_id, status, created_at DESC);
