// Built-in tools, run for agents: Pi (pi-extension/tools.ts registers each
// one as a native Pi tool), later the browser relays, MCP and VS Code. One
// registry, one gate: arguments are validated against the tool's schema,
// the permission resolver decides with what the call really touches (scope
// `tool`, target = tool name, resource = URL, query...), and every run
// leaves a `tool_runs` row. A repeated `request_id` returns the first
// result instead of running the tool twice.

pub mod aurora;
pub mod aurora_cdp;
pub mod aurora_productivity;
pub mod browser;
pub mod comfyui;
pub mod codex_images;
pub mod grid;
pub mod mcp_jobs;
pub mod mcp_tasks;
pub mod notes;
pub mod productivity;
pub mod schema;
pub mod terminal;
pub mod toolkit;
pub mod web;

use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use sqlx::SqlitePool;

use crate::core::approvals::ApprovalError;
use crate::core::hub::Hub;
use crate::core::permissions::{self, Request};
use crate::core::sessions::hash_token;
use crate::core::{now_ms, truncate_chars};

pub type BoxRun = Pin<Box<dyn Future<Output = Result<Value, String>> + Send>>;

pub struct Tool {
    pub name: &'static str,
    pub description: &'static str,
    pub input_schema: fn() -> Value,
    /// Risk and resource of one call, from its arguments.
    pub risk: fn(&Value) -> (&'static str, String),
    pub run: fn(ToolCtx, Value) -> BoxRun,
}

/// What a running tool may use: the user's data and who is asking.
#[derive(Clone)]
pub struct ToolCtx {
    pub db: SqlitePool,
    pub hub: Arc<Hub>,
    pub user_id: i64,
    pub session_id: String,
    /// The asking client (`pi`, `extension`...): browser tools pick the agent's workspace by it.
    pub client: String,
    pub chat_id: Option<String>,
    pub working_directory: Option<std::path::PathBuf>,
}

const CATALOG: &[Tool] = &[
    aurora::SEARCH,
    aurora::FETCH,
    aurora::HEALTH,
    aurora::CONTROL_STATUS,
    aurora::UI_STUDIO,
    aurora_cdp::STATUS,
    aurora_cdp::TARGETS,
    aurora_cdp::CALL,
    aurora_cdp::BATCH,
    aurora_cdp::RESULT,
    aurora_cdp::SIDEPANEL,
    aurora_productivity::CAPTURE,
    aurora_productivity::TABS,
    aurora_productivity::ARCHIVE,
    aurora_productivity::FORMS_INSPECT,
    aurora_productivity::FORMS_FILL,
    aurora_productivity::MEETING,
    aurora_productivity::YOUTUBE,
    aurora_productivity::TASK_FROM_CAPTURE,
    aurora_productivity::RESEARCH,
    aurora_productivity::CLIPBOARD,
    aurora_productivity::PRICE_WATCH,
    aurora_productivity::PRICE_SCAN,
    aurora_productivity::PRICE_LIST,
    mcp_tasks::START,
    mcp_tasks::STATUS,
    mcp_tasks::FINISH,
    mcp_jobs::START,
    mcp_jobs::STATUS,
    mcp_jobs::LIST,
    mcp_jobs::NOTIFICATIONS,
    mcp_jobs::ACK,
    mcp_jobs::OUTPUT,
    mcp_jobs::KILL,
    browser::OPEN,
    browser::TABS,
    browser::CLOSE,
    browser::READ,
    browser::NAVIGATE,
    browser::BACK,
    browser::FORWARD,
    browser::RELOAD,
    browser::WAKE,
    browser::SCREENSHOT,
    browser::CLICK,
    browser::CLICK_CONFIRM,
    browser::TYPE,
    browser::HOVER,
    browser::KEY,
    browser::KEY_CONFIRM,
    browser::CLICK_COORDINATE,
    browser::CLICK_COORDINATE_CONFIRM,
    browser::SCROLL,
    browser::MOVE,
    browser::ZOOM,
    web::SEARCH,
    web::FETCH,
    notes::LIST,
    notes::READ,
    notes::SEARCH,
    notes::APPEND,
    notes::CURRENT,
    notes::UPDATE_BLOCK,
    notes::SET_TASK,
    notes::MOVE_BLOCK,
    notes::DELETE_BLOCK,
    notes::UPDATE_ROW,
    notes::DRAW,
    notes::GRID,
    terminal::LIST,
    terminal::READ,
    terminal::SEND,
    terminal::NOTE,
    productivity::TASKS_LIST,
    productivity::TASKS_ADD,
    productivity::TASKS_UPDATE,
    productivity::CAPTURES_LIST,
    productivity::CAPTURES_READ,
    productivity::CAPTURE_SAVE,
    productivity::CLIPS_SAVE,
    productivity::CLIPS_LIST,
    comfyui::STATUS,
    comfyui::QUEUE,
    comfyui::HISTORY,
    comfyui::INTERRUPT,
    comfyui::PROMPTS_LIST,
    comfyui::PROMPTS_SAVE,
    codex_images::GENERATE,
    toolkit::FORGE_LIST,
    toolkit::FORGE_DRAFT,
];
const RUN_TIMEOUT: Duration = Duration::from_secs(60);
const PREVIEW_CHARS: usize = 2000;

pub fn get(name: &str) -> Option<&'static Tool> {
    CATALOG.iter().find(|t| t.name == name)
}

pub(crate) fn aurora_tools() -> impl Iterator<Item = &'static Tool> {
    CATALOG.iter().filter(|tool| tool.name.starts_with("aurora.") || tool.name == "ui_studio")
}

pub(crate) fn confirmation_mode(name: &str) -> Option<&'static str> {
    match name {
        "aurora.browser.click_confirm" | "aurora.browser.click_xy_confirm" => Some("protected_click"),
        "aurora.browser.key_confirm" | "aurora.bg_bash" | "aurora.forms.fill" | "aurora.price.scan" => Some("always"),
        "ui_studio" | "aurora.clipboard.save" | "aurora.cdp.call" | "aurora.cdp.batch" => Some("high"),
        _ => None,
    }
}

/// The name Pi knows a tool by (`web.fetch` → `vesper_web_fetch`).
pub fn pi_name(name: &str) -> String {
    format!("vesper_{}", name.replace('.', "_"))
}

pub fn by_pi_name(pi_tool: &str) -> Option<&'static Tool> {
    CATALOG.iter().find(|t| pi_name(t.name) == pi_tool)
}

pub fn catalog() -> Vec<Value> {
    CATALOG
        .iter()
        .map(|t| json!({ "name": t.name, "pi_name": pi_name(t.name), "description": t.description, "input_schema": (t.input_schema)() }))
        .collect()
}

#[derive(thiserror::Error, Debug)]
pub enum ToolError {
    #[error("tool.not_found")]
    NotFound,
    #[error("tool.client_not_allowed")]
    ClientNotAllowed,
    #[error("tool.invalid_arguments: {0}")]
    Invalid(String),
    #[error("tool.request_reused")]
    RequestReused,
    #[error("tool.in_progress")]
    InProgress,
    #[error("permission.denied")]
    Denied,
    #[error("tool.failed: {0}")]
    Failed(String),
    #[error(transparent)]
    Approval(#[from] ApprovalError),
    #[error(transparent)]
    Db(#[from] sqlx::Error),
}

/// Who asks: the session, its client and (for Pi) the chat of its lane.
pub struct Caller<'a> {
    pub user_id: i64,
    pub session_id: &'a str,
    pub client: &'a str,
    pub chat_id: Option<String>,
}

pub async fn run(
    db: &SqlitePool,
    hub: &Arc<Hub>,
    caller: &Caller<'_>,
    name: &str,
    args: Value,
    request_id: Option<&str>,
) -> Result<Value, ToolError> {
    call_tool(db, hub, caller, name, args, request_id, false).await
}

pub(crate) async fn run_with_confirmation(
    db: &SqlitePool, hub: &Arc<Hub>, caller: &Caller<'_>, name: &str, args: Value,
) -> Result<Value, ToolError> {
    call_tool(db, hub, caller, name, args, None, true).await
}

async fn call_tool(
    db: &SqlitePool, hub: &Arc<Hub>, caller: &Caller<'_>, name: &str,
    args: Value, request_id: Option<&str>, confirm: bool,
) -> Result<Value, ToolError> {
    let tool = get(name).ok_or(ToolError::NotFound)?;
    schema::validate(&(tool.input_schema)(), &args, "arguments").map_err(ToolError::Invalid)?;
    let (risk, resource) = (tool.risk)(&args);
    let working_directory = if name == mcp_jobs::START.name {
        Some(mcp_jobs::workspace(db, caller).await.map_err(ToolError::Failed)?)
    } else {
        None
    };
    let ctx = ToolCtx {
        db: db.clone(),
        hub: hub.clone(),
        user_id: caller.user_id,
        session_id: caller.session_id.into(),
        client: caller.client.into(),
        chat_id: caller.chat_id.clone(),
        working_directory,
    };
    let gate = Gate {
        scope: "tool",
        risk,
        resource,
        confirm: confirm || matches!(confirmation_mode(name), Some("always" | "protected_click"))
            || risk == "high" && matches!(confirmation_mode(name), Some("high")),
        persist_result: true,
        // Codex image generation is a long-running, quota-consuming task.
        timeout: if name == "codex.image_generate" { Duration::from_secs(420) } else { RUN_TIMEOUT },
    };
    run_gated(db, hub, caller, name, args, request_id, gate, |args| {
        (tool.run)(ctx, args)
    })
    .await
}

/// How a run is gated: the permission scope, the call's risk and resource,
/// and how long it may take.
pub struct Gate {
    pub scope: &'static str,
    pub risk: &'static str,
    pub resource: String,
    pub confirm: bool,
    pub persist_result: bool,
    pub timeout: Duration,
}

/// The one path of every agent tool run, vesper's own or Pi's run for a
/// relay: replay by `request_id`, the permission check, a `tool_runs` row,
/// the run under its deadline, the recorded outcome.
pub async fn run_gated<F, Fut>(
    db: &SqlitePool,
    hub: &Arc<Hub>,
    caller: &Caller<'_>,
    name: &str,
    args: Value,
    request_id: Option<&str>,
    gate: Gate,
    run: F,
) -> Result<Value, ToolError>
where
    F: FnOnce(Value) -> Fut,
    Fut: Future<Output = Result<Value, String>>,
{
    let source = match caller.client {
        "pi" => "pi",
        "extension" => "relay",
        "mcp" => "mcp",
        "vscode" => "vscode",
        _ => return Err(ToolError::ClientNotAllowed),
    };
    let input_hash = hash_token(&format!("{name}\n{args}"));
    if let Some(request_id) = request_id {
        if let Some(previous) = replay(db, caller.user_id, request_id, &input_hash).await? {
            return previous;
        }
    }

    let req = Request {
        user_id: caller.user_id,
        scope: gate.scope.into(),
        target: name.into(),
        resource: gate.resource,
        client: caller.client.into(),
        chat_id: caller.chat_id.clone(),
        risk: gate.risk.into(),
    };
    let routine_click = gate.confirm && caller.client == "mcp"
        && matches!(confirmation_mode(name), Some("protected_click"))
        && permissions::decide(db, &req, caller.session_id).await? == Some(true);
    let allowed = if routine_click {
        true
    } else if gate.confirm {
        permissions::confirm_and_wait(db, hub, &req, caller.session_id).await?
    } else {
        permissions::check_and_wait(db, hub, &req, caller.session_id).await?
    };
    let id = uuid::Uuid::new_v4().to_string();
    sqlx::query(
        "INSERT INTO tool_runs (id, user_id, source, chat_id, session_id, request_id, tool, input_hash, status, created_at, finished_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&id)
    .bind(caller.user_id)
    .bind(source)
    .bind(&caller.chat_id)
    .bind(caller.session_id)
    .bind(request_id)
    .bind(name)
    .bind(&input_hash)
    .bind(if allowed { "running" } else { "denied" })
    .bind(now_ms())
    .bind((!allowed).then(now_ms))
    .execute(db)
    .await?;
    if !allowed {
        return Err(ToolError::Denied);
    }

    let started = Instant::now();
    // Only a structured refusal from the browser allows a confirmed retry.
    // Timeouts and other failures can have uncertain side effects.
    let guarded = if routine_click {
        browser::try_routine_click(caller.user_id, caller.session_id, name, args.clone()).await
    } else {
        Ok(None)
    };
    let outcome = match guarded {
        Ok(Some(result)) => Ok(result),
        Err(error) => Err(ToolError::Failed(error)),
        Ok(None) => {
            let approval = if routine_click {
                permissions::confirm_protected_action(db, hub, &req, caller.session_id).await
            } else {
                Ok(true)
            };
            match approval {
                Ok(true) => match tokio::time::timeout(gate.timeout, run(args)).await {
                    Ok(outcome) => outcome.map_err(ToolError::Failed),
                    Err(_) => Err(ToolError::Failed("tool.timeout".into())),
                },
                Ok(false) => Err(ToolError::Denied),
                Err(error) => Err(ToolError::Approval(error)),
            }
        }
    };
    let duration = started.elapsed().as_millis() as i64;
    let (status, full, error) = match &outcome {
        Ok(data) => ("done", gate.persist_result.then(|| data.to_string()), None),
        Err(ToolError::Denied) => ("denied", None, Some("permission.denied".into())),
        Err(ToolError::Failed(err)) => ("failed", None, Some(err.clone())),
        Err(err) => ("failed", None, Some(err.to_string())),
    };
    sqlx::query(
        "UPDATE tool_runs SET status = ?, result_preview = ?, result_bytes = ?, pending_result = ?, error = ?, duration_ms = ?, finished_at = ? WHERE id = ?",
    )
    .bind(status)
    .bind(full.as_deref().map(|f| truncate_chars(f, PREVIEW_CHARS)))
    .bind(full.as_ref().map(|f| f.len() as i64))
    // ponytail: the full result stays for a replayed request_id until the
    // pruning job (§11.9) clears old rows.
    .bind(&full)
    .bind(&error)
    .bind(duration)
    .bind(now_ms())
    .bind(&id)
    .execute(db)
    .await?;
    outcome
}

/// The first answer to this request id, if it was already asked.
async fn replay(
    db: &SqlitePool,
    user_id: i64,
    request_id: &str,
    input_hash: &str,
) -> Result<Option<Result<Value, ToolError>>, sqlx::Error> {
    let row: Option<(String, String, Option<String>, Option<String>)> =
        sqlx::query_as("SELECT input_hash, status, pending_result, error FROM tool_runs WHERE user_id = ? AND request_id = ?")
            .bind(user_id)
            .bind(request_id)
            .fetch_optional(db)
            .await?;
    let Some((hash, status, result, error)) = row else {
        return Ok(None);
    };
    Ok(Some(if hash != input_hash {
        Err(ToolError::RequestReused)
    } else {
        match status.as_str() {
            "running" => Err(ToolError::InProgress),
            "denied" => Err(ToolError::Denied),
            "done" => Ok(result
                .and_then(|r| serde_json::from_str(&r).ok())
                .unwrap_or(Value::Null)),
            _ => Err(ToolError::Failed(error.unwrap_or_default())),
        }
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn saved_browser_click_rule_uses_the_guard_before_asking() {
        use crate::core::{approvals, sessions};
        use crate::db::testing::TestDb;
        use crate::extension;

        let db = TestDb::new().await;
        let user = 400_713;
        db.ok("INSERT INTO users (id,name,created_at) VALUES (400713,'browser-test',0)").await;
        let session = sessions::create(&db.pool, user, "mcp", None, None).await.unwrap();
        let name = browser::CLICK_CONFIRM.name;
        permissions::set_mcp_pi_permission(&db.pool, user, &session.id, name, permissions::Decision::Allow)
            .await.unwrap().unwrap();
        let hub = Arc::new(Hub::default());
        let mut events = hub.subscribe(user);
        let (connection, mut commands) = extension::connect(user);
        extension::identify_aurora_hub(user, connection);
        let start = || {
            let pool = db.pool.clone();
            let hub = hub.clone();
            let session = session.id.clone();
            tokio::spawn(async move {
                let caller = Caller { user_id: user, session_id: &session, client: "mcp", chat_id: None };
                run(&pool, &hub, &caller, name, json!({"tab_id":1,"snapshot":"test","idx":0}), None).await
            })
        };
        async fn next_command(commands: &mut tokio::sync::mpsc::UnboundedReceiver<String>) -> Value {
            let message = tokio::time::timeout(Duration::from_secs(3), commands.recv()).await.unwrap().unwrap();
            serde_json::from_str(&message).unwrap()
        }
        let routine = start();
        let first = next_command(&mut commands).await;
        assert_eq!(first["cmd"], "page_act");
        assert_eq!(first["params"]["aprobado"], false);
        extension::answer(user, connection, first["id"].as_str().unwrap(), true, json!({"ok":true}), None);
        assert!(routine.await.unwrap().is_ok());
        assert!(approvals::list_pending(&db.pool, user).await.unwrap().is_empty());

        let protected = start();
        let first = next_command(&mut commands).await;
        assert_eq!(first["params"]["aprobado"], false);
        extension::answer(user, connection, first["id"].as_str().unwrap(), false,
            json!({"riesgoso":true}), Some("protected click".into()));
        let event = tokio::time::timeout(Duration::from_secs(3), events.recv()).await.unwrap().unwrap();
        assert_eq!(event["type"], "approval_requested");
        let approval = &event["approval"];
        assert_eq!(approval["command"]["requires_per_action"], true);
        assert!(commands.try_recv().is_err());
        approvals::resolve(&db.pool, approval["id"].as_str().unwrap(), user, true).await.unwrap();
        let confirmed = next_command(&mut commands).await;
        assert_eq!(confirmed["params"]["aprobado"], true);
        extension::answer(user, connection, confirmed["id"].as_str().unwrap(), true, json!({"ok":true}), None);
        assert!(protected.await.unwrap().is_ok());

        let failed = start();
        let first = next_command(&mut commands).await;
        extension::answer(user, connection, first["id"].as_str().unwrap(), false,
            Value::Null, Some("stale snapshot".into()));
        assert!(matches!(failed.await.unwrap(), Err(ToolError::Failed(reason)) if reason == "stale snapshot"));
        assert!(approvals::list_pending(&db.pool, user).await.unwrap().is_empty());
        assert!(commands.try_recv().is_err());
        extension::disconnect(user, connection);
        db.close().await;
    }
    use crate::db::testing::TestDb;

    #[tokio::test]
    async fn runs_are_gated_recorded_and_replayed() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0)")
            .await;
        db.ok("INSERT INTO sessions (id, user_id, client, token_hash, created_at, last_used_at) VALUES ('s', 1, 'pi', 'h', 0, 0)").await;
        let hub: Arc<Hub> = Default::default();
        let pi = Caller {
            user_id: 1,
            session_id: "s",
            client: "pi",
            chat_id: None,
        };

        assert!(matches!(
            run(&db.pool, &hub, &pi, "rm.rf", json!({}), None).await,
            Err(ToolError::NotFound)
        ));
        let app = Caller {
            user_id: 1,
            session_id: "s",
            client: "app",
            chat_id: None,
        };
        assert!(matches!(
            run(
                &db.pool,
                &hub,
                &app,
                "web.fetch",
                json!({"url": "https://x.org"}),
                None
            )
            .await,
            Err(ToolError::ClientNotAllowed)
        ));
        assert!(matches!(
            run(&db.pool, &hub, &pi, "web.fetch", json!({"url": 5}), None).await,
            Err(ToolError::Invalid(_))
        ));

        // Low risk passes by default; this machine is refused by the tool itself.
        let local = json!({"url": "http://127.0.0.1:7780/health"});
        let first = run(
            &db.pool,
            &hub,
            &pi,
            "web.fetch",
            local.clone(),
            Some("call-1"),
        )
        .await;
        assert!(
            matches!(&first, Err(ToolError::Failed(e)) if e == "web.private_address"),
            "{first:?}"
        );
        assert_eq!(
            db.int("SELECT count(*) FROM tool_runs WHERE status = 'failed' AND source = 'pi'")
                .await,
            1
        );
        let again = run(&db.pool, &hub, &pi, "web.fetch", local, Some("call-1")).await;
        assert!(matches!(again, Err(ToolError::Failed(_))));
        assert_eq!(
            db.int("SELECT count(*) FROM tool_runs").await,
            1,
            "replayed, not run twice"
        );
        let reused = run(
            &db.pool,
            &hub,
            &pi,
            "web.fetch",
            json!({"url": "https://example.org"}),
            Some("call-1"),
        )
        .await;
        assert!(matches!(reused, Err(ToolError::RequestReused)));

        // A deny rule on the tool wins.
        db.ok("INSERT INTO permissions (id, user_id, scope, target, decision, created_at) VALUES ('r', 1, 'tool', 'web.search', 'deny', 0)").await;
        assert!(matches!(
            run(
                &db.pool,
                &hub,
                &pi,
                "web.search",
                json!({"query": "x"}),
                None
            )
            .await,
            Err(ToolError::Denied)
        ));
        assert_eq!(
            db.int("SELECT count(*) FROM tool_runs WHERE status = 'denied'")
                .await,
            1
        );
        assert_eq!(
            by_pi_name("vesper_web_fetch").map(|t| t.name),
            Some("web.fetch")
        );
        db.close().await;
    }
}
