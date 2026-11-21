-- vesper's own crimson becomes a built-in theme and the default one: nobody
-- could pick a theme before this (there was no UI), so the 'aurora' rows
-- are the untouched default and move to it. New users start on it too.
-- The theme only carries the accent: the dim, surface and glow shades are
-- derived from it by the tokens, in day and night mode alike.
INSERT INTO themes (id, user_id, name, category, tokens, animated, created_at) VALUES
  ('vesper', NULL, 'Vesper', 'gothic', '{"accent":"#c2182a"}', 0, 0);

UPDATE user_appearance SET theme_id = 'vesper' WHERE theme_id = 'aurora';

DROP TRIGGER user_appearance_defaults;
CREATE TRIGGER user_appearance_defaults AFTER INSERT ON users BEGIN
  INSERT INTO user_appearance (user_id, theme_id, updated_at) VALUES (NEW.id, 'vesper', NEW.created_at);
END;

-- The interface skin (`ui/components/complex/skins/<id>/`); 'default' is the
-- basics as they are. The catalog is UI code, like the backgrounds.
ALTER TABLE user_appearance ADD COLUMN skin TEXT NOT NULL DEFAULT 'default'
  CHECK (skin GLOB '[a-z]*' AND skin NOT GLOB '*[^a-z0-9-]*');
