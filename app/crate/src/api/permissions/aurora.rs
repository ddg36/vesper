// Person-owned rules for native Aurora tools and saved external Aurora servers.
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::{SqliteConnection, SqlitePool};

use super::person;
use crate::api::ApiError;
use crate::core::{audit, now_ms};
use crate::core::sessions::Caller;
use crate::state::AppState;

pub(super) fn routes() -> Router<AppState> {
    Router::new()
        .route("/permissions/aurora-tools", get(tools))
        .route("/permissions/aurora-tool-policy", get(tool_policy))
        .route("/permissions/aurora-rules", post(create))
        .route("/permissions/aurora-rules/bulk", post(bulk))
        .route("/permissions/aurora-rules/:id", axum::routing::patch(change).delete(remove))
        .route("/permissions/aurora-events", get(events))
}

async fn tools(caller: Caller) -> Result<Json<Vec<&'static str>>, ApiError> {
    person(&caller)?;
    Ok(Json(crate::tools::aurora_tools().map(|tool| tool.name).collect()))
}

async fn tool_policy(caller: Caller) -> Result<Json<Vec<Value>>, ApiError> {
    person(&caller)?;
    Ok(Json(crate::tools::aurora_tools().map(|tool|
        json!({"name":tool.name, "confirmation":crate::tools::confirmation_mode(tool.name)})
    ).collect()))
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Decision {
    Allow,
    Ask,
    Deny,
}
impl Decision {
    fn as_str(&self) -> &'static str {
        match self {
            Self::Allow => "allow",
            Self::Ask => "ask",
            Self::Deny => "deny",
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CreateRule {
    tool: String,
    #[serde(default)]
    risk: String,
    decision: Decision,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ChangeRule {
    decision: Decision,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct BulkRules {
    tools: Vec<String>,
    decision: Decision,
}

fn error(status: StatusCode, code: &str) -> ApiError {
    ApiError::new(status, code)
}

fn valid_tool_name(tool: &str) -> bool {
    !tool.is_empty() && tool.len() <= 128
        && tool.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'_' | b'-'))
        && !tool.contains("..")
}

// Keep the saved target format so one rule applies across an Aurora upgrade.
async fn insert_rule(
    db: &SqlitePool,
    user_id: i64,
    tool: &str,
    risk: &str,
    decision: &str,
) -> Result<String, ApiError> {
    let mut connection = db.acquire().await?;
    save_rule(&mut connection, user_id, tool, risk, decision).await
}

async fn save_rule(
    connection: &mut SqliteConnection, user_id: i64, tool: &str, risk: &str, decision: &str,
) -> Result<String, ApiError> {
    let valid_target = if tool == "*" {
        matches!(risk, "low" | "medium" | "high")
    } else {
        risk.is_empty() && valid_tool_name(tool)
    };
    if !valid_target || !matches!(decision, "allow" | "ask" | "deny") {
        return Err(error(StatusCode::BAD_REQUEST, "permission.aurora_invalid_rule"));
    }
    if tool != "*" && !crate::tools::aurora_tools().any(|native| native.name == tool) {
        let exists: Option<(String,)> = sqlx::query_as(
            "SELECT t.name FROM mcp_tools t JOIN mcp_servers s ON s.id = t.server_id
             WHERE s.user_id = ? AND s.name = 'aurora' AND t.name = ? LIMIT 1",
        ).bind(user_id).bind(tool).fetch_optional(&mut *connection).await?;
        if exists.is_none() {
            return Err(error(StatusCode::NOT_FOUND, "permission.aurora_tool_not_found"));
        }
    }
    let target = format!("mcp.aurora.{tool}");
    let (id,): (String,) = sqlx::query_as(
        "INSERT INTO permissions (id, user_id, scope, target, resource, client, risk, decision, origin, created_at)
         VALUES (?, ?, 'mcp', ?, '', '', ?, ?, 'config', ?)
         ON CONFLICT (user_id, scope, target, resource, client, risk, coalesce(chat_id, ''))
         DO UPDATE SET decision = excluded.decision, origin = 'config', expires_at = NULL
         RETURNING id",
    )
    .bind(uuid::Uuid::new_v4().to_string())
    .bind(user_id)
    .bind(target)
    .bind(risk)
    .bind(decision)
    .bind(now_ms())
    .fetch_one(connection)
    .await?;
    Ok(id)
}

async fn scoped_target(db: &SqlitePool, user_id: i64, id: &str) -> Result<(String, String), ApiError> {
    let found = sqlx::query_as(
        "SELECT target, risk FROM permissions WHERE user_id = ? AND id = ?
         AND scope = 'mcp' AND target LIKE 'mcp.aurora.%' LIMIT 1",
    )
    .bind(user_id)
    .bind(id)
    .fetch_optional(db)
    .await?;
    found.ok_or_else(|| error(StatusCode::NOT_FOUND, "permission.aurora_rule_not_found"))
}

async fn record(
    state: &AppState,
    caller: &Caller,
    action: &str,
    target: &str,
    risk: &str,
    decision: Option<&str>,
) -> Result<(), ApiError> {
    audit::record(
        &state.db, caller.user_id, Some(&caller.session_id), action, &caller.client,
        &json!({"tool": target, "risk": risk, "decision": decision}),
    ).await?;
    state.hub.publish(caller.user_id, json!({"type":"permissions_changed"}));
    Ok(())
}

async fn create(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<CreateRule>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let id = insert_rule(&state.db, caller.user_id, &body.tool, &body.risk, body.decision.as_str()).await?;
    record(&state, &caller, "permission.aurora.create", &format!("mcp.aurora.{}", body.tool),
        &body.risk, Some(body.decision.as_str())).await?;
    Ok(Json(json!({"id": id, "decision": body.decision.as_str()})))
}

async fn save_selected(
    db: &SqlitePool, user_id: i64, tools: &[String], decision: &str,
) -> Result<(), ApiError> {
    if tools.is_empty() || tools.len() > 512 {
        return Err(error(StatusCode::BAD_REQUEST, "permission.invalid_selection"));
    }
    let mut transaction = db.begin().await?;
    for tool in tools {
        save_rule(&mut transaction, user_id, tool, "", decision).await?;
    }
    transaction.commit().await?;
    Ok(())
}

async fn bulk(
    State(state): State<AppState>, caller: Caller, Json(body): Json<BulkRules>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let mut tools = body.tools;
    tools.sort_unstable();
    tools.dedup();
    save_selected(&state.db, caller.user_id, &tools, body.decision.as_str()).await?;
    audit::record(&state.db, caller.user_id, Some(&caller.session_id), "permission.aurora.bulk",
        &caller.client, &json!({"tools":tools, "decision":body.decision.as_str()})).await?;
    state.hub.publish(caller.user_id, json!({"type":"permissions_changed"}));
    Ok(Json(json!({"updated":tools.len()})))
}

async fn change(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
    Json(body): Json<ChangeRule>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let (target, risk) = scoped_target(&state.db, caller.user_id, &id).await?;
    let updated = sqlx::query("UPDATE permissions SET decision = ? WHERE user_id = ? AND id = ?")
        .bind(body.decision.as_str()).bind(caller.user_id).bind(&id)
        .execute(&state.db).await?;
    if updated.rows_affected() != 1 {
        return Err(error(StatusCode::NOT_FOUND, "permission.aurora_rule_not_found"));
    }
    record(&state, &caller, "permission.aurora.change", &target, &risk, Some(body.decision.as_str())).await?;
    Ok(Json(json!({"ok":true})))
}

async fn remove(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
    person(&caller)?;
    let (target, risk) = scoped_target(&state.db, caller.user_id, &id).await?;
    let deleted = sqlx::query("DELETE FROM permissions WHERE user_id = ? AND id = ?")
        .bind(caller.user_id).bind(&id).execute(&state.db).await?;
    if deleted.rows_affected() != 1 {
        return Err(error(StatusCode::NOT_FOUND, "permission.aurora_rule_not_found"));
    }
    record(&state, &caller, "permission.aurora.delete", &target, &risk, None).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn events(
    State(state): State<AppState>,
    caller: Caller,
) -> Result<Json<Vec<Value>>, ApiError> {
    person(&caller)?;
    let rows: Vec<(String, String, Option<String>, Option<String>, Option<String>, i64)> = sqlx::query_as(
        "SELECT action, source, json_extract(meta, '$.tool'), json_extract(meta, '$.risk'),
                json_extract(meta, '$.decision'), created_at
         FROM events WHERE user_id = ? AND kind = 'audit' AND action LIKE 'permission.aurora.%'
         ORDER BY created_at DESC LIMIT 50",
    )
    .bind(caller.user_id).fetch_all(&state.db).await?;
    Ok(Json(rows.into_iter().map(|(action, source, tool, risk, decision, created_at)|
        json!({"action":action, "source":source, "tool":tool, "risk":risk, "decision":decision, "created_at":created_at})
    ).collect()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::permissions::{self, Request};
    use crate::db::testing::TestDb;

    async fn fixture() -> TestDb {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id,name,created_at) VALUES (1,'owner',0),(2,'other',0)").await;
        db.ok("INSERT INTO mcp_servers (id,user_id,name,transport,args,env_keys,url,created_at,updated_at)
               VALUES ('aurora-owner',1,'aurora','http','[]','[]','http://127.0.0.1:7779/mcp',0,0),
                      ('other-owner',2,'aurora','http','[]','[]','http://127.0.0.1:7779/mcp',0,0)").await;
        db.ok("INSERT INTO mcp_tools (server_id,name,description,input_schema,risk,enabled,seen_at)
               VALUES ('aurora-owner','aurora.browser.tabs','','{}','low',1,0),
                      ('other-owner','aurora.secret.tool','','{}','high',1,0)").await;
        db
    }

    #[tokio::test]
    async fn aurora_rule_rejects_foreign_and_invented_tools() {
        let db = fixture().await;
        assert!(insert_rule(&db.pool, 1, "aurora.secret.tool", "", "allow").await.is_err());
        assert!(insert_rule(&db.pool, 1, "not-a-real-tool", "", "allow").await.is_err());
        assert!(insert_rule(&db.pool, 1, "aurora.*", "", "allow").await.is_err());
        assert!(insert_rule(&db.pool, 1, "aurora.browser.tabs", "", "bypass").await.is_err());
        assert!(insert_rule(&db.pool, 1, "*", "", "allow").await.is_err());
        assert_eq!(db.int("SELECT count(*) FROM permissions WHERE user_id=1 AND scope='mcp'").await,0);
        db.close().await;
    }

    #[tokio::test]
    async fn aurora_rule_scoped_and_deny_is_effective() {
        let db = fixture().await;
        let id = insert_rule(&db.pool, 1, "aurora.browser.tabs", "", "deny").await.ok().expect("rule inserted");
        assert!(scoped_target(&db.pool, 2, &id).await.is_err());
        assert!(scoped_target(&db.pool, 1, "default-1-low").await.is_err());
        let req = Request { user_id:1, scope:"mcp".into(),
            target:"mcp.aurora.aurora.browser.tabs".into(), risk:"low".into(), ..Default::default() };
        let (decision, _) = permissions::resolve(&db.pool, &req).await.unwrap();
        assert_eq!(decision, permissions::Decision::Deny);
        let native = Request {
            scope: "tool".into(), target: "aurora.browser.tabs".into(), client: "mcp".into(),
            ..req
        };
        assert_eq!(permissions::resolve(&db.pool, &native).await.unwrap(), (permissions::Decision::Deny, Some(id.clone())));
        let repeat = insert_rule(&db.pool, 1, "aurora.browser.tabs", "", "ask").await.ok().expect("rule updated");
        assert_eq!(repeat,id);
        assert_eq!(db.int("SELECT count(*) FROM permissions WHERE user_id=1 AND scope='mcp'").await,1);
        db.close().await;
    }

    #[tokio::test]
    async fn aurora_risk_defaults_respect_scope_and_specific_rules() {
        let db = fixture().await;
        let id = insert_rule(&db.pool, 1, "*", "low", "deny").await.ok().expect("risk rule inserted");
        let mut req = Request { user_id: 1, scope: "tool".into(), target: "aurora.browser.tabs".into(),
            risk: "low".into(), client: "mcp".into(), ..Default::default() };
        let resolved = permissions::resolve(&db.pool, &req).await.unwrap();
        assert_eq!(resolved, (permissions::Decision::Deny, Some(id.clone())));
        req.scope = "mcp".into();
        req.target = "mcp.aurora.aurora.browser.tabs".into();
        assert_eq!(permissions::resolve(&db.pool, &req).await.unwrap().1, Some(id.clone()));
        req.risk = "medium".into();
        assert_ne!(permissions::resolve(&db.pool, &req).await.unwrap().1, Some(id.clone()));
        req.risk = "low".into();
        req.target = "mcp.other.tool".into();
        assert_ne!(permissions::resolve(&db.pool, &req).await.unwrap().1, Some(id));
        req.target = "mcp.aurora.aurora.browser.tabs".into();
        let specific = insert_rule(&db.pool, 1, "aurora.browser.tabs", "", "ask").await.ok().expect("specific rule inserted");
        assert_eq!(permissions::resolve(&db.pool, &req).await.unwrap(), (permissions::Decision::Ask, Some(specific)));
        db.close().await;
    }

    #[tokio::test]
    async fn aurora_batch_updates_only_selection_and_rolls_back_when_invalid() {
        let db = fixture().await;
        insert_rule(&db.pool, 1, "aurora.web.search", "", "deny").await.unwrap();
        let selected = ["aurora.browser.tabs".into(), "aurora.web.fetch".into()];
        save_selected(&db.pool, 1, &selected, "allow").await.unwrap();
        let load = |tool: &'static str| permissions::Request {
            user_id: 1, scope: "tool".into(), target: tool.into(), client: "mcp".into(),
            risk: "low".into(), ..Default::default()
        };
        assert_eq!(permissions::resolve(&db.pool, &load("aurora.web.search")).await.unwrap().0, permissions::Decision::Deny);
        for tool in ["aurora.browser.tabs", "aurora.web.fetch"] {
            assert_eq!(permissions::resolve(&db.pool, &load(tool)).await.unwrap().0, permissions::Decision::Allow);
        }
        let invalid = ["aurora.browser.tabs".into(), "aurora.secret.tool".into()];
        assert!(save_selected(&db.pool, 1, &invalid, "deny").await.is_err());
        assert_eq!(permissions::resolve(&db.pool, &load("aurora.browser.tabs")).await.unwrap().0, permissions::Decision::Allow);
        db.close().await;
    }
}
