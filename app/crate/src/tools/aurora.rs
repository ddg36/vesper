// Public-web and service contracts carried over from the Aurora MCP catalog.
use std::collections::VecDeque;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

use serde_json::{json, Value};

use super::{web, BoxRun, Tool, ToolCtx};

pub const SEARCH: Tool = Tool {
    name: "aurora.web.search",
    description: "Search public web pages, optionally restricted to selected domains.",
    input_schema: || json!({"type":"object","additionalProperties":false,"required":["query"],"properties":{
        "query":{"type":"string","minLength":1,"maxLength":300},
        "limit":{"type":"integer","minimum":1,"maximum":10},
        "provider":{"type":"string","enum":["duckduckgo","ddgs"]},
        "domains":{"type":"array","items":{"type":"string","maxLength":253}},
    }}),
    risk: |args| ("low", args["query"].as_str().unwrap_or_default().to_owned()),
    run: |_, args| Box::pin(async move {
        let query = args["query"].as_str().unwrap_or_default();
        let domains: Vec<_> = args["domains"].as_array().into_iter().flatten()
            .filter_map(Value::as_str).take(8).filter(|domain| {
                domain.contains('.') && domain.bytes().all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'-'))
            }).collect();
        if args["domains"].as_array().is_some_and(|values| values.len() != domains.len()) {
            return Err("web.invalid_domains".into());
        }
        let query = if domains.is_empty() { query.to_owned() } else {
            let sites = domains.iter().map(|domain| format!("site:{domain}")).collect::<Vec<_>>().join(" OR ");
            format!("{query} ({sites})")
        };
        let results = web::search_results(&query, args["limit"].as_u64().unwrap_or(5) as usize).await?;
        Ok(json!({"query":query,"results":results}))
    }),
};

pub const FETCH: Tool = Tool {
    name: "aurora.web.fetch",
    description: "Read a public web page and continue with result_id and offset without fetching it again.",
    input_schema: || json!({"type":"object","additionalProperties":false,"properties":{
        "url":{"type":"string","maxLength":2048},"result_id":{"type":"string","maxLength":80},
        "offset":{"type":"integer","minimum":0,"maximum":100000},
        "limit":{"type":"integer","minimum":300,"maximum":15000},
        "timeout_ms":{"type":"integer","minimum":1000,"maximum":30000},
    }}),
    risk: |args| ("low", args["url"].as_str().unwrap_or_default().to_owned()),
    run: fetch,
};

pub const HEALTH: Tool = Tool {
    name: "aurora.services.health",
    description: "Check the Vesper MCP backend and the paired Aurora Hub connection.",
    input_schema: empty_schema,
    risk: |_| ("low", String::new()),
    run: health,
};

pub const CONTROL_STATUS: Tool = Tool {
    name: "aurora.control.status",
    description: "Read the native service and Aurora Hub connection state.",
    input_schema: empty_schema,
    risk: |_| ("low", String::new()),
    run: health,
};

pub const UI_STUDIO: Tool = Tool {
    name: "ui_studio",
    description: "List, read, edit, validate, archive or export user-owned Studio artifacts. Writes require a base revision.",
    input_schema: || json!({"type":"object","additionalProperties":false,"properties":{
        "action":{"type":"string","enum":["status","list","read","write","edit","history","validate","delete","promote"]},
        "kind":{"type":"string","enum":["component","view","page","whiteboard","pizarron"]},
        "slug":{"type":"string","maxLength":72},"title":{"type":"string","maxLength":160},
        "base_revision":{"type":"integer","minimum":0},"revision":{"type":"integer","minimum":1},
        "offset":{"type":"integer","minimum":0,"maximum":200000},
        "limit":{"type":"integer","minimum":200,"maximum":12000},
        "message":{"type":"string","maxLength":500},"field":{"type":"string","enum":["js","css","html"]},
        "js":{"type":"string","maxLength":200000},"css":{"type":"string","maxLength":200000},
        "html":{"type":"string","maxLength":200000},"data":{},
        "old_text":{"type":"string","maxLength":120000},"new_text":{"type":"string","maxLength":120000},
        "replace_all":{"type":"boolean"},
    }}),
    risk: |args| (match args["action"].as_str() {
        Some("promote" | "delete") => "high",
        Some("write" | "edit") => "medium",
        _ => "low",
    }, args["slug"].as_str().unwrap_or_default().into()),
    run: |ctx, args| Box::pin(crate::features::ui_studio::artifacts::execute(ctx, args)),
};

fn empty_schema() -> Value {
    json!({"type":"object","additionalProperties":false,"properties":{}})
}

fn health(ctx: ToolCtx, _: Value) -> BoxRun {
    Box::pin(async move {
        let backend = crate::core::check_health(&ctx.db).await;
        let mcp = crate::core::integrations::status().await?;
        let extension = crate::extension::aurora_hub_connected(ctx.user_id);
        Ok(json!({"ok":true,"backend":backend,"mcp":mcp,"aurora_hub":extension}))
    })
}

struct CachedPage {
    id: String,
    user_id: i64,
    session_id: String,
    created: Instant,
    page: Value,
}

static PAGES: LazyLock<Mutex<VecDeque<CachedPage>>> = LazyLock::new(|| Mutex::new(VecDeque::new()));

fn fetch(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let (id, page) = if let Some(id) = args["result_id"].as_str() {
            let pages = PAGES.lock().unwrap();
            let cached = pages.iter().find(|entry|
                entry.id == id && entry.user_id == ctx.user_id && entry.session_id == ctx.session_id
                && entry.created.elapsed() < Duration::from_secs(300))
                .ok_or("web.result_expired")?;
            (id.to_owned(), cached.page.clone())
        } else {
            let url = args["url"].as_str().ok_or("web.invalid_url")?;
            let timeout = Duration::from_millis(args["timeout_ms"].as_u64().unwrap_or(20000));
            let page = tokio::time::timeout(timeout, web::page_text(url, 100000))
                .await.map_err(|_| "tool.timeout")??;
            let id = uuid::Uuid::new_v4().to_string();
            let mut pages = PAGES.lock().unwrap();
            pages.retain(|entry| entry.created.elapsed() < Duration::from_secs(300));
            if pages.len() >= 32 { pages.pop_front(); }
            pages.push_back(CachedPage { id: id.clone(), user_id: ctx.user_id,
                session_id: ctx.session_id, created: Instant::now(), page: page.clone() });
            (id, page)
        };
        let text = page["text"].as_str().unwrap_or_default();
        let offset = args["offset"].as_u64().unwrap_or(0) as usize;
        let limit = args["limit"].as_u64().unwrap_or(4500) as usize;
        let content: String = text.chars().skip(offset).take(limit).collect();
        Ok(json!({"result_id":id,"url":page["url"],"title":page["title"],"text":content,
            "offset":offset,"next_offset":(offset + limit < text.chars().count()).then_some(offset + limit),
            "source_truncated":page["truncated"]}))
    })
}
