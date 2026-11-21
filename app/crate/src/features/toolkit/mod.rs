// Toolkit tab: the tools vesper gives its agents (the catalog: built-in, MCP,
// forge) and the Tool Forge (forge.rs), where the person and agents write
// new ones. Mirror of ui/src/modules/toolkit/. Routes under /api/toolkit/.

pub mod forge;

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::api::ApiError;
use crate::core::auth::{AuthError, LOGIN_CLIENTS};
use crate::core::paths;
use crate::core::sessions::Caller;
use crate::features::Feature;
use crate::state::AppState;
use forge::ForgeError;

pub struct ToolkitFeature;

impl Feature for ToolkitFeature {
    fn id(&self) -> &'static str {
        "toolkit"
    }

    fn routes(&self) -> Router<AppState> {
        Router::new()
            .route("/toolkit/forge", get(list).post(create))
            .route("/toolkit/forge/:id/code", get(code))
            .route("/toolkit/forge/:id/test", post(test))
            .route("/toolkit/forge/:id/approve", post(approve))
            .route("/toolkit/forge/:id/retire", post(retire))
    }
}

impl From<ForgeError> for ApiError {
    fn from(err: ForgeError) -> Self {
        let status = match err {
            ForgeError::Db(err) => return ApiError::internal(err),
            ForgeError::NotFound => StatusCode::NOT_FOUND,
            ForgeError::Exists => StatusCode::CONFLICT,
            ForgeError::NoSandbox => StatusCode::SERVICE_UNAVAILABLE,
            ForgeError::Io(_) => StatusCode::INTERNAL_SERVER_ERROR,
            _ => StatusCode::BAD_REQUEST,
        };
        ApiError::new(status, err.to_string())
    }
}

fn person(caller: &Caller) -> Result<(), ApiError> {
    if LOGIN_CLIENTS.contains(&caller.client.as_str()) {
        Ok(())
    } else {
        Err(AuthError::Forbidden.into())
    }
}

async fn workspace(state: &AppState, user_id: i64) -> Result<std::path::PathBuf, ApiError> {
    paths::user_workspace(&state.db, &paths::data_dir(), user_id)
        .await
        .map_err(ApiError::internal)?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "auth.user_not_found"))
}

async fn list(State(state): State<AppState>, caller: Caller) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let mut catalog = crate::tools::catalog();
    catalog.extend(crate::mcp::catalog(&state.db, caller.user_id).await?);
    catalog.extend(forge::catalog(&state.db, caller.user_id).await?);
    Ok(Json(
        json!({ "sandbox": forge::sandbox_available(), "versions": forge::list(&state.db, caller.user_id).await?, "catalog": catalog }),
    ))
}

#[derive(Deserialize)]
struct Draft {
    manifest: Value,
    code: String,
}

async fn create(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<Draft>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let id = forge::create(
        &state.db,
        caller.user_id,
        &caller.session_id,
        &body.manifest,
        &body.code,
    )
    .await?;
    state
        .hub
        .publish(caller.user_id, json!({ "type": "forge_changed" }));
    Ok(Json(json!({ "id": id })))
}

async fn code(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let (manifest, code) = forge::code(&state.db, caller.user_id, &id).await?;
    Ok(Json(json!({ "manifest": manifest, "code": code })))
}

async fn test(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let ws = workspace(&state, caller.user_id).await?;
    let report = forge::test(&state.db, caller.user_id, &id, &ws).await?;
    state
        .hub
        .publish(caller.user_id, json!({ "type": "forge_changed" }));
    Ok(Json(report))
}

#[derive(Deserialize)]
struct Approval {
    confirmation: String,
}

/// Only the person, from their app, typing `name@version`: an agent never approves its own code.
async fn approve(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
    Json(body): Json<Approval>,
) -> Result<StatusCode, ApiError> {
    person(&caller)?;
    forge::approve(
        &state.db,
        caller.user_id,
        &caller.session_id,
        &id,
        body.confirmation.trim(),
    )
    .await?;
    crate::core::audit::record(
        &state.db,
        caller.user_id,
        Some(&caller.session_id),
        "forge.approve",
        &caller.client,
        &json!({ "version": id }),
    )
    .await?;
    state
        .hub
        .publish(caller.user_id, json!({ "type": "forge_changed" }));
    state.pi.reload_all().await;
    Ok(StatusCode::NO_CONTENT)
}

async fn retire(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
    person(&caller)?;
    forge::retire(&state.db, caller.user_id, &id).await?;
    state
        .hub
        .publish(caller.user_id, json!({ "type": "forge_changed" }));
    state.pi.reload_all().await;
    Ok(StatusCode::NO_CONTENT)
}
