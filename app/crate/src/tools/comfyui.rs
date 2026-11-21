// ComfyUI for agents (it runs on this machine, vesper does not install it):
// what is queued, what it made, queue a workflow (API format), stop the
// current one. `VESPER_COMFYUI_URL`, default http://127.0.0.1:8188.

use std::time::Duration;

use serde_json::{json, Value};

use super::{BoxRun, Tool, ToolCtx};
use sqlx::SqlitePool;

pub async fn get_url(pool: &SqlitePool, user_id: Option<i64>) -> String {
    if let Some(uid) = user_id {
        let row: Option<(String,)> = sqlx::query_as(
            "SELECT value FROM user_settings WHERE user_id = ? AND key = 'comfyui_url'",
        )
        .bind(uid)
        .fetch_optional(pool)
        .await
        .ok()
        .flatten();
        // The setting is kept as JSON (a quoted string).
        if let Some(url) = row
            .and_then(|(v,)| serde_json::from_str::<String>(&v).ok())
            .filter(|u| !u.trim().is_empty())
        {
            return url.trim().trim_end_matches('/').to_owned();
        }
    }
    std::env::var("VESPER_COMFYUI_URL")
        .unwrap_or_else(|_| "http://127.0.0.1:8188".into())
        .trim_end_matches('/')
        .to_owned()
}

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| e.to_string())
}

/// The kind of model each ComfyUI holds now ("draw": a checkpoint; "edit": Qwen Image Edit…).
static HELD: std::sync::Mutex<Vec<(String, &'static str)>> = std::sync::Mutex::new(Vec::new());

/// Before a job of another kind than the last one, ComfyUI lets go of what it holds (`/free`):
/// a 20B editor and a checkpoint do not share the VRAM.
// ponytail: an unknown holder (vesper just started) is left as it is; the first switch frees it.
pub(crate) async fn use_family(url: &str, family: &'static str) {
    let switching = {
        let mut held = HELD.lock().unwrap_or_else(|e| e.into_inner());
        let was = held
            .iter()
            .position(|(u, _)| u == url)
            .map(|i| held.remove(i).1);
        held.push((url.to_owned(), family));
        was.is_some_and(|f| f != family)
    };
    if switching {
        let _ = post(
            url,
            "/free",
            json!({ "unload_models": true, "free_memory": true }),
        )
        .await;
    }
}

pub(crate) async fn get(url: &str, path: &str) -> Result<Value, String> {
    let res = client()?
        .get(format!("{}{path}", url))
        .send()
        .await
        .map_err(|_| "comfyui.unreachable".to_owned())?;
    if !res.status().is_success() {
        return Err(format!("comfyui.http_{}", res.status().as_u16()));
    }
    res.json().await.map_err(|e| e.to_string())
}

async fn post(url: &str, path: &str, body: Value) -> Result<Value, String> {
    let res = client()?
        .post(format!("{}{path}", url))
        .json(&body)
        .send()
        .await
        .map_err(|_| "comfyui.unreachable".to_owned())?;
    let status = res.status();
    let text = res.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format!(
            "comfyui.http_{}: {}",
            status.as_u16(),
            text.chars().take(2000).collect::<String>()
        ));
    }
    Ok(serde_json::from_str(&text).unwrap_or(Value::Null))
}

/// The images a history entry made, as URLs of ComfyUI's /view.
pub fn outputs(url: &str, history: &Value) -> Vec<String> {
    let mut urls = vec![];
    for (_, entry) in history.as_object().into_iter().flatten() {
        for (_, node) in entry["outputs"].as_object().into_iter().flatten() {
            for image in node["images"].as_array().into_iter().flatten() {
                let q = [
                    ("filename", image["filename"].as_str().unwrap_or("")),
                    ("subfolder", image["subfolder"].as_str().unwrap_or("")),
                    ("type", image["type"].as_str().unwrap_or("output")),
                ]
                .iter()
                .map(|(k, v)| format!("{k}={}", v.replace('&', "%26").replace(' ', "%20")))
                .collect::<Vec<_>>()
                .join("&");
                urls.push(format!("{}/view?{q}", url));
            }
        }
    }
    urls
}

fn status(url: String, ctx: ToolCtx, _: Value) -> BoxRun {
    Box::pin(async move {
        let queue = get(&url, "/queue").await?;
        // What the person draws with (Picture settings): an agent's workflow uses the same, its pictures match theirs.
        let s = crate::features::ai_chat::characters::binding::settings(&ctx.db, ctx.user_id)
            .await
            .map(|s| s["images"].clone())
            .unwrap_or_default();
        let holding = HELD
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .iter()
            .find(|(u, _)| *u == url)
            .map(|(_, f)| *f);
        Ok(json!({
            "url": url, "running": queue["queue_running"].as_array().map_or(0, Vec::len), "pending": queue["queue_pending"].as_array().map_or(0, Vec::len),
            "checkpoint": s["comfy_model"], "prefix": s["prefix"], "negative": s["negative"], "steps": s["steps"], "cfg": s["cfg"], "sampler": s["sampler"], "scheduler": s["scheduler"],
            "holding": holding,
        }))
    })
}

fn queue(url: String, _: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let answer = post(
            &url,
            "/prompt",
            json!({ "prompt": args["workflow"], "client_id": "vesper" }),
        )
        .await?;
        Ok(
            json!({ "prompt_id": answer["prompt_id"], "number": answer["number"], "note": "Ask comfyui.history with this prompt_id to get its images." }),
        )
    })
}

fn history(url: String, _: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let path = match args["prompt_id"].as_str() {
            Some(id) => format!(
                "/history/{}",
                id.chars()
                    .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
                    .collect::<String>()
            ),
            None => format!(
                "/history?max_items={}",
                args["limit"].as_u64().unwrap_or(5).min(50)
            ),
        };
        let history = get(&url, &path).await?;
        let ids: Vec<&String> = history
            .as_object()
            .map(|o| o.keys().collect())
            .unwrap_or_default();
        Ok(json!({ "prompts": ids, "images": outputs(&url, &history) }))
    })
}

fn interrupt(url: String, _: ToolCtx, _: Value) -> BoxRun {
    Box::pin(async move {
        post(&url, "/interrupt", json!({})).await?;
        Ok(json!({ "interrupted": true }))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn images_of_a_history_entry() {
        let h = json!({"abc": {"outputs": {"9": {"images": [{"filename": "out 1.png", "subfolder": "", "type": "output"}]}}}});
        assert_eq!(
            outputs("http://localhost:8188", &h),
            vec![format!(
                "http://localhost:8188/view?filename=out%201.png&subfolder=&type=output"
            )]
        );
    }
}

fn prompts_list(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let prompts =
            crate::features::comfyui::prompts::list(&ctx.db, ctx.user_id, args["kind"].as_str())
                .await
                .map_err(|e| e.to_string())?;
        Ok(json!({ "prompts": prompts }))
    })
}

fn prompts_save(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let tags: Vec<String> = args["tags"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|t| t.as_str().map(str::to_owned))
            .collect();
        let kind = args["kind"].as_str().unwrap_or("image");
        let (default_domain, default_workflow) = match kind {
            "video" => ("cinema", "t2v"),
            "audio" => ("music", "t2a"),
            "text" => ("general", "text"),
            _ => ("atelier", "t2i"),
        };
        let id = crate::features::comfyui::prompts::add_categorized(
            &ctx.db,
            &ctx.hub,
            ctx.user_id,
            args["title"].as_str().unwrap_or_default().trim(),
            args["text"].as_str().unwrap_or_default().trim(),
            kind,
            args["domain"].as_str().unwrap_or(default_domain),
            args["workflow"].as_str().unwrap_or(default_workflow),
            args["category"].as_str().unwrap_or("general"),
            args["negative_text"].as_str().unwrap_or(""),
            args["trigger"].as_str().unwrap_or(""),
            &args["parameters"].as_object().map(|o| Value::Object(o.clone())).unwrap_or_else(|| json!({})),
            &tags,
        )
        .await
        .map_err(|e| e.to_string())?;
        Ok(json!({ "id": id }))
    })
}

pub const STATUS: Tool = Tool {
    name: "comfyui.status",
    description: "Whether ComfyUI (image generation on this machine) is up, how many prompts it is running / has queued, and what the person draws with: their checkpoint, prompt prefix and negative, steps, cfg, sampler (use them so your pictures match theirs).",
    input_schema: || json!({"type": "object", "additionalProperties": false, "properties": {}}),
    risk: |_| ("low", String::new()),
    run: |ctx, args| {
        let pool = ctx.db.clone();
        let uid = ctx.user_id;
        Box::pin(async move {
            let url = get_url(&pool, Some(uid)).await;
            status(url, ctx, args).await
        })
    },
};
pub const QUEUE: Tool = Tool {
    name: "comfyui.queue",
    description: "Queue a ComfyUI workflow in API format (the JSON of nodes 'Save (API format)' exports). Returns its prompt_id.",
    input_schema: || json!({"type": "object", "additionalProperties": false, "required": ["workflow"], "properties": {"workflow": {"type": "object"}}}),
    risk: |_| ("medium", String::new()),
    run: |ctx, args| {
        let pool = ctx.db.clone();
        let uid = ctx.user_id;
        Box::pin(async move {
            let url = get_url(&pool, Some(uid)).await;
            queue(url, ctx, args).await
        })
    },
};
pub const HISTORY: Tool = Tool {
    name: "comfyui.history",
    description: "What ComfyUI made: one prompt_id, or the last few; the images as URLs.",
    input_schema: || json!({"type": "object", "additionalProperties": false, "properties": {"prompt_id": {"type": "string", "maxLength": 64}, "limit": {"type": "integer", "minimum": 1, "maximum": 50}}}),
    risk: |_| ("low", String::new()),
    run: |ctx, args| {
        let pool = ctx.db.clone();
        let uid = ctx.user_id;
        Box::pin(async move {
            let url = get_url(&pool, Some(uid)).await;
            history(url, ctx, args).await
        })
    },
};
pub const INTERRUPT: Tool = Tool {
    name: "comfyui.interrupt",
    description: "Stop what ComfyUI is running now.",
    input_schema: || json!({"type": "object", "additionalProperties": false, "properties": {}}),
    risk: |_| ("low", String::new()),
    run: |ctx, args| {
        let pool = ctx.db.clone();
        let uid = ctx.user_id;
        Box::pin(async move {
            let url = get_url(&pool, Some(uid)).await;
            interrupt(url, ctx, args).await
        })
    },
};

pub const PROMPTS_LIST: Tool = Tool {
    name: "prompts.list",
    description:
        "The person's categorized prompt library (Atelier, Cinema, Music), favorites and most used first.",
    input_schema: || json!({"type": "object", "additionalProperties": false, "properties": {"kind": {"type": "string", "enum": ["image", "video", "audio", "text"]}}}),
    risk: |_| ("low", String::new()),
    run: prompts_list,
};
pub const PROMPTS_SAVE: Tool = Tool {
    name: "prompts.save",
    description: "Keep a prompt in the person's library.",
    input_schema: || {
        json!({"type": "object", "additionalProperties": false, "required": ["title", "text"], "properties": {
            "title": {"type": "string", "minLength": 1, "maxLength": 200}, "text": {"type": "string", "minLength": 1, "maxLength": 20000},
            "kind": {"type": "string", "enum": ["image", "video", "audio", "text"]},
            "domain": {"type": "string", "enum": ["atelier", "cinema", "music", "general"]},
            "workflow": {"type": "string", "enum": ["t2i","i2i","inpaint","outpaint","t2v","i2v","v2v","video-inpaint","t2a","a2a","lyrics","text"]},
            "category": {"type": "string", "maxLength": 60},
            "negative_text": {"type": "string", "maxLength": 20000}, "trigger": {"type": "string", "maxLength": 80},
            "parameters": {"type": "object"},
            "tags": {"type": "array", "maxItems": 20, "items": {"type": "string", "maxLength": 40}}
        }})
    },
    risk: |_| ("low", String::new()),
    run: prompts_save,
};
