// Local companion integration switches and real process readiness.
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{extract::State, Json, Router};
use crate::core::integrations::{self, Settings, Status};
use crate::core::ngrok;
use crate::core::sessions::Caller;
use crate::state::AppState;
use super::ApiError;

pub fn routes() -> Router<AppState> {
    Router::new().route("/integrations", get(current).put(update))
        .route("/integrations/retry", axum::routing::post(retry))
        .route("/integrations/ngrok", get(tunnel_status).put(tunnel_update))
        .route("/integrations/extension", get(extension_status))
        .route("/integrations/codex", post(connect_codex))
        .route("/integrations/mcp-token", post(create_mcp_token))
        .route("/integrations/chatgpt-link", post(create_chatgpt_link))
        .route("/integrations/grok-link", post(create_grok_link))
}
fn authorized(caller: &Caller) -> Result<(), ApiError> {
    if crate::core::auth::LOGIN_CLIENTS.contains(&caller.client.as_str()) {
        Ok(())
    } else {
        Err(ApiError::new(StatusCode::FORBIDDEN, "auth.forbidden"))
    }
}
fn error(err: String) -> ApiError { ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, err) }

async fn connect_codex(
    State(state): State<AppState>, caller: Caller,
) -> Result<Json<serde_json::Value>, ApiError> {
    if caller.client != "app" {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "auth.forbidden"));
    }
    #[cfg(windows)]
    if cfg!(feature = "desktop") && integrations::is_packaged() {
        use crate::core::codex_mcp::{self, ConnectError};
        let connection = codex_mcp::connect(&state.db, caller.user_id).await.map_err(|error| {
            let status = match error {
                ConnectError::Endpoint | ConnectError::Conflict => StatusCode::CONFLICT,
                _ => StatusCode::INTERNAL_SERVER_ERROR,
            };
            ApiError::new(status, error.to_string())
        })?;
        state.hub.publish(caller.user_id, serde_json::json!({"type":"devices_changed"}));
        return Ok(Json(serde_json::json!(connection)));
    }
    let _ = state;
    Err(ApiError::new(StatusCode::NOT_IMPLEMENTED, "integrations.codex_windows_only"))
}

async fn extension_status(caller: Caller) -> Result<Json<serde_json::Value>, ApiError> {
    authorized(&caller)?;
    Ok(Json(serde_json::json!({
        "aurora_hub": crate::extension::aurora_hub_connected(caller.user_id),
    })))
}

async fn create_mcp_token(
    State(state): State<AppState>, caller: Caller,
) -> Result<Json<serde_json::Value>, ApiError> {
    authorized(&caller)?;
    if !integrations::load().map_err(error)?.enabled {
        return Err(ApiError::new(StatusCode::CONFLICT, "integrations.enable_mcp_first"));
    }
    let session = crate::core::sessions::create(&state.db, caller.user_id, "mcp", None, None).await?;
    state.hub.publish(caller.user_id, serde_json::json!({"type":"devices_changed"}));
    Ok(Json(serde_json::json!({"token":session.token})))
}

async fn create_chatgpt_link(
    State(state): State<AppState>, caller: Caller,
) -> Result<Json<serde_json::Value>, ApiError> {
    create_oauth_link(&state, &caller, crate::core::mcp_oauth::Client::ChatGpt).await
}
async fn create_grok_link(
    State(state): State<AppState>, caller: Caller,
) -> Result<Json<serde_json::Value>, ApiError> {
    create_oauth_link(&state, &caller, crate::core::mcp_oauth::Client::Grok).await
}
async fn create_oauth_link(
    state: &AppState, caller: &Caller, client: crate::core::mcp_oauth::Client,
) -> Result<Json<serde_json::Value>, ApiError> {
    authorized(caller)?;
    let issuer = integrations::chatgpt_issuer().await.map_err(|reason| {
        if reason == "integrations.chatgpt_disabled" {
            ApiError::new(StatusCode::CONFLICT, reason)
        } else {
            error(reason)
        }
    })?;
    let code = crate::core::mcp_oauth::issue_link(&state.db, caller.user_id, &issuer, client).await?;
    Ok(Json(serde_json::json!({ "code": code })))
}

async fn tunnel_status(caller: Caller) -> Result<Json<ngrok::Status>, ApiError> {
    authorized(&caller)?;
    ngrok::status().await.map(Json).map_err(error)
}

async fn tunnel_update(
    State(state): State<AppState>, caller: Caller, Json(body): Json<ngrok::Update>,
) -> Result<Json<ngrok::Status>, ApiError> {
    authorized(&caller)?;
    integrations::update_tunnel(&state, body).await.map(Json).map_err(error)
}

async fn current(caller: Caller) -> Result<Json<Status>, ApiError> {
    authorized(&caller)?;
    integrations::status().await.map(Json).map_err(error)
}
async fn update(State(state): State<AppState>, caller: Caller, Json(settings): Json<Settings>) -> Result<Json<Status>, ApiError> {
    authorized(&caller)?;
    integrations::update(&state, settings).await.map(Json).map_err(error)
}
async fn retry(State(state): State<AppState>, caller: Caller) -> Result<Json<Status>, ApiError> {
    authorized(&caller)?;
    integrations::reconcile(&state).await.map(Json).map_err(error)
}
