// The assistant's avatar, chosen by the person: images they pick from their
// own computer, one per state (ready, thinking, speaking…) and, if they like,
// per state and mood. Media never lives in the code: the images go to the
// person's file store (`<data>/files/<user>/`, raster only, read back only by
// them) and the choice to `user_settings` under `avatar`. Without images the
// app draws an abstract one in code. Routes: GET/PUT /api/ai-chat/avatar,
// POST /api/ai-chat/avatar/files (read back with GET /api/scratchpad/files/:id).

use axum::body::Bytes;
use axum::extract::State;
use axum::http::StatusCode;
use axum::Json;
use serde_json::{json, Map, Value};
use sqlx::SqlitePool;

use crate::api::ApiError;
use crate::core::auth::{AuthError, LOGIN_CLIENTS};
use crate::core::sessions::Caller;
use crate::core::{now_ms, paths, truncate_chars};
use crate::features::scratchpad::files;
use crate::state::AppState;

pub const STATES: [&str; 7] = [
    "ready",
    "thinking",
    "speaking",
    "working",
    "listening",
    "error",
    "sleeping",
];
pub const MOODS: [&str; 7] = [
    "neutral",
    "happy",
    "sad",
    "surprised",
    "focused",
    "annoyed",
    "curious",
];
const IMAGES_MAX: usize = STATES.len() * (MOODS.len() + 1);

/// The avatar as it is kept: a name and images keyed by `state` or `state:mood`.
pub fn clean(config: &Value) -> Result<Value, &'static str> {
    let images = config["images"].as_object().cloned().unwrap_or_default();
    if images.len() > IMAGES_MAX {
        return Err("avatar.bad_config");
    }
    let mut kept = Map::new();
    for (key, file) in images {
        let (state, mood) = key
            .split_once(':')
            .map_or((key.as_str(), None), |(s, m)| (s, Some(m)));
        let known = STATES.contains(&state) && mood.is_none_or(|m| MOODS.contains(&m));
        let file = file.as_str().filter(|f| !f.is_empty() && f.len() <= 64);
        match (known, file) {
            (true, Some(f)) => {
                kept.insert(key.clone(), json!(f));
            }
            _ => return Err("avatar.bad_config"),
        }
    }
    Ok(
        json!({ "name": truncate_chars(config["name"].as_str().unwrap_or_default().trim(), 40), "images": kept }),
    )
}

pub async fn load(db: &SqlitePool, user_id: i64) -> Result<Value, sqlx::Error> {
    let row: Option<(String,)> =
        sqlx::query_as("SELECT value FROM user_settings WHERE user_id = ? AND key = 'avatar'")
            .bind(user_id)
            .fetch_optional(db)
            .await?;
    Ok(row
        .and_then(|(v,)| serde_json::from_str(&v).ok())
        .unwrap_or_else(|| json!({ "name": "", "images": {} })))
}

/// Keeps the avatar; every image it names must be one of the person's files.
pub async fn store(db: &SqlitePool, user_id: i64, config: &Value) -> Result<Value, ApiError> {
    let config = clean(config).map_err(|code| ApiError::new(StatusCode::BAD_REQUEST, code))?;
    for file in config["images"]
        .as_object()
        .into_iter()
        .flatten()
        .filter_map(|(_, f)| f.as_str())
    {
        let theirs: Option<(i64,)> =
            sqlx::query_as("SELECT 1 FROM note_files WHERE id = ? AND user_id = ?")
                .bind(file)
                .bind(user_id)
                .fetch_optional(db)
                .await?;
        if theirs.is_none() {
            return Err(ApiError::new(StatusCode::BAD_REQUEST, "avatar.bad_file"));
        }
    }
    sqlx::query("INSERT INTO user_settings (user_id, key, value, updated_at) VALUES (?, 'avatar', ?, ?)
                 ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
        .bind(user_id).bind(config.to_string()).bind(now_ms()).execute(db).await?;
    Ok(config)
}

fn only_the_app(caller: &Caller) -> Result<(), ApiError> {
    if LOGIN_CLIENTS.contains(&caller.client.as_str()) {
        Ok(())
    } else {
        Err(AuthError::Forbidden.into())
    }
}

pub async fn get(State(state): State<AppState>, caller: Caller) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    Ok(Json(load(&state.db, caller.user_id).await?))
}

pub async fn put(
    State(state): State<AppState>,
    caller: Caller,
    Json(config): Json<Value>,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    Ok(Json(store(&state.db, caller.user_id, &config).await?))
}

pub async fn upload(
    State(state): State<AppState>,
    caller: Caller,
    body: Bytes,
) -> Result<Json<files::NoteFile>, ApiError> {
    only_the_app(&caller)?;
    Ok(Json(
        files::save(&state.db, &paths::data_dir(), caller.user_id, None, &body).await?,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::testing::TestDb;

    #[test]
    fn only_known_states_and_moods() {
        let ok = clean(&json!({ "name": "  Vesper  ", "images": { "ready": "f1", "speaking:happy": "f2" }, "extra": 1 })).unwrap();
        assert_eq!(
            ok,
            json!({ "name": "Vesper", "images": { "ready": "f1", "speaking:happy": "f2" } })
        );
        assert_eq!(
            clean(&json!({ "images": { "dancing": "f1" } })),
            Err("avatar.bad_config")
        );
        assert_eq!(
            clean(&json!({ "images": { "ready:furious": "f1" } })),
            Err("avatar.bad_config")
        );
        assert_eq!(
            clean(&json!({ "images": { "ready": 3 } })),
            Err("avatar.bad_config")
        );
        assert_eq!(
            clean(&json!({})).unwrap(),
            json!({ "name": "", "images": {} }),
            "no avatar yet: the abstract one"
        );
    }

    #[tokio::test]
    async fn the_avatar_uses_only_the_persons_images() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0), (2, 'b', 0)")
            .await;
        db.ok("INSERT INTO note_files (id, user_id, note_id, path, mime, bytes, created_at) VALUES ('mine', 1, NULL, 'files/1/mine.png', 'image/png', 1, 0), ('theirs', 2, NULL, 'files/2/t.png', 'image/png', 1, 0)").await;
        assert_eq!(
            load(&db.pool, 1).await.unwrap(),
            json!({ "name": "", "images": {} })
        );
        assert!(
            store(&db.pool, 1, &json!({ "images": { "ready": "theirs" } }))
                .await
                .is_err(),
            "another person's image"
        );
        assert!(store(
            &db.pool,
            1,
            &json!({ "name": "Vesper", "images": { "ready": "mine" } })
        )
        .await
        .is_ok());
        assert_eq!(load(&db.pool, 1).await.unwrap()["images"]["ready"], "mine");
        assert_eq!(
            load(&db.pool, 2).await.unwrap()["images"],
            json!({}),
            "each person has their own"
        );
    }
}
