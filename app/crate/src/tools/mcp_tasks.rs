// Aurora's explicit MCP task clock, using the existing per-user task store.
use serde_json::{json, Value};

use super::{BoxRun, Tool, ToolCtx};
use crate::core::now_ms;

pub const START: Tool = Tool {
    name: "aurora.task.start",
    description: "Start an explicit MCP task and return its identifier.",
    input_schema: || json!({"type":"object","additionalProperties":false,"properties":{
        "title":{"type":"string","maxLength":160},
    }}),
    risk: |_| ("low", String::new()),
    run: start,
};

pub const STATUS: Tool = Tool {
    name: "aurora.task.status",
    description: "Read the status and elapsed time of one task owned by this MCP session.",
    input_schema: task_schema,
    risk: |_| ("low", String::new()),
    run: |ctx, args| report(ctx, args, false),
};

pub const FINISH: Tool = Tool {
    name: "aurora.task.finish",
    description: "Finish an explicit MCP task and return its report.",
    input_schema: task_schema,
    risk: |_| ("low", String::new()),
    run: |ctx, args| report(ctx, args, true),
};

fn task_schema() -> Value {
    json!({"type":"object","additionalProperties":false,"properties":{
        "taskId":{"type":"string","minLength":1,"maxLength":128},
    }})
}

fn start(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let id = format!("mcp_{}", uuid::Uuid::new_v4());
        let title = args["title"].as_str().unwrap_or_default();
        sqlx::query("INSERT INTO tasks (id, user_id, session_id, command, origin, timeout_ms, status, created_at)
            VALUES (?, ?, ?, ?, '{\"kind\":\"mcp-clock\"}', 0, 'running', ?)")
            .bind(&id).bind(ctx.user_id).bind(&ctx.session_id).bind(title).bind(now_ms())
            .execute(&ctx.db).await.map_err(|error| error.to_string())?;
        Ok(json!({"taskId":id}))
    })
}

fn report(ctx: ToolCtx, args: Value, finish: bool) -> BoxRun {
    Box::pin(async move {
        let requested = args["taskId"].as_str();
        let row: Option<(String, String, String, i64, Option<i64>)> = sqlx::query_as(
            "SELECT id, command, status, created_at, finished_at FROM tasks
             WHERE user_id = ? AND session_id = ? AND json_extract(origin, '$.kind') = 'mcp-clock'
               AND (? IS NULL OR id = ?) ORDER BY created_at DESC LIMIT 1")
            .bind(ctx.user_id).bind(&ctx.session_id).bind(requested).bind(requested)
            .fetch_optional(&ctx.db).await.map_err(|error| error.to_string())?;
        let Some((id, title, mut status, started, mut finished)) = row else {
            return Ok(json!({"status":"no_task"}));
        };
        if finish && status == "running" {
            let now = now_ms();
            let (recorded, at): (String, i64) = sqlx::query_as(
                "UPDATE tasks SET status = CASE WHEN status = 'running' THEN 'done' ELSE status END,
                 finished_at = coalesce(finished_at, ?) WHERE id = ? RETURNING status, finished_at")
                .bind(now).bind(&id).fetch_one(&ctx.db).await.map_err(|error| error.to_string())?;
            status = recorded;
            finished = Some(at);
        }
        let end = finished.unwrap_or_else(now_ms);
        let (tool_calls,): (i64,) = sqlx::query_as(
            "SELECT count(*) FROM tool_runs WHERE user_id = ? AND session_id = ?
               AND created_at >= ? AND created_at <= ? AND tool NOT LIKE 'aurora.task.%'")
            .bind(ctx.user_id).bind(&ctx.session_id).bind(started).bind(end)
            .fetch_one(&ctx.db).await.map_err(|error| error.to_string())?;
        Ok(json!({"taskId":id,"title":title,"status":status,"elapsedMs":end.saturating_sub(started),
            "startedAt":started,"finishedAt":finished,"toolCalls":tool_calls}))
    })
}
