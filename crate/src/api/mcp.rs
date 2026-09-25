// vesper as an MCP server (Streamable HTTP, JSON answers): an MCP client the
// person paired (Settings → Devices → MCP, a one-time code) lists vesper's
// tools and calls them. Every call goes through the same gate as Pi's
// (`tools::run`, scope `tool`, source `mcp`): the person's rules decide.
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::post;
use axum::{Json, Router};
use serde_json::{json, Value};

use super::ApiError;
use crate::core::sessions::Caller;
use crate::state::AppState;
use crate::tools;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/mcp", post(rpc))
        .route("/mcp/servers", axum::routing::get(servers).post(add_server))
        .route("/mcp/servers/:id", axum::routing::patch(set_server).delete(remove_server))
        .route("/mcp/servers/:id/refresh", post(refresh_server))
        .route("/mcp/servers/:id/tools/:name", axum::routing::patch(set_tool))
}

// ── The person's MCP servers (client side, crate::mcp): app / sidebar only.

fn person(caller: &Caller) -> Result<(), ApiError> {
    if crate::core::auth::LOGIN_CLIENTS.contains(&caller.client.as_str()) { Ok(()) } else { Err(crate::core::auth::AuthError::Forbidden.into()) }
}

async fn servers(State(state): State<AppState>, caller: Caller) -> Result<Json<Vec<Value>>, ApiError> {
    person(&caller)?;
    let rows: Vec<(String, String, String, Option<String>, String, Option<String>, Option<String>, String, bool, Option<String>, Option<i64>)> = sqlx::query_as(
        "SELECT id, name, transport, command, args, cwd, url, env_keys, enabled, last_error, connected_at FROM mcp_servers WHERE user_id = ? ORDER BY name",
    )
    .bind(caller.user_id)
    .fetch_all(&state.db)
    .await?;
    let mut out = vec![];
    for (id, name, transport, command, args, cwd, url, env_keys, enabled, last_error, connected_at) in rows {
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

async fn add_server(State(state): State<AppState>, caller: Caller, Json(body): Json<NewServer>) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let bad = |code: &str| ApiError::new(StatusCode::BAD_REQUEST, code.to_owned());
    let name = body.name.trim().to_lowercase();
    if name.is_empty() || name.len() > 40 || !name.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-') {
        return Err(bad("mcp.bad_name"));
    }
    if body.env_keys.iter().any(|k| k.is_empty() || !k.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')) {
        return Err(bad("mcp.bad_env_key"));
    }
    let (command, url) = match body.transport.as_str() {
        "stdio" => (Some(body.command.as_deref().map(str::trim).filter(|c| !c.is_empty()).ok_or_else(|| bad("mcp.no_command"))?.to_owned()), None),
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
    state.hub.publish(caller.user_id, json!({ "type": "mcp_changed" }));
    // Pi registers its tools when it loads: idle Pis reload to see the change.
    state.pi.reload_all().await;
    Ok(Json(json!({ "id": id })))
}

#[derive(serde::Deserialize)]
struct Switch {
    enabled: Option<bool>,
    risk: Option<String>,
}

async fn set_server(State(state): State<AppState>, caller: Caller, Path(id): Path<String>, Json(body): Json<Switch>) -> Result<StatusCode, ApiError> {
    person(&caller)?;
    let enabled = body.enabled.ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "mcp.nothing_to_change"))?;
    let done = sqlx::query("UPDATE mcp_servers SET enabled = ?, updated_at = ? WHERE id = ? AND user_id = ?")
        .bind(enabled).bind(crate::core::now_ms()).bind(&id).bind(caller.user_id).execute(&state.db).await?;
    if done.rows_affected() == 0 {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "mcp.not_found"));
    }
    if !enabled {
        crate::mcp::disconnect(&id).await;
    }
    state.hub.publish(caller.user_id, json!({ "type": "mcp_changed" }));
    // Pi registers its tools when it loads: idle Pis reload to see the change.
    state.pi.reload_all().await;
    Ok(StatusCode::NO_CONTENT)
}

async fn remove_server(State(state): State<AppState>, caller: Caller, Path(id): Path<String>) -> Result<StatusCode, ApiError> {
    person(&caller)?;
    let done = sqlx::query("DELETE FROM mcp_servers WHERE id = ? AND user_id = ?").bind(&id).bind(caller.user_id).execute(&state.db).await?;
    if done.rows_affected() == 0 {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "mcp.not_found"));
    }
    crate::mcp::disconnect(&id).await;
    state.hub.publish(caller.user_id, json!({ "type": "mcp_changed" }));
    // Pi registers its tools when it loads: idle Pis reload to see the change.
    state.pi.reload_all().await;
    Ok(StatusCode::NO_CONTENT)
}

/// Starts (or restarts) the server and reads its tools again.
async fn refresh_server(State(state): State<AppState>, caller: Caller, Path(id): Path<String>) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let server = crate::mcp::load(&state.db, caller.user_id, &id).await?.ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "mcp.not_found"))?;
    let outcome = crate::mcp::refresh(&state.db, &server).await;
    state.hub.publish(caller.user_id, json!({ "type": "mcp_changed" }));
    // Pi registers its tools when it loads: idle Pis reload to see the change.
    state.pi.reload_all().await;
    match outcome {
        Ok(tools) => Ok(Json(json!({ "tools": tools }))),
        Err(err) => Err(ApiError::new(StatusCode::BAD_GATEWAY, err)),
    }
}

async fn set_tool(State(state): State<AppState>, caller: Caller, Path((id, name)): Path<(String, String)>, Json(body): Json<Switch>) -> Result<StatusCode, ApiError> {
    person(&caller)?;
    if body.risk.as_deref().is_some_and(|r| !matches!(r, "low" | "medium" | "high")) {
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
    state.hub.publish(caller.user_id, json!({ "type": "mcp_changed" }));
    // Pi registers its tools when it loads: idle Pis reload to see the change.
    state.pi.reload_all().await;
    Ok(StatusCode::NO_CONTENT)
}

const PROTOCOL: &str = "2025-06-18";

async fn rpc(State(state): State<AppState>, caller: Caller, Json(body): Json<Value>) -> Result<Response, ApiError> {
    if caller.client != "mcp" {
        return Err(crate::core::auth::AuthError::Forbidden.into());
    }
    if let Value::Array(batch) = body {
        let mut answers = vec![];
        for message in batch {
            if let Some(answer) = handle(&state, &caller, message).await {
                answers.push(answer);
            }
        }
        return Ok(if answers.is_empty() { StatusCode::ACCEPTED.into_response() } else { Json(Value::Array(answers)).into_response() });
    }
    Ok(match handle(&state, &caller, body).await {
        Some(answer) => Json(answer).into_response(),
        None => StatusCode::ACCEPTED.into_response(),
    })
}

/// One JSON-RPC message; notifications (no id) get no answer.
async fn handle(state: &AppState, caller: &Caller, message: Value) -> Option<Value> {
    let id = message.get("id").cloned()?;
    let params = message.get("params").cloned().unwrap_or(json!({}));
    let result = match message["method"].as_str().unwrap_or("") {
        "initialize" => Ok(json!({
            "protocolVersion": params["protocolVersion"].as_str().unwrap_or(PROTOCOL),
            "serverInfo": { "name": "vesper", "version": env!("CARGO_PKG_VERSION") },
            "capabilities": { "tools": { "listChanged": false } },
            "instructions": "vesper's tools: notes of the person's scratchpad, web search and fetch, and a browser workspace. The person's permission rules decide every call; a call may wait for their answer.",
        })),
        "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({ "tools": tools::catalog().into_iter().map(|t| json!({
            "name": t["name"], "description": t["description"], "inputSchema": t["input_schema"],
        })).collect::<Vec<_>>() })),
        "tools/call" => Ok(call(state, caller, &params).await),
        other => Err((-32601, format!("method not found: {other}"))),
    };
    Some(match result {
        Ok(result) => json!({ "jsonrpc": "2.0", "id": id, "result": result }),
        Err((code, message)) => json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } }),
    })
}

/// A tool's answer as MCP content; a refusal or failure is `isError`, not a protocol error.
async fn call(state: &AppState, caller: &Caller, params: &Value) -> Value {
    let name = params["name"].as_str().unwrap_or_default();
    let args = if params["arguments"].is_object() { params["arguments"].clone() } else { json!({}) };
    let who = tools::Caller { user_id: caller.user_id, session_id: &caller.session_id, client: &caller.client, chat_id: None };
    match tools::run(&state.db, &state.hub, &who, name, args, None).await {
        Ok(data) if data["content"].is_array() => json!({ "content": data["content"], "isError": false }),
        Ok(data) => {
            let text = data.as_str().map(str::to_owned).unwrap_or_else(|| serde_json::to_string_pretty(&data).unwrap_or_default());
            let mut answer = json!({ "content": [{ "type": "text", "text": text }], "isError": false });
            if data.is_object() {
                answer["structuredContent"] = data;
            }
            answer
        }
        Err(err) => json!({ "content": [{ "type": "text", "text": err.to_string() }], "isError": true }),
    }
}
