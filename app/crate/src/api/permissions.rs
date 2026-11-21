// Permission checks asked by agents running as a user (today: Pi, through
// the vesper Pi extension's tool_call hook). Answers come from the person
// on /api/approvals/:id; the agent polls its approval's status. The person's
// own rules (Settings) are read and edited here too, only from app / sidebar:
// an agent never edits the rules that gate it.
mod aurora;

use axum::extract::{Path, State};
use axum::routing::{get, patch, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};

use super::ApiError;
use crate::core::auth::{AuthError, LOGIN_CLIENTS};
use crate::core::now_ms;
use crate::core::paths;
use crate::core::permissions::{self, Request, Verdict};
use crate::core::sessions::Caller;
use crate::state::AppState;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/permissions/check", post(check))
        .route("/permissions/approvals/:id", get(status))
        .route("/permissions/history", get(history))
        .route("/permissions/rules", get(rules))
        .route("/permissions/rules/:id", patch(set_decision).delete(delete))
        .merge(aurora::routes())
}

fn person(caller: &Caller) -> Result<(), ApiError> {
    if LOGIN_CLIENTS.contains(&caller.client.as_str()) {
        Ok(())
    } else {
        Err(AuthError::Forbidden.into())
    }
}

async fn rules(
    State(state): State<AppState>,
    caller: Caller,
) -> Result<Json<Vec<permissions::RuleView>>, ApiError> {
    person(&caller)?;
    Ok(Json(
        permissions::list_rules(&state.db, caller.user_id).await?,
    ))
}

// Read-only, user-scoped audit of approval requests. Never return command
// arguments, session IDs, tokens or private resources to the settings UI.
async fn history(
    State(state): State<AppState>,
    caller: Caller,
) -> Result<Json<Vec<Value>>, ApiError> {
    person(&caller)?;
    let rows: Vec<(String, String, String, Option<String>, Option<String>, i64, Option<i64>, Option<String>, Option<String>, Option<String>, Option<String>, Option<String>, Option<String>)> = sqlx::query_as(
        "SELECT a.id, a.action, a.status, s.client, c.title, a.created_at, a.resolved_at, a.reason, json_extract(a.command, '$.target'), json_extract(a.command, '$.client'), s.label, generator.client, generator.label
         FROM approvals a
         LEFT JOIN sessions s ON s.id = a.session_id AND s.user_id = a.user_id
         LEFT JOIN sessions generator ON generator.id = json_extract(a.command, '$.generated_by_session') AND generator.user_id = a.user_id
         LEFT JOIN chats c ON c.id = a.chat_id AND c.user_id = a.user_id
         WHERE a.user_id = ? ORDER BY a.created_at DESC LIMIT 200"
    ).bind(caller.user_id).fetch_all(&state.db).await?;
    Ok(Json(rows.into_iter().map(|(id, action, status, client, chat, created_at, resolved_at, _reason, target, command_client, session_label, generator_client, generator_label)| {
        json!({ "id": id, "action": action, "tool": target, "status": status,
            "client": client.or(command_client).unwrap_or_else(|| "unknown".into()),
            "session_label": session_label,
            "generated_by_client": generator_client,
            "generated_by_label": generator_label,
            "automatic_approval": action == crate::core::auth::PAIR_CODE_ACTION,
            "chat": chat, "created_at": created_at, "resolved_at": resolved_at })
    }).collect()))
}

#[derive(Deserialize)]
struct NewDecision {
    decision: String,
}

async fn set_decision(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
    Json(body): Json<NewDecision>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    permissions::set_rule_decision(&state.db, caller.user_id, &id, &body.decision).await?;
    state
        .hub
        .publish(caller.user_id, json!({ "type": "permissions_changed" }));
    Ok(Json(json!({ "ok": true })))
}

async fn delete(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    permissions::delete_rule(&state.db, caller.user_id, &id).await?;
    state
        .hub
        .publish(caller.user_id, json!({ "type": "permissions_changed" }));
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
struct PiToolCall {
    tool: String,
    #[serde(default)]
    input: Value,
}

async fn check(
    State(state): State<AppState>,
    caller: Caller,
    Json(call): Json<PiToolCall>,
) -> Result<Json<Value>, ApiError> {
    if caller.client != "pi" {
        return Err(AuthError::Forbidden.into());
    }
    let chat_id = lane_chat(&state, &caller.session_id).await?;
    let workspace = paths::workspace(
        &state.db,
        &paths::data_dir(),
        caller.user_id,
        chat_id.as_deref(),
    )
    .await
    .map_err(ApiError::internal)?
    .ok_or(AuthError::Required)?;
    // vesper's own tools are gated when they run (/api/tools/:name/run),
    // with what they really touch; asking here too would ask twice.
    if crate::tools::by_pi_name(&call.tool).is_some() {
        return Ok(Json(json!({ "decision": "allow" })));
    }
    // So are the person's MCP tools (only names that are really theirs).
    if call.tool.starts_with("vesper_mcp_")
        && crate::mcp::catalog(&state.db, caller.user_id)
            .await?
            .iter()
            .any(|t| t["pi_name"] == call.tool.as_str())
    {
        return Ok(Json(json!({ "decision": "allow" })));
    }
    if call.tool.starts_with("vesper_forge_")
        && crate::features::toolkit::forge::catalog(&state.db, caller.user_id)
            .await?
            .iter()
            .any(|t| t["pi_name"] == call.tool.as_str())
    {
        return Ok(Json(json!({ "decision": "allow" })));
    }
    let (risk, resource) = permissions::pi_tool_risk(&call.tool, &call.input, &workspace);
    let req = Request {
        user_id: caller.user_id,
        scope: "pi".into(),
        target: call.tool,
        resource,
        client: caller.client.clone(),
        chat_id,
        risk: risk.into(),
    };
    Ok(Json(
        match permissions::check(&state.db, &state.hub, &req, &caller.session_id).await? {
            Verdict::Allow => json!({ "decision": "allow" }),
            Verdict::Deny => json!({ "decision": "deny" }),
            Verdict::Ask(approval) => {
                json!({ "decision": "ask", "approval_id": approval.id, "expires_at": approval.expires_at })
            }
        },
    ))
}

/// A Pi session is created per lane with label `pi:<chat_id>`.
pub(crate) async fn lane_chat(
    state: &AppState,
    session_id: &str,
) -> Result<Option<String>, ApiError> {
    let chat: Option<(String,)> = sqlx::query_as(
        "SELECT c.id FROM sessions s JOIN chats c ON c.id = substr(s.label, 4) WHERE s.id = ? AND s.label LIKE 'pi:%'",
    )
    .bind(session_id)
    .fetch_optional(&state.db)
    .await?;
    Ok(chat.map(|(id,)| id))
}

/// Status of an approval this very session asked for.
async fn status(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let row: Option<(String, i64)> =
        sqlx::query_as("SELECT status, expires_at FROM approvals WHERE id = ? AND session_id = ?")
            .bind(&id)
            .bind(&caller.session_id)
            .fetch_optional(&state.db)
            .await?;
    let Some((status, expires_at)) = row else {
        return Err(ApiError::from(
            crate::core::approvals::ApprovalError::NotFound,
        ));
    };
    let status = if status == "pending" && expires_at <= now_ms() {
        "expired".to_string()
    } else {
        status
    };
    Ok(Json(json!({ "status": status })))
}
