// Visual references belong to the chat, not the browser. Pi owns the transcript;
// SQLite owns the latest editable image snapshots (including their version history).
// Optimistic revisions reject stale edits from a second tab/device.
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::Json;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::SqlitePool;

use crate::api::ApiError;
use crate::core::now_ms;
use crate::core::sessions::Caller;
use crate::state::AppState;

const MAX_BYTES: usize = 40 * 1024 * 1024;
const MAX_REFERENCES: usize = 64;
const MAX_VERSIONS: usize = 256;

#[derive(Debug, Serialize, Deserialize)]
pub struct VisualState {
    pub revision: i64,
    pub refs: Value,
}

async fn owns_chat(db: &SqlitePool, user_id: i64, chat_id: &str) -> Result<(), ApiError> {
    let found: Option<(i64,)> = sqlx::query_as("SELECT 1 FROM chats WHERE id = ? AND user_id = ?")
        .bind(chat_id)
        .bind(user_id)
        .fetch_optional(db)
        .await?;
    if found.is_none() {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "chat.not_found"));
    }
    Ok(())
}

pub async fn load(db: &SqlitePool, user_id: i64, chat_id: &str) -> Result<VisualState, ApiError> {
    owns_chat(db, user_id, chat_id).await?;
    let row: Option<(i64, String)> = sqlx::query_as(
        "SELECT revision, refs FROM chat_visual_references WHERE chat_id = ? AND user_id = ?",
    )
    .bind(chat_id)
    .bind(user_id)
    .fetch_optional(db)
    .await?;
    match row {
        Some((revision, refs)) => Ok(VisualState {
            revision,
            refs: serde_json::from_str(&refs).map_err(ApiError::internal)?,
        }),
        None => Ok(VisualState {
            revision: 0,
            refs: serde_json::json!([]),
        }),
    }
}

pub async fn store(
    db: &SqlitePool,
    user_id: i64,
    chat_id: &str,
    input: VisualState,
) -> Result<VisualState, ApiError> {
    let refs = input
        .refs
        .as_array()
        .ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "visual.bad_refs"))?;
    if input.revision < 0
        || refs.len() > MAX_REFERENCES
        || refs.iter().any(|r| {
            r["id"].as_str().is_none_or(str::is_empty)
                || r["versions"].as_array().is_none_or(|v| {
                    (v.is_empty() && r["removed"] != true) || v.len() > MAX_VERSIONS
                })
        })
    {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "visual.bad_refs"));
    }
    let json = serde_json::to_string(refs).map_err(ApiError::internal)?;
    if json.len() > MAX_BYTES {
        return Err(ApiError::new(
            StatusCode::PAYLOAD_TOO_LARGE,
            "visual.too_large",
        ));
    }
    owns_chat(db, user_id, chat_id).await?;
    let changed = if input.revision == 0 {
        sqlx::query(
            "INSERT OR IGNORE INTO chat_visual_references (chat_id, user_id, revision, refs, updated_at) VALUES (?, ?, 1, ?, ?)",
        )
        .bind(chat_id).bind(user_id).bind(&json).bind(now_ms()).execute(db).await?
    } else {
        sqlx::query(
            "UPDATE chat_visual_references SET revision = revision + 1, refs = ?, updated_at = ?
             WHERE chat_id = ? AND user_id = ? AND revision = ?",
        )
        .bind(&json)
        .bind(now_ms())
        .bind(chat_id)
        .bind(user_id)
        .bind(input.revision)
        .execute(db)
        .await?
    };
    if changed.rows_affected() == 0 {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "visual.revision_conflict",
        ));
    }
    Ok(VisualState {
        revision: input.revision + 1,
        refs: input.refs,
    })
}

pub async fn get(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<Json<VisualState>, ApiError> {
    Ok(Json(load(&state.db, caller.user_id, &id).await?))
}

pub async fn put(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
    Json(input): Json<VisualState>,
) -> Result<Json<Value>, ApiError> {
    let saved = store(&state.db, caller.user_id, &id, input).await?;
    state.hub.publish(
        caller.user_id,
        serde_json::json!({
            "type": "visual_references_changed", "chat_id": id, "revision": saved.revision
        }),
    );
    Ok(Json(serde_json::json!({ "revision": saved.revision })))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::testing::TestDb;

    fn doc() -> Value {
        serde_json::json!([{
            "id": "A", "name": "Reference", "active": true, "current": 1,
            "sent": 0, "versions": [{ "number": 1, "image": {
                "type": "image", "mimeType": "image/png", "data": "AA=="
            }, "notes": [], "purpose": "source", "at": 1 }]
        }])
    }

    #[tokio::test]
    async fn owner_revisions_and_chat_deletion() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0), (2, 'b', 0)")
            .await;
        db.ok("INSERT INTO chats (id, user_id, created_at, updated_at) VALUES ('c1', 1, 0, 0)")
            .await;
        assert_eq!(
            load(&db.pool, 1, "c1")
                .await
                .unwrap_or_else(|_| panic!("load failed"))
                .revision,
            0
        );
        assert!(load(&db.pool, 2, "c1").await.is_err());

        let first = store(
            &db.pool,
            1,
            "c1",
            VisualState {
                revision: 0,
                refs: doc(),
            },
        )
        .await
        .unwrap_or_else(|_| panic!("store failed"));
        assert_eq!(first.revision, 1);
        assert_eq!(
            load(&db.pool, 1, "c1")
                .await
                .unwrap_or_else(|_| panic!("load failed"))
                .refs,
            doc()
        );
        assert!(store(
            &db.pool,
            1,
            "c1",
            VisualState {
                revision: 0,
                refs: doc()
            }
        )
        .await
        .is_err());
        assert!(store(
            &db.pool,
            2,
            "c1",
            VisualState {
                revision: 1,
                refs: doc()
            }
        )
        .await
        .is_err());
        let second = store(
            &db.pool,
            1,
            "c1",
            VisualState {
                revision: 1,
                refs: serde_json::json!([]),
            },
        )
        .await
        .unwrap_or_else(|_| panic!("store failed"));
        assert_eq!(second.revision, 2);
        assert_eq!(
            load(&db.pool, 1, "c1")
                .await
                .unwrap_or_else(|_| panic!("load failed"))
                .refs,
            serde_json::json!([])
        );
        assert!(store(
            &db.pool,
            1,
            "c1",
            VisualState {
                revision: 1,
                refs: doc()
            }
        )
        .await
        .is_err());
        let tombstone = serde_json::json!([{
            "id": "A", "name": "Reference", "active": false, "removed": true,
            "current": 1, "sent": 1, "versions": []
        }]);
        assert_eq!(
            store(
                &db.pool,
                1,
                "c1",
                VisualState {
                    revision: 2,
                    refs: tombstone.clone()
                }
            )
            .await
            .unwrap_or_else(|_| panic!("store failed"))
            .revision,
            3
        );
        assert_eq!(
            load(&db.pool, 1, "c1")
                .await
                .unwrap_or_else(|_| panic!("load failed"))
                .refs,
            tombstone
        );
        db.ok("DELETE FROM chats WHERE id = 'c1'").await;
        assert_eq!(
            db.int("SELECT count(*) FROM chat_visual_references").await,
            0
        );
        db.close().await;
    }
}
