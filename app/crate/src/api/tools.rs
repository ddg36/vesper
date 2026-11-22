// Built-in tools over HTTP: the catalog for any signed-in client, runs for
// agents (Pi through its lane's VESPER_TOKEN; the browser extension for the
// web AIs it relays; later MCP, VS Code). Gate, validation and records live
// in crate::tools. The extension may also run Pi's own tools (bash, read,
// edit...): Pi runs them in the user's MCP workspace (`run-tool` of the
// vesper Pi extension), gated like the ones Pi's model asks for.
use axum::extract::{DefaultBodyLimit, Path, State};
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
use crate::pi::{control, LaneError};
use crate::state::AppState;
use crate::tools::{self, ToolError};

mod tgrep;

// Large Pi write/edit arguments are JSON request bodies, not read output.
// Preserve a bounded transport limit while allowing generated source files.
const TOOL_REQUEST_MAX_BYTES: usize = 32 * 1024 * 1024;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/tools", get(list))
        .route(
            "/tools/:name/run",
            post(run).layer(DefaultBodyLimit::max(TOOL_REQUEST_MAX_BYTES)),
        )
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

async fn run(
    State(state): State<AppState>,
    caller: Caller,
    Path(name): Path<String>,
    Json(body): Json<RunBody>,
) -> Result<Json<Value>, ApiError> {
    let chat_id = if caller.client == "pi" {
        lane_chat(&state, &caller.session_id).await?
    } else {
        None
    };
    // The subscription-powered image generator is exclusive to an active
    // Codex model in this chat's Pi lane; all other modes fail closed.
    // Never route a non-Codex request to ComfyUI or the paid Images API.
    if name == "codex.image_generate" {
        let forbidden = || ApiError::new(StatusCode::FORBIDDEN, "codex.image_requires_codex_model");
        if caller.client != "pi" {
            return Err(forbidden());
        }
        let id = chat_id.as_deref().ok_or_else(forbidden)?;
        let lane = state.pi.lane(caller.user_id, Some(id)).await.map_err(|_| forbidden())?;
        if !lane.process.is_alive().await {
            return Err(forbidden());
        }
        let active = lane.process.request(json!({"type": "get_state"}), Duration::from_secs(15))
            .await.map_err(|_| forbidden())?;
        if active["model"]["provider"] != "openai-codex"
            || active["model"]["id"].as_str().is_none_or(str::is_empty)
        {
            return Err(forbidden());
        }
    }
    let who = tools::Caller {
        user_id: caller.user_id,
        session_id: &caller.session_id,
        client: &caller.client,
        chat_id,
    };
    let arguments = if body.arguments.is_null() {
        json!({})
    } else {
        body.arguments
    };
    let data = if PI_TOOLS.contains(&name.as_str()) {
        run_pi_tool(&state, &who, &name, arguments, body.request_id.as_deref()).await?
    } else if name.starts_with("mcp.") {
        run_mcp_tool(&state, &who, &name, arguments, body.request_id.as_deref()).await?
    } else if let Some((aurora_tool, aurora_args)) = aurora_browser_alias(&name, arguments.clone()) {
        // Historical browser.* calls use the SAME Aurora MCP connection and
        // permission gate as the advertised mcp.aurora.* tools.
        run_mcp_tool(&state, &who, &aurora_tool, aurora_args, body.request_id.as_deref()).await?
    } else if name.starts_with("forge.") {
        run_forge_tool(&state, &who, &name, arguments, body.request_id.as_deref()).await?
    } else {
        tools::run(
            &state.db,
            &state.hub,
            &who,
            &name,
            arguments,
            body.request_id.as_deref(),
        )
        .await?
    };
    Ok(Json(json!({ "ok": true, "data": data })))
}

pub(super) const PI_TOOLS: [&str; 7] = ["read", "bash", "edit", "write", "grep", "find", "ls"];
const PI_TOOL_TIMEOUT: Duration = Duration::from_secs(16 * 60);

/// A relayed web AI asks for one of Pi's tools: scope `pi` and
/// `pi_tool_risk`, the same rules as Pi's model; `{content, details,
/// isError}` as Pi's tool returned it.
pub(super) async fn run_pi_tool(
    state: &AppState,
    who: &tools::Caller<'_>,
    name: &str,
    args: Value,
    request_id: Option<&str>,
) -> Result<Value, ApiError> {
    if who.client != "extension" {
        return Err(ToolError::ClientNotAllowed.into());
    }
    run_pi_tool_for_agent(state, who, name, args, request_id).await
}

pub(super) async fn run_pi_tool_for_agent(
    state: &AppState,
    who: &tools::Caller<'_>,
    name: &str,
    args: Value,
    request_id: Option<&str>,
) -> Result<Value, ApiError> {
    if !args.is_object() {
        return Err(ToolError::Invalid("arguments must be an object".into()).into());
    }
    // tgrep can run through grep as a fallback, but its MCP permission stays
    // attached to the tool the client actually selected.
    let permission_name = name;
    let prefer_tgrep = name == "tgrep";
    let name = if prefer_tgrep { "grep" } else { name };
    let workspace = state.pi.relay_workspace(who.user_id).await.map_err(relay_workspace_error)?;
    let (risk, resource) = permissions::pi_tool_risk(name, &args, &workspace);
    let gate = tools::Gate {
        scope: "pi",
        risk,
        resource,
        confirm: who.client == "mcp" && permissions::MCP_PI_CONFIRM_TOOLS.contains(&name),
        persist_result: true,
        timeout: PI_TOOL_TIMEOUT,
    };
    let (pi, user_id, tool, call_id) = (
        state.pi.clone(),
        who.user_id,
        name.to_owned(),
        request_id.map(str::to_owned),
    );
    let run = move |args: Value| async move {
        if prefer_tgrep {
            if let Some(result) = tgrep::search(&workspace, &args).await? {
                return Ok(result);
            }
        }
        let lane = pi.relay_lane(user_id, workspace).await.map_err(|e| e.to_string())?;
        let command = json!({ "tool": tool, "args": args, "callId": call_id });
        control::run(&lane, "run-tool", command, PI_TOOL_TIMEOUT)
            .await
            .map_err(|e| e.to_string())
    };
    Ok(tools::run_gated(
        &state.db, &state.hub, who, permission_name, args, request_id, gate, run,
    )
    .await?)
}

pub(super) async fn run_pi_skill(
    state: &AppState, who: &tools::Caller<'_>, args: Value,
) -> Result<Value, ApiError> {
    tools::schema::validate(&super::mcp::pi_skill_schema(), &args, "arguments")
        .map_err(ToolError::Invalid)?;
    let workspace = state.pi.relay_workspace(who.user_id).await.map_err(relay_workspace_error)?;
    let (pi, user_id) = (state.pi.clone(), who.user_id);
    let gate = tools::Gate { scope: "pi", risk: "low", resource: String::new(), confirm: false,
        persist_result: true, timeout: Duration::from_secs(35) };
    Ok(tools::run_gated(&state.db, &state.hub, who, "pi-skill", args, None, gate, |args| async move {
        let lane = pi.relay_lane(user_id, workspace).await.map_err(|error| error.to_string())?;
        let reply = control::run(&lane, "resources", json!({}), Duration::from_secs(15))
            .await.map_err(|error| error.to_string())?;
        let action = args["action"].as_str().unwrap_or("list");
        let name = args["name"].as_str().unwrap_or_default();
        let query = args["query"].as_str().unwrap_or_default().to_lowercase();
        let mut skills = Vec::new();
        for resource in reply["resources"].as_array().into_iter().flatten()
            .filter(|resource| resource["type"] == "skills" && resource["enabled"] == true).take(128)
        {
            let Some(path) = resource["path"].as_str().map(std::path::Path::new) else { continue; };
            let Some((skill, description, content)) = read_skill(path).await else { continue; };
            let mut item = json!({"name":skill,"description":description,"scope":resource["scope"]});
            if action == "list" {
                if skill.to_lowercase().contains(&query) || description.to_lowercase().contains(&query) {
                    skills.push(item);
                }
            } else if skill == name {
                if action == "load" { item["content"] = json!(content); }
                return Ok(item);
            }
        }
        if action == "list" { Ok(json!({"skills":skills})) } else { Err("pi.skill_not_found".into()) }
    }).await?)
}

fn relay_workspace_error(error: LaneError) -> ApiError {
    match error {
        LaneError::UserNotFound => ApiError::new(StatusCode::NOT_FOUND, "auth.user_not_found"),
        LaneError::McpWorkspace(crate::core::mcp_workspace::Error::Invalid) => {
            ApiError::new(StatusCode::CONFLICT, "mcp.workspace_invalid")
        }
        error => ApiError::internal(error),
    }
}

async fn read_skill(path: &std::path::Path) -> Option<(String, String, String)> {
    use tokio::io::AsyncReadExt;
    let file = tokio::fs::File::open(path).await.ok()?;
    if !file.metadata().await.ok()?.is_file() { return None; }
    let mut source = String::new();
    file.take(128 * 1024).read_to_string(&mut source).await.ok()?;
    let mut lines = source.lines();
    let front_matter = (lines.next() == Some("---")).then(|| lines.take_while(|line| *line != "---").collect::<Vec<_>>())?;
    let property = |field| front_matter.iter().find_map(|line| line.strip_prefix(field))
        .map(|value| value.trim().trim_matches(['\'', '"']).to_owned()).unwrap_or_default();
    let name = property("name:");
    if name.is_empty() { return None; }
    let description = property("description:");
    Some((name, description, source))
}

/// Compatibility for older Pi sessions which registered browser.* at boot.
/// New sessions see only the Aurora MCP catalog: one browser owner, one transport.
pub(super) fn aurora_browser_alias(name: &str, mut args: Value) -> Option<(String, Value)> {
    let tool = match name {
        "browser.tabs" => "aurora.browser.tabs",
        "browser.tab_list" => "aurora.tabs.list",
        "browser.capture_page" => "aurora.capture.page",
        "browser.youtube" => "aurora.youtube.capture",
        "browser.history" => {
            let action = args.get("action")?.as_str()?.to_owned();
            if !matches!(action.as_str(), "back" | "forward" | "reload") { return None; }
            args.as_object_mut()?.remove("action");
            return Some((format!("mcp.aurora.aurora.browser.{action}"), args));
        }
        other if other.starts_with("browser.") => {
            let action = other.strip_prefix("browser.")?;
            if !matches!(action, "open" | "close" | "read" | "click" | "click_confirm"
                | "type" | "hover" | "key" | "key_confirm" | "navigate" | "wait"
                | "zoom" | "screenshot" | "click_xy" | "click_xy_confirm" | "scroll") {
                return None;
            }
            return Some((format!("mcp.aurora.aurora.browser.{action}"), args));
        }
        _ => return None,
    };
    Some((format!("mcp.aurora.{tool}"), args))
}

const MCP_TIMEOUT: Duration = Duration::from_secs(5 * 60);

/// One of the person's MCP tools: scope `mcp`, the tool's risk (from the
/// server's hints, or what the person set), resource = its arguments.
pub(super) async fn run_mcp_tool(
    state: &AppState,
    who: &tools::Caller<'_>,
    name: &str,
    args: Value,
    request_id: Option<&str>,
) -> Result<Value, ApiError> {
    if let Some(native) = name.strip_prefix("mcp.aurora.").filter(|name| tools::get(name).is_some()) {
        return tools::run(&state.db, &state.hub, who, native, args, request_id).await.map_err(Into::into);
    }
    let (server, risk) = crate::mcp::resolve(&state.db, who.user_id, name)
        .await?
        .ok_or(ToolError::NotFound)?;
    let cwd = crate::mcp::effective_cwd(&state.db, &server).await
        .map_err(|error| relay_workspace_error(error.into()))?;
    let risk: &'static str = match risk.as_str() {
        "low" => "low",
        "high" => "high",
        _ => "medium",
    };
    let resource = crate::core::truncate_chars(&args.to_string(), 500).to_owned();
    let gate = tools::Gate {
        scope: "mcp",
        risk,
        confirm: false,
        persist_result: true,
        resource,
        timeout: MCP_TIMEOUT,
    };
    let tool = crate::mcp::split_name(name)
        .map(|(_, t)| t.to_owned())
        .unwrap_or_default();
    Ok(tools::run_gated(
        &state.db,
        &state.hub,
        who,
        name,
        args,
        request_id,
        gate,
        move |args| async move { crate::mcp::call(&server, cwd, &tool, args).await },
    )
    .await?)
}

/// One of the person's active forge tools: its arguments checked against its
/// schema, scope `forge` at the version's risk, run in the sandbox.
pub(super) async fn run_forge_tool(
    state: &AppState,
    who: &tools::Caller<'_>,
    name: &str,
    args: Value,
    request_id: Option<&str>,
) -> Result<Value, ApiError> {
    use crate::features::toolkit::forge;
    let (dir, manifest, risk) = forge::active(&state.db, who.user_id, name)
        .await?
        .ok_or(ToolError::NotFound)?;
    tools::schema::validate(&manifest["input_schema"], &args, "arguments")
        .map_err(ToolError::Invalid)?;
    let workspace = paths::user_workspace(&state.db, &paths::data_dir(), who.user_id)
        .await
        .map_err(ApiError::internal)?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "auth.user_not_found"))?;
    let risk: &'static str = match risk.as_str() {
        "low" => "low",
        "high" => "high",
        _ => "medium",
    };
    let resource = crate::core::truncate_chars(&args.to_string(), 500).to_owned();
    let gate = tools::Gate {
        scope: "forge",
        risk,
        confirm: false,
        persist_result: true,
        resource,
        timeout: Duration::from_secs(130),
    };
    Ok(tools::run_gated(
        &state.db,
        &state.hub,
        who,
        name,
        args,
        request_id,
        gate,
        move |args| async move { forge::execute(&dir, &manifest, &workspace, &args).await },
    )
    .await?)
}

#[cfg(test)]
mod browser_source_tests {
    use super::*;

    #[test]
    fn browser_tools_have_one_owner_and_legacy_aliases_share_aurora_mcp() {
        let local_names: Vec<_> = tools::catalog().into_iter()
            .filter_map(|tool| tool["name"].as_str().map(str::to_owned))
            .collect();
        assert!(local_names.iter().all(|name| !name.starts_with("browser.")));
        assert_eq!(
            aurora_browser_alias("browser.tabs", json!({})),
            Some(("mcp.aurora.aurora.browser.tabs".into(), json!({}))),
        );
        assert_eq!(
            aurora_browser_alias("browser.read", json!({"tab_id": 12})),
            Some(("mcp.aurora.aurora.browser.read".into(), json!({"tab_id": 12}))),
        );
        assert_eq!(
            aurora_browser_alias("browser.history", json!({"tab_id": 1, "action": "back"})),
            Some(("mcp.aurora.aurora.browser.back".into(), json!({"tab_id": 1}))),
        );
        assert!(aurora_browser_alias("browser.history", json!({"action": "execute"})).is_none());
        assert!(aurora_browser_alias("other.tool", json!({})).is_none());
    }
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
