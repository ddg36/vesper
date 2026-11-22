// Native MCP HTTP handler and the owner's remote tool policy.
use axum::extract::State;
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::{routing::{get, post}, Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::future::Future;
use std::sync::{Arc, Mutex};
use tokio::sync::watch;
use crate::core::{approvals, audit, now_ms, notifications, permissions};
use crate::core::sessions::Caller;
use crate::state::AppState;
use super::ApiError;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/mcp/gateway/access", get(access_status).patch(update_access))
        .route("/mcp/gateway/pi-permissions", get(pi_permissions).patch(update_pi_permission))
        .route("/mcp/gateway/connector-tools", get(connector_tools).patch(update_connector_tools))
}

/// The MCP listener has no application UI, login, or extension WebSocket router.
pub(crate) fn listener_router(state: AppState) -> Router {
    Router::new().route("/mcp", post(native_rpc)).with_state(NativeState {
        app: state.clone(),
        calls: Calls::default(),
    }).merge(super::mcp_oauth::routes().with_state(state))
}

#[derive(Clone)]
struct NativeState {
    app: AppState,
    calls: Calls,
}

#[derive(Clone, PartialEq, Eq, Hash)]
struct CallKey {
    session: String,
    id: String,
    arguments: [u8; 32],
}

type Reply = watch::Receiver<Option<Arc<Value>>>;

#[derive(Clone, Default)]
struct Calls(Arc<Mutex<HashMap<CallKey, Reply>>>);

impl Calls {
    fn submit<F>(&self, key: CallKey, run: F) -> Option<Reply>
    where F: Future<Output = Value> + Send + 'static {
        let mut active = self.0.lock().unwrap();
        active.retain(|_, reply| reply.has_changed().is_ok());
        if let Some(reply) = active.get(&key) {
            return Some(reply.clone());
        }
        // The Aurora transport also bounded the number of in-flight calls.
        if active.len() >= 160 {
            return None;
        }
        let (sender, reply) = watch::channel(None);
        let result = reply.clone();
        let calls = self.clone();
        active.insert(key.clone(), reply);
        tokio::spawn(async move {
            // An HTTP timeout or disconnect must not supersede an already accepted call.
            let response = run.await;
            let mut active = calls.0.lock().unwrap();
            sender.send_replace(Some(Arc::new(response)));
            active.remove(&key);
        });
        Some(result)
    }
}

async fn native_rpc(
    State(native): State<NativeState>, headers: HeaderMap, Json(message): Json<Value>,
) -> Result<Response, ApiError> {
    let state = native.app;
    if headers.contains_key(header::ORIGIN) {
        return Ok(StatusCode::FORBIDDEN.into_response());
    }
    let token = headers.get(header::AUTHORIZATION).and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "));
    let caller = match token {
        Some(token) if (1..=256).contains(&token.len()) => {
            crate::core::sessions::resolve(&state.db, token).await?
        }
        _ => None,
    };
    let Some(caller) = caller.filter(|caller| caller.client == "mcp") else {
        return Ok(unauthorized());
    };
    if let Some(issuer) = crate::core::mcp_oauth::audience(&state.db, &caller.session_id).await? {
        if crate::core::ngrok::oauth_issuer().ok().flatten().as_deref() != Some(&issuer) {
            return Ok(unauthorized());
        }
    }
    if !message.is_object() || message["jsonrpc"] != "2.0" || !message["method"].is_string() {
        return Ok(StatusCode::BAD_REQUEST.into_response());
    }
    if message["method"] == "notifications/publish" {
        return Ok(StatusCode::FORBIDDEN.into_response());
    }
    let Some(id) = message.get("id").cloned() else {
        return Ok(StatusCode::ACCEPTED.into_response());
    };
    if !id.is_string() && !id.is_i64() && !id.is_u64() {
        return Ok(StatusCode::BAD_REQUEST.into_response());
    }
    if message["method"] == "tools/call" {
        let params = &message["params"];
        if params.get("arguments").is_some_and(|args| !args.is_object()) {
            return Ok(Json(json!({"jsonrpc":"2.0", "id":id, "error":{
                "code":-32602, "message":"arguments must be an object",
            }})).into_response());
        }
        let name = params["name"].as_str().filter(|name| valid_tool_name(name));
        let Some(name) = name else { return Ok(StatusCode::BAD_REQUEST.into_response()); };
        let name = super::mcp::canonical_tool_name(name).to_owned();
        let identity = json!([name, params["arguments"].as_object().cloned().unwrap_or_default()]);
        let key = CallKey {
            session: caller.session_id.clone(),
            id: id.to_string(),
            arguments: Sha256::digest(identity.to_string()).into(),
        };
        let Some(mut reply) = native.calls.submit(key, async move {
            if !permitted_remote_tool(&state, &caller, &name).await {
                return json!({"content":[{"type":"text","text":"permission.denied"}], "isError":true});
            }
            super::mcp::call(&state, &caller, &message["params"]).await
        }) else {
            return Ok(Json(json!({"jsonrpc":"2.0", "id":id, "error":{
                "code":-32001, "message":"Too many active tool calls",
            }})).into_response());
        };
        let result = reply.wait_for(Option::is_some).await
            .ok().and_then(|value| (*value).clone());
        return Ok(Json(match result {
            Some(result) => json!({"jsonrpc":"2.0", "id":id, "result": *result}),
            None => json!({"jsonrpc":"2.0", "id":id, "error":{"code":-32603, "message":"Tool call ended unexpectedly"}}),
        }).into_response());
    } else if message["method"] == "resources/read" {
        if let Some(tool) = message["params"]["uri"].as_str().and_then(super::mcp::resource_tool) {
            if !permitted_remote_tool(&state, &caller, tool).await {
                return Ok(StatusCode::FORBIDDEN.into_response());
            }
        }
    }
    Ok(match super::mcp::handle(&state, &caller, message).await {
        Some(reply) => Json(reply).into_response(),
        None => StatusCode::ACCEPTED.into_response(),
    })
}

fn unauthorized() -> Response {
    let mut response = (StatusCode::UNAUTHORIZED, [(header::WWW_AUTHENTICATE, super::mcp_oauth::challenge())]).into_response();
    let proof = header::HeaderValue::from_str(crate::core::ngrok::INSTANCE_PROOF.as_str())
        .expect("UUID is a valid HTTP header");
    response.headers_mut().insert(crate::core::ngrok::PROOF_HEADER, proof);
    response
}

// The inbound MCP permission belongs to the signed-in owner; it never grants
// authentication. The existing gateway bearer check runs before this policy.
const REMOTE_RULE: &str = "mcp.remote.*";

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct AccessUpdate { decision: String }

async fn access_mode(state: &AppState, user_id: i64) -> Result<String, sqlx::Error> {
    let row: Option<(String,)> = sqlx::query_as(
        "SELECT decision FROM permissions WHERE user_id = ? AND scope = 'mcp'
         AND target = ? AND client = 'mcp' AND resource = '' AND risk = ''
         AND chat_id IS NULL LIMIT 1"
    ).bind(user_id).bind(REMOTE_RULE).fetch_optional(&state.db).await?;
    // Keep already paired clients operational until the owner changes the mode.
    Ok(row.map(|(value,)| value).unwrap_or_else(|| "allow".into()))
}

async fn access_status(
    State(state): State<AppState>, caller: Caller
) -> Result<Json<Value>, ApiError> {
    super::auth::person(&caller)?;
    let mode = access_mode(&state, caller.user_id).await?;
    let public = crate::core::ngrok::status().await.ok();
    let pending: (i64,) = sqlx::query_as(
        "SELECT count(*) FROM approvals WHERE user_id = ? AND status = 'pending'
         AND expires_at > ? AND json_extract(command, '$.client') = 'mcp'
         AND json_extract(command, '$.target') LIKE 'mcp.remote.%'"
    ).bind(caller.user_id).bind(now_ms()).fetch_one(&state.db).await?;
    Ok(Json(json!({
        "decision": mode,
        "requires_auth": true,
        "public_url": public.as_ref().map(|s| s.mcp_url.as_str()).unwrap_or(""),
        "tunnel_running": public.as_ref().is_some_and(|s| s.running),
        "pending": pending.0,
        "owner_verified": true,
    })))
}

async fn update_access(
    State(state): State<AppState>, caller: Caller, Json(body): Json<AccessUpdate>
) -> Result<Json<Value>, ApiError> {
    super::auth::person(&caller)?;
    if !matches!(body.decision.as_str(), "allow" | "ask" | "deny") {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "mcp.invalid_decision"));
    }
    sqlx::query(
        "INSERT INTO permissions (id, user_id, scope, target, client, decision, origin, created_at)
         VALUES (?, ?, 'mcp', ?, 'mcp', ?, 'config', ?)
         ON CONFLICT (user_id, scope, target, resource, client, risk, coalesce(chat_id, ''))
         DO UPDATE SET decision = excluded.decision, origin = 'config'"
    )
    .bind(uuid::Uuid::new_v4().to_string())
    .bind(caller.user_id)
    .bind(REMOTE_RULE)
    .bind(&body.decision)
    .bind(now_ms())
    .execute(&state.db).await?;
    audit::record(&state.db, caller.user_id, Some(&caller.session_id), "mcp.access.changed",
        &caller.client, &json!({"decision":body.decision})).await?;
    state.hub.publish(caller.user_id, json!({"type":"permissions_changed"}));
    Ok(Json(json!({"decision":body.decision, "requires_auth":true})))
}

async fn pi_permissions(
    State(state): State<AppState>, caller: Caller,
) -> Result<Json<Value>, ApiError> {
    super::auth::person(&caller)?;
    let clients: Vec<(String, Option<String>, i64)> = sqlx::query_as(&format!(
        "SELECT s.id, s.label, s.created_at FROM sessions s WHERE {}
         ORDER BY s.last_used_at DESC, s.id", permissions::ACTIVE_MCP_CLIENT
    )).bind(now_ms()).bind(caller.user_id).fetch_all(&state.db).await?;
    let rules: Vec<(String, String, String)> = sqlx::query_as(
        "SELECT resource, target, decision FROM permissions WHERE user_id = ? AND scope = 'mcp'
         AND client = 'mcp' AND risk = '' AND chat_id IS NULL AND target LIKE 'mcp.pi.%'
         AND (expires_at IS NULL OR expires_at > ?)"
    ).bind(caller.user_id).bind(now_ms()).fetch_all(&state.db).await?;
    let clients = clients.into_iter().map(|(id, label, created_at)| {
        let decisions: HashMap<_, _> = permissions::MCP_PI_CONFIRM_TOOLS.into_iter().map(|tool| {
            let target = format!("{}{tool}", permissions::MCP_PI_RULE_PREFIX);
            let decision = rules.iter().find(|(client, name, _)| client == &id && name == &target)
                .map(|(_, _, decision)| decision.as_str()).unwrap_or("ask");
            (tool, decision)
        }).collect();
        json!({"id":id, "label":label, "created_at":created_at, "decisions":decisions})
    }).collect::<Vec<_>>();
    Ok(Json(json!({"clients":clients, "tools":permissions::MCP_PI_CONFIRM_TOOLS})))
}

pub(super) fn connector_catalog() -> Vec<String> {
    super::mcp::catalog().into_iter().filter_map(|tool| {
        let name = tool["name"].as_str()?;
        // These entries delegate to a gated tool or only describe the catalog.
        (!matches!(name, "aurora_vesper_status" | "aurora_vesper_call") && !name.starts_with("vesper_scratchpad_"))
            .then(|| name.to_owned())
    }).collect()
}

async fn connector_tools(
    State(state): State<AppState>, caller: Caller,
) -> Result<Json<Value>, ApiError> {
    super::auth::person(&caller)?;
    let clients: Vec<(String, Option<String>, i64)> = sqlx::query_as(&format!(
        "SELECT s.id, s.label, s.created_at FROM sessions s WHERE {}
         ORDER BY s.last_used_at DESC, s.id", permissions::ACTIVE_MCP_CLIENT
    )).bind(now_ms()).bind(caller.user_id).fetch_all(&state.db).await?;
    let rules: Vec<(String, String, String)> = sqlx::query_as(
        "SELECT resource, target, decision FROM permissions WHERE user_id = ? AND scope = 'mcp'
         AND client = 'mcp' AND risk = '' AND chat_id IS NULL
         AND (target LIKE 'mcp.connector.%' OR target LIKE 'mcp.pi.%')
         AND (expires_at IS NULL OR expires_at > ?)"
    ).bind(caller.user_id).bind(now_ms()).fetch_all(&state.db).await?;
    let global_decisions: HashMap<_, _> = rules.iter().filter(|(resource, _, _)| resource.is_empty())
        .filter_map(|(_, target, decision)| target.strip_prefix(permissions::MCP_CONNECTOR_RULE_PREFIX)
            .or_else(|| target.strip_prefix(permissions::MCP_PI_RULE_PREFIX)).map(|tool| (tool, decision)))
        .collect();
    let clients = clients.into_iter().map(|(id, label, created_at)| {
        let decisions: HashMap<_, _> = rules.iter().filter(|(client, _, _)| client == &id)
            .filter_map(|(_, target, decision)| target.strip_prefix(permissions::MCP_CONNECTOR_RULE_PREFIX)
                .or_else(|| target.strip_prefix(permissions::MCP_PI_RULE_PREFIX)).map(|tool| (tool, decision)))
            .collect();
        json!({"id":id,"label":label,"created_at":created_at,"decisions":decisions})
    }).collect::<Vec<_>>();
    let tools = connector_catalog().into_iter().map(|name| {
        let confirmation = match name.as_str() {
            "aurora.agent.spawn" | "subagent.spawn" => Some("conditional"),
            _ => crate::tools::confirmation_mode(&name),
        };
        let inherited_ask = permissions::MCP_PI_CONFIRM_TOOLS.contains(&name.as_str());
        json!({"name":name,"confirmation":confirmation,"inherited_ask":inherited_ask})
    }).collect::<Vec<_>>();
    Ok(Json(json!({"clients":clients,"tools":tools,"global_decisions":global_decisions})))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ConnectorToolUpdate {
    client_id: String,
    tools: Vec<String>,
    decision: String,
}

async fn save_connector_tools(
    db: &sqlx::SqlitePool, user_id: i64, client_id: &str, tools: &[String],
    decision: Option<permissions::Decision>,
) -> Result<(), ApiError> {
    let catalog = connector_catalog();
    if tools.is_empty() || tools.len() > 512 || tools.iter().any(|tool| !catalog.contains(tool)) {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "permission.invalid_selection"));
    }
    let mut transaction = db.begin().await?;
    if client_id == "*" {
        // Owner-controlled defaults cover every authenticated MCP client,
        // including clients linked later. Credential-specific rules override.
        for tool in tools {
            let target = permissions::mcp_connector_rule_target(tool);
            if let Some(decision) = decision {
                sqlx::query("INSERT INTO permissions (id, user_id, scope, target, client, decision, origin, created_at)
                    VALUES (?, ?, 'mcp', ?, 'mcp', ?, 'config', ?)
                    ON CONFLICT (user_id, scope, target, resource, client, risk, coalesce(chat_id, ''))
                    DO UPDATE SET decision = excluded.decision, origin = 'config', expires_at = NULL")
                    .bind(uuid::Uuid::new_v4().to_string()).bind(user_id).bind(&target)
                    .bind(decision.as_str()).bind(now_ms()).execute(&mut *transaction).await?;
            } else {
                sqlx::query("DELETE FROM permissions WHERE user_id = ? AND scope = 'mcp'
                    AND target = ? AND resource = '' AND client = 'mcp' AND risk = '' AND chat_id IS NULL")
                    .bind(user_id).bind(&target).execute(&mut *transaction).await?;
            }
        }
    } else if let Some(decision) = decision {
        for tool in tools {
            let saved = permissions::set_mcp_pi_permission(
                &mut *transaction, user_id, client_id, tool, decision,
            ).await?;
            if saved.is_none() {
                return Err(ApiError::new(StatusCode::NOT_FOUND, "mcp.pi_client_not_found"));
            }
        }
    } else {
        for tool in tools {
            sqlx::query("DELETE FROM permissions WHERE user_id = ? AND scope = 'mcp'
                AND target = ? AND resource = ? AND client = 'mcp' AND risk = '' AND chat_id IS NULL")
                .bind(user_id).bind(permissions::mcp_connector_rule_target(tool)).bind(client_id)
                .execute(&mut *transaction).await?;
        }
    }
    transaction.commit().await?;
    Ok(())
}

async fn update_connector_tools(
    State(state): State<AppState>, caller: Caller, Json(body): Json<ConnectorToolUpdate>,
) -> Result<Json<Value>, ApiError> {
    super::auth::person(&caller)?;
    let decision = match body.decision.as_str() {
        "allow" => Some(permissions::Decision::Allow),
        "ask" => Some(permissions::Decision::Ask),
        "deny" => Some(permissions::Decision::Deny),
        "inherit" => None,
        _ => return Err(ApiError::new(StatusCode::BAD_REQUEST, "mcp.invalid_decision")),
    };
    let mut tools = body.tools;
    tools.sort_unstable();
    tools.dedup();
    save_connector_tools(&state.db, caller.user_id, &body.client_id, &tools, decision).await?;
    audit::record(&state.db, caller.user_id, Some(&caller.session_id), "mcp.connector_permissions.changed",
        &caller.client, &json!({"client_id":body.client_id,"tools":tools,"decision":body.decision})).await?;
    state.hub.publish(caller.user_id, json!({"type":"permissions_changed"}));
    Ok(Json(json!({"updated":tools.len()})))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PiPermissionUpdate { client_id: String, tool: String, decision: String }

async fn update_pi_permission(
    State(state): State<AppState>, caller: Caller, Json(body): Json<PiPermissionUpdate>,
) -> Result<Json<Value>, ApiError> {
    super::auth::person(&caller)?;
    if !permissions::MCP_PI_CONFIRM_TOOLS.contains(&body.tool.as_str()) {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "tool.not_found"));
    }
    let decision = match body.decision.as_str() {
        "allow" => permissions::Decision::Allow,
        "ask" => permissions::Decision::Ask,
        "deny" => permissions::Decision::Deny,
        _ => return Err(ApiError::new(StatusCode::BAD_REQUEST, "mcp.invalid_decision")),
    };
    if permissions::set_mcp_pi_permission(&state.db, caller.user_id, &body.client_id, &body.tool, decision).await?.is_none() {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "mcp.pi_client_not_found"));
    }
    audit::record(&state.db, caller.user_id, Some(&caller.session_id), "mcp.pi_permission.changed",
        &caller.client, &json!({"client_id":body.client_id, "tool":body.tool, "decision":body.decision})).await?;
    state.hub.publish(caller.user_id, json!({"type":"permissions_changed"}));
    Ok(Json(json!({"decision":body.decision})))
}

fn valid_tool_name(name: &str) -> bool {
    !name.is_empty() && name.len() <= 128
        && name.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

async fn permitted_remote_tool(state: &AppState, caller: &Caller, name: &str) -> bool {
    let user_id = caller.user_id;
    let decision = match access_mode(state, user_id).await { Ok(mode) => mode, Err(_) => return false };
    match decision.as_str() {
        "allow" => true,
        "deny" => false,
        "ask" => {
            let target = format!("mcp.remote.{name}");
            let approval = match approvals::create_pending(&state.db, approvals::NewApproval {
                user_id, chat_id: None, session_id: Some(&caller.session_id), action: permissions::PERMISSION_ACTION,
                command: json!({"scope":"mcp", "target":target, "client":"mcp", "resource":"", "risk":"high", "rememberable":false}),
                reason: Some("Remote MCP tool request"),
            }).await {
                Ok(value) => value,
                Err(_) => return false,
            };
            state.hub.publish(user_id, json!({"type":"approval_requested","approval":approval}));
            let _ = notifications::notify(&state.db, &state.hub, notifications::NewNotification {
                user_id, level:"action", kind:"approval", message_key:"approval.requested",
                params:json!({"scope":"mcp","target":target,"risk":"high"}),
                fallback_text:"Remote MCP client requests a tool",
                approval_id:Some(&approval.id), link:None, dedup_key:None,
                actions:json!([{"id":"allow","label_key":"actions.allow"},
                    {"id":"deny","label_key":"actions.deny"}]),
            }).await;
            // Remote clients have limited HTTP timeouts. A missing answer
            // expires the one request; it never implicitly authorizes a call.
            for _ in 0..120 {
                tokio::time::sleep(std::time::Duration::from_millis(500)).await;
                let row: Result<(String,), _> =
                    sqlx::query_as("SELECT status FROM approvals WHERE id = ? AND user_id = ?")
                        .bind(&approval.id).bind(user_id).fetch_one(&state.db).await;
                match row {
                    Ok((status,)) if status == "pending" => {},
                    Ok((status,)) => return status == "approved",
                    Err(_) => return false,
                }
            }
            let _ = sqlx::query("UPDATE approvals SET status = 'expired', resolved_at = ?
                WHERE id = ? AND user_id = ? AND status = 'pending'")
                .bind(now_ms()).bind(&approval.id).bind(user_id).execute(&state.db).await;
            state.hub.publish(user_id, json!({"type":"approval_resolved","approval":approval}));
            false
        }
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn connector_batch_is_scoped_to_the_selected_tools_and_client() {
        let db = crate::db::testing::TestDb::new().await;
        db.ok("INSERT INTO users (id,name,created_at) VALUES (1,'owner',0)").await;
        db.ok("INSERT INTO permissions (id,user_id,scope,target,decision,origin,created_at)
               VALUES ('shared-search',1,'mcp','mcp.aurora.aurora.web.search','ask','config',0)").await;
        let client = crate::core::sessions::create(&db.pool, 1, "mcp", Some("browser"), None).await.unwrap();
        let other = crate::core::sessions::create(&db.pool, 1, "mcp", Some("other"), None).await.unwrap();
        let selected = ["aurora.web.search".into(), "aurora.browser.click".into(), "bash".into()];
        save_connector_tools(&db.pool, 1, &client.id, &selected, Some(permissions::Decision::Allow)).await.unwrap();
        let req = permissions::Request { user_id: 1, scope: "tool".into(),
            client: "mcp".into(), target: "aurora.web.search".into(), risk: "low".into(), ..Default::default() };
        assert_eq!(permissions::decide(&db.pool, &req, &client.id).await.unwrap(), Some(true));
        assert_eq!(permissions::decide(&db.pool, &req, &other.id).await.unwrap(), None);
        assert_eq!(db.int("SELECT count(*) FROM permissions WHERE target = 'mcp.connector.aurora.web.fetch'").await, 0);
        assert_eq!(db.int("SELECT count(*) FROM permissions WHERE target = 'mcp.pi.bash'").await, 1);

        let invalid = ["aurora.web.search".into(), "missing".into()];
        assert!(save_connector_tools(&db.pool, 1, &client.id, &invalid, Some(permissions::Decision::Deny)).await.is_err());
        assert_eq!(permissions::decide(&db.pool, &req, &client.id).await.unwrap(), Some(true));
        db.ok("UPDATE permissions SET decision = 'deny' WHERE id = 'shared-search'").await;
        assert_eq!(permissions::decide(&db.pool, &req, &client.id).await.unwrap(), None);
        assert_eq!(permissions::decide(&db.pool, &req, &other.id).await.unwrap(), Some(false));

        save_connector_tools(&db.pool, 1, &client.id, &["aurora.web.search".into()], None).await.unwrap();
        assert_eq!(permissions::decide(&db.pool, &req, &client.id).await.unwrap(), Some(false));
        assert_eq!(db.int("SELECT count(*) FROM permissions WHERE target = 'mcp.connector.aurora.browser.click'").await, 1);
        db.close().await;
    }
    #[tokio::test]
    async fn shared_aurora_allow_answers_mcp_confirmation_without_a_second_prompt() {
        let db = crate::db::testing::TestDb::new().await;
        db.ok("INSERT INTO users (id,name,created_at) VALUES (1,'owner',0)").await;
        let client = crate::core::sessions::create(&db.pool, 1, "mcp", Some("ChatGPT"), None).await.unwrap();
        db.ok("INSERT INTO permissions (id,user_id,scope,target,decision,created_at)
            VALUES ('shared-allow',1,'mcp','mcp.aurora.aurora.forms.fill','allow',0)").await;
        let request = permissions::Request { user_id: 1, scope: "tool".into(), client: "mcp".into(),
            target: "aurora.forms.fill".into(), risk: "high".into(), ..Default::default() };
        assert_eq!(permissions::decide(&db.pool, &request, &client.id).await.unwrap(), Some(true));
        assert!(tokio::time::timeout(std::time::Duration::from_secs(2),
            permissions::confirm_and_wait(&db.pool, &crate::core::hub::Hub::default(), &request, &client.id))
            .await.unwrap().unwrap());
        db.close().await;
    }

    #[tokio::test]
    async fn global_mcp_tool_policy_applies_to_connected_and_future_clients() {
        let db = crate::db::testing::TestDb::new().await;
        db.ok("INSERT INTO users (id,name,created_at) VALUES (1,'owner',0),(2,'other',0)").await;
        let first = crate::core::sessions::create(&db.pool, 1, "mcp", Some("ChatGPT"), None).await.unwrap();
        let second = crate::core::sessions::create(&db.pool, 1, "mcp", Some("Gemini"), None).await.unwrap();
        save_connector_tools(&db.pool, 1, "*", &["aurora.forms.fill".into(), "aurora.bg_bash".into(), "bash".into()],
            Some(permissions::Decision::Allow)).await.unwrap();
        let request = permissions::Request { user_id: 1, scope: "tool".into(), client: "mcp".into(),
            target: "aurora.forms.fill".into(), risk: "high".into(), ..Default::default() };
        for session in [&first.id, &second.id] {
            assert_eq!(permissions::decide(&db.pool, &request, session).await.unwrap(), Some(true));
            assert!(tokio::time::timeout(std::time::Duration::from_secs(2),
                permissions::confirm_and_wait(&db.pool, &crate::core::hub::Hub::default(), &request, session))
                .await.unwrap().unwrap(), "Allow should not re-prompt normal MCP confirmations");
        }
        // Background shell work is an ordinary Vesper MCP tool, not a
        // separate approval system. Do not spawn a process in this test.
        let background = permissions::Request { target: "aurora.bg_bash".into(),
            resource: "echo permission-test".into(), ..request.clone() };
        assert_eq!(permissions::decide(&db.pool, &background, &first.id).await.unwrap(), Some(true));
        assert!(tokio::time::timeout(std::time::Duration::from_secs(2),
            permissions::confirm_and_wait(&db.pool, &crate::core::hub::Hub::default(), &background, &first.id))
            .await.unwrap().unwrap(), "global Allow must authorize aurora.bg_bash without a Vesper prompt");
        let pi = permissions::Request { scope: "pi".into(), target: "bash".into(),
            risk: "medium".into(), ..request.clone() };
        assert!(tokio::time::timeout(std::time::Duration::from_secs(2),
            permissions::confirm_and_wait(&db.pool, &crate::core::hub::Hub::default(), &pi, &second.id))
            .await.unwrap().unwrap());
        save_connector_tools(&db.pool, 1, &first.id, &["aurora.forms.fill".into()],
            Some(permissions::Decision::Deny)).await.unwrap();
        assert_eq!(permissions::decide(&db.pool, &request, &first.id).await.unwrap(), Some(false));
        assert_eq!(permissions::decide(&db.pool, &request, &second.id).await.unwrap(), Some(true));
        let later = crate::core::sessions::create(&db.pool, 1, "mcp", Some("Grok"), None).await.unwrap();
        assert_eq!(permissions::decide(&db.pool, &request, &later.id).await.unwrap(), Some(true));
        let foreign = permissions::Request { user_id: 2, ..request.clone() };
        assert_eq!(permissions::decide(&db.pool, &foreign, &later.id).await.unwrap(), None);
        save_connector_tools(&db.pool, 1, "*", &["aurora.forms.fill".into()], None).await.unwrap();
        assert_eq!(permissions::decide(&db.pool, &request, &later.id).await.unwrap(), None);
        db.close().await;
    }

    use axum::{body::{to_bytes, Body}, http::Request};
    use crate::core::sessions;
    use crate::db::testing::TestDb;
    use std::sync::Arc;
    use tower::ServiceExt;

    #[tokio::test]
    async fn saved_pi_permission_only_applies_to_the_selected_mcp_credential() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'owner', 0), (2, 'other', 0)").await;
        let owner = sessions::create(&db.pool, 1, "app", None, None).await.unwrap();
        let first = sessions::create(&db.pool, 1, "mcp", Some("ChatGPT web"), None).await.unwrap();
        let second = sessions::create(&db.pool, 1, "mcp", Some("Other client"), None).await.unwrap();
        let foreign = sessions::create(&db.pool, 2, "mcp", None, None).await.unwrap();
        let owner = sessions::resolve(&db.pool, &owner.token).await.unwrap().unwrap();
        let mcp = sessions::resolve(&db.pool, &first.token).await.unwrap().unwrap();
        let hub = Arc::new(crate::core::hub::Hub::default());
        let state = AppState {
            db: db.pool.clone(),
            pi: Arc::new(crate::pi::PiManager::new(db.pool.clone(), std::env::temp_dir(), std::env::temp_dir(), hub.clone())),
            system_token_hash: Arc::from("unused"), hub,
        };
        let set = |client_id: &str, decision: &str| PiPermissionUpdate {
            client_id: client_id.into(), tool: "bash".into(), decision: decision.into(),
        };
        assert!(update_pi_permission(State(state.clone()), mcp, Json(set(&first.id, "allow"))).await.is_err());
        assert!(update_pi_permission(State(state.clone()), owner.clone(), Json(set(&foreign.id, "allow"))).await.is_err());
        let Json(policy) = pi_permissions(State(state.clone()), owner.clone()).await.unwrap();
        assert_eq!(policy["clients"].as_array().unwrap().len(), 2);
        assert_eq!(policy["clients"][0]["decisions"]["bash"], "ask");
        let _ = update_pi_permission(State(state.clone()), owner.clone(), Json(set(&first.id, "allow"))).await.unwrap();
        let Json(policy) = pi_permissions(State(state.clone()), owner.clone()).await.unwrap();
        let first_decisions = &policy["clients"].as_array().unwrap().iter()
            .find(|c| c["id"] == first.id.as_str()).unwrap()["decisions"];
        assert_eq!(first_decisions["bash"], "allow");
        assert_eq!(first_decisions["edit"], "ask");

        let request = permissions::Request {
            user_id: 1, scope: "pi".into(), target: "bash".into(), client: "mcp".into(),
            resource: "echo fixture".into(), risk: "medium".into(), ..Default::default()
        };
        let wait = |session: String| {
            let (state, request) = (state.clone(), request.clone());
            async move { permissions::confirm_and_wait(&state.db, &state.hub, &request, &session).await.unwrap() }
        };
        assert!(tokio::time::timeout(std::time::Duration::from_secs(2), wait(first.id.clone())).await.unwrap());

        // Another credential still needs an answer, even for the same Bash command.
        let waiter = tokio::spawn(wait(second.id.clone()));
        let pending = tokio::time::timeout(std::time::Duration::from_secs(3), async {
            loop {
                if let Some(approval) = approvals::list_pending(&db.pool, 1).await.unwrap().pop() {
                    break approval;
                }
                tokio::time::sleep(std::time::Duration::from_millis(25)).await;
            }
        }).await.unwrap();
        assert_eq!(pending.session_id.as_deref(), Some(second.id.as_str()));
        assert!(!permissions::can_remember(&pending));
        approvals::resolve(&db.pool, &pending.id, 1, false).await.unwrap();
        assert!(!waiter.await.unwrap());

        let _ = update_pi_permission(State(state.clone()), owner.clone(), Json(set(&first.id, "deny"))).await.unwrap();
        assert!(!tokio::time::timeout(std::time::Duration::from_secs(2), wait(first.id.clone())).await.unwrap());
        sessions::revoke(&db.pool, &first.id).await.unwrap();
        assert!(update_pi_permission(State(state), owner, Json(set(&first.id, "allow"))).await.is_err());
        db.close().await;
    }

    #[tokio::test]
    async fn native_listener_accepts_only_mcp_sessions_and_has_no_ui() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'native', 0)").await;
        let mcp = sessions::create(&db.pool, 1, "mcp", None, None).await.unwrap();
        let extension = sessions::create(&db.pool, 1, "extension", None, None).await.unwrap();
        let hub = Arc::new(crate::core::hub::Hub::default());
        let app = listener_router(AppState {
            db: db.pool.clone(),
            pi: Arc::new(crate::pi::PiManager::new(db.pool.clone(), std::env::temp_dir(), std::env::temp_dir(), hub.clone())),
            system_token_hash: Arc::from("unused"), hub,
        });
        let call = |token: &str, method: &str, origin: Option<&str>| {
            let mut req = Request::post("/mcp").header("content-type", "application/json")
                .header("authorization", format!("Bearer {token}"));
            if let Some(origin) = origin { req = req.header("origin", origin); }
            req.body(Body::from(json!({"id":1,"jsonrpc":"2.0","method":method}).to_string())).unwrap()
        };
        for token in [&extension.token, &"invalid".to_owned()] {
            assert_eq!(app.clone().oneshot(call(token, "ping", None)).await.unwrap().status(), StatusCode::UNAUTHORIZED);
        }
        let untrusted = call(&mcp.token, "ping", Some("https://example.org"));
        assert_eq!(app.clone().oneshot(untrusted).await.unwrap().status(), StatusCode::FORBIDDEN);
        let response = app.clone().oneshot(call(&mcp.token, "tools/list", None)).await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let value: Value = serde_json::from_slice(&to_bytes(response.into_body(), 1 << 20).await.unwrap()).unwrap();
        let catalog = value["result"]["tools"].as_array().unwrap();
        assert!(catalog.iter().any(|tool| tool["name"] == "aurora.browser.tabs"));
        assert!(catalog.iter().any(|tool| tool["name"] == "read"));
        assert!(!catalog.iter().any(|tool| tool["name"] == "codex.image_generate"));
        let ui = Request::get("/api/auth/me").body(Body::empty()).unwrap();
        assert_eq!(app.clone().oneshot(ui).await.unwrap().status(), StatusCode::NOT_FOUND);
        sessions::revoke(&db.pool, &mcp.id).await.unwrap();
        assert_eq!(app.oneshot(call(&mcp.token, "ping", None)).await.unwrap().status(), StatusCode::UNAUTHORIZED);
        db.close().await;
    }
}
