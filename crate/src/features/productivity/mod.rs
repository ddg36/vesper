// Productivity tab (Aurora's productividad): captured pages, tasks, clips.
// Mirror of ui/src/modules/productivity/. Storage in store.rs; the agents'
// side in tools/productivity.rs. Routes under /api/productivity/.

pub mod store;

use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::routing::{get, patch};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::api::ApiError;
use crate::core::auth::{AuthError, LOGIN_CLIENTS};
use crate::core::sessions::Caller;
use crate::features::Feature;
use crate::state::AppState;

pub struct ProductivityFeature;

impl Feature for ProductivityFeature {
    fn id(&self) -> &'static str {
        "productivity"
    }

    fn name(&self) -> &'static str {
        "Productivity"
    }

    fn routes(&self) -> Router<AppState> {
        Router::new()
            .route("/productivity/captures", get(list_captures).post(add_capture))
            .route("/productivity/captures/:id", get(read_capture).delete(remove_capture))
            .route("/productivity/captures/browser", axum::routing::post(browser_capture))
            .route("/productivity/tasks", get(list_tasks).post(add_task))
            .route("/productivity/tasks/:id", patch(set_task).delete(remove_task))
            .route("/productivity/clips", get(list_clips).post(add_clip))
            .route("/productivity/clips/:id", axum::routing::delete(remove_clip))
    }
}

fn person(caller: &Caller) -> Result<(), ApiError> {
    if LOGIN_CLIENTS.contains(&caller.client.as_str()) { Ok(()) } else { Err(AuthError::Forbidden.into()) }
}

fn found(ok: bool) -> Result<StatusCode, ApiError> {
    if ok { Ok(StatusCode::NO_CONTENT) } else { Err(ApiError::new(StatusCode::NOT_FOUND, "productivity.not_found")) }
}

async fn list_captures(State(state): State<AppState>, caller: Caller) -> Result<Json<Vec<Value>>, ApiError> {
    person(&caller)?;
    Ok(Json(store::captures(&state.db, caller.user_id, 200).await?))
}

#[derive(Deserialize)]
struct CaptureBody {
    #[serde(default)]
    title: String,
    url: Option<String>,
    #[serde(default)]
    content: String,
}

/// A note written by hand as a capture (the browser's come through capture.save).
async fn add_capture(State(state): State<AppState>, caller: Caller, Json(body): Json<CaptureBody>) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    if body.content.trim().is_empty() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "productivity.empty"));
    }
    let id = store::save_capture(&state.db, &state.hub, caller.user_id, "note", body.title.trim(), body.url.as_deref(), "", &body.content, &json!({})).await?;
    Ok(Json(json!({ "id": id })))
}

#[derive(Deserialize)]
struct BrowserCapture {
    #[serde(default)]
    tipo: String,
    #[serde(default)]
    content: String,
    #[serde(default)]
    tab: Value,
}

/// A page the person captured with the browser extension (its popup / side panel).
async fn browser_capture(State(state): State<AppState>, caller: Caller, Json(body): Json<BrowserCapture>) -> Result<Json<Value>, ApiError> {
    if caller.client != "extension" && !LOGIN_CLIENTS.contains(&caller.client.as_str()) {
        return Err(AuthError::Forbidden.into());
    }
    if body.content.trim().is_empty() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "productivity.empty"));
    }
    let kind = if body.tipo == "youtube" { "youtube" } else { "page" };
    let id = store::save_capture(&state.db, &state.hub, caller.user_id, kind, body.tab["title"].as_str().unwrap_or_default(), body.tab["url"].as_str(), "", &body.content, &json!({})).await?;
    Ok(Json(json!({ "id": id })))
}

async fn read_capture(State(state): State<AppState>, caller: Caller, Path(id): Path<String>) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    store::read_capture(&state.db, caller.user_id, &id).await?.map(Json).ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "productivity.not_found"))
}

async fn remove_capture(State(state): State<AppState>, caller: Caller, Path(id): Path<String>) -> Result<StatusCode, ApiError> {
    person(&caller)?;
    found(store::delete_capture(&state.db, &state.hub, caller.user_id, &id).await?)
}

#[derive(Deserialize)]
struct StatusQuery {
    status: Option<String>,
}

async fn list_tasks(State(state): State<AppState>, caller: Caller, Query(q): Query<StatusQuery>) -> Result<Json<Vec<Value>>, ApiError> {
    person(&caller)?;
    Ok(Json(store::tasks(&state.db, caller.user_id, q.status.as_deref()).await?))
}

#[derive(Deserialize)]
struct TaskBody {
    title: String,
    #[serde(default)]
    description: String,
    url: Option<String>,
    priority: Option<String>,
}

async fn add_task(State(state): State<AppState>, caller: Caller, Json(body): Json<TaskBody>) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let title = body.title.trim();
    let priority = body.priority.as_deref().unwrap_or("normal");
    if title.is_empty() || title.chars().count() > 300 || !store::PRIORITIES.contains(&priority) {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "productivity.bad_task"));
    }
    let task = store::NewTask { title, description: body.description.trim(), url: body.url.as_deref(), priority, capture_id: None };
    Ok(Json(json!({ "id": store::add_task(&state.db, &state.hub, caller.user_id, task).await? })))
}

async fn set_task(State(state): State<AppState>, caller: Caller, Path(id): Path<String>, Json(patch): Json<Value>) -> Result<StatusCode, ApiError> {
    person(&caller)?;
    let bad_status = patch["status"].as_str().is_some_and(|s| !store::STATUSES.contains(&s));
    let bad_priority = patch["priority"].as_str().is_some_and(|p| !store::PRIORITIES.contains(&p));
    if bad_status || bad_priority {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "productivity.bad_task"));
    }
    found(store::update_task(&state.db, &state.hub, caller.user_id, &id, &patch).await?)
}

async fn remove_task(State(state): State<AppState>, caller: Caller, Path(id): Path<String>) -> Result<StatusCode, ApiError> {
    person(&caller)?;
    found(store::delete_task(&state.db, &state.hub, caller.user_id, &id).await?)
}

async fn list_clips(State(state): State<AppState>, caller: Caller) -> Result<Json<Vec<Value>>, ApiError> {
    person(&caller)?;
    Ok(Json(store::clips(&state.db, caller.user_id, 200).await?))
}

#[derive(Deserialize)]
struct ClipBody {
    content: String,
    #[serde(default)]
    tags: Vec<String>,
    url: Option<String>,
}

async fn add_clip(State(state): State<AppState>, caller: Caller, Json(body): Json<ClipBody>) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    if body.content.trim().is_empty() || body.content.len() > 50_000 {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "productivity.empty"));
    }
    Ok(Json(json!({ "id": store::add_clip(&state.db, &state.hub, caller.user_id, &body.content, &body.tags, body.url.as_deref()).await? })))
}

async fn remove_clip(State(state): State<AppState>, caller: Caller, Path(id): Path<String>) -> Result<StatusCode, ApiError> {
    person(&caller)?;
    found(store::delete_clip(&state.db, &state.hub, caller.user_id, &id).await?)
}
