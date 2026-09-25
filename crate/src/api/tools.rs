// Built-in tools over HTTP: the catalog for any signed-in client, runs for
// agents (Pi through its lane's VESPER_TOKEN; the browser extension for the
// web AIs it relays; later MCP, VS Code). Gate, validation and records live
// in crate::tools. The extension may also run Pi's own tools (bash, read,
// edit...): Pi runs them in the user's chat-less lane (`run-tool` of the
// vesper Pi extension), gated like the ones Pi's model asks for.
use axum::extract::{Path, State};
use std::time::Duration;

use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};

use super::permissions::lane_chat;
use super::ApiError;
use crate::core::sessions::Caller;
use crate::core::{paths, permissions};
use crate::pi::control;
use crate::state::AppState;
use crate::tools::{self, ToolError};

pub fn routes() -> Router<AppState> {
    Router::new().route("/tools", get(list)).route("/tools/:name/run", post(run))
}

/// vesper's tools and the caller's MCP tools (`mcp.<server>.<tool>`).
async fn list(State(state): State<AppState>, caller: Caller) -> Result<Json<Vec<Value>>, ApiError> {
    let mut all = tools::catalog();
    all.extend(crate::mcp::catalog(&state.db, caller.user_id).await?);
    all.extend(crate::features::toolkit::forge::catalog(&state.db, caller.user_id).await?);
    Ok(Json(all))
}

#[derive(Deserialize)]
struct RunBody {
    #[serde(default)]
    arguments: Value,
    request_id: Option<String>,
}

async fn run(State(state): State<AppState>, caller: Caller, Path(name): Path<String>, Json(body): Json<RunBody>) -> Result<Json<Value>, ApiError> {
    let chat_id = if caller.client == "pi" { lane_chat(&state, &caller.session_id).await? } else { None };
    let who = tools::Caller { user_id: caller.user_id, session_id: &caller.session_id, client: &caller.client, chat_id };
    let arguments = if body.arguments.is_null() { json!({}) } else { body.arguments };
    let data = if PI_TOOLS.contains(&name.as_str()) {
        run_pi_tool(&state, &who, &name, arguments, body.request_id.as_deref()).await?
    } else if name.starts_with("mcp.") {
        run_mcp_tool(&state, &who, &name, arguments, body.request_id.as_deref()).await?
    } else if name.starts_with("forge.") {
        run_forge_tool(&state, &who, &name, arguments, body.request_id.as_deref()).await?
    } else {
        tools::run(&state.db, &state.hub, &who, &name, arguments, body.request_id.as_deref()).await?
    };
    Ok(Json(json!({ "ok": true, "data": data })))
}

pub(super) const PI_TOOLS: [&str; 7] = ["read", "bash", "edit", "write", "grep", "find", "ls"];
const PI_TOOL_TIMEOUT: Duration = Duration::from_secs(16 * 60);

/// A relayed web AI asks for one of Pi's tools: scope `pi` and
/// `pi_tool_risk`, the same rules as Pi's model; `{content, details,
/// isError}` as Pi's tool returned it.
pub(super) async fn run_pi_tool(state: &AppState, who: &tools::Caller<'_>, name: &str, args: Value, request_id: Option<&str>) -> Result<Value, ApiError> {
    if who.client != "extension" {
        return Err(ToolError::ClientNotAllowed.into());
    }
    if !args.is_object() {
        return Err(ToolError::Invalid("arguments must be an object".into()).into());
    }
    let workspace = paths::user_workspace(&state.db, &paths::data_dir(), who.user_id)
        .await
        .map_err(ApiError::internal)?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "auth.user_not_found"))?;
    let (risk, resource) = permissions::pi_tool_risk(name, &args, &workspace);
    let gate = tools::Gate { scope: "pi", risk, resource, timeout: PI_TOOL_TIMEOUT };
    let (pi, user_id, tool, call_id) = (state.pi.clone(), who.user_id, name.to_owned(), request_id.map(str::to_owned));
    let run = move |args: Value| async move {
        let lane = pi.lane(user_id, None).await.map_err(|e| e.to_string())?;
        let command = json!({ "tool": tool, "args": args, "callId": call_id });
        control::run(&lane, "run-tool", command, PI_TOOL_TIMEOUT).await.map_err(|e| e.to_string())
    };
    Ok(tools::run_gated(&state.db, &state.hub, who, name, args, request_id, gate, run).await?)
}

const MCP_TIMEOUT: Duration = Duration::from_secs(5 * 60);

/// One of the person's MCP tools: scope `mcp`, the tool's risk (from the
/// server's hints, or what the person set), resource = its arguments.
pub(super) async fn run_mcp_tool(state: &AppState, who: &tools::Caller<'_>, name: &str, args: Value, request_id: Option<&str>) -> Result<Value, ApiError> {
    let (server, risk) = crate::mcp::resolve(&state.db, who.user_id, name).await?.ok_or(ToolError::NotFound)?;
    let risk: &'static str = match risk.as_str() { "low" => "low", "high" => "high", _ => "medium" };
    let resource = crate::core::truncate_chars(&args.to_string(), 500).to_owned();
    let gate = tools::Gate { scope: "mcp", risk, resource, timeout: MCP_TIMEOUT };
    let tool = crate::mcp::split_name(name).map(|(_, t)| t.to_owned()).unwrap_or_default();
    Ok(tools::run_gated(&state.db, &state.hub, who, name, args, request_id, gate, move |args| async move { crate::mcp::call(&server, &tool, args).await }).await?)
}

/// One of the person's active forge tools: its arguments checked against its
/// schema, scope `forge` at the version's risk, run in the sandbox.
pub(super) async fn run_forge_tool(state: &AppState, who: &tools::Caller<'_>, name: &str, args: Value, request_id: Option<&str>) -> Result<Value, ApiError> {
    use crate::features::toolkit::forge;
    let (dir, manifest, risk) = forge::active(&state.db, who.user_id, name).await?.ok_or(ToolError::NotFound)?;
    tools::schema::validate(&manifest["input_schema"], &args, "arguments").map_err(ToolError::Invalid)?;
    let workspace = paths::user_workspace(&state.db, &paths::data_dir(), who.user_id)
        .await
        .map_err(ApiError::internal)?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "auth.user_not_found"))?;
    let risk: &'static str = match risk.as_str() { "low" => "low", "high" => "high", _ => "medium" };
    let resource = crate::core::truncate_chars(&args.to_string(), 500).to_owned();
    let gate = tools::Gate { scope: "forge", risk, resource, timeout: Duration::from_secs(130) };
    Ok(tools::run_gated(&state.db, &state.hub, who, name, args, request_id, gate, move |args| async move { forge::execute(&dir, &manifest, &workspace, &args).await }).await?)
}

impl From<ToolError> for ApiError {
    fn from(err: ToolError) -> Self {
        let status = match err {
            ToolError::Approval(err) => return err.into(),
            ToolError::Db(err) => return Self::internal(err),
            ToolError::NotFound => StatusCode::NOT_FOUND,
            ToolError::ClientNotAllowed | ToolError::Denied => StatusCode::FORBIDDEN,
            ToolError::Invalid(_) => StatusCode::BAD_REQUEST,
            ToolError::RequestReused | ToolError::InProgress => StatusCode::CONFLICT,
            ToolError::Failed(_) => StatusCode::BAD_GATEWAY,
        };
        Self::new(status, err.to_string())
    }
}
