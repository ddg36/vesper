-- Sliding sessions: a session with `ttl_ms` (a login) lives that long past
-- its last use (sessions::resolve moves `expires_at`); NULL keeps a fixed
-- expiry (Pi lanes, pairings, and logins from before this migration).
ALTER TABLE sessions ADD COLUMN ttl_ms INTEGER;
