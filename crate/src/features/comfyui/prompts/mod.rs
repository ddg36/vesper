// prompts sub-feature of comfyui: the person's prompt library (0019).
// Routes /api/comfyui/prompts (list, add), /prompts/:id (edit, delete),
// /prompts/:id/used. Agents keep and read prompts with prompts.* tools.

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::{get, patch, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::SqlitePool;

use crate::api::ApiError;
use crate::core::hub::Hub;
use crate::core::now_ms;
use crate::core::sessions::Caller;
use crate::state::AppState;

pub const KINDS: [&str; 3] = ["image", "video", "text"];

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/comfyui/prompts", get(list_route).post(add_route))
        .route("/comfyui/prompts/:id", patch(edit).delete(remove))
        .route("/comfyui/prompts/:id/used", post(used))
}

pub async fn list(db: &SqlitePool, user_id: i64, kind: Option<&str>) -> Result<Vec<Value>, sqlx::Error> {
    let rows: Vec<(String, String, String, String, String, bool, i64, i64)> = sqlx::query_as(
        "SELECT id, title, text, kind, tags, favorite, uses, updated_at FROM prompt_library WHERE user_id = ? AND (? IS NULL OR kind = ?)
         ORDER BY favorite DESC, uses DESC, updated_at DESC LIMIT 500",
    )
    .bind(user_id)
    .bind(kind)
    .bind(kind)
    .fetch_all(db)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(id, title, text, kind, tags, favorite, uses, at)| {
            json!({ "id": id, "title": title, "text": text, "kind": kind, "tags": serde_json::from_str::<Value>(&tags).unwrap_or_default(), "favorite": favorite, "uses": uses, "updated_at": at })
        })
        .collect())
}

pub async fn add(db: &SqlitePool, hub: &Hub, user_id: i64, title: &str, text: &str, kind: &str, tags: &[String]) -> Result<String, sqlx::Error> {
    let id = uuid::Uuid::new_v4().to_string();
    let now = now_ms();
    sqlx::query("INSERT INTO prompt_library (id, user_id, title, text, kind, tags, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(&id)
        .bind(user_id)
        .bind(title)
        .bind(text)
        .bind(kind)
        .bind(serde_json::to_string(tags).unwrap_or_else(|_| "[]".into()))
        .bind(now)
        .bind(now)
        .execute(db)
        .await?;
    hub.publish(user_id, json!({ "type": "prompts_changed" }));
    Ok(id)
}

fn person(caller: &Caller) -> Result<(), ApiError> {
    if crate::core::auth::LOGIN_CLIENTS.contains(&caller.client.as_str()) { Ok(()) } else { Err(crate::core::auth::AuthError::Forbidden.into()) }
}

async fn list_route(State(state): State<AppState>, caller: Caller) -> Result<Json<Vec<Value>>, ApiError> {
    person(&caller)?;
    Ok(Json(list(&state.db, caller.user_id, None).await?))
}

#[derive(Deserialize)]
struct PromptBody {
    title: Option<String>,
    text: Option<String>,
    kind: Option<String>,
    tags: Option<Vec<String>>,
    favorite: Option<bool>,
}

fn check(body: &PromptBody, new: bool) -> Result<(), ApiError> {
    let bad = || ApiError::new(StatusCode::BAD_REQUEST, "prompts.invalid");
    let title_ok = body.title.as_deref().map_or(!new, |t| (1..=200).contains(&t.trim().chars().count()));
    let text_ok = body.text.as_deref().map_or(!new, |t| (1..=20_000).contains(&t.trim().chars().count()));
    let kind_ok = body.kind.as_deref().is_none_or(|k| KINDS.contains(&k));
    if title_ok && text_ok && kind_ok { Ok(()) } else { Err(bad()) }
}

async fn add_route(State(state): State<AppState>, caller: Caller, Json(body): Json<PromptBody>) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    check(&body, true)?;
    let id = add(&state.db, &state.hub, caller.user_id, body.title.as_deref().unwrap_or_default().trim(), body.text.as_deref().unwrap_or_default().trim(),
        body.kind.as_deref().unwrap_or("image"), &body.tags.unwrap_or_default()).await?;
    Ok(Json(json!({ "id": id })))
}

async fn edit(State(state): State<AppState>, caller: Caller, Path(id): Path<String>, Json(body): Json<PromptBody>) -> Result<StatusCode, ApiError> {
    person(&caller)?;
    check(&body, false)?;
    let done = sqlx::query(
        "UPDATE prompt_library SET title = coalesce(?, title), text = coalesce(?, text), kind = coalesce(?, kind), tags = coalesce(?, tags),
           favorite = coalesce(?, favorite), updated_at = ? WHERE id = ? AND user_id = ?",
    )
    .bind(body.title.as_deref().map(str::trim))
    .bind(body.text.as_deref().map(str::trim))
    .bind(&body.kind)
    .bind(body.tags.map(|t| serde_json::to_string(&t).unwrap_or_else(|_| "[]".into())))
    .bind(body.favorite)
    .bind(now_ms())
    .bind(&id)
    .bind(caller.user_id)
    .execute(&state.db)
    .await?;
    if done.rows_affected() == 0 {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "prompts.not_found"));
    }
    state.hub.publish(caller.user_id, json!({ "type": "prompts_changed" }));
    Ok(StatusCode::NO_CONTENT)
}

async fn remove(State(state): State<AppState>, caller: Caller, Path(id): Path<String>) -> Result<StatusCode, ApiError> {
    person(&caller)?;
    sqlx::query("DELETE FROM prompt_library WHERE id = ? AND user_id = ?").bind(&id).bind(caller.user_id).execute(&state.db).await?;
    state.hub.publish(caller.user_id, json!({ "type": "prompts_changed" }));
    Ok(StatusCode::NO_CONTENT)
}

async fn used(State(state): State<AppState>, caller: Caller, Path(id): Path<String>) -> Result<StatusCode, ApiError> {
    person(&caller)?;
    sqlx::query("UPDATE prompt_library SET uses = uses + 1 WHERE id = ? AND user_id = ?").bind(&id).bind(caller.user_id).execute(&state.db).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::testing::TestDb;

    #[tokio::test]
    async fn favorites_first_then_the_most_used() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0)").await;
        let hub = Hub::default();
        let a = add(&db.pool, &hub, 1, "A", "cat", "image", &[]).await.unwrap();
        let b = add(&db.pool, &hub, 1, "B", "dog", "video", &["pets".into()]).await.unwrap();
        db.ok(&format!("UPDATE prompt_library SET uses = 5 WHERE id = '{a}'")).await;
        db.ok(&format!("UPDATE prompt_library SET favorite = 1 WHERE id = '{b}'")).await;
        let listed = list(&db.pool, 1, None).await.unwrap();
        assert_eq!(listed.iter().map(|p| p["title"].as_str().unwrap()).collect::<Vec<_>>(), ["B", "A"]);
        assert_eq!(list(&db.pool, 1, Some("image")).await.unwrap().len(), 1);
        db.fails("UPDATE prompt_library SET kind = 'sound'").await;
        db.close().await;
    }
}
