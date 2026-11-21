// Productivity for agents: the person's tasks (list, add, update), captured
// pages (list, read, and capture the page they have open, which reads their
// browser: medium), and clips (save, list).

use std::time::Duration;

use serde_json::{json, Value};

use super::{BoxRun, Tool, ToolCtx};
use crate::features::productivity::store::{self, NewTask, PRIORITIES, STATUSES};

fn tasks_list(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        Ok(
            json!({ "tasks": store::tasks(&ctx.db, ctx.user_id, args["status"].as_str()).await.map_err(|e| e.to_string())? }),
        )
    })
}

fn tasks_add(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let task = NewTask {
            title: args["title"].as_str().unwrap_or_default().trim(),
            description: args["description"].as_str().unwrap_or_default(),
            url: args["url"].as_str(),
            priority: args["priority"].as_str().unwrap_or("normal"),
            capture_id: args["capture_id"].as_str(),
        };
        let id = store::add_task(&ctx.db, &ctx.hub, ctx.user_id, task)
            .await
            .map_err(|e| e.to_string())?;
        Ok(json!({ "id": id }))
    })
}

fn tasks_update(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let id = args["id"].as_str().unwrap_or_default().to_owned();
        if !store::update_task(&ctx.db, &ctx.hub, ctx.user_id, &id, &args)
            .await
            .map_err(|e| e.to_string())?
        {
            return Err("productivity.not_found".into());
        }
        Ok(json!({ "id": id, "updated": true }))
    })
}

fn captures_list(ctx: ToolCtx, _: Value) -> BoxRun {
    Box::pin(async move {
        Ok(
            json!({ "captures": store::captures(&ctx.db, ctx.user_id, 50).await.map_err(|e| e.to_string())? }),
        )
    })
}

fn captures_read(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        store::read_capture(
            &ctx.db,
            ctx.user_id,
            args["id"].as_str().unwrap_or_default(),
        )
        .await
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "productivity.not_found".to_owned())
    })
}

/// The page the person has open, read by their browser extension and kept.
fn capture_save(ctx: ToolCtx, _: Value) -> BoxRun {
    Box::pin(async move {
        let page = crate::extension::command(
            ctx.user_id,
            "capture_page_context",
            json!({}),
            Duration::from_secs(12),
        )
        .await?;
        let title = page["titulo"].as_str().unwrap_or_default();
        let id = store::save_capture(
            &ctx.db,
            &ctx.hub,
            ctx.user_id,
            "page",
            title,
            page["url"].as_str(),
            page["seleccion"].as_str().unwrap_or_default(),
            page["contenido"].as_str().unwrap_or_default(),
            &page["metadata"],
        )
        .await
        .map_err(|e| e.to_string())?;
        Ok(json!({ "id": id, "title": title, "url": page["url"] }))
    })
}

fn clips_save(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let tags: Vec<String> = args["tags"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|t| t.as_str().map(str::to_owned))
            .collect();
        let id = store::add_clip(
            &ctx.db,
            &ctx.hub,
            ctx.user_id,
            args["content"].as_str().unwrap_or_default(),
            &tags,
            args["url"].as_str(),
        )
        .await
        .map_err(|e| e.to_string())?;
        Ok(json!({ "id": id }))
    })
}

fn clips_list(ctx: ToolCtx, _: Value) -> BoxRun {
    Box::pin(async move {
        Ok(
            json!({ "clips": store::clips(&ctx.db, ctx.user_id, 50).await.map_err(|e| e.to_string())? }),
        )
    })
}

fn empty() -> Value {
    json!({"type": "object", "additionalProperties": false, "properties": {}})
}

pub const TASKS_LIST: Tool = Tool {
    name: "tasks.list",
    description: "The person's tasks (open, doing, done), high priority first.",
    input_schema: || json!({"type": "object", "additionalProperties": false, "properties": {"status": {"type": "string", "enum": STATUSES}}}),
    risk: |_| ("low", String::new()),
    run: tasks_list,
};
pub const TASKS_ADD: Tool = Tool {
    name: "tasks.add",
    description: "Add a task to the person's board (optionally from a capture).",
    input_schema: || {
        json!({"type": "object", "additionalProperties": false, "required": ["title"], "properties": {
            "title": {"type": "string", "minLength": 1, "maxLength": 300}, "description": {"type": "string", "maxLength": 5000},
            "url": {"type": "string", "maxLength": 2000}, "priority": {"type": "string", "enum": PRIORITIES}, "capture_id": {"type": "string", "maxLength": 64}
        }})
    },
    risk: |args| ("low", args["title"].as_str().unwrap_or_default().to_owned()),
    run: tasks_add,
};
pub const TASKS_UPDATE: Tool = Tool {
    name: "tasks.update",
    description: "Change a task: title, description, status (open / doing / done), priority.",
    input_schema: || {
        json!({"type": "object", "additionalProperties": false, "required": ["id"], "properties": {
            "id": {"type": "string", "maxLength": 64}, "title": {"type": "string", "minLength": 1, "maxLength": 300}, "description": {"type": "string", "maxLength": 5000},
            "status": {"type": "string", "enum": STATUSES}, "priority": {"type": "string", "enum": PRIORITIES}
        }})
    },
    risk: |args| ("medium", args["id"].as_str().unwrap_or_default().to_owned()),
    run: tasks_update,
};
pub const CAPTURES_LIST: Tool = Tool {
    name: "captures.list",
    description: "Pages the person captured (title, URL, size), newest first.",
    input_schema: empty,
    risk: |_| ("low", String::new()),
    run: captures_list,
};
pub const CAPTURES_READ: Tool = Tool {
    name: "captures.read",
    description: "One captured page: its text and what the person selected.",
    input_schema: || json!({"type": "object", "additionalProperties": false, "required": ["id"], "properties": {"id": {"type": "string", "maxLength": 64}}}),
    risk: |args| ("low", args["id"].as_str().unwrap_or_default().to_owned()),
    run: captures_read,
};
pub const CAPTURE_SAVE: Tool = Tool {
    name: "capture.save",
    description:
        "Capture the page the person has open (through their browser) and keep it in Productivity.",
    input_schema: empty,
    risk: |_| ("medium", String::new()),
    run: capture_save,
};
pub const CLIPS_SAVE: Tool = Tool {
    name: "clips.save",
    description: "Keep a piece of text for the person (with tags and its source URL).",
    input_schema: || {
        json!({"type": "object", "additionalProperties": false, "required": ["content"], "properties": {
            "content": {"type": "string", "minLength": 1, "maxLength": 50000}, "tags": {"type": "array", "maxItems": 10, "items": {"type": "string", "maxLength": 40}},
            "url": {"type": "string", "maxLength": 2000}
        }})
    },
    risk: |_| ("low", String::new()),
    run: clips_save,
};
pub const CLIPS_LIST: Tool = Tool {
    name: "clips.list",
    description: "The person's kept clips, newest first.",
    input_schema: empty,
    risk: |_| ("low", String::new()),
    run: clips_list,
};
