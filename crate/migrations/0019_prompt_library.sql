-- The person's prompt library (Aurora's prompts): prompts kept to reuse, for
-- images (ComfyUI), video (WAN) or text, with tags, a favorite mark and how
-- often each was used. Pi's own prompt templates stay Pi's (its prompts/ folder).
CREATE TABLE prompt_library (
  id         TEXT    PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title      TEXT    NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  text       TEXT    NOT NULL CHECK (length(text) BETWEEN 1 AND 20000),
  kind       TEXT    NOT NULL DEFAULT 'image' CHECK (kind IN ('image', 'video', 'text')),
  tags       TEXT    NOT NULL DEFAULT '[]' CHECK (json_valid(tags)),
  favorite   INTEGER NOT NULL DEFAULT 0 CHECK (favorite IN (0, 1)),
  uses       INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_prompt_library_user ON prompt_library(user_id, favorite DESC, updated_at DESC);
