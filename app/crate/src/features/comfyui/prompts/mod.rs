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

pub const KINDS: [&str; 4] = ["image", "video", "audio", "text"];
pub const DOMAINS: [&str; 4] = ["atelier", "cinema", "music", "general"];
pub const WORKFLOWS: [&str; 12] = ["t2i", "i2i", "inpaint", "outpaint", "t2v", "i2v", "v2v", "video-inpaint", "t2a", "a2a", "lyrics", "text"];

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/comfyui/prompts", get(list_route).post(add_route))
        .route("/comfyui/prompts/:id", patch(edit).delete(remove))
        .route("/comfyui/prompts/:id/used", post(used))
}

pub async fn list(
    db: &SqlitePool,
    user_id: i64,
    kind: Option<&str>,
) -> Result<Vec<Value>, sqlx::Error> {
    let rows: Vec<(String, String, String, String, String, String, String, String, String, String, String, bool, i64, i64)> = sqlx::query_as(
        "SELECT id, title, text, kind, domain, workflow, category, negative_text, trigger, parameters, tags, favorite, uses, updated_at FROM prompt_library WHERE user_id = ? AND (? IS NULL OR kind = ?)
         ORDER BY favorite DESC, uses DESC, updated_at DESC LIMIT 500",
    )
    .bind(user_id)
    .bind(kind)
    .bind(kind)
    .fetch_all(db)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(id, title, text, kind, domain, workflow, category, negative_text, trigger, parameters, tags, favorite, uses, at)| {
            json!({ "id": id, "title": title, "text": text, "kind": kind, "domain": domain, "workflow": workflow, "category": category, "negative_text": negative_text, "trigger": trigger, "parameters": serde_json::from_str::<Value>(&parameters).unwrap_or_default(), "tags": serde_json::from_str::<Value>(&tags).unwrap_or_default(), "favorite": favorite, "uses": uses, "updated_at": at })
        })
        .collect())
}

pub async fn add(
    db: &SqlitePool,
    hub: &Hub,
    user_id: i64,
    title: &str,
    text: &str,
    kind: &str,
    tags: &[String],
) -> Result<String, sqlx::Error> {
    let (domain, workflow) = match kind {
        "video" => ("cinema", "t2v"),
        "audio" => ("music", "t2a"),
        "text" => ("general", "text"),
        _ => ("atelier", "t2i"),
    };
    add_categorized(db, hub, user_id, title, text, kind, domain, workflow, "general", "", "", &json!({}), tags).await
}

pub async fn add_categorized(
    db: &SqlitePool,
    hub: &Hub,
    user_id: i64,
    title: &str,
    text: &str,
    kind: &str,
    domain: &str,
    workflow: &str,
    category: &str,
    negative_text: &str,
    trigger: &str,
    parameters: &Value,
    tags: &[String],
) -> Result<String, sqlx::Error> {
    let id = uuid::Uuid::new_v4().to_string();
    let now = now_ms();
    sqlx::query("INSERT INTO prompt_library (id, user_id, title, text, kind, domain, workflow, category, negative_text, trigger, parameters, tags, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(&id)
        .bind(user_id)
        .bind(title)
        .bind(text)
        .bind(kind)
        .bind(domain)
        .bind(workflow)
        .bind(category)
        .bind(negative_text)
        .bind(trigger)
        .bind(parameters.to_string())
        .bind(serde_json::to_string(tags).unwrap_or_else(|_| "[]".into()))
        .bind(now)
        .bind(now)
        .execute(db)
        .await?;
    hub.publish(user_id, json!({ "type": "prompts_changed" }));
    Ok(id)
}

fn person(caller: &Caller) -> Result<(), ApiError> {
    if crate::core::auth::LOGIN_CLIENTS.contains(&caller.client.as_str()) {
        Ok(())
    } else {
        Err(crate::core::auth::AuthError::Forbidden.into())
    }
}

async fn list_route(
    State(state): State<AppState>,
    caller: Caller,
) -> Result<Json<Vec<Value>>, ApiError> {
    person(&caller)?;
    Ok(Json(list(&state.db, caller.user_id, None).await?))
}

#[derive(Deserialize)]
struct PromptBody {
    title: Option<String>,
    text: Option<String>,
    kind: Option<String>,
    domain: Option<String>,
    workflow: Option<String>,
    category: Option<String>,
    negative_text: Option<String>,
    trigger: Option<String>,
    parameters: Option<Value>,
    tags: Option<Vec<String>>,
    favorite: Option<bool>,
}

fn check(body: &PromptBody, new: bool) -> Result<(), ApiError> {
    let bad = || ApiError::new(StatusCode::BAD_REQUEST, "prompts.invalid");
    let title_ok = body
        .title
        .as_deref()
        .map_or(!new, |t| (1..=200).contains(&t.trim().chars().count()));
    let text_ok = body
        .text
        .as_deref()
        .map_or(!new, |t| (1..=20_000).contains(&t.trim().chars().count()));
    let kind_ok = body.kind.as_deref().is_none_or(|k| KINDS.contains(&k));
    let domain_ok = body.domain.as_deref().is_none_or(|v| DOMAINS.contains(&v));
    let workflow_ok = body.workflow.as_deref().is_none_or(|v| WORKFLOWS.contains(&v));
    let category_ok = body.category.as_deref().is_none_or(|v| (1..=60).contains(&v.trim().chars().count()));
    let tags_ok = body.tags.as_ref().is_none_or(|tags| tags.len() <= 20 && tags.iter().all(|tag| tag.chars().count() <= 40));
    let extra_ok = body.negative_text.as_deref().is_none_or(|v| v.chars().count() <= 20_000)
        && body.trigger.as_deref().is_none_or(|v| v.chars().count() <= 80)
        && body.parameters.as_ref().is_none_or(|v| v.is_object() && v.to_string().len() <= 8_000);
    if title_ok && text_ok && kind_ok && domain_ok && workflow_ok && category_ok && tags_ok && extra_ok {
        Ok(())
    } else {
        Err(bad())
    }
}

async fn add_route(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<PromptBody>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    check(&body, true)?;
    let kind = body.kind.as_deref().unwrap_or("image");
    let (default_domain, default_workflow) = match kind {
        "video" => ("cinema", "t2v"),
        "audio" => ("music", "t2a"),
        "text" => ("general", "text"),
        _ => ("atelier", "t2i"),
    };
    let id = add_categorized(
        &state.db,
        &state.hub,
        caller.user_id,
        body.title.as_deref().unwrap_or_default().trim(),
        body.text.as_deref().unwrap_or_default().trim(),
        kind,
        body.domain.as_deref().unwrap_or(default_domain),
        body.workflow.as_deref().unwrap_or(default_workflow),
        body.category.as_deref().unwrap_or("general").trim(),
        body.negative_text.as_deref().unwrap_or(""),
        body.trigger.as_deref().unwrap_or(""),
        body.parameters.as_ref().unwrap_or(&json!({})),
        &body.tags.unwrap_or_default(),
    )
    .await?;
    Ok(Json(json!({ "id": id })))
}

async fn edit(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
    Json(body): Json<PromptBody>,
) -> Result<StatusCode, ApiError> {
    person(&caller)?;
    check(&body, false)?;
    let done = sqlx::query(
        "UPDATE prompt_library SET title = coalesce(?, title), text = coalesce(?, text), kind = coalesce(?, kind),
           domain = coalesce(?, domain), workflow = coalesce(?, workflow), category = coalesce(?, category),
           negative_text = coalesce(?, negative_text), trigger = coalesce(?, trigger), parameters = coalesce(?, parameters), tags = coalesce(?, tags),
           favorite = coalesce(?, favorite), updated_at = ? WHERE id = ? AND user_id = ?",
    )
    .bind(body.title.as_deref().map(str::trim))
    .bind(body.text.as_deref().map(str::trim))
    .bind(&body.kind)
    .bind(&body.domain)
    .bind(&body.workflow)
    .bind(body.category.as_deref().map(str::trim))
    .bind(body.negative_text.as_deref())
    .bind(body.trigger.as_deref())
    .bind(body.parameters.map(|v| v.to_string()))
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
    state
        .hub
        .publish(caller.user_id, json!({ "type": "prompts_changed" }));
    Ok(StatusCode::NO_CONTENT)
}

async fn remove(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
    person(&caller)?;
    sqlx::query("DELETE FROM prompt_library WHERE id = ? AND user_id = ?")
        .bind(&id)
        .bind(caller.user_id)
        .execute(&state.db)
        .await?;
    state
        .hub
        .publish(caller.user_id, json!({ "type": "prompts_changed" }));
    Ok(StatusCode::NO_CONTENT)
}

async fn used(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
    person(&caller)?;
    sqlx::query("UPDATE prompt_library SET uses = uses + 1 WHERE id = ? AND user_id = ?")
        .bind(&id)
        .bind(caller.user_id)
        .execute(&state.db)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::testing::TestDb;

    #[tokio::test]
    async fn favorites_first_then_the_most_used() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0)")
            .await;
        let hub = Hub::default();
        let a = add(&db.pool, &hub, 1, "A", "cat", "image", &[])
            .await
            .unwrap();
        let b = add(&db.pool, &hub, 1, "B", "dog", "video", &["pets".into()])
            .await
            .unwrap();
        db.ok(&format!(
            "UPDATE prompt_library SET uses = 5 WHERE id = '{a}'"
        ))
        .await;
        db.ok(&format!(
            "UPDATE prompt_library SET favorite = 1 WHERE id = '{b}'"
        ))
        .await;
        let listed = list(&db.pool, 1, None).await.unwrap();
        assert_eq!(
            listed
                .iter()
                .map(|p| p["title"].as_str().unwrap())
                .collect::<Vec<_>>(),
            ["B", "A"]
        );
        assert_eq!(list(&db.pool, 1, Some("image")).await.unwrap().len(), 1);
        db.fails("UPDATE prompt_library SET kind = 'sound'").await;
        db.close().await;
    }
}
