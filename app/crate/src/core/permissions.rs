// The one permission system (table `permissions`, 0006). A request is
// scope + target + resource + client + chat + risk; every rule that matches
// it competes, the most specific wins and, on a tie, deny wins. No match at
// all = ask (never allow by accident).

use std::path::Path;

use serde_json::json;
use sqlx::SqlitePool;

use crate::core::approvals::{self, Approval, ApprovalError, NewApproval};
use crate::core::hub::Hub;
use crate::core::notifications::{self, NewNotification};
use crate::core::{audit, now_ms, shell, truncate_chars};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Decision {
    Allow,
    Ask,
    Deny,
}

impl Decision {
    fn parse(s: &str) -> Self {
        match s {
            "allow" => Self::Allow,
            "deny" => Self::Deny,
            _ => Self::Ask,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Allow => "allow",
            Self::Ask => "ask",
            Self::Deny => "deny",
        }
    }
}

#[derive(Clone, Debug, Default)]
pub struct Request {
    pub user_id: i64,
    pub scope: String,
    pub target: String,
    pub resource: String,
    pub client: String,
    pub chat_id: Option<String>,
    pub risk: String,
}

#[derive(sqlx::FromRow, Debug)]
struct Rule {
    id: String,
    scope: String,
    target: String,
    resource: String,
    client: String,
    chat_id: Option<String>,
    risk: String,
    decision: String,
}

/// `*` matches anything (including `/`), `?` one character. Case-sensitive.
pub fn glob_match(pattern: &str, text: &str) -> bool {
    let (p, t): (Vec<char>, Vec<char>) = (pattern.chars().collect(), text.chars().collect());
    let (mut pi, mut ti, mut star, mut mark) = (0, 0, None, 0);
    while ti < t.len() {
        if pi < p.len() && (p[pi] == '?' || p[pi] == t[ti]) {
            pi += 1;
            ti += 1;
        } else if pi < p.len() && p[pi] == '*' {
            star = Some(pi);
            mark = ti;
            pi += 1;
        } else if let Some(s) = star {
            pi = s + 1;
            mark += 1;
            ti = mark;
        } else {
            return false;
        }
    }
    p[pi..].iter().all(|&c| c == '*')
}

fn is_glob(s: &str) -> bool {
    s.contains(['*', '?'])
}

/// Specificity weights: a narrower field always outweighs every broader
/// one below it, so "this tool in this chat" beats "anything medium".
fn specificity(rule: &Rule) -> u32 {
    let target = match rule.target.as_str() {
        "*" => 0,
        t if is_glob(t) => 4,
        _ => 8,
    };
    (rule.chat_id.is_some() as u32) * 64
        + (!rule.client.is_empty() as u32) * 32
        + (rule.scope != "*") as u32 * 16
        + target
        + (!rule.resource.is_empty() as u32) * 2
        + (!rule.risk.is_empty() as u32)
}

fn matches(rule: &Rule, req: &Request) -> bool {
    matches_target(rule, req, &req.target)
}

fn matches_target(rule: &Rule, req: &Request, target: &str) -> bool {
    (rule.scope == "*" || rule.scope == req.scope)
        && glob_match(&rule.target, target)
        && (rule.resource.is_empty() || glob_match(&rule.resource, &req.resource))
        && (rule.client.is_empty() || rule.client == req.client)
        && (rule.chat_id.is_none() || rule.chat_id == req.chat_id)
        && (rule.risk.is_empty() || rule.risk == req.risk)
}

/// The decision and the rule that made it (None = no rule matched → ask).
pub async fn resolve(
    db: &SqlitePool,
    req: &Request,
) -> Result<(Decision, Option<String>), sqlx::Error> {
    // Match saved Aurora rules against the native tool along with its current rules.
    let aurora = (req.scope == "tool" && crate::tools::aurora_tools().any(|tool| tool.name == req.target))
        .then(|| Request {
            scope: "mcp".into(),
            target: format!("mcp.aurora.{}", req.target),
            ..req.clone()
        });
    let old_gateway_name = aurora.as_ref().map(|_| format!("mcp.aurora.{}", req.target.replace('.', "_")));
    let rules: Vec<Rule> = sqlx::query_as(
        "SELECT id, scope, target, resource, client, chat_id, risk, decision FROM permissions
         WHERE user_id = ? AND scope IN ('*', ?, ?) AND (expires_at IS NULL OR expires_at > ?)",
    )
    .bind(req.user_id)
    .bind(&req.scope)
    .bind(aurora.as_ref().map(|req| req.scope.as_str()))
    .bind(now_ms())
    .fetch_all(db)
    .await?;
    let best = rules.iter().filter(|rule| {
        matches(rule, req) || aurora.as_ref().is_some_and(|legacy| {
            rule.scope == "mcp" && rule.target.starts_with("mcp.aurora.")
                && (matches(rule, legacy) || old_gateway_name.as_ref().is_some_and(|name| matches_target(rule, legacy, name)))
        })
    }).max_by_key(|r| {
        (
            specificity(r),
            Decision::parse(&r.decision) == Decision::Deny,
        )
    });
    Ok(best.map_or((Decision::Ask, None), |r| {
        (Decision::parse(&r.decision), Some(r.id.clone()))
    }))
}

/// "Always" on a prompt: a rule so next time it is not asked. It covers the
/// tool at this risk in this chat (the next `ls` must not ask again); high
/// risk and `confirm` dialogs stay exact, so one allowed `rm` never allows
/// the next and "Delete a.txt?" never answers "Delete b.txt?".
pub async fn remember(db: &SqlitePool, req: &Request, allow: bool) -> Result<String, sqlx::Error> {
    let wide = req.risk != "high" && req.target != "confirm";
    let (resource, risk) = if wide {
        ("", req.risk.as_str())
    } else {
        (req.resource.as_str(), "")
    };
    let (id,): (String,) = sqlx::query_as(
        "INSERT INTO permissions (id, user_id, scope, target, resource, chat_id, risk, decision, origin, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'remembered', ?)
         ON CONFLICT (user_id, scope, target, resource, client, risk, coalesce(chat_id, ''))
         DO UPDATE SET decision = excluded.decision, origin = 'remembered'
         RETURNING id",
    )
    .bind(uuid::Uuid::new_v4().to_string())
    .bind(req.user_id)
    .bind(&req.scope)
    .bind(&req.target)
    .bind(resource)
    .bind(&req.chat_id)
    .bind(risk)
    .bind(if allow { "allow" } else { "deny" })
    .bind(now_ms())
    .fetch_one(db)
    .await?;
    Ok(id)
}

pub const PERMISSION_ACTION: &str = "permission";
pub const MCP_PI_CONFIRM_TOOLS: [&str; 3] = ["bash", "edit", "write"];
pub const MCP_PI_RULE_PREFIX: &str = "mcp.pi.";
pub(crate) const MCP_CONNECTOR_RULE_PREFIX: &str = "mcp.connector.";

pub(crate) fn mcp_connector_rule_target(tool: &str) -> String {
    let prefix = if MCP_PI_CONFIRM_TOOLS.contains(&tool) { MCP_PI_RULE_PREFIX } else { MCP_CONNECTOR_RULE_PREFIX };
    format!("{prefix}{tool}")
}

// A linked client can still be managed while its OAuth access token is refreshable.
pub(crate) const ACTIVE_MCP_CLIENT: &str = "s.user_id = ?2 AND s.client = 'mcp' AND s.revoked_at IS NULL
    AND (s.expires_at IS NULL OR s.expires_at > ?1 OR EXISTS (
        SELECT 1 FROM mcp_oauth_refresh r WHERE r.session_id = s.id AND r.expires_at > ?1
    ))";

pub(crate) async fn set_mcp_pi_permission<'e>(
    executor: impl sqlx::SqliteExecutor<'e>,
    user_id: i64,
    session_id: &str,
    tool: &str,
    decision: Decision,
) -> Result<Option<String>, sqlx::Error> {
    let target = mcp_connector_rule_target(tool);
    sqlx::query_scalar(&format!(
        "INSERT INTO permissions (id, user_id, scope, target, resource, client, decision, origin, created_at)
         SELECT ?3, s.user_id, 'mcp', ?4, s.id, 'mcp', ?5, 'config', ?1
         FROM sessions s WHERE s.id = ?6 AND {ACTIVE_MCP_CLIENT}
         ON CONFLICT (user_id, scope, target, resource, client, risk, coalesce(chat_id, ''))
         DO UPDATE SET decision = excluded.decision, origin = 'config', expires_at = NULL
         RETURNING id"
    )).bind(now_ms()).bind(user_id).bind(uuid::Uuid::new_v4().to_string()).bind(target)
        .bind(decision.as_str()).bind(session_id).fetch_optional(executor).await
}

async fn connector_decision(
    db: &SqlitePool, req: &Request, session_id: &str,
) -> Result<Option<(String, Decision)>, sqlx::Error> {
    if req.client != "mcp" { return Ok(None); }
    let rule: Option<(String, String)> = sqlx::query_as(
        "SELECT id, decision FROM permissions WHERE user_id = ? AND scope = 'mcp'
         AND target = ? AND resource IN (?, '') AND client = 'mcp' AND risk = ''
         AND chat_id IS NULL AND (expires_at IS NULL OR expires_at > ?)
         ORDER BY CASE WHEN resource = ? THEN 0 ELSE 1 END LIMIT 1"
    ).bind(req.user_id).bind(mcp_connector_rule_target(&req.target))
        .bind(session_id).bind(now_ms()).bind(session_id).fetch_optional(db).await?;
    Ok(rule.map(|(id, decision)| (id, Decision::parse(&decision))))
}

pub fn can_remember(approval: &Approval) -> bool {
    let command = &approval.command.0;
    if command["rememberable"] == false {
        return false;
    }
    // Requests already pending when an older app is upgraded have no flag.
    let target = command["target"].as_str().unwrap_or_default();
    !(command["client"] == "mcp" && ((command["scope"] == "pi" && MCP_PI_CONFIRM_TOOLS.contains(&target))
        || (command["scope"] == "mcp" && target.starts_with("mcp.remote."))))
}

#[derive(thiserror::Error, Debug)]
pub enum RuleError {
    #[error("permission.rule_not_found")]
    NotFound,
    /// The three per-risk defaults are edited, never deleted: without them
    /// nothing says what low risk does.
    #[error("permission.default_rule")]
    DefaultRule,
    #[error("permission.invalid_decision")]
    InvalidDecision,
    #[error(transparent)]
    Db(#[from] sqlx::Error),
}

/// A rule as the Settings screen shows it (chat title for the "in this chat" ones).
#[derive(sqlx::FromRow, serde::Serialize)]
pub struct RuleView {
    pub id: String,
    pub scope: String,
    pub target: String,
    pub resource: String,
    pub client: String,
    pub chat_id: Option<String>,
    pub chat_title: Option<String>,
    pub risk: String,
    pub decision: String,
    pub origin: String,
    pub created_at: i64,
}

pub async fn list_rules(db: &SqlitePool, user_id: i64) -> Result<Vec<RuleView>, sqlx::Error> {
    sqlx::query_as(
        "SELECT p.id, p.scope, p.target, p.resource, p.client, p.chat_id, c.title AS chat_title, p.risk, p.decision, p.origin, p.created_at
         FROM permissions p LEFT JOIN chats c ON c.id = p.chat_id
         WHERE p.user_id = ? AND (p.expires_at IS NULL OR p.expires_at > ?)
         ORDER BY p.id LIKE 'default-%' DESC, p.created_at DESC",
    )
    .bind(user_id)
    .bind(now_ms())
    .fetch_all(db)
    .await
}

pub async fn set_rule_decision(
    db: &SqlitePool,
    user_id: i64,
    id: &str,
    decision: &str,
) -> Result<(), RuleError> {
    if !["allow", "ask", "deny"].contains(&decision) {
        return Err(RuleError::InvalidDecision);
    }
    let done = sqlx::query("UPDATE permissions SET decision = ? WHERE id = ? AND user_id = ?")
        .bind(decision)
        .bind(id)
        .bind(user_id)
        .execute(db)
        .await?;
    if done.rows_affected() == 0 {
        Err(RuleError::NotFound)
    } else {
        Ok(())
    }
}

pub async fn delete_rule(db: &SqlitePool, user_id: i64, id: &str) -> Result<(), RuleError> {
    if id.starts_with("default-") {
        return Err(RuleError::DefaultRule);
    }
    let done = sqlx::query("DELETE FROM permissions WHERE id = ? AND user_id = ?")
        .bind(id)
        .bind(user_id)
        .execute(db)
        .await?;
    if done.rows_affected() == 0 {
        Err(RuleError::NotFound)
    } else {
        Ok(())
    }
}

/// The rules' answer without asking anyone: Some(allow) or None (= ask).
/// Audited like `check`.
pub async fn decide(
    db: &SqlitePool,
    req: &Request,
    session_id: &str,
) -> Result<Option<bool>, sqlx::Error> {
    let relay = relay_mode(db, req).await?;
    if relay.as_deref() == Some("block") {
        let detail =
            json!({ "scope": req.scope, "target": req.target, "risk": req.risk, "mode": "block" });
        audit::record(
            db,
            req.user_id,
            Some(session_id),
            "permission.deny",
            &req.client,
            &detail,
        )
        .await?;
        return Ok(Some(false));
    }
    let (mut decision, mut rule) = resolve(db, req).await?;
    if let Some((id, connector)) = connector_decision(db, req, session_id).await? {
        if (connector == Decision::Ask && decision != Decision::Deny)
            || (connector == Decision::Allow && decision == Decision::Deny)
        {
            return Ok(None);
        }
        if connector != Decision::Ask {
            decision = connector;
            rule = Some(id);
        }
    }
    let mut mode = None;
    if decision == Decision::Ask {
        let chat_mode = match relay {
            Some(m) => Some(m),
            None => chat_mode(db, req).await?,
        };
        if !chat_mode.as_deref().is_some_and(|m| mode_allows(m, req)) {
            return Ok(None);
        }
        (decision, mode) = (Decision::Allow, chat_mode);
    }
    let detail = json!({ "scope": req.scope, "target": req.target, "resource": truncate_chars(&req.resource, 500), "risk": req.risk, "rule": rule, "mode": mode });
    audit::record(
        db,
        req.user_id,
        Some(session_id),
        &format!("permission.{}", decision.as_str()),
        &req.client,
        &detail,
    )
    .await?;
    Ok(Some(decision == Decision::Allow))
}

pub const RELAY_MODES: [&str; 2] = ["auto", "block"];

/// The timed mode the person picked in the extension widget; it only ever
/// narrows or loosens up to `auto`, never `bypass`, and lapses by itself.
async fn relay_mode(db: &SqlitePool, req: &Request) -> Result<Option<String>, sqlx::Error> {
    if req.client != "extension" || req.chat_id.is_some() {
        return Ok(None);
    }
    let row: Option<(Option<String>, Option<i64>)> = sqlx::query_as(
        "SELECT json_extract(config, '$.permission_mode'), json_extract(config, '$.permission_until') FROM user_extensions WHERE user_id = ? AND extension_id = 'relay'",
    )
    .bind(req.user_id)
    .fetch_optional(db)
    .await?;
    Ok(row.and_then(|(mode, until)| {
        let mode = mode.filter(|m| RELAY_MODES.contains(&m.as_str()))?;
        (until? > now_ms()).then_some(mode)
    }))
}

/// The chat's mode, or the person's default when the chat has none. Only
/// requests made in a chat have one (a relay or a terminal does not).
async fn chat_mode(db: &SqlitePool, req: &Request) -> Result<Option<String>, sqlx::Error> {
    let Some(chat_id) = &req.chat_id else {
        return Ok(None);
    };
    let row: Option<(String,)> = sqlx::query_as(
        "SELECT coalesce(c.mode, u.chat_mode) FROM chats c JOIN users u ON u.id = c.user_id WHERE c.id = ? AND c.user_id = ?",
    )
    .bind(chat_id)
    .bind(req.user_id)
    .fetch_optional(db)
    .await?;
    Ok(row.map(|(mode,)| mode))
}

/// What a mode lets through when the rules would ask. A `confirm` dialog is
/// a question for the person, never answered by a mode.
fn mode_allows(mode: &str, req: &Request) -> bool {
    req.target != "confirm"
        && match mode {
            "bypass" => true,
            "auto" => req.risk != "high",
            "edit" => matches!(req.target.as_str(), "edit" | "write"),
            _ => false,
        }
}

/// A Pi extension's `confirm` dialog as a request. The resource is the exact
/// text (title + message), so "always" for "Delete a.txt?" never answers
/// "Delete b.txt?". Medium risk: the per-risk defaults ask; only a rule the
/// person made answers it.
pub fn confirm_request(user_id: i64, chat_id: Option<&str>, dialog: &serde_json::Value) -> Request {
    let text = |key: &str| dialog[key].as_str().unwrap_or_default();
    Request {
        user_id,
        scope: "pi".into(),
        target: "confirm".into(),
        resource: format!("{}\n{}", text("title"), text("message"))
            .trim_end()
            .into(),
        client: "pi".into(),
        chat_id: chat_id.map(str::to_owned),
        risk: "medium".into(),
    }
}

pub enum Verdict {
    Allow,
    Deny,
    /// Asked on every device of the user; the answer lands on the approval.
    Ask(Approval),
}

/// Decides a request or, when the rules say ask, opens an approval (with its
/// notification and a live event). The approval's `command` carries the
/// request so "always" can turn it into a rule later.
pub async fn check(
    db: &SqlitePool,
    hub: &Hub,
    req: &Request,
    session_id: &str,
) -> Result<Verdict, ApprovalError> {
    if let Some(allow) = decide(db, req, session_id).await? {
        return Ok(if allow { Verdict::Allow } else { Verdict::Deny });
    }
    let conflict = req.client == "mcp" && resolve(db, req).await?.0 == Decision::Deny;
    ask(db, hub, req, session_id, conflict, conflict).await
}

async fn ask(
    db: &SqlitePool, hub: &Hub, req: &Request, session_id: &str, force: bool, requires_per_action: bool,
) -> Result<Verdict, ApprovalError> {
    let detail = json!({ "scope": req.scope, "target": req.target, "resource": truncate_chars(&req.resource, 500), "risk": req.risk, "rule": null });
    let command = json!({
        "scope": req.scope, "target": req.target, "resource": req.resource,
        "client": req.client, "chat_id": req.chat_id, "risk": req.risk,
        "rememberable": !force,
        "requires_per_action": requires_per_action,
    });
    let new = NewApproval {
        user_id: req.user_id,
        chat_id: req.chat_id.as_deref(),
        session_id: Some(session_id),
        action: PERMISSION_ACTION,
        command,
        reason: None,
    };
    let approval = match approvals::create_pending(db, new).await {
        Ok(approval) => approval,
        // Too big to show a person (e.g. a 40 KB script): refuse rather than ask blind.
        Err(ApprovalError::Invalid(_)) => {
            audit::record(
                db,
                req.user_id,
                Some(session_id),
                "permission.refused_too_large",
                &req.client,
                &detail,
            )
            .await?;
            return Ok(Verdict::Deny);
        }
        Err(err) => return Err(err),
    };
    notifications::create(
        db,
        NewNotification {
            user_id: req.user_id,
            level: "action",
            kind: "approval",
            message_key: "approval.requested",
            params: json!({ "scope": req.scope, "target": req.target, "resource": truncate_chars(&req.resource, 500), "risk": req.risk }),
            fallback_text: &format!("{} wants to run {}", req.client, req.target),
            approval_id: Some(&approval.id),
            link: None,
            dedup_key: None,
            actions: if force { json!([
                { "id": "allow", "label_key": "actions.allow" },
                { "id": "deny", "label_key": "actions.deny" }
            ]) } else { json!([
                { "id": "allow", "label_key": "actions.allow" },
                { "id": "always", "label_key": "actions.always" },
                { "id": "deny", "label_key": "actions.deny" }
            ]) },
        },
    )
    .await?;
    hub.publish(
        req.user_id,
        json!({ "type": "approval_requested", "approval": approval }),
    );
    audit::record(
        db,
        req.user_id,
        Some(session_id),
        "permission.ask",
        &req.client,
        &detail,
    )
    .await?;
    Ok(Verdict::Ask(approval))
}

/// `check`, and when it asks, wait for the person's answer on any device.
/// Expired or denied = false.
pub async fn check_and_wait(
    db: &SqlitePool,
    hub: &Hub,
    req: &Request,
    session_id: &str,
) -> Result<bool, ApprovalError> {
    wait(db, check(db, hub, req, session_id).await?).await
}

pub async fn confirm_and_wait(
    db: &SqlitePool, hub: &Hub, req: &Request, session_id: &str,
) -> Result<bool, ApprovalError> {
    confirm(db, hub, req, session_id, false).await
}

pub(crate) async fn confirm_protected_action(
    db: &SqlitePool, hub: &Hub, req: &Request, session_id: &str,
) -> Result<bool, ApprovalError> {
    confirm(db, hub, req, session_id, true).await
}

async fn confirm(
    db: &SqlitePool, hub: &Hub, req: &Request, session_id: &str, requires_per_action: bool,
) -> Result<bool, ApprovalError> {
    // A standing MCP tool rule answers the normal confirmation gate as well.
    // An explicit protected action still needs its own confirmation.
    if req.client == "mcp" && !requires_per_action
        && !(req.scope == "pi" && MCP_PI_CONFIRM_TOOLS.contains(&req.target.as_str()))
    {
        if let Some(allowed) = decide(db, req, session_id).await? {
            return Ok(allowed);
        }
    }
    let shared = resolve(db, req).await?.0;
    let connector = connector_decision(db, req, session_id).await?;
    if connector.as_ref().is_some_and(|(_, decision)| *decision == Decision::Deny) {
        return Ok(false);
    }
    if shared == Decision::Deny {
        if connector.as_ref().is_some_and(|(_, decision)| *decision == Decision::Allow) {
            return wait(db, ask(db, hub, req, session_id, true, true).await?).await;
        }
        return Ok(false);
    }
    if req.scope == "pi" && req.client == "mcp" && MCP_PI_CONFIRM_TOOLS.contains(&req.target.as_str()) {
        // Only an explicit MCP tool rule (all authorized clients or this
        // credential) can answer this prompt; risk defaults cannot opt in.
        if let Some((id, decision)) = connector {
            if decision != Decision::Ask {
                audit::record(db, req.user_id, Some(session_id),
                    &format!("permission.{}", decision.as_str()), &req.client,
                    &json!({"scope":req.scope, "target":req.target, "risk":req.risk, "rule":id})).await?;
                return Ok(decision == Decision::Allow);
            }
        }
    }
    wait(db, ask(db, hub, req, session_id, true, requires_per_action).await?).await
}

async fn wait(db: &SqlitePool, verdict: Verdict) -> Result<bool, ApprovalError> {
    let approval = match verdict {
        Verdict::Allow => return Ok(true),
        Verdict::Deny => return Ok(false),
        Verdict::Ask(approval) => approval,
    };
    // ponytail: polls the row every 500 ms (bounded by the approval TTL);
    // wake on the hub's approval_resolved if many waiters pile up.
    loop {
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
        let (status, expires_at): (String, i64) =
            sqlx::query_as("SELECT status, expires_at FROM approvals WHERE id = ?")
                .bind(&approval.id)
                .fetch_one(db)
                .await?;
        match status.as_str() {
            "pending" if expires_at > now_ms() => continue,
            "approved" => return Ok(true),
            _ => return Ok(false),
        }
    }
}

/// What a person's client asks Pi to do directly through the bridge (not
/// Pi's own tools): target, risk and resource, or None when not gated.
pub fn client_command_risk(
    method: &str,
    command: &serde_json::Value,
    workspace: &Path,
) -> Option<(String, &'static str, String)> {
    match method {
        "bash" => {
            let (risk, resource) = pi_tool_risk("bash", command, workspace);
            Some(("bash".into(), risk, resource))
        }
        "export" | "export_html" => {
            let path = command["outputPath"].as_str().filter(|p| !p.is_empty())?;
            Some((
                method.into(),
                if inside(workspace, path) {
                    "low"
                } else {
                    "high"
                },
                path.into(),
            ))
        }
        "resources" => {
            let operation = command["package"]["operation"].as_str()?;
            let source = command["package"]["source"]
                .as_str()
                .unwrap_or_default()
                .into();
            Some((
                format!("package.{operation}"),
                if operation == "remove" {
                    "medium"
                } else {
                    "high"
                },
                source,
            ))
        }
        // Trusting a project lets its `.pi` extensions run: code execution.
        // Revoking trust (false / null) is always safe.
        "trust" if command["decision"] == true => {
            Some(("trust".into(), "high", workspace.display().to_string()))
        }
        "preferences"
            if command["change"]["id"] == "default-project-trust"
                && command["change"]["value"] == "always" =>
        {
            Some(("trust.default".into(), "high", "always".into()))
        }
        _ => None,
    }
}

/// The request a permission approval was opened for.
pub fn request_of(approval: &Approval) -> Option<Request> {
    let c = &approval.command.0;
    (approval.action == PERMISSION_ACTION).then(|| Request {
        user_id: approval.user_id,
        scope: c["scope"].as_str().unwrap_or_default().into(),
        target: c["target"].as_str().unwrap_or_default().into(),
        resource: c["resource"].as_str().unwrap_or_default().into(),
        client: c["client"].as_str().unwrap_or_default().into(),
        chat_id: c["chat_id"].as_str().map(str::to_owned),
        risk: c["risk"].as_str().unwrap_or_default().into(),
    })
}

/// Risk and resource of a Pi tool call. File tools inside the user's
/// workspace are low, outside it high; bash is medium unless the shell guard
/// calls it destructive or blocked (high). Unknown tools are medium.
pub fn pi_tool_risk(
    tool: &str,
    input: &serde_json::Value,
    workspace: &Path,
) -> (&'static str, String) {
    let text = |key: &str| {
        input
            .get(key)
            .and_then(|v| v.as_str())
            .unwrap_or_default()
            .to_owned()
    };
    match tool {
        // `canvas` only shows, points at, asks and looks (pi-extension/canvas.ts).
        "read" | "ls" | "grep" | "find" | "canvas" => ("low", text("path")),
        "edit" | "write" => {
            let path = text("path");
            (
                if inside(workspace, &path) {
                    "low"
                } else {
                    "high"
                },
                path,
            )
        }
        "bash" | "powershell" => {
            let command = text("command");
            (
                if shell::validate_shell_command(&command).is_err() {
                    "high"
                } else {
                    "medium"
                },
                command,
            )
        }
        _ => ("medium", String::new()),
    }
}

/// Lexical check (the file may not exist yet): relative paths are taken
/// from the workspace, `..` climbing out makes it outside.
fn inside(workspace: &Path, path: &str) -> bool {
    use std::path::Component;
    let full = if Path::new(path).is_absolute() {
        Path::new(path).to_path_buf()
    } else {
        workspace.join(path)
    };
    let mut normal = std::path::PathBuf::new();
    for part in full.components() {
        match part {
            Component::ParentDir => {
                normal.pop();
            }
            Component::CurDir => {}
            other => normal.push(other),
        }
    }
    !path.is_empty() && normal.starts_with(workspace)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::testing::TestDb;
    use serde_json::json;

    fn req(scope: &str, target: &str, resource: &str, risk: &str) -> Request {
        Request {
            user_id: 1,
            scope: scope.into(),
            target: target.into(),
            resource: resource.into(),
            client: "pi".into(),
            chat_id: None,
            risk: risk.into(),
        }
    }

    #[test]
    fn globs() {
        assert!(glob_match("*", "anything/at/all"));
        assert!(glob_match("git *", "git status"));
        assert!(!glob_match("git *", "rm -rf /"));
        assert!(glob_match("workspace/**", "workspace/a/b.rs"));
        assert!(glob_match("github/*", "github/create_issue"));
        assert!(glob_match("fil?.txt", "file.txt"));
        assert!(!glob_match("bash", "bashx"));
    }

    #[tokio::test]
    async fn most_specific_wins_deny_wins_ties_and_defaults_apply() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0), (2, 'b', 0)")
            .await;
        let decide = |r: Request| {
            let pool = db.pool.clone();
            async move { resolve(&pool, &r).await.unwrap().0 }
        };
        // The three per-risk defaults every user is born with.
        assert_eq!(
            decide(req("pi", "read", "src/a.rs", "low")).await,
            Decision::Allow
        );
        assert_eq!(
            decide(req("pi", "bash", "ls", "medium")).await,
            Decision::Ask
        );
        assert_eq!(
            decide(req("pi", "bash", "rm -rf /", "high")).await,
            Decision::Ask
        );

        let rule = "INSERT INTO permissions (id, user_id, scope, target, resource, chat_id, decision, created_at) VALUES";
        db.ok(&format!(
            "{rule} ('r1', 1, 'pi', 'bash', '', NULL, 'allow', 0)"
        ))
        .await;
        assert_eq!(
            decide(req("pi", "bash", "ls", "medium")).await,
            Decision::Allow,
            "a tool rule beats the risk default"
        );
        db.ok(&format!(
            "{rule} ('r2', 1, 'pi', 'bash', 'rm *', NULL, 'deny', 0)"
        ))
        .await;
        assert_eq!(
            decide(req("pi", "bash", "rm x", "high")).await,
            Decision::Deny,
            "resource narrows it further"
        );
        db.ok(&format!("{rule} ('r3', 1, 'pi', 'b*', '', NULL, 'deny', 0), ('r4', 1, 'pi', 'b?sh', '', NULL, 'allow', 0)")).await;
        assert_eq!(
            decide(req("pi", "bash", "ls", "medium")).await,
            Decision::Allow,
            "exact target beats globs"
        );
        db.ok("DELETE FROM permissions WHERE id = 'r1'").await;
        assert_eq!(
            decide(req("pi", "bash", "ls", "medium")).await,
            Decision::Deny,
            "equal specificity: deny wins"
        );

        db.ok("INSERT INTO chats (id, user_id, created_at, updated_at) VALUES ('c1', 1, 0, 0)")
            .await;
        db.ok(&format!(
            "{rule} ('r5', 1, 'pi', 'write', '', 'c1', 'allow', 0)"
        ))
        .await;
        let mut in_chat = req("pi", "write", "/etc/x", "high");
        in_chat.chat_id = Some("c1".into());
        assert_eq!(decide(in_chat).await, Decision::Allow);
        assert_eq!(
            decide(req("pi", "write", "/etc/x", "high")).await,
            Decision::Ask,
            "a chat rule stays in its chat"
        );

        let mut other = req("pi", "bash", "rm x", "high");
        other.user_id = 2;
        assert_eq!(decide(other).await, Decision::Ask, "rules are per user");
        db.ok("DELETE FROM permissions WHERE user_id = 1").await;
        assert_eq!(
            resolve(&db.pool, &req("pi", "read", "x", "low"))
                .await
                .unwrap(),
            (Decision::Ask, None),
            "no rule at all asks"
        );
        db.close().await;
    }

    #[tokio::test]
    async fn the_person_edits_their_own_rules_only() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0), (2, 'b', 0)")
            .await;
        let mine = remember(&db.pool, &req("pi", "bash", "cargo test", "medium"), true)
            .await
            .unwrap();
        let rules = list_rules(&db.pool, 1).await.unwrap();
        assert_eq!(rules.len(), 4, "3 defaults + the remembered one");
        assert!(
            rules[..3].iter().all(|r| r.id.starts_with("default-")),
            "defaults first"
        );

        set_rule_decision(&db.pool, 1, "default-1-medium", "allow")
            .await
            .unwrap();
        assert_eq!(
            resolve(&db.pool, &req("pi", "bash", "ls", "medium"))
                .await
                .unwrap()
                .0,
            Decision::Allow
        );
        assert!(matches!(
            set_rule_decision(&db.pool, 1, &mine, "maybe").await,
            Err(RuleError::InvalidDecision)
        ));
        assert!(matches!(
            delete_rule(&db.pool, 1, "default-1-low").await,
            Err(RuleError::DefaultRule)
        ));
        assert!(
            matches!(
                set_rule_decision(&db.pool, 2, &mine, "deny").await,
                Err(RuleError::NotFound)
            ),
            "another user's rule"
        );
        assert!(matches!(
            delete_rule(&db.pool, 2, &mine).await,
            Err(RuleError::NotFound)
        ));
        delete_rule(&db.pool, 1, &mine).await.unwrap();
        assert_eq!(list_rules(&db.pool, 1).await.unwrap().len(), 3);
        db.close().await;
    }

    #[tokio::test]
    async fn remember_creates_or_flips_one_rule() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0)")
            .await;
        let r = req("pi", "bash", "cargo test", "medium");
        let first = remember(&db.pool, &r, true).await.unwrap();
        assert_eq!(
            resolve(&db.pool, &r).await.unwrap(),
            (Decision::Allow, Some(first.clone()))
        );
        let again = remember(&db.pool, &r, false).await.unwrap();
        assert_eq!(first, again, "the same capability keeps one rule");
        assert_eq!(resolve(&db.pool, &r).await.unwrap().0, Decision::Deny);
        assert_eq!(
            resolve(&db.pool, &req("pi", "bash", "cargo build", "medium"))
                .await
                .unwrap()
                .0,
            Decision::Deny,
            "the tool at this risk"
        );
        assert_eq!(
            resolve(&db.pool, &req("pi", "bash", "rm x", "high"))
                .await
                .unwrap()
                .0,
            Decision::Ask,
            "not a riskier call"
        );

        let rm = req("pi", "bash", "rm a", "high");
        remember(&db.pool, &rm, true).await.unwrap();
        assert_eq!(resolve(&db.pool, &rm).await.unwrap().0, Decision::Allow);
        assert_eq!(
            resolve(&db.pool, &req("pi", "bash", "rm -rf b", "high"))
                .await
                .unwrap()
                .0,
            Decision::Ask,
            "high stays exact"
        );
        let confirm = req("pi", "confirm", "Delete a.txt?", "medium");
        remember(&db.pool, &confirm, true).await.unwrap();
        assert_eq!(
            resolve(&db.pool, &req("pi", "confirm", "Delete b.txt?", "medium"))
                .await
                .unwrap()
                .0,
            Decision::Ask,
            "confirm stays exact"
        );
        db.close().await;
    }

    #[tokio::test]
    async fn chat_modes_answer_what_the_rules_would_ask() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0)")
            .await;
        db.ok("INSERT INTO chats (id, user_id, created_at, updated_at) VALUES ('c1', 1, 0, 0)")
            .await;
        db.ok("INSERT INTO sessions (id, user_id, client, token_hash, created_at, last_used_at) VALUES ('s', 1, 'pi', 'h', 0, 0)").await;
        let asks = |target: &str, risk: &str, chat: bool| {
            let pool = db.pool.clone();
            let mut r = req("pi", target, "x", risk);
            r.chat_id = chat.then(|| "c1".into());
            async move { decide(&pool, &r, "s").await.unwrap() }
        };
        assert_eq!(
            asks("bash", "medium", true).await,
            None,
            "manual by default"
        );
        db.ok("UPDATE users SET chat_mode = 'auto' WHERE id = 1")
            .await;
        assert_eq!(
            asks("bash", "medium", true).await,
            Some(true),
            "the default applies to a chat without its own"
        );
        assert_eq!(
            asks("bash", "high", true).await,
            None,
            "auto still asks high"
        );
        assert_eq!(
            asks("bash", "medium", false).await,
            None,
            "no chat, no mode"
        );
        db.ok("UPDATE chats SET mode = 'edit' WHERE id = 'c1'")
            .await;
        assert_eq!(
            asks("write", "high", true).await,
            Some(true),
            "the chat's own mode wins"
        );
        assert_eq!(asks("bash", "medium", true).await, None);
        db.ok("UPDATE chats SET mode = 'bypass' WHERE id = 'c1'")
            .await;
        assert_eq!(asks("bash", "high", true).await, Some(true));
        assert_eq!(
            asks("confirm", "medium", true).await,
            None,
            "a confirm is the person's question"
        );
        db.ok("INSERT INTO permissions (id, user_id, scope, target, decision, created_at) VALUES ('no', 1, 'pi', 'bash', 'deny', 0)").await;
        assert_eq!(
            asks("bash", "high", true).await,
            Some(false),
            "a deny rule still denies"
        );
        db.close().await;
    }

    #[tokio::test]
    async fn check_decides_or_opens_an_approval_everyone_sees() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0)")
            .await;
        db.ok("INSERT INTO sessions (id, user_id, client, token_hash, created_at, last_used_at) VALUES ('s1', 1, 'pi', 'h', 0, 0)").await;
        let hub = Hub::default();
        let mut events = hub.subscribe(1);

        assert!(matches!(
            check(&db.pool, &hub, &req("pi", "read", "a.rs", "low"), "s1")
                .await
                .unwrap(),
            Verdict::Allow
        ));
        let Verdict::Ask(approval) = check(
            &db.pool,
            &hub,
            &req("pi", "bash", "cargo test", "medium"),
            "s1",
        )
        .await
        .unwrap() else {
            panic!("medium asks by default")
        };
        assert_eq!(
            events.recv().await.unwrap()["approval"]["id"],
            approval.id.as_str()
        );
        assert_eq!(db.int("SELECT count(*) FROM notifications WHERE approval_id IS NOT NULL AND resolved_at IS NULL").await, 1);
        let back = request_of(&approval).unwrap();
        assert_eq!(
            (
                back.target.as_str(),
                back.resource.as_str(),
                back.risk.as_str()
            ),
            ("bash", "cargo test", "medium")
        );

        db.ok("INSERT INTO permissions (id, user_id, scope, target, decision, created_at) VALUES ('no', 1, 'pi', 'bash', 'deny', 0)").await;
        assert!(matches!(
            check(&db.pool, &hub, &req("pi", "bash", "ls", "medium"), "s1")
                .await
                .unwrap(),
            Verdict::Deny
        ));
        let huge = req("pi", "bash", &"x".repeat(40_000), "medium");
        db.ok("DELETE FROM permissions WHERE id = 'no'").await;
        assert!(
            matches!(
                check(&db.pool, &hub, &huge, "s1").await.unwrap(),
                Verdict::Deny
            ),
            "too big to show is refused"
        );
        assert_eq!(
            db.int("SELECT count(*) FROM events WHERE action LIKE 'permission.%'")
                .await,
            4
        );
        db.close().await;
    }

    #[test]
    fn pi_tool_risks() {
        let ws = Path::new("/home/u/work");
        assert_eq!(
            pi_tool_risk("read", &json!({"path": "/etc/passwd"}), ws),
            ("low", "/etc/passwd".into())
        );
        assert_eq!(
            pi_tool_risk("edit", &json!({"path": "src/main.rs"}), ws).0,
            "low"
        );
        assert_eq!(
            pi_tool_risk("write", &json!({"path": "/home/u/work/a.txt"}), ws).0,
            "low"
        );
        assert_eq!(
            pi_tool_risk("write", &json!({"path": "../../.bashrc"}), ws).0,
            "high"
        );
        assert_eq!(
            pi_tool_risk("write", &json!({"path": "/etc/hosts"}), ws).0,
            "high"
        );
        assert_eq!(
            pi_tool_risk("bash", &json!({"command": "cargo test"}), ws),
            ("medium", "cargo test".into())
        );
        assert_eq!(
            pi_tool_risk("bash", &json!({"command": "ls && sudo rm -r /"}), ws).0,
            "high"
        );
        assert_eq!(
            pi_tool_risk("canvas", &json!({"action": "look"}), ws).0,
            "low"
        );
        assert_eq!(pi_tool_risk("made_up", &json!({}), ws).0, "medium");
    }

    #[test]
    fn client_command_risks() {
        let ws = Path::new("/home/u/work");
        let risk = |m: &str, c: serde_json::Value| client_command_risk(m, &c, ws);
        assert_eq!(
            risk("bash", json!({"command": "ls"})),
            Some(("bash".into(), "medium", "ls".into()))
        );
        assert_eq!(
            risk("bash", json!({"command": "rm -rf /"})).unwrap().1,
            "high"
        );
        assert_eq!(
            risk("export_html", json!({})),
            None,
            "Pi's default location"
        );
        assert_eq!(
            risk("export", json!({"outputPath": "out/s.jsonl"}))
                .unwrap()
                .1,
            "low"
        );
        assert_eq!(
            risk("export_html", json!({"outputPath": "/home/u/.bashrc"}))
                .unwrap()
                .1,
            "high"
        );
        assert_eq!(
            risk(
                "resources",
                json!({"change": {"key": "k", "enabled": true}})
            ),
            None
        );
        assert_eq!(
            risk(
                "resources",
                json!({"package": {"operation": "install", "source": "npm:x"}})
            ),
            Some(("package.install".into(), "high", "npm:x".into()))
        );
        assert_eq!(
            risk(
                "resources",
                json!({"package": {"operation": "remove", "source": "npm:x"}})
            )
            .unwrap()
            .1,
            "medium"
        );
        assert_eq!(risk("get_state", json!({})), None);
        assert_eq!(
            risk("trust", json!({"decision": true})),
            Some(("trust".into(), "high", "/home/u/work".into()))
        );
        assert_eq!(risk("trust", json!({"decision": false})), None);
        assert_eq!(risk("trust", json!({})), None, "read only");
        let default_trust =
            |value: &str| json!({"change": {"id": "default-project-trust", "value": value}});
        assert_eq!(
            risk("preferences", default_trust("always")).unwrap().0,
            "trust.default"
        );
        assert_eq!(risk("preferences", default_trust("ask")), None);
        assert_eq!(
            risk(
                "preferences",
                json!({"change": {"id": "hide-thinking", "value": "true"}})
            ),
            None
        );
    }

    #[tokio::test]
    async fn check_and_wait_follows_the_answer() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0)")
            .await;
        db.ok("INSERT INTO sessions (id, user_id, client, token_hash, created_at, last_used_at) VALUES ('s1', 1, 'app', 'h', 0, 0)").await;
        let hub = Hub::default();
        let mut events = hub.subscribe(1);
        let mut ask = req("pi", "bash", "ls", "medium");
        ask.client = "app".into();

        for answer in [true, false] {
            let person = async {
                let id = events.recv().await.unwrap()["approval"]["id"]
                    .as_str()
                    .unwrap()
                    .to_owned();
                approvals::resolve(&db.pool, &id, 1, answer).await.unwrap();
            };
            let (waited, _) = tokio::join!(check_and_wait(&db.pool, &hub, &ask, "s1"), person);
            assert_eq!(waited.unwrap(), answer);
        }
        assert!(
            check_and_wait(&db.pool, &hub, &req("pi", "read", "a", "low"), "s1")
                .await
                .unwrap()
        );
        db.close().await;
    }
}
