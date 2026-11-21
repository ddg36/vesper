-- Keep the user's saved prompts while introducing first-class workspace, workflow
-- and category metadata. Immutable built-in templates are a UI asset, not rows
-- belonging to a person.
CREATE TABLE prompt_library_v2 (
  id         TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title      TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  text       TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 20000),
  kind       TEXT NOT NULL DEFAULT 'image' CHECK (kind IN ('image', 'video', 'audio', 'text')),
  domain     TEXT NOT NULL DEFAULT 'atelier' CHECK (domain IN ('atelier', 'cinema', 'music', 'general')),
  workflow   TEXT NOT NULL DEFAULT 't2i' CHECK (workflow IN ('t2i', 'i2i', 'inpaint', 'outpaint', 't2v', 'i2v', 'v2v', 'video-inpaint', 't2a', 'a2a', 'lyrics', 'text')),
  category   TEXT NOT NULL DEFAULT 'general' CHECK (length(category) BETWEEN 1 AND 60),
  negative_text TEXT NOT NULL DEFAULT '' CHECK (length(negative_text) <= 20000),
  trigger TEXT NOT NULL DEFAULT '' CHECK (length(trigger) <= 80),
  parameters TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(parameters)),
  tags       TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tags)),
  favorite   INTEGER NOT NULL DEFAULT 0 CHECK (favorite IN (0, 1)),
  uses       INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
INSERT INTO prompt_library_v2
  (id, user_id, title, text, kind, domain, workflow, category, negative_text, trigger, parameters, tags, favorite, uses, created_at, updated_at)
SELECT id, user_id, title, text, kind,
  CASE kind WHEN 'video' THEN 'cinema' WHEN 'text' THEN 'general' ELSE 'atelier' END,
  CASE kind WHEN 'video' THEN 't2v' WHEN 'text' THEN 'text' ELSE 't2i' END,
  'general', '', '', '{}', tags, favorite, uses, created_at, updated_at
FROM prompt_library;
DROP TABLE prompt_library;
ALTER TABLE prompt_library_v2 RENAME TO prompt_library;
CREATE INDEX idx_prompt_library_user ON prompt_library(user_id, favorite DESC, updated_at DESC);
CREATE INDEX idx_prompt_library_class ON prompt_library(user_id, domain, workflow, category);
