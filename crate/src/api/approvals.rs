// Pending approvals of the caller, answered from any of their devices.
use axum::extract::{Path, State};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::json;

use super::ApiError;
use crate::core::approvals::{self, Approval};
use crate::core::auth::{AuthError, LOGIN_CLIENTS};
use crate::core::{audit, permissions};
use crate::core::sessions::Caller;
use crate::state::AppState;

pub fn routes() -> Router<AppState> {
    Router::new().route("/approvals", get(list)).route("/approvals/:id", post(answer))
}

async fn list(State(state): State<AppState>, caller: Caller) -> Result<Json<Vec<Approval>>, ApiError> {
    Ok(Json(approvals::list_pending(&state.db, caller.user_id).await?))
}

#[derive(Deserialize)]
struct Answer {
    approved: bool,
    /// "Always" / "never": the answer also becomes a rule for this capability.
    #[serde(default)]
    remember: bool,
}

async fn answer(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
    Json(answer): Json<Answer>,
) -> Result<Json<Approval>, ApiError> {
    // ponytail: only the person's own app clients answer, so Pi or a paired
    // tool can never approve its own request; widen when vscode shows approvals.
    if !LOGIN_CLIENTS.contains(&caller.client.as_str()) {
        return Err(AuthError::Forbidden.into());
    }
    let mut approval = approvals::resolve(&state.db, &id, caller.user_id, answer.approved).await?;
    if answer.remember {
        if let Some(request) = permissions::request_of(&approval) {
            let rule = permissions::remember(&state.db, &request, answer.approved).await?;
            sqlx::query("UPDATE approvals SET permission_id = ? WHERE id = ?").bind(&rule).bind(&approval.id).execute(&state.db).await?;
            approval.permission_id = Some(rule);
        }
    }
    let detail = json!({ "approval_id": approval.id, "action": approval.action, "status": approval.status, "remembered": approval.permission_id });
    audit::record(&state.db, caller.user_id, Some(&caller.session_id), "approval.answered", &caller.client, &detail)
        .await?;
    state.hub.publish(caller.user_id, json!({ "type": "approval_resolved", "approval": approval }));
    Ok(Json(approval))
}
