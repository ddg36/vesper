-- The person's language: `auto` = follow the browser, else a UI locale
-- (`en`, `es`). Every existing `en` was the column default, never chosen
-- (there was no picker), so it becomes `auto`; new people start on `auto`.
-- (SQLite cannot change a column default: a trigger does it.)
UPDATE users SET locale = 'auto' WHERE locale = 'en';

CREATE TRIGGER users_locale_auto AFTER INSERT ON users WHEN NEW.locale = 'en'
BEGIN
  UPDATE users SET locale = 'auto' WHERE id = NEW.id;
END;
