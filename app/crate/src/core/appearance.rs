// The person's appearance (theme, day/night, background scene, skin) and the
// theme catalog: built-in themes plus the person's own. Every client applies
// the same row, so a change on one device shows on all of them.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::types::Json;
use sqlx::SqlitePool;

use super::now_ms;

#[derive(Serialize, sqlx::FromRow)]
pub struct Theme {
    pub id: String,
    pub name: String,
    pub category: String,
    pub tokens: Json<Value>,
    pub animated: bool,
    pub custom: bool,
}

#[derive(Serialize, sqlx::FromRow, Debug, PartialEq)]
pub struct Appearance {
    pub theme_id: String,
    pub mode: String,
    pub background: String,
    pub skin: String,
    /// The chosen theme's tokens, so a client can paint without the catalog.
    pub tokens: Json<Value>,
}

#[derive(Deserialize, Default)]
pub struct Change {
    pub theme_id: Option<String>,
    pub mode: Option<String>,
    pub background: Option<String>,
    pub skin: Option<String>,
}

#[derive(Debug)]
pub enum AppearanceError {
    Invalid(&'static str),
    Db(sqlx::Error),
}

impl From<sqlx::Error> for AppearanceError {
    fn from(err: sqlx::Error) -> Self {
        Self::Db(err)
    }
}

/// Built-in themes in catalog order, then the person's own.
pub async fn themes(db: &SqlitePool, user_id: i64) -> Result<Vec<Theme>, sqlx::Error> {
    sqlx::query_as(
        "SELECT id, name, category, tokens, animated, user_id IS NOT NULL AS custom FROM themes
         WHERE user_id IS NULL OR user_id = ? ORDER BY custom, rowid",
    )
    .bind(user_id)
    .fetch_all(db)
    .await
}

pub async fn get(db: &SqlitePool, user_id: i64) -> Result<Appearance, sqlx::Error> {
    sqlx::query_as(
        "SELECT a.theme_id, a.mode, a.background, a.skin, t.tokens FROM user_appearance a
         JOIN themes t ON t.id = a.theme_id WHERE a.user_id = ?",
    )
    .bind(user_id)
    .fetch_one(db)
    .await
}

fn slug(value: &str) -> bool {
    (1..=40).contains(&value.len())
        && value
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// Applies the fields that are present; `session_id` is the client that changed it.
pub async fn update(
    db: &SqlitePool,
    user_id: i64,
    session_id: &str,
    change: Change,
) -> Result<Appearance, AppearanceError> {
    if let Some(mode) = &change.mode {
        if mode != "dark" && mode != "light" {
            return Err(AppearanceError::Invalid("appearance.invalid_mode"));
        }
    }
    for (value, code) in [
        (&change.background, "appearance.invalid_background"),
        (&change.skin, "appearance.invalid_skin"),
    ] {
        if value.as_deref().is_some_and(|v| !slug(v)) {
            return Err(AppearanceError::Invalid(code));
        }
    }
    if let Some(theme) = &change.theme_id {
        let visible: Option<(i64,)> = sqlx::query_as(
            "SELECT 1 FROM themes WHERE id = ? AND (user_id IS NULL OR user_id = ?)",
        )
        .bind(theme)
        .bind(user_id)
        .fetch_optional(db)
        .await?;
        if visible.is_none() {
            return Err(AppearanceError::Invalid("appearance.unknown_theme"));
        }
    }
    sqlx::query(
        "UPDATE user_appearance SET theme_id = COALESCE(?, theme_id), mode = COALESCE(?, mode),
         background = COALESCE(?, background), skin = COALESCE(?, skin), session_id = ?, updated_at = ?
         WHERE user_id = ?",
    )
    .bind(&change.theme_id)
    .bind(&change.mode)
    .bind(&change.background)
    .bind(&change.skin)
    .bind(session_id)
    .bind(now_ms())
    .bind(user_id)
    .execute(db)
    .await?;
    Ok(get(db, user_id).await?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::testing::TestDb;

    #[tokio::test]
    async fn defaults_to_vesper_and_only_sees_own_themes() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0), (2, 'b', 0)")
            .await;
        db.ok("INSERT INTO sessions (id, user_id, token_hash, client, created_at, last_used_at) VALUES ('s1', 1, 'h', 'app', 0, 0)").await;
        db.ok(r##"INSERT INTO themes (id, user_id, name, category, tokens, created_at) VALUES ('mine', 2, 'Mine', 'custom', '{"accent":"#123456"}', 0)"##).await;

        let start = get(&db.pool, 1).await.unwrap();
        assert_eq!(
            (
                start.theme_id.as_str(),
                start.skin.as_str(),
                start.tokens.0["accent"].as_str()
            ),
            ("vesper", "default", Some("#c2182a"))
        );
        let list = themes(&db.pool, 1).await.unwrap();
        assert_eq!(list.len(), 33);
        assert!(list.iter().all(|t| !t.custom));
        assert_eq!(
            themes(&db.pool, 2)
                .await
                .unwrap()
                .last()
                .map(|t| t.id.as_str()),
            Some("mine")
        );

        let changed = update(
            &db.pool,
            1,
            "s1",
            Change {
                theme_id: Some("jade".into()),
                mode: Some("light".into()),
                skin: Some("gothic".into()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
        assert_eq!(
            (
                changed.theme_id.as_str(),
                changed.mode.as_str(),
                changed.skin.as_str(),
                changed.background.as_str()
            ),
            ("jade", "light", "gothic", "starfield")
        );
        assert_eq!(changed.tokens.0["accent"], "#3fb489");

        for (change, code) in [
            (
                Change {
                    theme_id: Some("mine".into()),
                    ..Default::default()
                },
                "appearance.unknown_theme",
            ),
            (
                Change {
                    theme_id: Some("nope".into()),
                    ..Default::default()
                },
                "appearance.unknown_theme",
            ),
            (
                Change {
                    mode: Some("dusk".into()),
                    ..Default::default()
                },
                "appearance.invalid_mode",
            ),
            (
                Change {
                    skin: Some("Gothic!".into()),
                    ..Default::default()
                },
                "appearance.invalid_skin",
            ),
        ] {
            assert!(
                matches!(update(&db.pool, 1, "s1", change).await, Err(AppearanceError::Invalid(c)) if c == code),
                "{code}"
            );
        }
        assert_eq!(
            get(&db.pool, 1).await.unwrap().theme_id,
            "jade",
            "a refused change leaves it as it was"
        );
    }
}
