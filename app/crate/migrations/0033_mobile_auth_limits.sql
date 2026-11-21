-- Phase 1: bounded authentication attempt accounting. Keys are SHA-256 digests, never raw IPs or codes.
CREATE TABLE auth_attempts (
    key_hash TEXT PRIMARY KEY,
    attempts INTEGER NOT NULL CHECK (attempts >= 1),
    reset_at INTEGER NOT NULL
);
CREATE INDEX auth_attempts_expiry ON auth_attempts(reset_at);

-- The original sessions CHECK forbids mobile; keep that schema and every
-- historical FK intact. Device sessions have their own owner-scoped table.
CREATE TABLE mobile_sessions (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    label TEXT,
    token_hash TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL,
    last_used_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    revoked_at INTEGER,
    UNIQUE (id, user_id)
);
CREATE INDEX mobile_sessions_owner ON mobile_sessions(user_id, revoked_at, expires_at);

-- Pairing approvals refer to the historical sessions table. Claim a mobile
-- code atomically here instead of violating that existing FK.
CREATE TABLE mobile_pair_consumptions (
    approval_id TEXT PRIMARY KEY REFERENCES approvals(id) ON DELETE CASCADE,
    mobile_session_id TEXT NOT NULL UNIQUE REFERENCES mobile_sessions(id) ON DELETE CASCADE,
    consumed_at INTEGER NOT NULL
);

-- Grants belong to one mobile session of one PC user, never a shared account.
CREATE TABLE mobile_capabilities (
    session_id TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    capability TEXT NOT NULL,
    granted_at INTEGER NOT NULL,
    PRIMARY KEY (session_id, capability),
    FOREIGN KEY (session_id, user_id) REFERENCES mobile_sessions(id, user_id) ON DELETE CASCADE
);
CREATE INDEX mobile_capabilities_owner ON mobile_capabilities(user_id, session_id);
