-- ── PERMISSIONS ───────────────────────────
-- One permission system for everything the AI or a client can do. Replaces
-- Aurora's four (global toolApprovalMode, debugCdpMode, per-domain
-- debug_permisos and Pi's loose confirms), which asked all the time because
-- everything was all-or-nothing and nothing was remembered.
--
-- scope    : kind of capability
--   tool      built-in vesper tool      target 'web_search', 'browser_task'
--   mcp       tool from an MCP server   target 'github/create_issue', 'github/*'
--   browser   capability over tabs      target 'debug.console', 'capture', 'cdp'
--   pi        confirm/bash asked by Pi  target 'bash', 'edit', 'write'
--   forge     forged tool               target 'forge.weather'
--   *         any scope (default rules)
-- target   : name or glob ('*' = the whole scope)
-- resource : extra condition, glob. '' = any
--            domain 'github.com', path 'workspace/**', command 'git *'
-- client   : only for that client type ('pi', 'vscode', 'mcp'...). '' = all
-- chat_id  : only in that chat. NULL = everywhere
-- risk     : only for capabilities of that risk. '' = any
-- Resolution (app): the most specific rule wins; on a tie, deny wins.
-- Every user is born with 3 per-risk rules (trigger below), editable in
-- Settings like any other.
-- origin: 'config' = set in Settings | 'remembered' = "always" on a prompt.
CREATE TABLE permissions (
  id         TEXT    PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope      TEXT    NOT NULL CHECK (scope IN ('*', 'tool', 'mcp', 'browser', 'pi', 'forge')),
  target     TEXT    NOT NULL,
  resource   TEXT    NOT NULL DEFAULT '',
  client     TEXT    NOT NULL DEFAULT ''
             CHECK (client IN ('', 'app', 'sidebar', 'vscode', 'extension', 'mcp', 'pi')),
  chat_id    TEXT    REFERENCES chats(id) ON DELETE CASCADE,
  risk       TEXT    NOT NULL DEFAULT '' CHECK (risk IN ('', 'low', 'medium', 'high')),
  decision   TEXT    NOT NULL CHECK (decision IN ('allow', 'ask', 'deny')),
  origin     TEXT    NOT NULL DEFAULT 'config' CHECK (origin IN ('config', 'remembered')),
  expires_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX idx_permissions_rule
  ON permissions(user_id, scope, target, resource, client, risk, coalesce(chat_id, ''));
CREATE INDEX idx_permissions_scope ON permissions(user_id, scope);

-- Defaults for every new user: low passes, medium and high ask.
CREATE TRIGGER permissions_defaults AFTER INSERT ON users BEGIN
  INSERT INTO permissions (id, user_id, scope, target, risk, decision, created_at) VALUES
    ('default-' || NEW.id || '-low',    NEW.id, '*', '*', 'low',    'allow', NEW.created_at),
    ('default-' || NEW.id || '-medium', NEW.id, '*', '*', 'medium', 'ask',   NEW.created_at),
    ('default-' || NEW.id || '-high',   NEW.id, '*', '*', 'high',   'ask',   NEW.created_at);
END;

-- An answered prompt may leave a rule behind ("always on this domain").
ALTER TABLE approvals ADD COLUMN permission_id TEXT REFERENCES permissions(id) ON DELETE SET NULL;

-- ── MCP CLIENT ────────────────────────────
-- Each user's external MCP servers. vesper is the bridge: their tools reach
-- Pi through the vesper extension (Pi ships no MCP of its own).
-- Secrets (env, headers with tokens) NEVER here: they live in
-- data/secrets/<user_id>/mcp/<id>.env (0600). The DB keeps only the variable
-- NAMES so the UI can show which ones are set.
CREATE TABLE mcp_servers (
  id           TEXT    PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name         TEXT    NOT NULL CHECK (name GLOB '[a-z0-9]*' AND name NOT GLOB '*[^a-z0-9_-]*'),
  transport    TEXT    NOT NULL CHECK (transport IN ('stdio', 'http')),
  command      TEXT,
  args         TEXT    NOT NULL DEFAULT '[]' CHECK (json_valid(args)),
  cwd          TEXT,
  url          TEXT,
  env_keys     TEXT    NOT NULL DEFAULT '[]' CHECK (json_valid(env_keys)),
  enabled      INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  last_error   TEXT,
  connected_at INTEGER,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL,
  UNIQUE (user_id, name),
  CHECK ((transport = 'stdio') = (command IS NOT NULL)),
  CHECK ((transport = 'http') = (url IS NOT NULL))
);

-- Tools announced by each server (tools/list cache). Lets the user configure
-- permissions and see them without connecting. Replaced on reconnect.
-- risk: assigned by vesper (from MCP annotations or the user), default medium.
CREATE TABLE mcp_tools (
  server_id    TEXT    NOT NULL REFERENCES mcp_servers(id) ON DELETE CASCADE,
  name         TEXT    NOT NULL,
  description  TEXT    NOT NULL DEFAULT '',
  input_schema TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(input_schema)),
  annotations  TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(annotations)),
  risk         TEXT    NOT NULL DEFAULT 'medium' CHECK (risk IN ('low', 'medium', 'high')),
  enabled      INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  seen_at      INTEGER NOT NULL,
  PRIMARY KEY (server_id, name)
) WITHOUT ROWID;
