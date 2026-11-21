// Scoped web-agent registration and delegation for the native MCP server.
use std::time::Duration;

use serde_json::{json, Map, Value};

use crate::core::{now_ms, sessions::{self, Caller}};
use crate::state::AppState;
use crate::tools;

pub(super) const AGENT_COMMANDS: &[(&str, &str)] = &[
    ("aurora.agent.register", "Register an open ChatGPT conversation as a Vesper agent."),
    ("aurora.agent.list", "List the tasks for an authenticated agent."),
    ("aurora.agent.spawn", "Create a scoped task and optionally dispatch it to the registered conversation."),
    ("aurora.agent.complete", "Complete an agent task with its scoped task token."),
    ("aurora.agent.status", "Read the status of an authorized agent task."),
    ("aurora.agent.output", "Read an authorized agent task's result."),
    ("aurora.agent.join", "Wait up to 30 seconds for an authorized task to finish."),
    ("subagent.spawn", "Create a scoped delegated task for an authorized conversation."),
    ("subagent.tools", "List only tools allowed for a delegated task."),
    ("subagent.call", "Call an allowed Vesper tool with a scoped task token."),
    ("subagent.complete", "Complete a delegated task and publish a local notification."),
    ("subagent.status", "Read authorized delegation status."),
    ("subagent.output", "Read an authorized delegation result."),
    ("subagent.notifications", "List completion events for delegated tasks you own."),
    ("subagent.deliver", "Publish and record pending completion notices in Vesper."),
    ("subagent.acknowledge", "Acknowledge a completion notice you own."),
    ("subagent.bash", "Run an allowed shell operation using a scoped task token and local approval."),
    ("subagent.scratchpad", "Run an allowed Scratchpad operation using a scoped task token."),
    ("subagent.browser", "Run an allowed workspace browser operation using a scoped task token."),
    ("subagent.cdp", "Check DevTools status or list targets in the authorized browser workspace."),
    ("subagent.youtube", "Capture YouTube content from an authorized tab using a scoped task token."),
];

fn string(max: usize) -> Value { json!({"type":"string","minLength":1,"maxLength":max}) }

fn contract(name: &str) -> Option<Value> {
    let description = AGENT_COMMANDS.iter().find(|(command, _)| *command == name)?.1;
    let agent = ["agent_id", "conversation_url", "agent_token"];
    let task = ["task_id", "task_token"];
    let mut required: Vec<&str> = Vec::new();
    let mut properties = Map::new();
    let mut fields = |keys: &[&str]| {
        for key in keys {
            properties.insert((*key).to_owned(), match *key {
                "conversation_url" => string(2048), "result" => string(50000),
                "instruction" | "command" => string(4000), "allowed_tools" => string(5000),
                "success" | "dispatch" => json!({"type":"boolean"}),
                "arguments" => json!({"type":"object"}),
                "mode" => json!({"type":"string","enum":["agent","subagent"]}),
                "caller_role" => json!({"type":"string","enum":["orchestrator","agent","subagent"]}),
                "timeout_s" => json!({"type":"number","minimum":0,"maximum":30}),
                "limit" => json!({"type":"integer","minimum":1,"maximum":100}),
                "event_id" => json!({"type":"integer","minimum":1}),
                _ => string(128),
            });
        }
    };
    match name {
        "aurora.agent.register" => { required.extend(["agent_id","conversation_url"]); fields(&required); }
        "aurora.agent.list" => { required.extend(agent); fields(&required); }
        "aurora.agent.spawn" | "subagent.spawn" => {
            required.extend(agent);
            required.push("instruction");
            fields(&required);
            fields(&["dispatch","mode","caller_role","parent_id","allowed_tools"]);
        }
        "aurora.agent.complete" | "subagent.complete" => {
            required.extend(task);
            required.push("result");
            fields(&required);
            fields(&["success"]);
            fields(&agent);
        }
        "aurora.agent.status" | "aurora.agent.output" | "aurora.agent.join"
        | "subagent.status" | "subagent.output" => {
            required.push("task_id");
            fields(&task);
            fields(&agent);
            if name.ends_with(".join") { fields(&["timeout_s"]); }
        }
        "subagent.notifications" | "subagent.deliver" => fields(&["parent_id","limit"]),
        "subagent.acknowledge" => { required.push("event_id"); fields(&["parent_id","event_id"]); }
        _ => {
            required.extend(task);
            fields(&task);
            match name {
                "subagent.tools" => fields(&["category"]),
                "subagent.call" => { required.push("tool"); fields(&["tool","arguments"]); }
                "subagent.bash" => { required.push("command"); fields(&["command"]); }
                "subagent.scratchpad" => { required.push("action"); fields(&["action","arguments"]); }
                "subagent.browser" | "subagent.cdp" | "subagent.youtube" => fields(&["tool","action","arguments"]),
                _ => {}
            }
        }
    }
    Some(json!({"name":name,"description":description,"inputSchema":{
        "type":"object","additionalProperties":false,"required":required,"properties":properties,
    }}))
}

pub(super) fn catalog() -> impl Iterator<Item = Value> {
    AGENT_COMMANDS.iter().filter_map(|(name, _)| contract(name))
}

pub(super) fn handles(name: &str) -> bool {
    AGENT_COMMANDS.iter().any(|(candidate, _)| *candidate == name)
}

pub(super) async fn call(state: &AppState, caller: &Caller, name: &str, args: Value) -> Result<Value, tools::ToolError> {
    let spec = contract(name).ok_or(tools::ToolError::NotFound)?;
    tools::schema::validate(&spec["inputSchema"], &args, "arguments").map_err(tools::ToolError::Invalid)?;
    let dispatch = matches!(name, "aurora.agent.spawn" | "subagent.spawn") && args["dispatch"] == true;
    let resource = if dispatch {
        format!("{}\n{}", arg(&args,"conversation_url"), arg(&args,"instruction"))
    } else {
        args["task_id"].as_str().or_else(|| args["conversation_url"].as_str()).unwrap_or_default().to_owned()
    };
    let who = tools::Caller { user_id: caller.user_id, session_id: &caller.session_id,
        client: &caller.client, chat_id: None };
    let gate = tools::Gate { scope: "mcp", risk: if dispatch { "high" } else { "low" },
        resource, confirm: dispatch,
        persist_result: !matches!(name, "aurora.agent.register" | "aurora.agent.spawn" | "subagent.spawn"),
        timeout: Duration::from_secs(44) };
    tools::run_gated(&state.db, &state.hub, &who, name, args, None, gate, |args| async move {
        execute(state, caller, name, args).await
    }).await
}

fn arg<'a>(args: &'a Value, key: &str) -> &'a str { args[key].as_str().unwrap_or_default() }

fn conversation_url(input: &str) -> Result<String, String> {
    let url = reqwest::Url::parse(input).map_err(|_| "mcp.agent_invalid_conversation")?;
    let path = url.path().trim_end_matches('/');
    if url.scheme() != "https" || url.host_str() != Some("chatgpt.com") || url.port().is_some()
        || !url.username().is_empty() || url.password().is_some()
        || !path.split('/').any(|segment| segment == "c")
        || !path.rsplit('/').next().is_some_and(|segment| uuid::Uuid::parse_str(segment).is_ok())
    {
        return Err("mcp.agent_invalid_conversation".into());
    }
    Ok(format!("https://chatgpt.com{path}"))
}

#[derive(sqlx::FromRow)]
struct Agent {
    agent_id: String,
    owner_session_id: Option<String>,
    conversation_url: String,
    token_hash: String,
}

async fn agent(state: &AppState, caller: &Caller, args: &Value) -> Result<Agent, String> {
    let url = conversation_url(arg(args,"conversation_url"))?;
    let record: Agent = sqlx::query_as(
        "SELECT a.agent_id, a.owner_session_id, a.conversation_url, a.token_hash FROM mcp_agents a
         JOIN sessions s ON s.id=a.owner_session_id AND s.revoked_at IS NULL
         WHERE a.user_id = ? AND a.agent_id = ? AND (s.expires_at IS NULL OR s.expires_at > ?)")
        .bind(caller.user_id).bind(arg(args,"agent_id")).bind(now_ms())
        .fetch_optional(&state.db).await.map_err(|error| error.to_string())?
        .ok_or("mcp.agent_not_authorized")?;
    if record.conversation_url != url ||
        !super::same(&record.token_hash, &sessions::hash_token(arg(args,"agent_token")))
    {
        return Err("mcp.agent_not_authorized".into());
    }
    Ok(record)
}

#[derive(sqlx::FromRow)]
struct Task {
    id: String,
    agent_id: String,
    token_hash: String,
    parent_id: String,
    status: String,
    result: String,
    allowed_json: String,
    created_at: i64,
    finished_at: Option<i64>,
}

impl Task {
    fn status(&self) -> Value {
        json!({"task_id":self.id,"agent_id":self.agent_id,"parent_id":self.parent_id,
            "status":self.status,"created_at":self.created_at,"finished_at":self.finished_at})
    }
    fn tools(&self) -> Vec<String> { serde_json::from_str(&self.allowed_json).unwrap_or_default() }
}

async fn task(state: &AppState, caller: &Caller, args: &Value, scoped_only: bool) -> Result<Task, String> {
    let record: Task = sqlx::query_as(
        "SELECT d.id,d.agent_id,d.token_hash,d.parent_id,d.status,d.result,d.allowed_json,d.created_at,d.finished_at
         FROM mcp_delegations d JOIN mcp_agents a ON a.user_id=d.user_id AND a.agent_id=d.agent_id
         JOIN sessions s ON s.id=a.owner_session_id AND s.revoked_at IS NULL
         WHERE d.user_id=? AND d.id=? AND (s.expires_at IS NULL OR s.expires_at > ?)")
        .bind(caller.user_id).bind(arg(args,"task_id")).bind(now_ms())
        .fetch_optional(&state.db).await.map_err(|error| error.to_string())?.ok_or("mcp.task_not_authorized")?;
    if args["task_token"].as_str().is_some_and(|token| super::same(&record.token_hash,&sessions::hash_token(token))) {
        return Ok(record);
    }
    if !scoped_only && agent(state,caller,args).await.is_ok_and(|agent| record.agent_id == agent.agent_id) {
        return Ok(record);
    }
    Err("mcp.task_not_authorized".into())
}

async fn register(state: &AppState, caller: &Caller, args: &Value) -> Result<Value, String> {
    let id = arg(args,"agent_id");
    if !id.bytes().all(|byte| byte.is_ascii_alphanumeric() || matches!(byte,b'_' | b'-' | b'.')) {
        return Err("mcp.agent_invalid_id".into());
    }
    let url = conversation_url(arg(args,"conversation_url"))?;
    let token = sessions::new_token();
    let change = sqlx::query("INSERT INTO mcp_agents (user_id,agent_id,owner_session_id,conversation_url,token_hash,created_at)
        VALUES (?,?,?,?,?,?) ON CONFLICT(user_id,agent_id) DO UPDATE SET conversation_url=excluded.conversation_url,
        token_hash=excluded.token_hash WHERE owner_session_id=excluded.owner_session_id")
        .bind(caller.user_id).bind(id).bind(&caller.session_id).bind(&url)
        .bind(sessions::hash_token(&token)).bind(now_ms()).execute(&state.db).await.map_err(|error| error.to_string())?;
    if change.rows_affected() != 1 { return Err("mcp.agent_not_authorized".into()); }
    Ok(json!({"agent_id":id,"agent_token":token,"conversation_url":url}))
}

fn allowed_tools(args: &Value) -> Result<Vec<String>, String> {
    let requested = args["allowed_tools"].as_str().unwrap_or_default().trim();
    let mut allowed = if requested.starts_with('[') {
        serde_json::from_str::<Vec<String>>(requested).map_err(|_| "mcp.invalid_delegated_tools")?
    } else if requested.is_empty() {
        ["read","grep","find","ls","notes.list","notes.read","notes.search","aurora.browser.read","aurora.browser.tabs"]
            .into_iter().map(str::to_owned).collect()
    } else {
        requested.split(',').map(str::trim).map(str::to_owned).filter(|name| !name.is_empty()).collect()
    };
    allowed.sort();
    allowed.dedup();
    if allowed.len() > 32 || allowed.iter().any(|name| !may_delegate(name)) {
        return Err("mcp.invalid_delegated_tools".into());
    }
    Ok(allowed)
}

fn may_delegate(name: &str) -> bool {
    let cdp_discovery = matches!(name, "aurora.cdp.status" | "aurora.cdp.targets");
    name != "codex.image_generate" && (!name.starts_with("aurora.cdp.") || cdp_discovery)
        && (tools::get(name).is_some() || super::tools::PI_TOOLS.contains(&name) || name == "tgrep")
}

async fn spawn(state: &AppState, caller: &Caller, args: &Value) -> Result<Value, String> {
    let agent = agent(state,caller,args).await?;
    if agent.owner_session_id.as_deref() != Some(caller.session_id.as_str()) {
        return Err("mcp.agent_not_authorized".into());
    }
    let allowed = allowed_tools(args)?;
    let id = format!("task_{}", uuid::Uuid::new_v4().simple());
    let token = sessions::new_token();
    let parent = args["parent_id"].as_str().unwrap_or("orchestrator");
    let instruction = arg(args,"instruction");
    sqlx::query("INSERT INTO mcp_delegations (id,user_id,agent_id,token_hash,parent_id,instruction,allowed_json,status,created_at)
        VALUES (?,?,?,?,?,?,?,'pending',?)")
        .bind(&id).bind(caller.user_id).bind(&agent.agent_id).bind(sessions::hash_token(&token))
        .bind(parent).bind(instruction).bind(json!(allowed).to_string()).bind(now_ms())
        .execute(&state.db).await.map_err(|error| error.to_string())?;
    let mut status = "pending";
    if args["dispatch"] == true {
        let text = format!("Vesper delegated task {id}\n\n{instruction}\n\nUse subagent.call only for the tools allowed by subagent.tools. Both require the task_id and task_token below. End with subagent.complete, including your result.\nTask ID: {id}\nTask token: {token}");
        let payload = json!({"url":agent.conversation_url,"text":text,"request_id":id});
        let delivery = crate::extension::command(caller.user_id,"vesper_agent_deliver",payload,Duration::from_secs(25)).await;
        let result = match delivery {
            Ok(_) => { status = "dispatched"; String::new() }
            Err(error) => { status = "failed"; error }
        };
        sqlx::query("UPDATE mcp_delegations SET status=?,result=?,finished_at=? WHERE id=? AND status='pending'")
            .bind(status).bind(&result).bind((status=="failed").then(now_ms)).bind(&id)
            .execute(&state.db).await.map_err(|error| error.to_string())?;
        if status == "failed" { return Err(result); }
    }
    Ok(json!({"task_id":id,"task_token":token,"status":status,"allowed_tools":allowed}))
}

async fn complete(state: &AppState, caller: &Caller, args: &Value) -> Result<Value, String> {
    let task = task(state,caller,args,true).await?;
    let status = if args["success"] == false { "failed" } else { "completed" };
    let changed = sqlx::query("UPDATE mcp_delegations SET status=?,result=?,finished_at=?
        WHERE id=? AND status IN ('pending','dispatched')").bind(status).bind(arg(args,"result"))
        .bind(now_ms()).bind(&task.id).execute(&state.db).await.map_err(|error| error.to_string())?;
    if changed.rows_affected() > 0 {
        state.hub.publish(caller.user_id,json!({"type":"mcp_delegation_completed","task_id":task.id,"status":status}));
    }
    Ok(json!({"task_id":task.id,"status":if changed.rows_affected() > 0 { status } else { &task.status }}))
}

async fn notifications(state: &AppState, caller: &Caller, name: &str, args: &Value) -> Result<Value,String> {
    let parent = args["parent_id"].as_str();
    if name == "subagent.acknowledge" {
        let count = sqlx::query("UPDATE mcp_delegations SET acknowledged_at=?
            WHERE user_id=? AND rowid=? AND finished_at IS NOT NULL AND (? IS NULL OR parent_id=?)
            AND agent_id IN (SELECT agent_id FROM mcp_agents WHERE user_id=? AND owner_session_id=?)")
            .bind(now_ms()).bind(caller.user_id).bind(args["event_id"].as_i64()).bind(parent).bind(parent)
            .bind(caller.user_id).bind(&caller.session_id).execute(&state.db).await.map_err(|error| error.to_string())?;
        return Ok(json!({"acknowledged":count.rows_affected()==1}));
    }
    let events: Vec<(i64,String,String,String,i64)> = sqlx::query_as("SELECT d.rowid,d.id,d.status,d.result,d.finished_at
        FROM mcp_delegations d JOIN mcp_agents a ON a.user_id=d.user_id AND a.agent_id=d.agent_id
        WHERE d.user_id=? AND a.owner_session_id=? AND d.finished_at IS NOT NULL
          AND d.acknowledged_at IS NULL AND (? IS NULL OR d.parent_id=?)
          AND (NOT ? OR d.delivered_at IS NULL) ORDER BY d.finished_at LIMIT ?")
        .bind(caller.user_id).bind(&caller.session_id).bind(parent).bind(parent)
        .bind(name=="subagent.deliver").bind(args["limit"].as_i64().unwrap_or(25))
        .fetch_all(&state.db).await.map_err(|error| error.to_string())?;
    let mut out = Vec::new();
    for (event,id,status,result,at) in events {
        if name=="subagent.deliver" {
            let written = sqlx::query("UPDATE mcp_delegations SET delivered_at=? WHERE rowid=? AND delivered_at IS NULL")
                .bind(now_ms()).bind(event).execute(&state.db).await.map_err(|error| error.to_string())?;
            if written.rows_affected()==0 { continue; }
            state.hub.publish(caller.user_id, json!({"type":"mcp_delegation_completed","task_id":id,"status":status}));
        }
        out.push(json!({"event_id":event,"task_id":id,"state":status,"result":crate::core::truncate_chars(&result,2000),"finished_at":at}));
    }
    Ok(json!({"events":out}))
}

async fn delegated(state: &AppState, caller: &Caller, name: &str, args: &Value) -> Result<Value, String> {
    let task = task(state,caller,args,true).await?;
    if !matches!(task.status.as_str(),"pending"|"dispatched") { return Err("mcp.task_already_finished".into()); }
    let allowed = task.tools();
    if name == "subagent.tools" {
        return Ok(json!({"tools":allowed}));
    }
    let mut params = args["arguments"].as_object().cloned().map(Value::Object).unwrap_or(json!({}));
    let tool = match name {
        "subagent.bash" => { params = json!({"command":args["command"]}); "bash".to_owned() }
        "subagent.scratchpad" => format!("notes.{}",arg(args,"action")),
        "subagent.browser" => args["tool"].as_str().map(str::to_owned)
            .unwrap_or_else(|| format!("aurora.browser.{}",arg(args,"action"))),
        "subagent.cdp" => tool_in_namespace(args, "aurora.cdp.")?,
        "subagent.youtube" => tool_in_namespace(args, "aurora.youtube.")?,
        _ => arg(args,"tool").to_owned(),
    };
    if !allowed.contains(&tool) || !may_delegate(&tool) { return Err("mcp.delegated_tool_denied".into()); }
    let result = Box::pin(super::mcp::call(state,caller,&json!({"name":tool,"arguments":params}))).await;
    Ok(result)
}

fn tool_in_namespace(args: &Value, prefix: &str) -> Result<String, String> {
    let action = args["action"].as_str().or_else(|| args["tool"].as_str())
        .ok_or("mcp.delegated_tool_denied")?;
    Ok(if action.starts_with(prefix) { action.to_owned() } else { format!("{prefix}{action}") })
}

async fn execute(state: &AppState, caller: &Caller, name: &str, args: Value) -> Result<Value, String> {
    match name {
        "aurora.agent.register" => register(state,caller,&args).await,
        "aurora.agent.spawn" | "subagent.spawn" => spawn(state,caller,&args).await,
        "aurora.agent.complete" | "subagent.complete" => complete(state,caller,&args).await,
        "aurora.agent.list" => {
            let agent = agent(state,caller,&args).await?;
            let records: Vec<Task> = sqlx::query_as("SELECT id,agent_id,token_hash,parent_id,status,result,allowed_json,created_at,finished_at
                FROM mcp_delegations WHERE user_id=? AND agent_id=? ORDER BY created_at DESC LIMIT 50")
                .bind(caller.user_id).bind(agent.agent_id).fetch_all(&state.db).await.map_err(|error| error.to_string())?;
            let items: Vec<_> = records.iter().map(Task::status).collect();
            Ok(json!({"tasks":items}))
        }
        "subagent.notifications" | "subagent.deliver" | "subagent.acknowledge" => notifications(state,caller,name,&args).await,
        "subagent.tools" | "subagent.call" | "subagent.bash" | "subagent.scratchpad" | "subagent.browser"
        | "subagent.cdp" | "subagent.youtube" =>
            delegated(state,caller,name,&args).await,
        _ => {
            let mut record = task(state,caller,&args,false).await?;
            if name.ends_with(".join") {
                let timeout = Duration::from_secs_f64(args["timeout_s"].as_f64().unwrap_or(15.0));
                let deadline = tokio::time::Instant::now() + timeout;
                while record.finished_at.is_none() && tokio::time::Instant::now() < deadline {
                    tokio::time::sleep(Duration::from_millis(250)).await;
                    record = task(state,caller,&args,false).await?;
                }
            }
            let mut result = record.status();
            if name.ends_with(".output") || name.ends_with(".join") { result["result"] = json!(record.result); }
            Ok(result)
        }
    }
}
