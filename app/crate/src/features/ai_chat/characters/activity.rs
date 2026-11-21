//! What a character did with its tools and routines (a command, a file, a picture, a routine run),
//! kept with it: with characters that work, what they touched matters as much as what they said.

use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::SqlitePool;

use super::binding;
use super::only_the_app;
use crate::api::ApiError;
use crate::core::auth::AuthError;
use crate::core::sessions::Caller;
use crate::state::AppState;

/// One thing done, kept (its line cut to 400 characters; a character keeps its last 2000).
pub async fn record(
    db: &SqlitePool,
    user_id: i64,
    character_id: &str,
    chat_id: Option<&str>,
    kind: &str,
    what: &str,
    failed: bool,
) -> Result<(), sqlx::Error> {
    let what: String = what.chars().take(400).collect();
    sqlx::query("INSERT INTO character_activity (user_id, character_id, chat_id, at, kind, what, failed) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .bind(user_id).bind(character_id).bind(chat_id).bind(crate::core::now_ms()).bind(kind).bind(what).bind(failed)
        .execute(db).await?;
    sqlx::query("DELETE FROM character_activity WHERE user_id = ? AND character_id = ? AND id NOT IN (SELECT id FROM character_activity WHERE user_id = ? AND character_id = ? ORDER BY id DESC LIMIT 2000)")
        .bind(user_id).bind(character_id).bind(user_id).bind(character_id)
        .execute(db).await?;
    Ok(())
}

#[derive(Deserialize)]
pub struct Done {
    #[serde(default)]
    speaker: Option<String>,
    tool: String,
    #[serde(default)]
    what: String,
    #[serde(default)]
    failed: bool,
}

/// POST /api/ai-chat/pi/activity (Pi's extension): a tool the chat's character (or the speaker) used.
pub async fn pi_route(
    State(state): State<AppState>,
    caller: Caller,
    Json(done): Json<Done>,
) -> Result<Json<Value>, ApiError> {
    if caller.client != "pi" {
        return Err(AuthError::Forbidden.into());
    }
    let Some(chat_id) = crate::api::permissions::lane_chat(&state, &caller.session_id).await?
    else {
        return Ok(Json(json!({ "kept": false })));
    };
    let bound = binding::load(&state.db, caller.user_id, &chat_id).await?;
    let Some(character_id) = done
        .speaker
        .clone()
        .or_else(|| bound.and_then(|b| b.character_id))
    else {
        return Ok(Json(json!({ "kept": false })));
    };
    record(
        &state.db,
        caller.user_id,
        &character_id,
        Some(&chat_id),
        &done.tool,
        &done.what,
        done.failed,
    )
    .await?;
    Ok(Json(json!({ "kept": true })))
}

#[derive(Deserialize)]
pub struct Page {
    #[serde(default)]
    limit: Option<i64>,
}

/// GET /api/ai-chat/characters/:id/activity: what it did, newest first.
pub async fn list_route(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
    Query(page): Query<Page>,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    let limit = page.limit.unwrap_or(200).clamp(1, 2000);
    let rows: Vec<(i64, String, String, bool, Option<String>)> = sqlx::query_as(
        "SELECT at, kind, what, failed, chat_id FROM character_activity WHERE user_id = ? AND character_id = ? ORDER BY id DESC LIMIT ?",
    )
    .bind(caller.user_id).bind(&id).bind(limit)
    .fetch_all(&state.db).await
    .map_err(|e| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    Ok(Json(
        json!({ "activity": rows.into_iter().map(|(at, kind, what, failed, chat_id)| json!({ "at": at, "kind": kind, "what": what, "failed": failed, "chat_id": chat_id })).collect::<Vec<_>>() }),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::testing::TestDb;

    #[tokio::test]
    async fn a_character_keeps_what_it_did_newest_first() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0)")
            .await;
        record(&db.pool, 1, "c1", Some("chat"), "bash", "ls -la", false)
            .await
            .unwrap();
        record(
            &db.pool,
            1,
            "c1",
            None,
            "routine",
            "Check my downloads",
            false,
        )
        .await
        .unwrap();
        record(&db.pool, 1, "c2", None, "write", "notes.md", true)
            .await
            .unwrap();
        let rows: Vec<(String, String)> = sqlx::query_as(
            "SELECT kind, what FROM character_activity WHERE character_id = 'c1' ORDER BY id DESC",
        )
        .fetch_all(&db.pool)
        .await
        .unwrap();
        assert_eq!(
            rows,
            [
                ("routine".into(), "Check my downloads".into()),
                ("bash".into(), "ls -la".into())
            ]
        );
    }
}
