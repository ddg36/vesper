// Notification center for the person's own clients: open alerts, mark one
// read, dismiss one. Every change wakes the user's other devices. A local
// process that read system.token (vesper's local agent, pi-vesper-agent) can
// also tell a person something: `local`.
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};

use super::auth::System;
use super::ApiError;
use crate::core::auth::{AuthError, LOGIN_CLIENTS};
use crate::core::notifications::{self, NewNotification, Notification};
use crate::core::sessions::Caller;
use crate::state::AppState;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/notifications", get(list))
        .route("/notifications/:id/read", post(read))
        .route("/notifications/:id/dismiss", post(dismiss))
        .route("/notifications/local", post(local))
        .route("/pi/quiet", get(quiet))
}

/// For local agents (system token): is a chat using its Pi now, and since when is everything quiet.
async fn quiet(State(state): State<AppState>, _: System) -> Json<Value> {
    let (busy, quiet_ms) = state.pi.quiet();
    Json(json!({ "busy": busy, "quiet_ms": quiet_ms }))
}

fn person(caller: &Caller) -> Result<(), ApiError> {
    if LOGIN_CLIENTS.contains(&caller.client.as_str()) {
        Ok(())
    } else {
        Err(AuthError::Forbidden.into())
    }
}

async fn list(
    State(state): State<AppState>,
    caller: Caller,
) -> Result<Json<Vec<Notification>>, ApiError> {
    person(&caller)?;
    Ok(Json(
        notifications::list_open(&state.db, caller.user_id).await?,
    ))
}

async fn read(
    state: State<AppState>,
    caller: Caller,
    id: Path<String>,
) -> Result<Json<Value>, ApiError> {
    change(state, caller, id, true).await
}

async fn dismiss(
    state: State<AppState>,
    caller: Caller,
    id: Path<String>,
) -> Result<Json<Value>, ApiError> {
    change(state, caller, id, false).await
}

async fn change(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
    read: bool,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    if !notifications::update(&state.db, caller.user_id, &id, read).await? {
        return Err(ApiError::new(
            StatusCode::NOT_FOUND,
            "notification.not_found",
        ));
    }
    state
        .hub
        .publish(caller.user_id, json!({ "type": "notifications_changed" }));
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
struct LocalBody {
    user: String,
    level: String,
    title: String,
    text: String,
    /// Same key = the same open alert, updated and counted (a run's progress).
    dedup: Option<String>,
}

/// A local process tells a person something (its own words, not an i18n key).
async fn local(
    State(state): State<AppState>,
    _: System,
    Json(body): Json<LocalBody>,
) -> Result<Json<Value>, ApiError> {
    if !["action", "problem", "info"].contains(&body.level.as_str()) {
        return Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            "notifications.bad_level",
        ));
    }
    let user: Option<(i64,)> = sqlx::query_as("SELECT id FROM users WHERE name = ?")
        .bind(body.user.trim())
        .fetch_optional(&state.db)
        .await?;
    let Some((user_id,)) = user else {
        return Err(ApiError::new(
            StatusCode::NOT_FOUND,
            "notifications.no_user",
        ));
    };
    let title: String = body.title.chars().take(120).collect();
    let text: String = body.text.chars().take(600).collect();
    let fallback = format!("{title}: {text}");
    let id = notifications::notify(
        &state.db,
        &state.hub,
        NewNotification {
            user_id,
            level: &body.level,
            kind: "local_agent",
            message_key: "notification.local_agent",
            params: json!({ "title": title, "text": text }),
            fallback_text: &fallback,
            approval_id: None,
            actions: json!([]),
            link: None,
            dedup_key: body.dedup.as_deref(),
        },
    )
    .await?;
    Ok(Json(json!({ "id": id })))
}
