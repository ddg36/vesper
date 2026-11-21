CREATE TABLE mcp_agents (
  user_id          INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  agent_id         TEXT NOT NULL,
  owner_session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
  conversation_url TEXT NOT NULL,
  token_hash       TEXT NOT NULL,
  created_at       INTEGER NOT NULL,
  PRIMARY KEY (user_id, agent_id)
);

CREATE TABLE mcp_delegations (
  id           TEXT PRIMARY KEY,
  user_id      INTEGER NOT NULL,
  agent_id     TEXT NOT NULL,
  token_hash   TEXT NOT NULL,
  parent_id    TEXT NOT NULL,
  instruction  TEXT NOT NULL,
  allowed_json TEXT NOT NULL CHECK (json_valid(allowed_json)),
  status       TEXT NOT NULL CHECK (status IN ('pending', 'dispatched', 'completed', 'failed')),
  result       TEXT NOT NULL DEFAULT '',
  created_at   INTEGER NOT NULL,
  finished_at  INTEGER,
  delivered_at INTEGER,
  acknowledged_at INTEGER,
  FOREIGN KEY (user_id, agent_id) REFERENCES mcp_agents(user_id, agent_id) ON DELETE CASCADE
);

CREATE INDEX mcp_agent_tasks ON mcp_delegations(user_id, agent_id, created_at DESC);
