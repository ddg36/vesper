// Notification center for the person's own clients: open alerts, mark one
// read, dismiss one. Every change wakes the user's other devices.
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde_json::{json, Value};

use super::ApiError;
use crate::core::auth::{AuthError, LOGIN_CLIENTS};
use crate::core::notifications::{self, Notification};
use crate::core::sessions::Caller;
use crate::state::AppState;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/notifications", get(list))
        .route("/notifications/:id/read", post(read))
        .route("/notifications/:id/dismiss", post(dismiss))
}

fn person(caller: &Caller) -> Result<(), ApiError> {
    if LOGIN_CLIENTS.contains(&caller.client.as_str()) { Ok(()) } else { Err(AuthError::Forbidden.into()) }
}

async fn list(State(state): State<AppState>, caller: Caller) -> Result<Json<Vec<Notification>>, ApiError> {
    person(&caller)?;
    Ok(Json(notifications::list_open(&state.db, caller.user_id).await?))
}

async fn read(state: State<AppState>, caller: Caller, id: Path<String>) -> Result<Json<Value>, ApiError> {
    change(state, caller, id, true).await
}

async fn dismiss(state: State<AppState>, caller: Caller, id: Path<String>) -> Result<Json<Value>, ApiError> {
    change(state, caller, id, false).await
}

async fn change(State(state): State<AppState>, caller: Caller, Path(id): Path<String>, read: bool) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    if !notifications::update(&state.db, caller.user_id, &id, read).await? {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "notification.not_found"));
    }
    state.hub.publish(caller.user_id, json!({ "type": "notifications_changed" }));
    Ok(Json(json!({ "ok": true })))
}
