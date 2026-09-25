// ComfyUI for agents (it runs on this machine, vesper does not install it):
// what is queued, what it made, queue a workflow (API format), stop the
// current one. `VESPER_COMFYUI_URL`, default http://127.0.0.1:8188.

use std::time::Duration;

use serde_json::{json, Value};

use super::{BoxRun, Tool, ToolCtx};

pub fn base() -> String {
    std::env::var("VESPER_COMFYUI_URL").unwrap_or_else(|_| "http://127.0.0.1:8188".into()).trim_end_matches('/').to_owned()
}

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder().timeout(Duration::from_secs(30)).build().map_err(|e| e.to_string())
}

async fn get(path: &str) -> Result<Value, String> {
    let res = client()?.get(format!("{}{path}", base())).send().await.map_err(|_| "comfyui.unreachable".to_owned())?;
    if !res.status().is_success() {
        return Err(format!("comfyui.http_{}", res.status().as_u16()));
    }
    res.json().await.map_err(|e| e.to_string())
}

async fn post(path: &str, body: Value) -> Result<Value, String> {
    let res = client()?.post(format!("{}{path}", base())).json(&body).send().await.map_err(|_| "comfyui.unreachable".to_owned())?;
    let status = res.status();
    let text = res.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format!("comfyui.http_{}: {}", status.as_u16(), text.chars().take(2000).collect::<String>()));
    }
    Ok(serde_json::from_str(&text).unwrap_or(Value::Null))
}

/// The images a history entry made, as URLs of ComfyUI's /view.
pub fn outputs(history: &Value) -> Vec<String> {
    let mut urls = vec![];
    for (_, entry) in history.as_object().into_iter().flatten() {
        for (_, node) in entry["outputs"].as_object().into_iter().flatten() {
            for image in node["images"].as_array().into_iter().flatten() {
                let q = [("filename", image["filename"].as_str().unwrap_or("")), ("subfolder", image["subfolder"].as_str().unwrap_or("")), ("type", image["type"].as_str().unwrap_or("output"))]
                    .iter()
                    .map(|(k, v)| format!("{k}={}", v.replace('&', "%26").replace(' ', "%20")))
                    .collect::<Vec<_>>()
                    .join("&");
                urls.push(format!("{}/view?{q}", base()));
            }
        }
    }
    urls
}

fn status(_: ToolCtx, _: Value) -> BoxRun {
    Box::pin(async move {
        let queue = get("/queue").await?;
        Ok(json!({ "url": base(), "running": queue["queue_running"].as_array().map_or(0, Vec::len), "pending": queue["queue_pending"].as_array().map_or(0, Vec::len) }))
    })
}

fn queue(_: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let answer = post("/prompt", json!({ "prompt": args["workflow"], "client_id": "vesper" })).await?;
        Ok(json!({ "prompt_id": answer["prompt_id"], "number": answer["number"], "note": "Ask comfyui.history with this prompt_id to get its images." }))
    })
}

fn history(_: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let path = match args["prompt_id"].as_str() {
            Some(id) => format!("/history/{}", id.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').collect::<String>()),
            None => format!("/history?max_items={}", args["limit"].as_u64().unwrap_or(5).min(50)),
        };
        let history = get(&path).await?;
        let ids: Vec<&String> = history.as_object().map(|o| o.keys().collect()).unwrap_or_default();
        Ok(json!({ "prompts": ids, "images": outputs(&history) }))
    })
}

fn interrupt(_: ToolCtx, _: Value) -> BoxRun {
    Box::pin(async move {
        post("/interrupt", json!({})).await?;
        Ok(json!({ "interrupted": true }))
    })
}

pub const STATUS: Tool = Tool {
    name: "comfyui.status",
    description: "Whether ComfyUI (image generation on this machine) is up, and how many prompts it is running / has queued.",
    input_schema: || json!({"type": "object", "additionalProperties": false, "properties": {}}),
    risk: |_| ("low", String::new()),
    run: status,
};
pub const QUEUE: Tool = Tool {
    name: "comfyui.queue",
    description: "Queue a ComfyUI workflow in API format (the JSON of nodes 'Save (API format)' exports). Returns its prompt_id.",
    input_schema: || json!({"type": "object", "additionalProperties": false, "required": ["workflow"], "properties": {"workflow": {"type": "object"}}}),
    risk: |_| ("medium", String::new()),
    run: queue,
};
pub const HISTORY: Tool = Tool {
    name: "comfyui.history",
    description: "What ComfyUI made: one prompt_id, or the last few; the images as URLs.",
    input_schema: || json!({"type": "object", "additionalProperties": false, "properties": {"prompt_id": {"type": "string", "maxLength": 64}, "limit": {"type": "integer", "minimum": 1, "maximum": 50}}}),
    risk: |_| ("low", String::new()),
    run: history,
};
pub const INTERRUPT: Tool = Tool {
    name: "comfyui.interrupt",
    description: "Stop what ComfyUI is running now.",
    input_schema: || json!({"type": "object", "additionalProperties": false, "properties": {}}),
    risk: |_| ("low", String::new()),
    run: interrupt,
};

fn prompts_list(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let prompts = crate::features::comfyui::prompts::list(&ctx.db, ctx.user_id, args["kind"].as_str()).await.map_err(|e| e.to_string())?;
        Ok(json!({ "prompts": prompts }))
    })
}

fn prompts_save(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let tags: Vec<String> = args["tags"].as_array().into_iter().flatten().filter_map(|t| t.as_str().map(str::to_owned)).collect();
        let id = crate::features::comfyui::prompts::add(&ctx.db, &ctx.hub, ctx.user_id, args["title"].as_str().unwrap_or_default().trim(),
            args["text"].as_str().unwrap_or_default().trim(), args["kind"].as_str().unwrap_or("image"), &tags).await.map_err(|e| e.to_string())?;
        Ok(json!({ "id": id }))
    })
}

pub const PROMPTS_LIST: Tool = Tool {
    name: "prompts.list",
    description: "The person's prompt library (image, video or text prompts), favorites and most used first.",
    input_schema: || json!({"type": "object", "additionalProperties": false, "properties": {"kind": {"type": "string", "enum": ["image", "video", "text"]}}}),
    risk: |_| ("low", String::new()),
    run: prompts_list,
};
pub const PROMPTS_SAVE: Tool = Tool {
    name: "prompts.save",
    description: "Keep a prompt in the person's library.",
    input_schema: || json!({"type": "object", "additionalProperties": false, "required": ["title", "text"], "properties": {
        "title": {"type": "string", "minLength": 1, "maxLength": 200}, "text": {"type": "string", "minLength": 1, "maxLength": 20000},
        "kind": {"type": "string", "enum": ["image", "video", "text"]}, "tags": {"type": "array", "maxItems": 10, "items": {"type": "string", "maxLength": 40}}
    }}),
    risk: |_| ("low", String::new()),
    run: prompts_save,
};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn images_of_a_history_entry() {
        let h = json!({"abc": {"outputs": {"9": {"images": [{"filename": "out 1.png", "subfolder": "", "type": "output"}]}}}});
        assert_eq!(outputs(&h), vec![format!("{}/view?filename=out%201.png&subfolder=&type=output", base())]);
    }
}
