// Pending approvals of the caller, answered from any of their devices.
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::json;
use sqlx::SqlitePool;

use super::ApiError;
use crate::core::approvals::{self, Approval};
use crate::core::auth::{AuthError, LOGIN_CLIENTS};
use crate::core::sessions::Caller;
use crate::core::{audit, permissions};
use crate::state::AppState;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/approvals", get(list))
        .route("/approvals/:id", post(answer))
}

async fn list(
    State(state): State<AppState>,
    caller: Caller,
) -> Result<Json<Vec<Approval>>, ApiError> {
    Ok(Json(
        approvals::list_pending(&state.db, caller.user_id).await?,
    ))
}

#[derive(Deserialize)]
struct Answer {
    approved: bool,
    /// "Always" / "never": the answer also becomes a rule for this capability.
    #[serde(default)]
    remember: bool,
    #[serde(default)]
    allow_for_mcp_client: bool,
}

async fn approve_for_mcp_client(db: &SqlitePool, id: &str, user_id: i64) -> Result<Approval, ApiError> {
    let mut transaction = db.begin().await?;
    let mut approval = approvals::resolve_on(&mut transaction, id, user_id, true).await?;
    let command = &approval.command.0;
    let target = command["target"].as_str().unwrap_or_default();
    let scope = command["scope"].as_str().unwrap_or_default();
    let pi = scope == "pi" && permissions::MCP_PI_CONFIRM_TOOLS.contains(&target);
    let routine_click = scope == "tool" && crate::tools::confirmation_mode(target) == Some("protected_click");
    let ordinary = command["rememberable"] == true && matches!(scope, "tool" | "pi" | "mcp")
        && super::mcp_gateway::connector_catalog().iter().any(|name| name == target);
    let session = approval.session_id.as_deref().filter(|_| {
        approval.action == permissions::PERMISSION_ACTION && command["client"] == "mcp"
            && command["requires_per_action"] != true && (pi || routine_click || ordinary)
    }).ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "approval.mcp_rule_unavailable"))?;
    let rule = permissions::set_mcp_pi_permission(
        &mut *transaction, user_id, session, target, permissions::Decision::Allow,
    ).await?.ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "mcp.pi_client_not_found"))?;
    sqlx::query("UPDATE approvals SET permission_id = ? WHERE id = ? AND user_id = ?")
        .bind(&rule).bind(id).bind(user_id).execute(&mut *transaction).await?;
    transaction.commit().await?;
    approval.permission_id = Some(rule);
    Ok(approval)
}

async fn answer(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
    Json(answer): Json<Answer>,
) -> Result<Json<Approval>, ApiError> {
    // Pi and MCP can never approve their own request; the extension widget
    // answers only what its own relay asked, and never remembers high risk.
    let from_extension = caller.client == "extension";
    if answer.allow_for_mcp_client {
        if from_extension || !LOGIN_CLIENTS.contains(&caller.client.as_str()) {
            return Err(AuthError::Forbidden.into());
        }
        if !answer.approved || answer.remember {
            return Err(ApiError::new(StatusCode::BAD_REQUEST, "approval.mcp_rule_unavailable"));
        }
    }
    let mut remember = answer.remember;
    if from_extension {
        let pending = approvals::list_pending(&state.db, caller.user_id).await?;
        let request = pending
            .iter()
            .find(|a| a.id == id)
            .and_then(permissions::request_of);
        match request {
            Some(r) if r.client == "extension" => remember &= r.risk != "high",
            _ => return Err(AuthError::Forbidden.into()),
        }
    } else if !LOGIN_CLIENTS.contains(&caller.client.as_str()) {
        return Err(AuthError::Forbidden.into());
    }
    let mut approval = if answer.allow_for_mcp_client {
        approve_for_mcp_client(&state.db, &id, caller.user_id).await?
    } else {
        approvals::resolve(&state.db, &id, caller.user_id, answer.approved).await?
    };
    if remember && permissions::can_remember(&approval) {
        if let Some(request) = permissions::request_of(&approval) {
            let rule = permissions::remember(&state.db, &request, answer.approved).await?;
            sqlx::query("UPDATE approvals SET permission_id = ? WHERE id = ?")
                .bind(&rule)
                .bind(&approval.id)
                .execute(&state.db)
                .await?;
            approval.permission_id = Some(rule);
        }
    }
    let detail = json!({ "approval_id": approval.id, "action": approval.action, "status": approval.status, "remembered": approval.permission_id });
    audit::record(
        &state.db,
        caller.user_id,
        Some(&caller.session_id),
        "approval.answered",
        &caller.client,
        &detail,
    )
    .await?;
    state.hub.publish(
        caller.user_id,
        json!({ "type": "approval_resolved", "approval": approval }),
    );
    if approval.permission_id.is_some() {
        state.hub.publish(caller.user_id, json!({ "type": "permissions_changed" }));
    }
    Ok(Json(approval))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::{hub::Hub, sessions};
    use crate::db::testing::TestDb;

    #[tokio::test]
    async fn always_allow_approves_and_saves_only_the_requesting_client_tool() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id,name,created_at) VALUES (1,'owner',0),(2,'other',0)").await;
        let client = sessions::create(&db.pool, 1, "mcp", Some("ChatGPT web"), None).await.unwrap();
        let approval = approvals::create_pending(&db.pool, approvals::NewApproval {
            user_id: 1, chat_id: None, session_id: Some(&client.id),
            action: permissions::PERMISSION_ACTION,
            command: json!({"client":"mcp","scope":"pi","target":"bash","risk":"medium","rememberable":false}),
            reason: None,
        }).await.unwrap();

        assert!(approve_for_mcp_client(&db.pool, &approval.id, 2).await.is_err());
        let approved = approve_for_mcp_client(&db.pool, &approval.id, 1).await.unwrap();
        assert_eq!(approved.status, "approved");
        let stored: (String, String, String) = sqlx::query_as(
            "SELECT target, resource, decision FROM permissions WHERE id = ?",
        ).bind(approved.permission_id.unwrap()).fetch_one(&db.pool).await.unwrap();
        assert_eq!(stored, ("mcp.pi.bash".into(), client.id.clone(), "allow".into()));
        assert!(approve_for_mcp_client(&db.pool, &approval.id, 1).await.is_err());
        let next = permissions::Request { user_id: 1, scope: "pi".into(), target: "bash".into(),
            client: "mcp".into(), risk: "medium".into(), ..Default::default() };
        assert!(tokio::time::timeout(std::time::Duration::from_secs(2),
            permissions::confirm_and_wait(&db.pool, &Hub::default(), &next, &client.id))
            .await.unwrap().unwrap());
        db.close().await;
    }

    #[tokio::test]
    async fn always_allow_rolls_back_for_an_ineligible_request() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id,name,created_at) VALUES (1,'owner',0)").await;
        let client = sessions::create(&db.pool, 1, "mcp", None, None).await.unwrap();
        let request = approvals::create_pending(&db.pool, approvals::NewApproval {
            user_id: 1, chat_id: None, session_id: Some(&client.id),
            action: permissions::PERMISSION_ACTION,
            command: json!({"client":"mcp","scope":"mcp","target":"mcp.remote.bash"}),
            reason: None,
        }).await.unwrap();
        assert!(approve_for_mcp_client(&db.pool, &request.id, 1).await.is_err());
        assert_eq!(approvals::list_pending(&db.pool, 1).await.unwrap()[0].id, request.id);
        assert_eq!(db.int("SELECT count(*) FROM permissions WHERE target = 'mcp.pi.bash'").await, 0);
        db.close().await;
    }

    #[tokio::test]
    async fn always_allow_saves_ordinary_mcp_tools_and_preserves_action_confirmation() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id,name,created_at) VALUES (1,'owner',0)").await;
        let client = sessions::create(&db.pool, 1, "mcp", None, None).await.unwrap();
        let pending = |target: &str, per_action: bool| approvals::create_pending(&db.pool, approvals::NewApproval {
            user_id: 1, chat_id: None, session_id: Some(&client.id),
            action: permissions::PERMISSION_ACTION,
            command: json!({"client":"mcp","scope":"tool","target":target,
                "rememberable":!per_action,"requires_per_action":per_action}),
            reason: None,
        });
        let ordinary = pending("aurora.web.search", false).await.unwrap();
        let approved = approve_for_mcp_client(&db.pool, &ordinary.id, 1).await.unwrap();
        assert!(approved.permission_id.is_some());
        let protected = pending("aurora.browser.click_confirm", true).await.unwrap();
        assert!(approve_for_mcp_client(&db.pool, &protected.id, 1).await.is_err());
        assert_eq!(approvals::list_pending(&db.pool, 1).await.unwrap()[0].id, protected.id);
        assert_eq!(db.int("SELECT count(*) FROM permissions WHERE target = 'mcp.connector.aurora.web.search'").await, 1);
        assert_eq!(db.int("SELECT count(*) FROM permissions WHERE target = 'mcp.connector.aurora.browser.click_confirm'").await, 0);
        db.close().await;
    }
}
