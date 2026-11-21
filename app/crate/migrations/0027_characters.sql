-- Characters: AI identities the person writes or imports (SillyTavern's
-- character cards, V1/V2/V3 specs), group chats of several of them, the
-- person's own personas ({{user}}), lorebooks (World Info) and a data bank
-- for retrieval. The chat with Pi stays Pi's: a chat is bound to a character
-- or a group (chat_characters) and vesper's Pi extension writes the card into
-- the prompt (crate …/characters/prompt.rs, pi-extension/characters.ts).
--
-- characters, character_groups, personas and worlds share one shape: a name,
-- `favorite` (a favorite character or group, the default persona, a world
-- active in every chat), an avatar from the person's file store and `data`,
-- the kind's own fields as JSON (cleaned by the app; unknown card fields kept
-- in data.extensions so an export gives back what was imported).
CREATE TABLE characters (
  id           TEXT    PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name         TEXT    NOT NULL CHECK (length(trim(name)) > 0),
  favorite     INTEGER NOT NULL DEFAULT 0 CHECK (favorite IN (0, 1)),
  avatar       TEXT    REFERENCES note_files(id) ON DELETE SET NULL,
  data         TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(data) AND json_type(data) = 'object'),
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL,
  last_used_at INTEGER
);
CREATE INDEX idx_characters_user ON characters(user_id, name);

CREATE TABLE character_groups (
  id           TEXT    PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name         TEXT    NOT NULL CHECK (length(trim(name)) > 0),
  favorite     INTEGER NOT NULL DEFAULT 0 CHECK (favorite IN (0, 1)),
  avatar       TEXT    REFERENCES note_files(id) ON DELETE SET NULL,
  data         TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(data) AND json_type(data) = 'object'),
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL,
  last_used_at INTEGER
);
CREATE INDEX idx_character_groups_user ON character_groups(user_id, name);

CREATE TABLE personas (
  id           TEXT    PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name         TEXT    NOT NULL CHECK (length(trim(name)) > 0),
  favorite     INTEGER NOT NULL DEFAULT 0 CHECK (favorite IN (0, 1)),
  avatar       TEXT    REFERENCES note_files(id) ON DELETE SET NULL,
  data         TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(data) AND json_type(data) = 'object'),
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL,
  last_used_at INTEGER
);
CREATE INDEX idx_personas_user ON personas(user_id, name);

CREATE TABLE worlds (
  id           TEXT    PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name         TEXT    NOT NULL CHECK (length(trim(name)) > 0),
  favorite     INTEGER NOT NULL DEFAULT 0 CHECK (favorite IN (0, 1)),
  avatar       TEXT    REFERENCES note_files(id) ON DELETE SET NULL,
  data         TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(data) AND json_type(data) = 'object'),
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL,
  last_used_at INTEGER
);
CREATE INDEX idx_worlds_user ON worlds(user_id, name);

-- A lorebook's entries, one row each: editing one never rewrites the others.
CREATE TABLE world_entries (
  id         TEXT    PRIMARY KEY,
  world_id   TEXT    NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  position   INTEGER NOT NULL DEFAULT 0,
  data       TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(data) AND json_type(data) = 'object'),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_world_entries_world ON world_entries(world_id, position);

-- Tags organize characters and groups; a tag can act as a folder in the list.
CREATE TABLE tags (
  id         TEXT    PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       TEXT    NOT NULL CHECK (length(trim(name)) > 0),
  color      TEXT    NOT NULL DEFAULT '' CHECK (color = '' OR (length(color) = 7 AND color GLOB '#[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]')),
  folder     TEXT    NOT NULL DEFAULT 'none' CHECK (folder IN ('none', 'open', 'closed')),
  position   INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  UNIQUE (user_id, name)
);

CREATE TABLE tag_links (
  tag_id       TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  character_id TEXT REFERENCES characters(id) ON DELETE CASCADE,
  group_id     TEXT REFERENCES character_groups(id) ON DELETE CASCADE,
  CHECK ((character_id IS NULL) <> (group_id IS NULL)),
  UNIQUE (tag_id, character_id),
  UNIQUE (tag_id, group_id)
);
CREATE INDEX idx_tag_links_character ON tag_links(character_id);
CREATE INDEX idx_tag_links_group ON tag_links(group_id);

-- A chat played with a character or a group: who speaks, as which persona,
-- the chat's own lorebook and its data (scenario override, the greeting
-- chosen, the Author's Note).
CREATE TABLE chat_characters (
  chat_id      TEXT    PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  character_id TEXT    REFERENCES characters(id) ON DELETE SET NULL,
  group_id     TEXT    REFERENCES character_groups(id) ON DELETE SET NULL,
  persona_id   TEXT    REFERENCES personas(id) ON DELETE SET NULL,
  world_id     TEXT    REFERENCES worlds(id) ON DELETE SET NULL,
  data         TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(data) AND json_type(data) = 'object'),
  updated_at   INTEGER NOT NULL
);
CREATE INDEX idx_chat_characters_character ON chat_characters(character_id);
CREATE INDEX idx_chat_characters_group ON chat_characters(group_id);

-- Data Bank: documents the model may draw on, for every chat (global), for
-- one character, or for one chat. Their text is split into chunks searched
-- with FTS5 (BM25) for the pieces that match the conversation.
CREATE TABLE bank_documents (
  id           TEXT    PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope        TEXT    NOT NULL CHECK (scope IN ('global', 'character', 'chat')),
  character_id TEXT    REFERENCES characters(id) ON DELETE CASCADE,
  chat_id      TEXT    REFERENCES chats(id) ON DELETE CASCADE,
  name         TEXT    NOT NULL CHECK (length(trim(name)) > 0),
  source       TEXT    NOT NULL CHECK (source IN ('notepad', 'file', 'web', 'youtube', 'search')),
  source_url   TEXT    NOT NULL DEFAULT '',
  text         TEXT    NOT NULL,
  enabled      INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL,
  CHECK ((scope = 'global' AND character_id IS NULL AND chat_id IS NULL)
      OR (scope = 'character' AND character_id IS NOT NULL AND chat_id IS NULL)
      OR (scope = 'chat' AND chat_id IS NOT NULL AND character_id IS NULL))
);
CREATE INDEX idx_bank_documents_user ON bank_documents(user_id, scope);

CREATE TABLE bank_chunks (
  id          INTEGER PRIMARY KEY,
  document_id TEXT    NOT NULL REFERENCES bank_documents(id) ON DELETE CASCADE,
  seq         INTEGER NOT NULL,
  text        TEXT    NOT NULL
);
CREATE INDEX idx_bank_chunks_document ON bank_chunks(document_id, seq);

CREATE VIRTUAL TABLE bank_search USING fts5(text, content = 'bank_chunks', content_rowid = 'id', tokenize = 'unicode61 remove_diacritics 2');
CREATE TRIGGER bank_chunks_ai AFTER INSERT ON bank_chunks BEGIN
  INSERT INTO bank_search (rowid, text) VALUES (new.id, new.text);
END;
CREATE TRIGGER bank_chunks_ad AFTER DELETE ON bank_chunks BEGIN
  INSERT INTO bank_search (bank_search, rowid, text) VALUES ('delete', old.id, old.text);
END;

-- The extension's control actions: who speaks next (a group's turn, or a
-- reply without a message of the person) and the greeting a chat opens with.
INSERT INTO pi_operations (id, channel, method, command, usage, requires_session, description) VALUES
  ('character.turn', 'extension', 'character-turn', NULL, NULL, 1, 'Who speaks next in a character or group chat; may start the turn'),
  ('character.greet', 'extension', 'character-greet', NULL, NULL, 1, 'The character''s greeting, the first message of the chat');
