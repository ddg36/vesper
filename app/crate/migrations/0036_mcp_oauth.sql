CREATE TABLE mcp_oauth_links (
  user_id    INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  issuer     TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE mcp_oauth_codes (
  code_hash  TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  issuer     TEXT NOT NULL,
  challenge  TEXT NOT NULL,
  scope      TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE mcp_oauth_refresh (
  token_hash TEXT PRIMARY KEY,
  session_id TEXT NOT NULL UNIQUE REFERENCES sessions(id) ON DELETE CASCADE,
  issuer     TEXT NOT NULL,
  scope      TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
