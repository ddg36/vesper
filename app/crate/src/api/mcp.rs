// vesper as an MCP server (Streamable HTTP, JSON answers): an MCP client the
// person paired (Settings → Devices → MCP, a one-time code) lists vesper's
// tools and calls them. Every call goes through the same gate as Pi's
// (`tools::run`, scope `tool`, source `mcp`): the person's rules decide.
use std::{collections::HashMap, sync::LazyLock};

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::post;
use axum::{Json, Router};
use serde_json::{json, Value};

use super::ApiError;
use crate::core::sessions::Caller;
use crate::state::AppState;
use crate::tools;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/mcp/aurora/control", axum::routing::get(aurora_control))
        .route("/mcp/aurora/diagnostics", axum::routing::get(aurora_diagnostics))
        .route("/mcp/aurora/browser-check", axum::routing::get(aurora_browser_check))
        .route("/mcp/aurora/cdp-check", axum::routing::get(aurora_cdp_check))
        .route("/mcp/servers", axum::routing::get(servers).post(add_server))
        .route(
            "/mcp/servers/:id",
            axum::routing::patch(set_server).delete(remove_server),
        )
        .route("/mcp/servers/:id/refresh", post(refresh_server))
        .route(
            "/mcp/servers/:id/tools/:name",
            axum::routing::patch(set_tool),
        )
}

async fn aurora_control(
    caller: Caller,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    Ok(Json(json!({
        "ok": true,
        "response": {
            "structuredContent": {
                "transport": "native-rust",
                "mcp": crate::core::integrations::status().await.map_err(integration_error)?,
                "aurora_hub": crate::extension::aurora_hub_connected(caller.user_id),
            },
        },
    })))
}

fn integration_error(error: String) -> ApiError {
    ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, error)
}

async fn aurora_diagnostics(caller: Caller) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let host = crate::core::integrations::status().await.map_err(integration_error)?;
    let connected = crate::extension::aurora_hub_connected(caller.user_id);
    let status = match (host.enabled, host.running) {
        (_, true) => "connected",
        (true, false) => "unavailable",
        (false, false) => "disabled",
    };
    Ok(Json(json!({
        "mcp": { "status": status, "tool_count": tools::aurora_tools().count() },
        "extension": { "status": if connected { "connected" } else { "disconnected" } },
    })))
}

// Explicit read-only probes, isolated to the signed-in person's browser workspace.
async fn aurora_browser_check(caller: Caller) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let params = json!({"owner": format!("vesper-{}", caller.session_id)});
    let result = crate::extension::command(
        caller.user_id, "workspace_tabs", params, std::time::Duration::from_secs(8),
    ).await;
    Ok(Json(match result {
        Ok(data) if data["tabs"].is_array() => json!({
            "status": "ready",
            "workspace_tabs": data["tabs"].as_array().map_or(0, Vec::len),
        }),
        Err(error) if error == "extension.not_connected" => json!({"status": "aurora_not_available"}),
        _ => json!({"status": "unverified"}),
    }))
}

async fn aurora_cdp_check(caller: Caller) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let params = json!({"owner": format!("vesper-{}", caller.session_id)});
    let result = crate::extension::command(
        caller.user_id, "vesper_cdp_status", params, std::time::Duration::from_secs(8),
    ).await;
    let status = match result {
        Ok(data) if data["connected"] == true => "connected",
        Ok(data) if data["connected"] == false => "disconnected",
        Err(error) if error == "extension.not_connected" => "aurora_not_available",
        _ => "unverified",
    };
    Ok(Json(json!({"status": status})))
}

// ── The person's MCP servers (client side, crate::mcp): app / sidebar only.

fn person(caller: &Caller) -> Result<(), ApiError> {
    if crate::core::auth::LOGIN_CLIENTS.contains(&caller.client.as_str()) {
        Ok(())
    } else {
        Err(crate::core::auth::AuthError::Forbidden.into())
    }
}

async fn servers(
    State(state): State<AppState>,
    caller: Caller,
) -> Result<Json<Vec<Value>>, ApiError> {
    person(&caller)?;
    let rows: Vec<(String, String, String, Option<String>, String, Option<String>, Option<String>, String, bool, Option<String>, Option<i64>)> = sqlx::query_as(
        "SELECT id, name, transport, command, args, cwd, url, env_keys, enabled, last_error, connected_at FROM mcp_servers WHERE user_id = ? ORDER BY name",
    )
    .bind(caller.user_id)
    .fetch_all(&state.db)
    .await?;
    let mut out = vec![];
    for (
        id,
        name,
        transport,
        command,
        args,
        cwd,
        url,
        env_keys,
        enabled,
        last_error,
        connected_at,
    ) in rows
    {
        let tools: Vec<(String, String, String, bool)> = sqlx::query_as("SELECT name, description, risk, enabled FROM mcp_tools WHERE server_id = ? ORDER BY name")
            .bind(&id)
            .fetch_all(&state.db)
            .await?;
        out.push(json!({
            "id": id, "name": name, "transport": transport, "command": command,
            "args": serde_json::from_str::<Value>(&args).unwrap_or_default(), "cwd": cwd, "url": url,
            "env_keys": serde_json::from_str::<Value>(&env_keys).unwrap_or_default(),
            "env_file": crate::mcp::env_file(caller.user_id, &name),
            "enabled": enabled, "last_error": last_error, "connected_at": connected_at,
            "tools": tools.into_iter().map(|(n, d, r, e)| json!({ "name": n, "description": d, "risk": r, "enabled": e })).collect::<Vec<_>>(),
        }));
    }
    Ok(Json(out))
}

#[derive(serde::Deserialize)]
struct NewServer {
    name: String,
    transport: String,
    command: Option<String>,
    #[serde(default)]
    args: Vec<String>,
    cwd: Option<String>,
    url: Option<String>,
    #[serde(default)]
    env_keys: Vec<String>,
}

async fn add_server(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<NewServer>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let bad = |code: &str| ApiError::new(StatusCode::BAD_REQUEST, code.to_owned());
    let name = body.name.trim().to_lowercase();
    if name.is_empty()
        || name.len() > 40
        || !name
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-')
    {
        return Err(bad("mcp.bad_name"));
    }
    if body
        .env_keys
        .iter()
        .any(|k| k.is_empty() || !k.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_'))
    {
        return Err(bad("mcp.bad_env_key"));
    }
    let (command, url) = match body.transport.as_str() {
        "stdio" => (
            Some(
                body.command
                    .as_deref()
                    .map(str::trim)
                    .filter(|c| !c.is_empty())
                    .ok_or_else(|| bad("mcp.no_command"))?
                    .to_owned(),
            ),
            None,
        ),
        "http" => {
            let url = body.url.as_deref().map(str::trim).unwrap_or_default();
            if !(url.starts_with("http://") || url.starts_with("https://")) {
                return Err(bad("mcp.no_url"));
            }
            (None, Some(url.to_owned()))
        }
        _ => return Err(bad("mcp.bad_transport")),
    };
    let id = uuid::Uuid::new_v4().to_string();
    let now = crate::core::now_ms();
    sqlx::query("INSERT INTO mcp_servers (id, user_id, name, transport, command, args, cwd, url, env_keys, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(&id)
        .bind(caller.user_id)
        .bind(&name)
        .bind(&body.transport)
        .bind(&command)
        .bind(serde_json::to_string(&body.args).unwrap_or_default())
        .bind(body.cwd.as_deref().map(str::trim).filter(|c| !c.is_empty()))
        .bind(&url)
        .bind(serde_json::to_string(&body.env_keys).unwrap_or_default())
        .bind(now)
        .bind(now)
        .execute(&state.db)
        .await
        .map_err(|e| if e.to_string().contains("UNIQUE") { bad("mcp.name_taken") } else { ApiError::internal(e) })?;
    state
        .hub
        .publish(caller.user_id, json!({ "type": "mcp_changed" }));
    // Pi registers its tools when it loads: idle Pis reload to see the change.
    state.pi.reload_all().await;
    Ok(Json(json!({ "id": id })))
}

#[derive(serde::Deserialize)]
struct Switch {
    enabled: Option<bool>,
    risk: Option<String>,
}

async fn set_server(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
    Json(body): Json<Switch>,
) -> Result<StatusCode, ApiError> {
    person(&caller)?;
    let enabled = body
        .enabled
        .ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "mcp.nothing_to_change"))?;
    let done = sqlx::query(
        "UPDATE mcp_servers SET enabled = ?, updated_at = ? WHERE id = ? AND user_id = ?",
    )
    .bind(enabled)
    .bind(crate::core::now_ms())
    .bind(&id)
    .bind(caller.user_id)
    .execute(&state.db)
    .await?;
    if done.rows_affected() == 0 {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "mcp.not_found"));
    }
    if !enabled {
        crate::mcp::disconnect(&id).await;
    }
    state
        .hub
        .publish(caller.user_id, json!({ "type": "mcp_changed" }));
    // Pi registers its tools when it loads: idle Pis reload to see the change.
    state.pi.reload_all().await;
    Ok(StatusCode::NO_CONTENT)
}

async fn remove_server(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
    person(&caller)?;
    let done = sqlx::query("DELETE FROM mcp_servers WHERE id = ? AND user_id = ?")
        .bind(&id)
        .bind(caller.user_id)
        .execute(&state.db)
        .await?;
    if done.rows_affected() == 0 {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "mcp.not_found"));
    }
    crate::mcp::disconnect(&id).await;
    state
        .hub
        .publish(caller.user_id, json!({ "type": "mcp_changed" }));
    // Pi registers its tools when it loads: idle Pis reload to see the change.
    state.pi.reload_all().await;
    Ok(StatusCode::NO_CONTENT)
}

/// Starts (or restarts) the server and reads its tools again.
async fn refresh_server(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let server = crate::mcp::load(&state.db, caller.user_id, &id)
        .await?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "mcp.not_found"))?;
    let outcome = crate::mcp::refresh(&state.db, &server).await;
    state
        .hub
        .publish(caller.user_id, json!({ "type": "mcp_changed" }));
    // Pi registers its tools when it loads: idle Pis reload to see the change.
    state.pi.reload_all().await;
    match outcome {
        Ok(tools) => Ok(Json(json!({ "tools": tools }))),
        Err(err) => Err(ApiError::new(StatusCode::BAD_GATEWAY, err)),
    }
}

async fn set_tool(
    State(state): State<AppState>,
    caller: Caller,
    Path((id, name)): Path<(String, String)>,
    Json(body): Json<Switch>,
) -> Result<StatusCode, ApiError> {
    person(&caller)?;
    if body
        .risk
        .as_deref()
        .is_some_and(|r| !matches!(r, "low" | "medium" | "high"))
    {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "mcp.bad_risk"));
    }
    let done = sqlx::query(
        "UPDATE mcp_tools SET enabled = coalesce(?, enabled), risk = coalesce(?, risk)
         WHERE server_id = (SELECT id FROM mcp_servers WHERE id = ? AND user_id = ?) AND name = ?",
    )
    .bind(body.enabled)
    .bind(&body.risk)
    .bind(&id)
    .bind(caller.user_id)
    .bind(&name)
    .execute(&state.db)
    .await?;
    if done.rows_affected() == 0 {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "mcp.not_found"));
    }
    state
        .hub
        .publish(caller.user_id, json!({ "type": "mcp_changed" }));
    // Pi registers its tools when it loads: idle Pis reload to see the change.
    state.pi.reload_all().await;
    Ok(StatusCode::NO_CONTENT)
}

const PROTOCOL: &str = "2025-11-25";
const WORKSPACE_INSTRUCTIONS: &str = "workspace.instructions";

/// One JSON-RPC message; notifications (no id) get no answer.
pub(crate) async fn handle(state: &AppState, caller: &Caller, message: Value) -> Option<Value> {
    let id = message.get("id").cloned()?;
    let params = message.get("params").cloned().unwrap_or(json!({}));
    let result = match message["method"].as_str().unwrap_or("") {
        "initialize" => Ok(json!({
            "protocolVersion": params["protocolVersion"].as_str()
                .filter(|version| matches!(*version, "2025-06-18" | "2025-11-25")).unwrap_or(PROTOCOL),
            "serverInfo": { "name": "vesper", "version": env!("CARGO_PKG_VERSION") },
            "capabilities": { "tools": { "listChanged": false }, "prompts": {}, "resources": {} },
            "instructions": concat!(
                "vesper's tools: notes of the person's scratchpad, web search and fetch, and a browser workspace. ",
                "The person's permission rules decide every call. A call may wait for their answer. ",
                "Start project tasks by calling workspace.instructions. When a workspace is configured, ",
                "the tool provides the project's instructions and relative file and shell paths use the selected folder."
            ),
        })),
        "ping" => Ok(json!({})),
        "resources/list" => Ok(resource_list()),
        "resources/templates/list" => Ok(json!({"resourceTemplates": []})),
        "resources/read" => read_resource(state, caller, &params).await,
        "prompts/list" => Ok(crate::mcp::prompts::list()),
        "prompts/get" => crate::mcp::prompts::get(&params),
        "tools/list" => Ok(json!({ "tools": catalog() })),
        "tools/call" => Ok(call(state, caller, &params).await),
        "notifications/publish" => {
            let event_id = params["event_id"].as_i64().unwrap_or(0);
            let task_id = params["task_id"].as_str().unwrap_or("");
            let status = params["state"].as_str().unwrap_or("");
            if event_id <= 0 || task_id.is_empty() || task_id.len() > 128 || !["completed", "failed"].contains(&status) {
                Err((-32602, "invalid notification payload".to_string()))
            } else {
                let output = params["output"].as_str().unwrap_or("");
                let output: String = output.chars().take(900).collect();
                let fallback = format!("Subagent {task_id} {status}: {output}");
                let dedup = format!("aurora:subagent:{task_id}:{event_id}");
                let notice = crate::core::notifications::NewNotification {
                    user_id: caller.user_id,
                    level: if status == "failed" { "problem" } else { "info" },
                    kind: "subagent",
                    message_key: "notification.subagent",
                    params: json!({"task_id":task_id, "state":status, "output":output}),
                    fallback_text: &fallback,
                    approval_id: None,
                    actions: json!([]),
                    link: None,
                    dedup_key: Some(&dedup),
                };
                match crate::core::notifications::notify(&state.db, &state.hub, notice).await {
                    Ok(notification_id) => Ok(json!({"ok":true,"notification_id":notification_id})),
                    Err(_) => Err((-32000, "notification storage failed".to_string())),
                }
            }
        },
        other => Err((-32601, format!("method not found: {other}"))),
    };
    Some(match result {
        Ok(result) => json!({ "jsonrpc": "2.0", "id": id, "result": result }),
        Err((code, message)) => {
            json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
        }
    })
}

/// A tool's answer as MCP content; a refusal or failure is `isError`, not a protocol error.
pub(super) async fn call(state: &AppState, caller: &Caller, params: &Value) -> Value {
    let name = canonical_tool_name(params["name"].as_str().unwrap_or_default());
    let args = match params.get("arguments") {
        None => json!({}),
        Some(args) if args.is_object() => args.clone(),
        Some(_) => return tool_failure("tool.invalid_arguments"),
    };
    let who = tools::Caller {
        user_id: caller.user_id,
        session_id: &caller.session_id,
        client: &caller.client,
        chat_id: None,
    };
    // The subscription-backed generator is reserved for an active Codex lane.
    if name == "codex.image_generate" {
        return tool_failure("codex.image_requires_codex_model");
    }
    let result = if name == "aurora_vesper_status" {
        Ok(json!({"ok":true,"connected":true,"transport":"native-rust","tools":tools::catalog().into_iter()
            .filter(|tool| tool["name"].as_str().is_some_and(bridge_tool)).collect::<Vec<_>>()}))
    } else if name == "aurora_vesper_call" || name.starts_with("vesper_scratchpad_") {
        vesper_bridge(state, &who, name, args).await
    } else if name == "pi-skill" {
        super::tools::run_pi_skill(state, &who, args).await
    } else if name == WORKSPACE_INSTRUCTIONS {
        workspace_instructions(state, &who, args).await
    } else if super::mcp_agents::handles(name) {
        super::mcp_agents::call(state, caller, name, args).await.map_err(ApiError::from)
    } else if let Some(name) = pi_tool_name(name) {
        let args = match pi_arguments(name, args) {
            Ok(args) => args,
            Err(error) => return tool_failure(&error),
        };
        super::tools::run_pi_tool_for_agent(state, &who, name, args, None).await
    } else {
        tools::run(&state.db, &state.hub, &who, name, args, None).await.map_err(ApiError::from)
    };
    match result {
        Ok(data) if data["content"].is_array() => {
            json!({ "content": data["content"], "isError": data["isError"] == true })
        }
        Ok(data) => {
            let text = data
                .as_str()
                .map(str::to_owned)
                .unwrap_or_else(|| serde_json::to_string_pretty(&data).unwrap_or_default());
            let mut answer =
                json!({ "content": [{ "type": "text", "text": text }], "isError": false });
            if data.is_object() {
                answer["structuredContent"] = data;
            }
            answer
        }
        Err(err) => {
            tool_failure(err.code())
        }
    }
}

/// The old gateway advertised underscore names for the Aurora and subagent namespaces.
pub(super) fn canonical_tool_name(name: &str) -> &str {
    if !name.starts_with("aurora_") && !name.starts_with("subagent_") {
        return name;
    }
    static OLD_NAMES: LazyLock<HashMap<String, &'static str>> = LazyLock::new(|| {
        tools::aurora_tools().map(|tool| tool.name)
            .chain(super::mcp_agents::AGENT_COMMANDS.iter().map(|(name, _)| *name))
            .filter(|name| name.contains('.'))
            .map(|name| (name.replace('.', "_"), name))
            .collect()
    });
    OLD_NAMES.get(name).copied().unwrap_or(name)
}

fn tool_failure(error: &str) -> Value {
    json!({"content":[{"type":"text","text":error}],"isError":true})
}

const RESOURCES: &[(&str, &str, &str)] = &[
    ("aurora://tools", "Aurora tool registry", ""),
    ("aurora://services", "Vesper and Aurora Hub status", "aurora.services.health"),
    ("aurora://workspace/files", "Workspace files", "ls"),
    ("aurora://workspace/instructions", "Workspace instructions", WORKSPACE_INSTRUCTIONS),
    ("aurora://productividad/capturas", "Saved captures", "captures.list"),
    ("aurora://productividad/tasks", "Productivity tasks", "tasks.list"),
    ("aurora://productividad/prices", "Saved price watches", "aurora.price.list"),
];

async fn workspace_instructions(
    state: &AppState, who: &tools::Caller<'_>, args: Value,
) -> Result<Value, ApiError> {
    if !args.as_object().is_some_and(|args| args.is_empty()) {
        return Err(tools::ToolError::Invalid("workspace.instructions takes no arguments".into()).into());
    }
    let selected = crate::core::mcp_workspace::resolve(&state.db, who.user_id).await
        .map_err(|error| match error {
            crate::core::mcp_workspace::Error::Invalid => ApiError::new(StatusCode::CONFLICT, error.to_string()),
            crate::core::mcp_workspace::Error::Db(source) => ApiError::internal(source),
        })?;
    let Some(cwd) = selected else {
        return Ok(json!({"workspace":null,"files":[],"truncated":false}));
    };
    let gate = tools::Gate {
        scope: "mcp",
        resource: cwd.display().to_string(),
        risk: "low",
        confirm: false,
        persist_result: false,
        timeout: std::time::Duration::from_secs(35),
    };
    Ok(tools::run_gated(&state.db, &state.hub, who, WORKSPACE_INSTRUCTIONS, args, None, gate,
        |_| crate::mcp::instructions::read(&state.pi, who.user_id, cwd)).await?)
}

fn resource_list() -> Value {
    let resources: Vec<_> = RESOURCES.iter().map(|(uri, name, _)| json!({"uri":uri,"name":name,"mimeType":"application/json"})).collect();
    json!({"resources":resources})
}

pub(super) fn resource_tool(uri: &str) -> Option<&'static str> {
    RESOURCES.iter().find_map(|(candidate, _, tool)| (*candidate == uri && !tool.is_empty()).then_some(*tool))
}

async fn read_resource(state: &AppState, caller: &Caller, params: &Value) -> Result<Value, (i32, String)> {
    let uri = params["uri"].as_str().unwrap_or_default();
    let data = if uri == "aurora://tools" {
        json!({"tools":catalog()})
    } else if let Some(tool) = resource_tool(uri) {
        let result = call(state, caller, &json!({"name":tool,"arguments":{}})).await;
        if result["isError"] == true { return Err((-32002, "Resource unavailable".into())); }
        result.get("structuredContent").cloned().unwrap_or_else(|| result["content"].clone())
    } else {
        return Err((-32002, "Resource not found".into()));
    };
    Ok(json!({"contents":[{"uri":uri,"mimeType":"application/json","text":data.to_string()}]}))
}

fn pi_tool_name(name: &str) -> Option<&str> {
    if name == "tgrep" { return Some("tgrep"); }
    super::tools::PI_TOOLS.contains(&name).then_some(name)
}

pub(super) fn catalog() -> Vec<Value> {
    let mut native: Vec<Value> = tools::catalog().into_iter().filter(|t|
        t["name"] != "codex.image_generate" && t["name"] != "aurora.services.health")
        .map(|tool| {
            json!({"name":tool["name"],"description":tool["description"],"inputSchema":tool["input_schema"]})
        })
        .collect();
    native.extend(super::tools::PI_TOOLS.into_iter().filter_map(|name| pi_contract(name)));
    native.extend(pi_contract("tgrep"));
    for tool in &mut native {
        if mcp_read_only_tool(tool["name"].as_str().unwrap_or_default()) {
            tool["annotations"] = json!({"readOnlyHint":true});
        }
    }
    native.extend([
        json!({"name":"pi-skill","description":"Discover and load Pi skills from the user's configured resources.",
            "inputSchema": pi_skill_schema()}),
        json!({"name":WORKSPACE_INSTRUCTIONS,"description":"Read the selected workspace's project instructions before working on it.",
            "inputSchema":{"type":"object","additionalProperties":false},"annotations":{"readOnlyHint":true}}),
    ]);
    // Retain old dispatch contracts for clients that cached them, but advertise
    // the actual native tools once. Legacy bridge calls remain permission-gated.
    native.extend(super::mcp_agents::catalog());
    native.sort_by_key(|tool| {
        let name = tool["name"].as_str().unwrap_or_default();
        tool_order(name)
    });
    native
}

// Only annotate audited operations that cannot mutate data or browser state.
// Host-side approvals still belong to the MCP client, never to this policy.
fn mcp_read_only_tool(name: &str) -> bool {
    matches!(name,
        "aurora.web.search" | "aurora.web.fetch" | "aurora.control.status"
        | "aurora.cdp.status" | "aurora.cdp.targets" | "aurora.cdp.call"
        | "aurora.cdp.batch" | "aurora.cdp.result" | "aurora.browser.sidepanel_screenshot"
        | "aurora.tabs.list" | "aurora.forms.inspect" | "aurora.price.list"
        | "aurora.browser.tabs" | "aurora.browser.read" | "aurora.browser.screenshot"
        | "aurora.browser.wait" | "aurora.bg_list" | "aurora.bg_notifications"
        | "aurora.process.status" | "aurora.process.output" | "aurora.task.status"
        | "web.search" | "web.fetch" | "notes.list" | "notes.read"
        | "notes.search" | "notes.current" | "terminal.list" | "terminal.read"
        | "tasks.list" | "captures.list" | "captures.read" | "clips.list"
        | "comfyui.status" | "comfyui.queue" | "comfyui.history" | "prompts.list"
        | "toolkit.forge_list" | "read" | "ls" | "find" | "grep" | "tgrep"
    )
}

#[cfg(test)]
mod mcp_read_only_metadata_tests {
    use super::*;

    #[test]
    fn read_only_hints_do_not_include_write_or_interactive_actions() {
        let tools = catalog();
        let hint = |name: &str| {
            tools.iter().find(|tool| tool["name"] == name)
                .unwrap_or_else(|| panic!("missing tool: {name}"))["annotations"]["readOnlyHint"] == true
        };
        for name in ["read", "ls", "tgrep", "aurora.tabs.list", "aurora.browser.read",
            "aurora.cdp.status", "aurora.control.status", "notes.read", "web.search"] {
            assert!(hint(name), "expected readOnlyHint for {name}");
        }
        for name in ["bash", "edit", "write", "aurora.browser.open",
            "aurora.browser.key_confirm", "aurora.forms.fill", "aurora.bg_bash",
            "notes.append", "tasks.update", "comfyui.interrupt"] {
            assert!(!hint(name), "write or interactive action declared read-only: {name}");
        }
    }
}

fn tool_order(name: &str) -> (u8, u8, String) {
    let (category, order) = match name {
        "aurora.tabs.list" => (0, 0),
        "aurora.browser.tabs" => (0, 1),
        "aurora.browser.open" => (0, 2),
        "aurora.browser.navigate" => (0, 3),
        "aurora.browser.read" => (0, 4),
        "aurora.browser.screenshot" => (0, 5),
        "aurora.browser.click" => (0, 6),
        name if name.starts_with("aurora.browser.") => (0, 10),
        name if name.starts_with("aurora.forms.") || name.starts_with("aurora.capture.")
            || name.starts_with("aurora.youtube.") || name.starts_with("aurora.meeting.")
            || name == "aurora.tabs.archive" => (1, 0),
        name if name.starts_with("web.") || name.starts_with("aurora.web.") => (2, 0),
        "read" => (3, 0), "ls" => (3, 1), "find" => (3, 2), "tgrep" => (3, 3),
        "grep" => (3, 4), "edit" => (3, 5), "write" => (3, 6),
        "bash" => (4, 0),
        name if name.starts_with("terminal.") || name.starts_with("aurora.process.")
            || name.starts_with("aurora.bg_") => (4, 1),
        name if name.starts_with("notes.") => (5, 0),
        name if name.starts_with("tasks.") || name.starts_with("capture.")
            || name.starts_with("captures.") || name.starts_with("clips.")
            || name.starts_with("aurora.price.") || name.starts_with("aurora.research.")
            || name.starts_with("aurora.tasks.") || name.starts_with("aurora.clipboard.") => (6, 0),
        name if name.starts_with("aurora.agent.") || name.starts_with("subagent.")
            || name.starts_with("aurora.task.") => (7, 0),
        name if name.starts_with("comfyui.") || name.starts_with("prompts.") => (8, 0),
        "ui_studio" => (9, 0),
        name if name.starts_with("toolkit.") => (10, 0),
        name if name.starts_with("aurora.cdp.") => (11, 0),
        _ => (12, 0),
    };
    (category, order, name.to_owned())
}

pub(super) fn pi_skill_schema() -> Value {
    json!({"type":"object","additionalProperties":false,"properties":{
        "action":{"type":"string","enum":["list","describe","load"]},
        "name":{"type":"string","maxLength":128},"query":{"type":"string","maxLength":256},
    }})
}

const SCRATCHPAD_ALIASES: &[(&str, &str, bool)] = &[
    ("vesper_scratchpad_list", "notes.list", false),
    ("vesper_scratchpad_current", "notes.current", false),
    ("vesper_scratchpad_read", "notes.read", false),
    ("vesper_scratchpad_search", "notes.search", false),
    ("vesper_scratchpad_append", "notes.append", true),
    ("vesper_scratchpad_update_block", "notes.update_block", true),
    ("vesper_scratchpad_set_task", "notes.set_task", true),
    ("vesper_scratchpad_move_block", "notes.move_block", true),
    ("vesper_scratchpad_delete_block", "notes.delete_block", true),
    ("vesper_scratchpad_update_row", "notes.update_row", true),
    ("vesper_scratchpad_draw", "notes.draw", true),
    ("vesper_scratchpad_grid", "notes.grid", true),
];

fn bridge_tool(name: &str) -> bool {
    let prefix = name.split_once('.').map(|(prefix, _)| prefix);
    matches!(prefix, Some("notes" | "tasks" | "capture" | "captures" | "clips" | "web" | "comfyui"))
}

async fn vesper_bridge(
    state: &AppState, who: &tools::Caller<'_>, name: &str, args: Value,
) -> Result<Value, ApiError> {
    let (target, arguments, confirm) = if name == "aurora_vesper_call" {
        let target = args["tool"].as_str().filter(|name| bridge_tool(name)).ok_or(tools::ToolError::NotFound)?;
        (target, args.get("arguments").cloned().unwrap_or(json!({})), true)
    } else {
        let &(_, target, confirm) = SCRATCHPAD_ALIASES.iter().find(|(alias, _, _)| *alias == name)
            .ok_or(tools::ToolError::NotFound)?;
        (target, args.clone(), confirm)
    };
    if confirm {
        tools::run_with_confirmation(&state.db, &state.hub, who, target, arguments).await.map_err(Into::into)
    } else {
        tools::run(&state.db, &state.hub, who, target, arguments, None).await.map_err(Into::into)
    }
}

fn pi_contract(name: &str) -> Option<Value> {
    let path = json!({"type":"string","maxLength":4096});
    let text = json!({"type":"string","maxLength":500000});
    let limit = json!({"type":"integer","minimum":1,"maximum":2000});
    let (description, required, properties) = match name {
        "read" => ("Read a workspace file or image. Offset starts at one.", vec!["path"],
            json!({"path":path,"offset":{"type":"integer","minimum":1},"limit":limit,"line_start":{"type":"integer","minimum":1},"line_end":{"type":"integer","minimum":1}})),
        "write" => ("Write or create a workspace file.", vec!["path","content"], json!({"path":path,"content":text})),
        "edit" => ("Apply exact replacements in a workspace file.", vec!["path"], json!({"path":path,
            "edits":{"type":"array","items":{"type":"object","required":["oldText","newText"],"additionalProperties":false,
                "properties":{"oldText":text,"newText":text}}},"old_string":text,"new_string":text})),
        "bash" => ("Run a shell command in the workspace subject to Pi's permission rules.", vec!["command"],
            json!({"command":{"type":"string","minLength":1,"maxLength":32000},"timeout":{"type":"integer","minimum":1,"maximum":900}})),
        "grep" | "tgrep" => ("Find text in the workspace and return matching file paths and lines.", vec!["pattern"],
            json!({"pattern":text,"path":path,"glob":path,"limit":limit,"max_results":limit,
                "literal":{"type":"boolean"},"ignoreCase":{"type":"boolean"},"context":{"type":"integer","minimum":0,"maximum":12}})),
        "find" => ("Find workspace paths by glob.", vec!["pattern"], json!({"pattern":path,"path":path,"limit":limit})),
        "ls" => ("List a workspace directory.", vec![], json!({"path":path,"limit":limit})),
        _ => return None,
    };
    let description = if name == "tgrep" {
        "Search file contents with indexed tgrep; falls back to grep only when tgrep is unavailable."
    } else { description };
    Some(json!({"name":name,"description":description,"inputSchema":{
        "type":"object","additionalProperties":false,"required":required,"properties":properties,
    }}))
}

fn pi_arguments(name: &str, mut args: Value) -> Result<Value, String> {
    let contract = pi_contract(name).ok_or("tool.not_found")?;
    tools::schema::validate(&contract["inputSchema"], &args, "arguments")?;
    let fields = args.as_object_mut().ok_or("tool.invalid_arguments")?;
    if name == "read" {
        let first = fields.remove("line_start").and_then(|v| v.as_u64()).or_else(|| fields.get("offset").and_then(Value::as_u64)).unwrap_or(1);
        fields.insert("offset".into(), json!(first));
        if let Some(last) = fields.remove("line_end").and_then(|v| v.as_u64()) {
            let count = last.checked_sub(first).ok_or("tool.invalid_arguments")?;
            fields.insert("limit".into(), json!((count + 1).min(2000)));
        }
    } else if name == "edit" && !fields.contains_key("edits") {
        let before = fields.remove("old_string").ok_or("tool.invalid_arguments")?;
        let after = fields.remove("new_string").ok_or("tool.invalid_arguments")?;
        fields.insert("edits".into(), json!([{"oldText":before,"newText":after}]));
    } else if matches!(name, "grep" | "tgrep") {
        if let Some(maximum) = fields.remove("max_results") { fields.entry("limit").or_insert(maximum); }
    }
    Ok(args)
}
