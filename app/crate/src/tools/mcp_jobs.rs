// Durable records for user-approved native background jobs.
use std::collections::HashMap;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::{LazyLock, Mutex};
use std::time::Duration;

use serde_json::{json, Value};
use tokio::io::{AsyncRead, AsyncReadExt};
use tokio::process::Command;
use tokio::sync::{mpsc, oneshot};

use super::{BoxRun, Caller, Tool, ToolCtx};
use crate::core::{mcp_workspace, now_ms, paths};

const JOB_TIMEOUT: Duration = Duration::from_secs(30 * 60);
const OUTPUT_BYTES: usize = 64 * 1024;

static CANCELLATIONS: LazyLock<Mutex<HashMap<String, oneshot::Sender<()>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

macro_rules! job_tool {
    ($id:ident, $name:literal, $description:literal, $risk:literal, $required:tt, $properties:tt, $run:expr) => {
        pub const $id: Tool = Tool {
            name: concat!("aurora.", $name),
            description: $description,
            input_schema: || json!({"type":"object","additionalProperties":false,
                "required":$required,"properties":$properties}),
            risk: |args| ($risk, args["command"].as_str().or_else(|| args["task_id"].as_str()).unwrap_or_default().to_owned()),
            run: $run,
        };
    };
}

job_tool!(START, "bg_bash", "Start a background command in the user's workspace, subject to Vesper MCP permissions. Completion appears in Vesper.",
    "high", ["command"], {"command":{"type":"string","minLength":1,"maxLength":2000}}, start);
job_tool!(STATUS, "process.status", "Read the status of one or more jobs owned by this MCP session.",
    "low", [], {"task_id":{"type":"string","maxLength":80}}, |ctx, args| list(ctx, args, "own"));
job_tool!(LIST, "bg_list", "Read background-job status metadata for the user.",
    "low", [], {}, |ctx, args| list(ctx, args, "user"));
job_tool!(NOTIFICATIONS, "bg_notifications", "List unacknowledged completions for this session.",
    "low", [], {}, |ctx, args| list(ctx, args, "notifications"));
job_tool!(ACK, "bg_ack", "Acknowledge a completed job owned by this session.",
    "low", ["task_id"], {"task_id":{"type":"string","maxLength":80}}, acknowledge);
job_tool!(OUTPUT, "process.output", "Read bounded output from the requested byte offset.",
    "low", ["task_id"], {"task_id":{"type":"string","maxLength":80},"offset":{"type":"integer","minimum":0}}, output);
job_tool!(KILL, "process.kill", "Stop a running job owned by this MCP session.",
    "medium", ["task_id"], {"task_id":{"type":"string","maxLength":80}}, kill);

type JobRow = (String, String, i64, Option<i64>, Option<i64>, i64, Option<i64>, bool);

fn metadata(row: JobRow) -> Value {
    let (id, status, created, finished, code, offset, pid, acknowledged) = row;
    json!({"task_id":id,"state":status,"created_at":created,"finished_at":finished,
        "exit_code":code,"offset":offset,"pid":pid,"acknowledged":acknowledged})
}

fn list(ctx: ToolCtx, args: Value, mode: &'static str) -> BoxRun {
    Box::pin(async move {
        let id = args["task_id"].as_str();
        let rows: Vec<JobRow> = sqlx::query_as(
            "SELECT id, status, created_at, finished_at, exit_code,
                    coalesce(json_extract(origin, '$.base_offset'), 0),
                    CASE WHEN session_id = ? THEN json_extract(origin, '$.pid') END,
                    coalesce(json_extract(origin, '$.acknowledged'), 0)
             FROM tasks WHERE user_id = ? AND json_extract(origin, '$.kind') = 'mcp-job'
             AND (? OR session_id = ?) AND (? IS NULL OR id = ?)
             AND (NOT ? OR (finished_at IS NOT NULL AND coalesce(json_extract(origin, '$.acknowledged'), 0) = 0))
             ORDER BY created_at DESC LIMIT 50")
            .bind(&ctx.session_id).bind(ctx.user_id).bind(mode == "user").bind(&ctx.session_id)
            .bind(id).bind(id).bind(mode == "notifications")
            .fetch_all(&ctx.db).await.map_err(|error| error.to_string())?;
        let jobs: Vec<_> = rows.into_iter().map(metadata).collect();
        if id.is_some() { return jobs.into_iter().next().ok_or_else(|| "task.not_found".into()); }
        Ok(json!({"jobs":jobs}))
    })
}

fn acknowledge(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let changed = sqlx::query("UPDATE tasks SET origin = json_set(origin, '$.acknowledged', 1)
            WHERE id = ? AND user_id = ? AND session_id = ? AND finished_at IS NOT NULL
            AND json_extract(origin, '$.kind') = 'mcp-job'")
            .bind(args["task_id"].as_str()).bind(ctx.user_id).bind(&ctx.session_id)
            .execute(&ctx.db).await.map_err(|error| error.to_string())?;
        if changed.rows_affected() == 0 { return Err("task.not_found".into()); }
        Ok(json!({"acknowledged":true}))
    })
}

fn output(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let row: Option<(String, i64, String)> = sqlx::query_as(
            "SELECT output, coalesce(json_extract(origin, '$.base_offset'), 0), status
             FROM tasks WHERE id = ? AND user_id = ? AND session_id = ? AND json_extract(origin, '$.kind') = 'mcp-job'")
            .bind(args["task_id"].as_str()).bind(ctx.user_id).bind(&ctx.session_id)
            .fetch_optional(&ctx.db).await.map_err(|error| error.to_string())?;
        let (text, offset, state) = row.ok_or("task.not_found")?;
        let requested = args["offset"].as_u64().unwrap_or(0);
        let mut start = requested.saturating_sub(offset as u64).min(text.len() as u64) as usize;
        while !text.is_char_boundary(start) { start += 1; }
        let tail = crate::core::truncate_chars(&text[start..], 12000);
        Ok(json!({"state":state,"output":tail,"nextOffset":offset as u64 + start as u64 + tail.len() as u64,
            "truncated":requested < offset as u64}))
    })
}

fn kill(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let id = args["task_id"].as_str().ok_or("task.not_found")?;
        let row: Option<(String,)> = sqlx::query_as(
            "SELECT status FROM tasks WHERE id = ? AND user_id = ? AND session_id = ?
             AND json_extract(origin, '$.kind') = 'mcp-job'")
            .bind(id).bind(ctx.user_id).bind(&ctx.session_id)
            .fetch_optional(&ctx.db).await.map_err(|error| error.to_string())?;
        let (status,) = row.ok_or("task.not_found")?;
        let signal = CANCELLATIONS.lock().unwrap().remove(id);
        let requested = signal.is_some_and(|signal| signal.send(()).is_ok());
        Ok(json!({"task_id":id,"state":status,"stop_requested":requested}))
    })
}

pub(super) async fn workspace(db: &sqlx::SqlitePool, caller: &Caller<'_>) -> Result<PathBuf, String> {
    if matches!(caller.client, "mcp" | "extension") {
        if let Some(workspace) = mcp_workspace::resolve(db, caller.user_id)
            .await.map_err(|error| error.to_string())?
        {
            return Ok(workspace);
        }
    }
    paths::user_workspace(db, &paths::data_dir(), caller.user_id).await
        .map_err(|error| error.to_string())?.ok_or_else(|| "auth.user_not_found".into())
}

fn start(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let script = args["command"].as_str().ok_or("tool.invalid_arguments")?;
        let workspace = ctx.working_directory.as_ref().ok_or("mcp.workspace_invalid")?;
        let id = format!("bg_{}", uuid::Uuid::new_v4().simple());
        let mut command = if cfg!(windows) {
            let mut command = Command::new("powershell.exe");
            command.args(["-NoProfile", "-NonInteractive", "-Command", script]);
            command
        } else {
            let mut command = Command::new("bash");
            command.args(["-lc", script]);
            command
        };
        #[cfg(windows)]
        command.creation_flags(0x08000000);
        let mut child = command.current_dir(workspace).kill_on_drop(true).stdin(Stdio::null())
            .stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|error| error.to_string())?;
        let pid = child.id();
        sqlx::query("INSERT INTO tasks (id,user_id,session_id,command,origin,timeout_ms,status,created_at)
            VALUES (?,?,?,?,?,?,'running',?)")
            .bind(&id).bind(ctx.user_id).bind(&ctx.session_id).bind(script)
            .bind(json!({"kind":"mcp-job","pid":pid}).to_string())
            .bind(JOB_TIMEOUT.as_millis() as i64).bind(now_ms())
            .execute(&ctx.db).await.map_err(|error| error.to_string())?;
        let (cancel, cancelled) = oneshot::channel();
        CANCELLATIONS.lock().unwrap().insert(id.clone(), cancel);
        let (sender, output) = mpsc::channel(32);
        if let Some(stdout) = child.stdout.take() { tokio::spawn(pipe(stdout, sender.clone())); }
        if let Some(stderr) = child.stderr.take() { tokio::spawn(pipe(stderr, sender.clone())); }
        drop(sender);
        tokio::spawn(track(ctx, id.clone(), child, cancelled, output));
        Ok(json!({"task_id":id,"state":"running","pid":pid}))
    })
}

async fn pipe(mut pipe: impl AsyncRead + Unpin, sender: mpsc::Sender<Vec<u8>>) {
    let mut bytes = [0; 4096];
    while let Ok(count) = pipe.read(&mut bytes).await {
        if count == 0 || sender.send(bytes[..count].to_vec()).await.is_err() { break; }
    }
}

#[derive(Default)]
struct Tail {
    bytes: Vec<u8>,
    offset: usize,
}

impl Tail {
    fn add(&mut self, bytes: &[u8]) {
        self.bytes.extend_from_slice(bytes);
        if self.bytes.len() > OUTPUT_BYTES {
            let drop_bytes = self.bytes.len() - OUTPUT_BYTES;
            self.bytes.drain(..drop_bytes);
            self.offset += drop_bytes;
        }
    }
}

async fn track(
    ctx: ToolCtx, id: String, mut child: tokio::process::Child, mut cancelled: oneshot::Receiver<()>,
    mut output: mpsc::Receiver<Vec<u8>>,
) {
    let deadline = tokio::time::sleep(JOB_TIMEOUT);
    tokio::pin!(deadline);
    let mut tick = tokio::time::interval(Duration::from_secs(1));
    let mut tail = Tail::default();
    let (state, code) = loop {
        tokio::select! {
            outcome = child.wait() => break match outcome {
                Ok(status) if status.success() => ("done", status.code()),
                Ok(status) => ("failed", status.code()),
                Err(_) => ("failed", None),
            },
            _ = &mut cancelled => {
                let _ = child.kill().await;
                break ("killed", None);
            }
            _ = &mut deadline => {
                let _ = child.kill().await;
                break ("timeout", None);
            }
            Some(bytes) = output.recv() => tail.add(&bytes),
            _ = tick.tick() => {
                if !tail.bytes.is_empty() {
                    let text = String::from_utf8_lossy(&tail.bytes);
                    if let Err(error) = sqlx::query("UPDATE tasks SET output = ?, origin = json_set(origin, '$.base_offset', ?) WHERE id = ?")
                        .bind(text.as_ref()).bind(tail.offset as i64).bind(&id).execute(&ctx.db).await
                    {
                        tracing::warn!(%error, "Could not record MCP job output");
                    }
                }
            }
        }
    };
    let _ = tokio::time::timeout(Duration::from_millis(750), async {
        while let Some(bytes) = output.recv().await { tail.add(&bytes); }
    }).await;
    CANCELLATIONS.lock().unwrap().remove(&id);
    let text = String::from_utf8_lossy(&tail.bytes);
    if let Err(error) = sqlx::query(
        "UPDATE tasks SET status = ?, exit_code = ?, finished_at = ?, output = ?,
         origin = json_set(origin, '$.base_offset', ?) WHERE id = ?")
        .bind(state).bind(code).bind(now_ms()).bind(text.as_ref())
        .bind(tail.offset as i64).bind(&id).execute(&ctx.db).await
    {
        tracing::warn!(%error, "Could not finalize MCP job record");
        return;
    }
    ctx.hub.publish(ctx.user_id, json!({"type":"mcp_job_completed","task_id":id,"status":state}));
}
