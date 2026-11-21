-- Phase 2: phone-local, explicitly approved note transfers only.
-- No remote credentials or executable commands belong in this table.
CREATE TABLE mobile_outbox (
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  operation_id    TEXT NOT NULL,
  link_id         TEXT NOT NULL,
  kind            TEXT NOT NULL CHECK (kind = 'note.transfer'),
  source_id       TEXT NOT NULL,
  source_revision INTEGER NOT NULL CHECK (source_revision >= 0),
  input_hash      TEXT NOT NULL,
  payload         TEXT NOT NULL CHECK (json_valid(payload)),
  payload_bytes   INTEGER NOT NULL CHECK (payload_bytes BETWEEN 1 AND 65536),
  state           TEXT NOT NULL DEFAULT 'pending'
                  CHECK (state IN ('pending', 'in_flight', 'retry_wait', 'acked', 'conflict', 'auth_blocked', 'paused')),
  attempts        INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  next_attempt_at INTEGER NOT NULL,
  lease_until     INTEGER,
  remote_id       TEXT,
  remote_revision INTEGER,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  PRIMARY KEY (user_id, operation_id)
);
CREATE INDEX idx_mobile_outbox_due ON mobile_outbox(user_id, link_id, state, next_attempt_at);
