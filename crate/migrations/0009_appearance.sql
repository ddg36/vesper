-- Appearance: themes and visual preferences, synced to every client.
-- Aurora kept the catalog in a UI .js file and the backend read it with a
-- regex; the same color resolution was repeated in the UI, Python and the
-- extension. Here the catalog is the single source of truth: vesper resolves
-- once and pushes over WebSocket to app, sidebar, VS Code and extension.

-- user_id NULL = built-in theme; with a user = that user's own theme.
-- id is also the i18n key (themes.<id>); name is the English fallback.
-- tokens: {accent, accentDim, surface2, edgeGlow} -> --vesper-* variables.
CREATE TABLE themes (
  id         TEXT    PRIMARY KEY CHECK (id GLOB '[a-z0-9]*' AND id NOT GLOB '*[^a-z0-9-]*'),
  user_id    INTEGER REFERENCES users(id) ON DELETE CASCADE,
  name       TEXT    NOT NULL,
  category   TEXT    NOT NULL,
  tokens     TEXT    NOT NULL CHECK (json_valid(tokens)
               AND json_extract(tokens, '$.accent') GLOB '#[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]'),
  animated   INTEGER NOT NULL DEFAULT 0 CHECK (animated IN (0, 1)),
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_themes_user ON themes(user_id, category);

INSERT INTO themes (id, user_id, name, category, tokens, animated, created_at) VALUES
  ('redneon', NULL, 'Red Neon', 'cosmic', '{"accent":"#ef4444","accentDim":"#7f0000","surface2":"#2b0000","edgeGlow":"rgba(239,68,68,0.2)"}', 0, 0),
  ('cyan', NULL, 'Cyan', 'cosmic', '{"accent":"#06b6d4","accentDim":"#005f6b","surface2":"#002b2b","edgeGlow":"rgba(6,182,212,0.2)"}', 0, 0),
  ('ocean', NULL, 'Ocean', 'cosmic', '{"accent":"#3b82f6","accentDim":"#1a4a7f","surface2":"#001a2b","edgeGlow":"rgba(59,130,246,0.2)"}', 0, 0),
  ('aurora', NULL, 'Aurora', 'cosmic', '{"accent":"#00e5cc","accentDim":"#005f55","surface2":"#001a1a","edgeGlow":"rgba(0,229,204,0.2)"}', 1, 0),
  ('nebula', NULL, 'Nebula', 'cosmic', '{"accent":"#a78bfa","accentDim":"#5b3fa0","surface2":"#150b2b","edgeGlow":"rgba(167,139,250,0.2)"}', 0, 0),
  ('amber', NULL, 'Amber', 'cyberpunk', '{"accent":"#f59e0b","accentDim":"#7f4a00","surface2":"#2b1a00","edgeGlow":"rgba(245,158,11,0.2)"}', 0, 0),
  ('lime', NULL, 'Lime', 'cyberpunk', '{"accent":"#84cc16","accentDim":"#3d5e00","surface2":"#1a2b00","edgeGlow":"rgba(132,204,22,0.2)"}', 0, 0),
  ('magenta', NULL, 'Magenta', 'cyberpunk', '{"accent":"#ec4899","accentDim":"#7f0040","surface2":"#2b0018","edgeGlow":"rgba(236,72,153,0.2)"}', 0, 0),
  ('matrix', NULL, 'Matrix', 'cyberpunk', '{"accent":"#22c55e","accentDim":"#0a5e20","surface2":"#002b0a","edgeGlow":"rgba(34,197,94,0.2)"}', 0, 0),
  ('gold', NULL, 'Gold', 'precious', '{"accent":"#d4af37","accentDim":"#8a6d1f","surface2":"#241c07","edgeGlow":"rgba(212,175,55,0.22)"}', 0, 0),
  ('silver', NULL, 'Silver', 'precious', '{"accent":"#c8d2dc","accentDim":"#7c8896","surface2":"#141922","edgeGlow":"rgba(200,210,220,0.20)"}', 0, 0),
  ('jade', NULL, 'Jade', 'precious', '{"accent":"#3fb489","accentDim":"#1f6b52","surface2":"#06201a","edgeGlow":"rgba(63,180,137,0.22)"}', 0, 0),
  ('diamond', NULL, 'Diamond', 'precious', '{"accent":"#8fd7e6","accentDim":"#4d8996","surface2":"#0c1a20","edgeGlow":"rgba(143,215,230,0.24)"}', 0, 0),
  ('ruby', NULL, 'Ruby', 'precious', '{"accent":"#e0384f","accentDim":"#8a1f2e","surface2":"#220509","edgeGlow":"rgba(224,56,79,0.24)"}', 0, 0),
  ('crimson', NULL, 'Crimson', 'gothic', '{"accent":"#e31b36","accentDim":"#710b1b","surface2":"#170307","edgeGlow":"rgba(227,27,54,0.30)"}', 0, 0),
  ('rose', NULL, 'Rose', 'gothic', '{"accent":"#f43f5e","accentDim":"#7f001f","surface2":"#2b0015","edgeGlow":"rgba(244,63,94,0.2)"}', 0, 0),
  ('violet', NULL, 'Violet', 'gothic', '{"accent":"#8b5cf6","accentDim":"#4a1f8f","surface2":"#1a0b2b","edgeGlow":"rgba(139,92,246,0.2)"}', 0, 0),
  ('blood', NULL, 'Blood', 'gothic', '{"accent":"#7f0000","accentDim":"#3a0000","surface2":"#1a0000","edgeGlow":"rgba(127,0,0,0.22)"}', 0, 0),
  ('shadow', NULL, 'Shadow', 'gothic', '{"accent":"#6366f1","accentDim":"#2d2f70","surface2":"#0d0d1a","edgeGlow":"rgba(99,102,241,0.18)"}', 0, 0),
  ('crypt', NULL, 'Crypt', 'gothic', '{"accent":"#969b9e","accentDim":"#414649","surface2":"#101112","edgeGlow":"rgba(150,155,158,0.11)"}', 0, 0),
  ('abyssal', NULL, 'Abyssal', 'abysmal', '{"accent":"#06b6d4","accentDim":"#00404f","surface2":"#000d14","edgeGlow":"rgba(6,182,212,0.18)"}', 0, 0),
  ('biolum', NULL, 'Biolum', 'abysmal', '{"accent":"#34d399","accentDim":"#005535","surface2":"#001a10","edgeGlow":"rgba(52,211,153,0.18)"}', 0, 0),
  ('deep', NULL, 'Deep Sea', 'abysmal', '{"accent":"#818cf8","accentDim":"#2a2070","surface2":"#050014","edgeGlow":"rgba(129,140,248,0.18)"}', 0, 0),
  ('lava', NULL, 'Lava', 'infernal', '{"accent":"#f97316","accentDim":"#7f2d00","surface2":"#1a0500","edgeGlow":"rgba(249,115,22,0.2)"}', 0, 0),
  ('ember', NULL, 'Ember', 'infernal', '{"accent":"#ef4444","accentDim":"#6b0000","surface2":"#1a0000","edgeGlow":"rgba(239,68,68,0.2)"}', 0, 0),
  ('sulfur', NULL, 'Sulfur', 'infernal', '{"accent":"#eab308","accentDim":"#6b4a00","surface2":"#1a1000","edgeGlow":"rgba(234,179,8,0.2)"}', 0, 0),
  ('sakura', NULL, 'Sakura', 'sakura', '{"accent":"#f472b6","accentDim":"#7f0060","surface2":"#1a0015","edgeGlow":"rgba(244,114,182,0.2)"}', 0, 0),
  ('hanami', NULL, 'Hanami', 'sakura', '{"accent":"#e879f9","accentDim":"#6b006b","surface2":"#150014","edgeGlow":"rgba(232,121,249,0.2)"}', 0, 0),
  ('matcha', NULL, 'Matcha', 'sakura', '{"accent":"#86efac","accentDim":"#1a5e2a","surface2":"#001a08","edgeGlow":"rgba(134,239,172,0.18)"}', 0, 0),
  ('glacier', NULL, 'Glacier', 'arctic', '{"accent":"#67e8f9","accentDim":"#00404f","surface2":"#000d14","edgeGlow":"rgba(103,232,249,0.2)"}', 0, 0),
  ('frost', NULL, 'Frost', 'arctic', '{"accent":"#bfdbfe","accentDim":"#1e3a60","surface2":"#050a14","edgeGlow":"rgba(191,219,254,0.18)"}', 0, 0),
  ('tundra', NULL, 'Tundra', 'arctic', '{"accent":"#94a3b8","accentDim":"#2a3545","surface2":"#080a0d","edgeGlow":"rgba(148,163,184,0.15)"}', 0, 0);

-- One row per user, created with the user (trigger below).
-- background: id of the animated scene (the scene catalog is UI code).
-- auto_theme + schedule: theme by hour of day in users.timezone, editable
-- (Aurora had it hardcoded).
-- external_accent: color used by VS Code and the extension (bold highlight):
--   'theme' = follows the theme accent | 'color' = fixed external_accent_color.
-- session_id: which client changed it last.
CREATE TABLE user_appearance (
  user_id               INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  theme_id              TEXT    NOT NULL DEFAULT 'aurora' REFERENCES themes(id) ON DELETE SET DEFAULT,
  mode                  TEXT    NOT NULL DEFAULT 'dark' CHECK (mode IN ('dark', 'light')),
  background            TEXT    NOT NULL DEFAULT 'starfield',
  auto_theme            INTEGER NOT NULL DEFAULT 0 CHECK (auto_theme IN (0, 1)),
  schedule              TEXT    NOT NULL DEFAULT '[{"from":6,"to":9,"theme":"amber"},{"from":9,"to":12,"theme":"cyan"},{"from":12,"to":17,"theme":"ocean"},{"from":17,"to":20,"theme":"lava"},{"from":20,"to":23,"theme":"violet"},{"from":23,"to":24,"theme":"shadow"},{"from":0,"to":6,"theme":"deep"}]'
                        CHECK (json_valid(schedule)),
  external_accent       TEXT    NOT NULL DEFAULT 'color' CHECK (external_accent IN ('theme', 'color')),
  external_accent_color TEXT    NOT NULL DEFAULT '#3ecf6a'
                        CHECK (external_accent_color GLOB '#[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]'),
  session_id            TEXT    REFERENCES sessions(id) ON DELETE SET NULL,
  updated_at            INTEGER NOT NULL
);

CREATE TRIGGER user_appearance_defaults AFTER INSERT ON users BEGIN
  INSERT INTO user_appearance (user_id, updated_at) VALUES (NEW.id, NEW.created_at);
END;

-- A personal theme can only be used by its owner.
CREATE TRIGGER user_appearance_foreign_theme_insert BEFORE INSERT ON user_appearance BEGIN
  SELECT RAISE(ABORT, 'appearance.foreign_theme')
  WHERE (SELECT user_id FROM themes WHERE id = NEW.theme_id) != NEW.user_id;
END;
CREATE TRIGGER user_appearance_foreign_theme_update BEFORE UPDATE OF theme_id ON user_appearance BEGIN
  SELECT RAISE(ABORT, 'appearance.foreign_theme')
  WHERE (SELECT user_id FROM themes WHERE id = NEW.theme_id) != NEW.user_id;
END;
