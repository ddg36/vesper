// Page-scoped, read-only DevTools calls through the user's paired Aurora Hub.
use std::collections::VecDeque;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

use serde_json::{json, Value};

use super::{Tool, ToolCtx};

const PAGE_LIMITS: fn() -> Value = || json!({
    "response_id":{"type":"string","maxLength":80},
    "offset":{"type":"integer","minimum":0,"maximum":2097152},
    "max_chars":{"type":"integer","minimum":500,"maximum":30000},
});

fn schema(required: &[&str], properties: Value) -> Value {
    json!({"type":"object","additionalProperties":false,"required":required,"properties":properties})
}

pub const STATUS: Tool = Tool {
    name: "aurora.cdp.status",
    description: "Check whether the paired extension offers Chromium DevTools.",
    input_schema: || schema(&[], json!({})),
    risk: |_| ("low", String::new()),
    run: |ctx, _| Box::pin(async move {
        if !crate::extension::aurora_hub_connected(ctx.user_id) { return Ok(json!({"connected":false})); }
        bridge(&ctx, "vesper_cdp_status", json!({})).await
    }),
};

pub const TARGETS: Tool = Tool {
    name: "aurora.cdp.targets",
    description: "List Chrome DevTools targets in this MCP session's browser workspace.",
    input_schema: || schema(&[], json!({
        "offset":{"type":"integer","minimum":0,"maximum":10000},
        "limit":{"type":"integer","minimum":1,"maximum":100},
    })),
    risk: |_| ("low", String::new()),
    run: |ctx, args| Box::pin(async move {
        let targets = bridge(&ctx, "vesper_cdp_targets", json!({})).await?;
        let targets = targets.as_array().ok_or("extension.invalid_response")?;
        let offset = args["offset"].as_u64().unwrap_or(0) as usize;
        let limit = args["limit"].as_u64().unwrap_or(30) as usize;
        let page: Vec<_> = targets.iter().skip(offset).take(limit).collect();
        Ok(json!({"targets":page,"next_offset":(offset + limit < targets.len()).then_some(offset + limit)}))
    }),
};

pub const CALL: Tool = Tool {
    name: "aurora.cdp.call",
    description: "Run a read-only DevTools command on a target from cdp.targets. Requires local approval.",
    input_schema: || {
        let mut properties = PAGE_LIMITS();
        properties["method"] = json!({"type":"string","maxLength":100});
        properties["target_id"] = json!({"type":"string","maxLength":80});
        properties["params"] = json!({"type":"object"});
        properties["timeout"] = json!({"type":"number","minimum":0.1,"maximum":45});
        schema(&[], properties)
    },
    risk: call_risk,
    run: |ctx, args| Box::pin(async move {
        if args["response_id"].is_string() { return cached(&ctx, &args); }
        if !valid_call(&args) { return Err("cdp.target_and_method_required".into()); }
        let timeout = Duration::from_secs_f64(args["timeout"].as_f64().unwrap_or(20.0));
        let value = tokio::time::timeout(timeout, bridge(&ctx, "vesper_cdp_call", args.clone()))
            .await.map_err(|_| "tool.timeout")??;
        save(&ctx, value, &args)
    }),
};

pub const BATCH: Tool = Tool {
    name: "aurora.cdp.batch",
    description: "Run up to eight read-only DevTools calls in a workspace, with reusable paginated results.",
    input_schema: || {
        let mut properties = PAGE_LIMITS();
        properties["mode"] = json!({"type":"string","enum":["sequence","parallel"]});
        properties["calls"] = json!({"type":"array","items":{"type":"object","additionalProperties":false,
            "required":["method","target_id"],"properties":{
                "method":{"type":"string","maxLength":100},"target_id":{"type":"string","maxLength":80},
                "params":{"type":"object"},
            }}});
        schema(&[], properties)
    },
    risk: call_risk,
    run: |ctx, args| Box::pin(async move {
        if args["response_id"].is_string() { return cached(&ctx, &args); }
        let calls = args["calls"].as_array().filter(|items| (1..=8).contains(&items.len())
            && items.iter().all(valid_call)).ok_or("cdp.target_and_method_required")?;
        // Chromium owns one debugger attachment per target. Reuse sequential
        // calls so a batch containing the same tab twice is deterministic.
        let mut results = Vec::with_capacity(calls.len());
        for call in calls {
            results.push(match bridge(&ctx, "vesper_cdp_call", call.clone()).await {
                Ok(value) => json!({"ok":true,"result":value}),
                Err(error) => json!({"ok":false,"error":error}),
            });
        }
        save(&ctx, json!({"results":results}), &args)
    }),
};

pub const RESULT: Tool = Tool {
    name: "aurora.cdp.result",
    description: "Read a page of a previous approved DevTools response from this session.",
    input_schema: || schema(&["response_id"], PAGE_LIMITS()),
    risk: |_| ("low", String::new()),
    run: |ctx, args| Box::pin(async move { cached(&ctx, &args) }),
};

pub const SIDEPANEL: Tool = Tool {
    name: "aurora.browser.sidepanel_screenshot",
    description: "Capture the paired Aurora Hub side panel when Chromium exposes its own target.",
    input_schema: || schema(&[], json!({"target_id":{"type":"string","maxLength":80}})),
    risk: |_| ("medium", "aurora-hub-side-panel".into()),
    run: |ctx, args| Box::pin(async move {
        let image = bridge(&ctx,"vesper_sidepanel_capture",args).await?;
        let data = image["data"].as_str().filter(|data| data.len() < 6 * 1024 * 1024)
            .ok_or("browser.screenshot_unavailable")?;
        Ok(json!({"content":[{"type":"image","mimeType":"image/png","data":data}]}))
    }),
};

fn call_risk(args: &Value) -> (&'static str, String) {
    let resource = args["target_id"].as_str().unwrap_or("workspace");
    (if args["response_id"].is_string() { "low" } else { "high" }, resource.into())
}

fn valid_call(call: &Value) -> bool {
    matches!(call["method"].as_str(), Some("DOM.getDocument" | "DOM.describeNode" | "DOM.getOuterHTML" |
        "DOM.querySelector" | "DOM.querySelectorAll" | "DOMSnapshot.captureSnapshot" |
        "Accessibility.getFullAXTree" | "Page.getLayoutMetrics" | "Page.captureScreenshot"))
        && call["target_id"].as_str().is_some_and(|id| !id.is_empty())
}

async fn bridge(ctx: &ToolCtx, command: &str, mut args: Value) -> Result<Value, String> {
    args["owner"] = json!(format!("vesper-{}", ctx.session_id));
    crate::extension::command(ctx.user_id, command, args, Duration::from_secs(20)).await
}

struct Reply {
    id: String,
    session: String,
    created: Instant,
    text: String,
}
static REPLIES: LazyLock<Mutex<VecDeque<Reply>>> = LazyLock::new(|| Mutex::new(VecDeque::new()));

fn save(ctx: &ToolCtx, value: Value, args: &Value) -> Result<Value, String> {
    let text = value.to_string();
    if text.len() > 2 * 1024 * 1024 { return Err("cdp.response_too_large".into()); }
    let id = uuid::Uuid::new_v4().to_string();
    let page = slice(&id, &text, args);
    let mut replies = REPLIES.lock().unwrap();
    replies.retain(|reply| reply.created.elapsed() < Duration::from_secs(300));
    if replies.len() >= 12 { replies.pop_front(); }
    replies.push_back(Reply { id, session: ctx.session_id.clone(), created: Instant::now(), text });
    Ok(page)
}

fn cached(ctx: &ToolCtx, args: &Value) -> Result<Value, String> {
    let id = args["response_id"].as_str().ok_or("cdp.result_not_found")?;
    let replies = REPLIES.lock().unwrap();
    let reply = replies.iter().find(|reply| reply.id == id && reply.session == ctx.session_id
        && reply.created.elapsed() < Duration::from_secs(300)).ok_or("cdp.result_not_found")?;
    Ok(slice(id, &reply.text, args))
}

fn slice(id: &str, text: &str, args: &Value) -> Value {
    let offset = args["offset"].as_u64().unwrap_or(0) as usize;
    let limit = args["max_chars"].as_u64().unwrap_or(6000) as usize;
    let page: String = text.chars().skip(offset).take(limit).collect();
    json!({"response_id":id,"result":page,
        "next_offset":(offset + limit < text.chars().count()).then_some(offset + limit)})
}
