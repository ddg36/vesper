// Aurora calls that share Vesper's productivity store and the paired browser.
use std::time::Duration;

use serde_json::{json, Value};

use super::{BoxRun, Tool, ToolCtx};
use crate::features::productivity::store::{self, NewTask};

const TAB_ID: fn() -> Value = || json!({"type":"integer","minimum":1,"maximum":2147483647});

fn schema(required: &[&str], properties: Value) -> Value {
    json!({"type":"object","additionalProperties":false,"required":required,"properties":properties})
}

fn tab_resource(args: &Value) -> String {
    args["tab_id"].as_u64().map(|id| format!("tab:{id}")).unwrap_or_else(|| "active-tab".into())
}

pub const CAPTURE: Tool = Tool {
    name: "aurora.capture.page",
    description: "Save a page capture to Vesper Productivity. The browser must grant site access.",
    input_schema: || schema(&[], json!({"tab_id":TAB_ID(),"tipo":{"type":"string","enum":["page","selection"]}})),
    risk: |args| ("medium", tab_resource(args)),
    run: |ctx, args| Box::pin(async move {
        let page = browser(&ctx, "capture_page_context", &args).await?;
        let kind = args["tipo"].as_str().unwrap_or("page");
        save(&ctx, page, kind, "contenido").await
    }),
};

pub const TABS: Tool = Tool {
    name: "aurora.tabs.list",
    description: "List browser tabs for which the user granted Aurora Hub access.",
    input_schema: || schema(&[], json!({
        "offset":{"type":"integer","minimum":0,"maximum":10000},
        "limit":{"type":"integer","minimum":1,"maximum":100},
    })),
    risk: |_| ("medium", "browser-sites".into()),
    run: |ctx, args| Box::pin(async move {
        let tabs = browser(&ctx, "tabs_list_allowed", &args).await?;
        let offset = args["offset"].as_u64().unwrap_or(0) as usize;
        let limit = args["limit"].as_u64().unwrap_or(25) as usize;
        let all = tabs.as_array().ok_or("extension.invalid_response")?;
        let page: Vec<_> = all.iter().skip(offset).take(limit).collect();
        // An empty list may mean missing site consent, not an offline browser.
        // Older Hub versions do not support this diagnostic; keep them compatible.
        let access = if all.is_empty() {
            crate::extension::command(ctx.user_id, "tabs_access_status", json!({}),
                Duration::from_secs(5)).await.ok().filter(Value::is_object)
        } else {
            None
        };
        Ok(json!({"tabs":page,"next_offset":(offset + limit < all.len()).then_some(offset + limit),"access":access}))
    }),
};

pub const ARCHIVE: Tool = Tool {
    name: "aurora.tabs.archive",
    description: "Save a snapshot of user-authorized browser tabs in Productivity.",
    input_schema: || schema(&[], json!({
        "nombre":{"type":"string","maxLength":500},"resumen":{"type":"string","maxLength":6000},
        "tabs":{"type":"array","items":{"type":"object"}},"meta":{"type":"object"},
    })),
    risk: |_| ("medium", "browser-sites".into()),
    run: |ctx, args| Box::pin(async move {
        let tabs = match args["tabs"].as_array() {
            Some(tabs) if tabs.len() <= 100 => Value::Array(tabs.clone()),
            Some(_) => return Err("tool.invalid_arguments".into()),
            None => browser(&ctx, "tabs_list_allowed", &args).await?,
        };
        let snapshot = tabs.to_string();
        let title = args["nombre"].as_str().unwrap_or("Browser tabs");
        let text = args["resumen"].as_str().unwrap_or(&snapshot);
        let metadata = json!({"source":"aurora.tabs.archive","tabs":tabs,"user":args["meta"]});
        let id = store::save_capture(&ctx.db,&ctx.hub,ctx.user_id,"note",title,None,"",text,&metadata)
            .await.map_err(|error| error.to_string())?;
        Ok(json!({"id":id}))
    }),
};

pub const FORMS_INSPECT: Tool = Tool {
    name: "aurora.forms.inspect",
    description: "List form fields on a browser site the user allowed in Aurora Hub.",
    input_schema: || schema(&[], json!({"tab_id":TAB_ID()})),
    risk: |args| ("medium", tab_resource(args)),
    run: |ctx, args| Box::pin(async move { browser(&ctx, "inspect_forms", &args).await }),
};

pub const FORMS_FILL: Tool = Tool {
    name: "aurora.forms.fill",
    description: "Ask for approval to fill form fields without submitting. Never use for credentials.",
    input_schema: || schema(&["data"], json!({"tab_id":TAB_ID(),
        "form_selector":{"type":"string","maxLength":512},"data":{"type":"object"},
    })),
    risk: |args| ("high", tab_resource(args)),
    run: |ctx, args| Box::pin(async move {
        if args["data"].as_object().is_none_or(|values| values.len() > 60 ||
            values.values().any(|value| !value.is_string() && !value.is_number() && !value.is_boolean()))
        {
            return Err("tool.invalid_arguments".into());
        }
        browser(&ctx, "fill_form_commit", &args).await
    }),
};

pub const MEETING: Tool = Tool {
    name: "aurora.meeting.capture",
    description: "Save visible meeting text from a browser site the user allowed.",
    input_schema: || schema(&[], json!({"tab_id":TAB_ID()})),
    risk: |args| ("medium", tab_resource(args)),
    run: |ctx, args| Box::pin(async move {
        let mut page = browser(&ctx, "meeting_snapshot", &args).await?;
        page["metadata"] = json!({"source":"meeting","platform":page["plataforma"],"participants":page["participantes"]});
        save(&ctx, page, "page", "transcript").await
    }),
};

pub const YOUTUBE: Tool = Tool {
    name: "aurora.youtube.capture",
    description: "Capture YouTube content from an explicitly allowed tab. Read saved results by ID.",
    input_schema: || schema(&[], json!({"tab_id":TAB_ID(),
        "type":{"type":"string","enum":["metadata","comments","withTimestamps","withoutTimestamps","markdown","fullPage","pageNoTranscript","commentsOnly"]},
        "result_id":{"type":"string","maxLength":64},"offset":{"type":"integer","minimum":0,"maximum":200000},
        "limit":{"type":"integer","minimum":200,"maximum":12000},
    })),
    risk: |args| ("medium", tab_resource(args)),
    run: youtube,
};

pub const TASK_FROM_CAPTURE: Tool = Tool {
    name: "aurora.tasks.from_capture",
    description: "Create a Productivity task from one of the current user's saved captures.",
    input_schema: || schema(&["captura_id"], json!({
        "captura_id":{"type":"string","maxLength":64},"titulo":{"type":"string","maxLength":500},
        "descripcion":{"type":"string","maxLength":10000},"prioridad":{"type":"string","enum":["low","normal","high"]},
    })),
    risk: |_| ("medium", "productivity".into()),
    run: |ctx, args| Box::pin(async move {
        let id = args["captura_id"].as_str().ok_or("productivity.not_found")?;
        let capture = store::read_capture(&ctx.db, ctx.user_id, id).await
            .map_err(|error| error.to_string())?.ok_or("productivity.not_found")?;
        let title = args["titulo"].as_str().or_else(|| capture["title"].as_str()).unwrap_or("Web capture");
        let task = NewTask { title, description: args["descripcion"].as_str().unwrap_or_default(),
            url: capture["url"].as_str(), priority: args["prioridad"].as_str().unwrap_or("normal"), capture_id: Some(id) };
        let task_id = store::add_task(&ctx.db, &ctx.hub, ctx.user_id, task).await.map_err(|error| error.to_string())?;
        Ok(json!({"id":task_id}))
    }),
};

pub const RESEARCH: Tool = Tool {
    name: "aurora.research.page",
    description: "Save a compact research excerpt from a capture or provided web content.",
    input_schema: || schema(&[], json!({"captura_id":{"type":"string","maxLength":64},
        "titulo":{"type":"string","maxLength":500},"url":{"type":"string","maxLength":2048},
        "contenido":{"type":"string","maxLength":100000},"prompt":{"type":"string","maxLength":16000},
    })),
    risk: |_| ("medium", "productivity".into()),
    run: |ctx, args| Box::pin(async move {
        let capture = if let Some(id) = args["captura_id"].as_str() {
            store::read_capture(&ctx.db, ctx.user_id, id).await.map_err(|error| error.to_string())?
                .ok_or("productivity.not_found")?
        } else { Value::Null };
        let content = args["contenido"].as_str().or_else(|| capture["content"].as_str())
            .filter(|content| !content.trim().is_empty()).ok_or("productivity.empty_capture")?;
        let title = args["titulo"].as_str().or_else(|| capture["title"].as_str()).unwrap_or("Research");
        let url = args["url"].as_str().or_else(|| capture["url"].as_str());
        let preview = crate::core::truncate_chars(content.trim(), 600);
        let metadata = json!({"source":"research","capture_id":args["captura_id"],"prompt":args["prompt"]});
        let id = store::save_capture(&ctx.db,&ctx.hub,ctx.user_id,"note",title,url,"",preview,&metadata)
            .await.map_err(|error| error.to_string())?;
        Ok(json!({"id":id,"resumen":preview}))
    }),
};

pub const CLIPBOARD: Tool = Tool {
    name: "aurora.clipboard.save",
    description: "Save supplied text, or read the clipboard from Aurora Hub after approval.",
    input_schema: || schema(&[], json!({"contenido":{"type":"string","maxLength":50000},
        "text":{"type":"string","maxLength":50000},"tipo":{"type":"string","maxLength":32},
        "url":{"type":"string","maxLength":2048},"destino":{"type":"string","maxLength":128},
        "tags":{"type":"array","items":{"type":"string","maxLength":60}},
    })),
    risk: |args| (if args["text"].is_string() || args["contenido"].is_string() { "medium" } else { "high" }, "clipboard".into()),
    run: |ctx, args| Box::pin(async move {
        let supplied = args["contenido"].as_str().or_else(|| args["text"].as_str());
        let out = if supplied.is_none() { browser(&ctx,"clipboard_read",&json!({})).await? } else { Value::Null };
        let text = supplied.or_else(|| out["text"].as_str()).filter(|text| !text.is_empty())
            .ok_or("productivity.empty_capture")?;
        let tags: Vec<String> = args["tags"].as_array().into_iter().flatten()
            .filter_map(Value::as_str).take(24).map(str::to_owned).collect();
        let id = store::add_clip(&ctx.db,&ctx.hub,ctx.user_id,text,&tags,args["url"].as_str())
            .await.map_err(|error| error.to_string())?;
        Ok(json!({"id":id,"chars":text.chars().count()}))
    }),
};

pub const PRICE_WATCH: Tool = Tool {
    name: "aurora.price.watch",
    description: "Save a product as a price watch in the user's Productivity data.",
    input_schema: || schema(&["url"], json!({"url":{"type":"string","maxLength":2048},
        "nombre":{"type":"string","maxLength":500},"tienda":{"type":"string","maxLength":120},
        "moneda":{"type":"string","maxLength":12},"precio_objetivo":{"type":"number","minimum":0},
        "selector_precio":{"type":"string","maxLength":512},"selector_stock":{"type":"string","maxLength":512},
        "imagen":{"type":"string","maxLength":2048},
    })),
    risk: |args| ("medium", args["url"].as_str().unwrap_or_default().to_owned()),
    run: |ctx, args| Box::pin(async move {
        let url = args["url"].as_str().ok_or("web.invalid_url")?;
        if !reqwest::Url::parse(url).is_ok_and(|url| matches!(url.scheme(),"https" | "http") && url.host_str().is_some()) {
            return Err("web.invalid_url".into());
        }
        let title = args["nombre"].as_str().unwrap_or("Price watch");
        let metadata = json!({"source":"price-watch","item":args});
        let id = store::save_capture(&ctx.db,&ctx.hub,ctx.user_id,"note",title,Some(url),"","",&metadata)
            .await.map_err(|error| error.to_string())?;
        Ok(json!({"item_id":id}))
    }),
};

pub const PRICE_SCAN: Tool = Tool {
    name: "aurora.price.scan",
    description: "Read a product's current price from an explicitly allowed browser tab after approval.",
    input_schema: || schema(&[], json!({"tab_id":TAB_ID(),"item_id":{"type":"string","maxLength":64},
        "url":{"type":"string","maxLength":2048},
    })),
    risk: |args| ("high", tab_resource(args)),
    run: |ctx, args| Box::pin(async move {
        let mut result = browser(&ctx,"price_extract",&args).await?;
        let requested_url = args["url"].as_str();
        if let Some(expected) = requested_url {
            if result["url"] != expected { return Err("productivity.price_tab_mismatch".into()); }
        }
        if let Some(id) = args["item_id"].as_str() {
            let capture = store::read_capture(&ctx.db,ctx.user_id,id).await.map_err(|error| error.to_string())?
                .filter(|data| data["meta"]["source"] == "price-watch").ok_or("productivity.not_found")?;
            if capture["url"] != result["url"] { return Err("productivity.price_tab_mismatch".into()); }
            sqlx::query("UPDATE captures SET meta = json_set(meta, '$.last_scan', json(?)) WHERE id = ? AND user_id = ?")
                .bind(result.to_string()).bind(id).bind(ctx.user_id).execute(&ctx.db).await.map_err(|error| error.to_string())?;
            result["item_id"] = json!(id);
            ctx.hub.publish(ctx.user_id, json!({"type":"productivity_changed"}));
        }
        Ok(result)
    }),
};

pub const PRICE_LIST: Tool = Tool {
    name: "aurora.price.list",
    description: "List the user's saved price watches and last recorded prices.",
    input_schema: || schema(&[], json!({})),
    risk: |_| ("low", "productivity".into()),
    run: |ctx, _| Box::pin(async move {
        let rows: Vec<(String, String, String)> = sqlx::query_as("SELECT id, title, meta FROM captures
            WHERE user_id = ? AND json_extract(meta, '$.source') = 'price-watch' ORDER BY created_at DESC LIMIT 50")
            .bind(ctx.user_id).fetch_all(&ctx.db).await.map_err(|error| error.to_string())?;
        let items: Vec<_> = rows.into_iter().map(|(id,title,meta)| json!({"item_id":id,"title":title,
            "meta":serde_json::from_str::<Value>(&meta).unwrap_or_default()})).collect();
        Ok(json!({"items":items}))
    }),
};

async fn browser(ctx: &ToolCtx, command: &str, args: &Value) -> Result<Value, String> {
    crate::extension::command(ctx.user_id, command, args.clone(), Duration::from_secs(45)).await
}

async fn save(ctx: &ToolCtx, data: Value, kind: &str, field: &str) -> Result<Value, String> {
    let title = data["titulo"].as_str().or_else(|| data["title"].as_str()).unwrap_or_default();
    let content = data[field].as_str().filter(|value| !value.trim().is_empty()).ok_or("productivity.empty_capture")?;
    let url = data["url"].as_str();
    let id = store::save_capture(&ctx.db, &ctx.hub, ctx.user_id, kind, title, url,
        data["seleccion"].as_str().unwrap_or_default(), content, &data["metadata"])
        .await.map_err(|error| error.to_string())?;
    Ok(json!({"id":id,"captura_id":id,"title":title,"url":url}))
}

fn youtube(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let id = if let Some(id) = args["result_id"].as_str() {
            id.to_owned()
        } else {
            let data = browser(&ctx, "capture_youtube", &args).await?;
            let result = save(&ctx, data, "youtube", "content").await?;
            result["id"].as_str().ok_or("productivity.not_found")?.to_owned()
        };
        let capture = store::read_capture(&ctx.db, ctx.user_id, &id).await
            .map_err(|error| error.to_string())?.filter(|capture| capture["kind"] == "youtube")
            .ok_or("productivity.not_found")?;
        let text = capture["content"].as_str().unwrap_or_default();
        let offset = args["offset"].as_u64().unwrap_or(0) as usize;
        let limit = args["limit"].as_u64().unwrap_or(4500) as usize;
        let page: String = text.chars().skip(offset).take(limit).collect();
        Ok(json!({"result_id":id,"title":capture["title"],"url":capture["url"],"text":page,
            "next_offset":(offset + limit < text.chars().count()).then_some(offset + limit)}))
    })
}
