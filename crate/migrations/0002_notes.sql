-- Scratchpad (notes) + ai-chat integration.
-- Aurora stored each page as one JSON blob of blocks with a single
-- per-user revision: the AI editing one block collided with the user typing
-- in another ("Scratchpad changed in another session"). Here every block is
-- a row and the revision is per note. Notes are personal to each user.
-- Export to user/<user>/scratchpad/*.md is a one-way copy; the DB stays the truth.

CREATE TABLE notes (
  id          TEXT    PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title       TEXT    NOT NULL DEFAULT '',
  icon        TEXT,
  description TEXT,
  cover       TEXT,
  -- The note's own thread (chat dock). UNIQUE: two notes can never share a
  -- conversation (Aurora bug with the inherited chatId).
  chat_id     TEXT    UNIQUE REFERENCES chats(id) ON DELETE SET NULL,
  position    REAL    NOT NULL,
  revision    INTEGER NOT NULL DEFAULT 0,
  archived_at INTEGER,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX idx_notes_user ON notes(user_id, archived_at, position);

-- position REAL: inserting between two blocks = average, no renumbering.
-- text: plain content (indexed); data: type-specific fields
-- (checked, lang, rows, columns, url, tone, fieldType...).
CREATE TABLE note_blocks (
  id                   TEXT    PRIMARY KEY,
  note_id              TEXT    NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  position             REAL    NOT NULL,
  type                 TEXT    NOT NULL CHECK (type IN (
                         'paragraph', 'heading_1', 'heading_2', 'heading_3',
                         'bullet', 'todo', 'quote', 'code', 'image', 'bookmark',
                         'divider', 'callout', 'toggle', 'mini_table',
                         'mini_kanban', 'form_field', 'drawing')),
  label                TEXT    NOT NULL DEFAULT '',
  text                 TEXT    NOT NULL DEFAULT '',
  data                 TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(data)),
  -- Provenance: the chat message it came from ("Send to Scratchpad").
  source_chat_id       TEXT    REFERENCES chats(id) ON DELETE SET NULL,
  source_entry_id      TEXT,
  -- Who touched it last (a 'pi' session = edited by the AI).
  edited_by_session_id TEXT    REFERENCES sessions(id) ON DELETE SET NULL,
  created_at           INTEGER NOT NULL,
  updated_at           INTEGER NOT NULL
);
CREATE INDEX idx_note_blocks_order  ON note_blocks(note_id, position);
CREATE INDEX idx_note_blocks_source ON note_blocks(source_chat_id) WHERE source_chat_id IS NOT NULL;

-- Runs of code blocks (notebook). Append-only; the app prunes old ones.
CREATE TABLE note_runs (
  id            INTEGER PRIMARY KEY,
  block_id      TEXT    NOT NULL REFERENCES note_blocks(id) ON DELETE CASCADE,
  session_id    TEXT    REFERENCES sessions(id) ON DELETE SET NULL,
  code_revision INTEGER NOT NULL,
  ok            INTEGER NOT NULL CHECK (ok IN (0, 1)),
  stdout        TEXT    NOT NULL DEFAULT '',
  stderr        TEXT    NOT NULL DEFAULT '',
  error         TEXT,
  duration_ms   INTEGER,
  created_at    INTEGER NOT NULL
);
CREATE INDEX idx_note_runs_block ON note_runs(block_id, created_at DESC);

-- Server-side undo/redo: undo from any device, even what the AI edited
-- (session_id of client 'pi').
-- group_id: one user or AI action (pasting 10 blocks = 1 undo).
-- block_id has no FK: undoing a delete needs the id of a block that is gone.
-- undone_at != NULL = available for redo; a new edit discards those rows.
CREATE TABLE note_history (
  id           INTEGER PRIMARY KEY,
  note_id      TEXT    NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  group_id     TEXT    NOT NULL,
  block_id     TEXT,
  action       TEXT    NOT NULL CHECK (action IN ('create', 'update', 'move', 'delete', 'note')),
  before_state TEXT    CHECK (before_state IS NULL OR json_valid(before_state)),
  after_state  TEXT    CHECK (after_state IS NULL OR json_valid(after_state)),
  session_id   TEXT    REFERENCES sessions(id) ON DELETE SET NULL,
  undone_at    INTEGER,
  created_at   INTEGER NOT NULL,
  CHECK (before_state IS NOT NULL OR after_state IS NOT NULL)
);
CREATE INDEX idx_note_history ON note_history(note_id, id DESC);

-- Uploaded files (images). The binary lives in data/files/, this is the index.
CREATE TABLE note_files (
  id         TEXT    PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  note_id    TEXT    REFERENCES notes(id) ON DELETE SET NULL,
  path       TEXT    NOT NULL UNIQUE,
  mime       TEXT    NOT NULL,
  bytes      INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_note_files_user ON note_files(user_id, created_at DESC);

-- Search over block text, kept in sync by triggers.
CREATE VIRTUAL TABLE note_search USING fts5(
  text,
  content = 'note_blocks',
  content_rowid = 'rowid',
  tokenize = 'unicode61 remove_diacritics 2'
);

CREATE TRIGGER note_blocks_ai AFTER INSERT ON note_blocks BEGIN
  INSERT INTO note_search(rowid, text) VALUES (new.rowid, new.text);
END;
CREATE TRIGGER note_blocks_ad AFTER DELETE ON note_blocks BEGIN
  INSERT INTO note_search(note_search, rowid, text) VALUES ('delete', old.rowid, old.text);
END;
CREATE TRIGGER note_blocks_au AFTER UPDATE OF text ON note_blocks BEGIN
  INSERT INTO note_search(note_search, rowid, text) VALUES ('delete', old.rowid, old.text);
  INSERT INTO note_search(rowid, text) VALUES (new.rowid, new.text);
END;
