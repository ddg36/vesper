// Browser tools, run by the person's paired browser extension (crate::extension):
// an agent works in tabs of its own workspace (open, read, click, type,
// screenshot...) and never in the person's tabs; reading what the person has
// open (their active page, their tab list, a YouTube transcript) asks first.
// Aurora's `aurora.browser.*` / `capture.page` / `tabs.list`, same commands.

use std::time::Duration;

use serde_json::{json, Value};

use super::{BoxRun, Tool, ToolCtx};

/// The workspace the agent's tabs live in (a tab group in the browser):
/// Pi's own, or the relayed web AIs'. Never chosen by the model.
fn owner(ctx: &ToolCtx) -> &'static str {
    if ctx.client == "pi" { "pi" } else { "llm" }
}

async fn ask(ctx: &ToolCtx, cmd: &str, mut params: Value, secs: u64) -> Result<Value, String> {
    params["owner"] = json!(owner(ctx));
    crate::extension::command(ctx.user_id, cmd, params, Duration::from_secs(secs)).await
}

fn text(s: String) -> Value {
    Value::String(s)
}

fn tab_schema(extra: Value) -> Value {
    let mut properties = json!({ "tab_id": {"type": "integer", "description": "A tab of your workspace (from browser.open / browser.tabs)."} });
    if let (Some(p), Some(extra)) = (properties.as_object_mut(), extra.as_object()) {
        p.extend(extra.clone());
    }
    json!({ "type": "object", "additionalProperties": false, "properties": properties })
}

fn target(args: &Value) -> Value {
    json!({ "tab_id": args["tab_id"], "idx": args["idx"], "ref": args["ref"].as_str().unwrap_or(""), "firma": args["snapshot"] })
}

fn element_props() -> Value {
    json!({
        "idx": {"type": "integer", "description": "Element index from the last browser.read."},
        "ref": {"type": "string", "maxLength": 64, "description": "Element ref from the last browser.read."},
        "snapshot": {"type": "string", "maxLength": 128, "description": "The snapshot id browser.read gave."}
    })
}

fn format_snapshot(snap: &Value) -> String {
    let elements = snap["elementos"].as_array().cloned().unwrap_or_default();
    let lines: Vec<String> = elements.iter().map(|el| {
        let extra = if let Some(href) = el["href"].as_str() {
            format!(" → {href}")
        } else if el["campo"] == true {
            match el["valor"].as_str().filter(|v| !v.is_empty()) { Some(v) => format!(" [field, value={v:?}]"), None => " [field, empty]".into() }
        } else {
            String::new()
        };
        let mut states = vec![];
        if !el["checked"].is_null() { states.push(format!("checked={}", el["checked"] == true)); }
        if !el["expanded"].is_null() { states.push(format!("expanded={}", el["expanded"])); }
        let state = if states.is_empty() { String::new() } else { format!(" [{}]", states.join(" ")) };
        let risky = if el["riesgoso"] == true { " ⚠IRREVERSIBLE" } else { "" };
        let role = el["role"].as_str().or(el["tag"].as_str()).unwrap_or("?");
        format!("[{}|{}] <{role}> {}{extra}{state}{risky}", el["idx"], el["ref"].as_str().unwrap_or("-"), el["texto"].as_str().unwrap_or("(no text)"))
    }).collect();
    format!(
        "# {}\n{}\nsnapshot: {}  (indexes are valid only for THIS snapshot)\n\n## Elements you can act on ({})\n{}\n\n## Page text\n{}",
        snap["titulo"].as_str().unwrap_or("(untitled)"),
        snap["url"].as_str().unwrap_or(""),
        snap["firma"].as_str().unwrap_or(""),
        lines.len(),
        if lines.is_empty() { "(none)".to_owned() } else { lines.join("\n") },
        snap["texto"].as_str().unwrap_or(""),
    )
}

/// A picture for the model: MCP-style content, text + image (Pi and the relay read it).
fn image(data_url: &str, caption: String) -> Result<Value, String> {
    let (head, data) = data_url.split_once(',').ok_or("browser.no_image")?;
    let mime = head.trim_start_matches("data:").trim_end_matches(";base64");
    Ok(json!({ "content": [{"type": "text", "text": caption}, {"type": "image", "data": data, "mimeType": mime}] }))
}

fn open(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let data = ask(&ctx, "workspace_open", json!({ "url": args["url"], "activate": args["activate"] == true }), 45).await?;
        Ok(text(format!(
            "Tab opened in your workspace ({}).\ntab_id: {}\nurl: {}\ntitle: {}\n\nIt is yours: read it and close it without touching the person's tabs. Close it with browser.close when done.",
            owner(&ctx), data["tabId"], data["url"].as_str().unwrap_or(""), data["title"].as_str().unwrap_or("(untitled)")
        )))
    })
}

fn tabs(ctx: ToolCtx, _: Value) -> BoxRun {
    Box::pin(async move {
        let data = ask(&ctx, "workspace_tabs", json!({}), 15).await?;
        let list = data["tabs"].as_array().cloned().unwrap_or_default();
        if list.is_empty() {
            return Ok(text(format!("Your workspace ({}) has no open tabs.", owner(&ctx))));
        }
        let lines: Vec<String> = list.iter().map(|t| format!("- [tab={}] {}\n  {}", t["tabId"], t["title"].as_str().unwrap_or("(untitled)"), t["url"].as_str().unwrap_or(""))).collect();
        Ok(text(format!("Tabs of your workspace ({}):\n{}", owner(&ctx), lines.join("\n"))))
    })
}

fn close(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let data = ask(&ctx, "workspace_close", json!({ "tab_id": args["tab_id"] }), 15).await?;
        Ok(text(format!("Closed {} tabs of your workspace ({}).", data["cerradas"].as_array().map_or(0, Vec::len), owner(&ctx))))
    })
}

fn read(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let snap = ask(&ctx, "page_snapshot", json!({ "tab_id": args["tab_id"] }), 30).await?;
        if snap.is_null() {
            return Err("browser.no_snapshot".into());
        }
        Ok(text(format_snapshot(&snap)))
    })
}

async fn act(ctx: &ToolCtx, args: &Value, action: &str, approved: bool) -> Result<Value, String> {
    let mut params = target(args);
    params["accion"] = json!(action);
    params["texto"] = json!(args["text"].as_str().unwrap_or(""));
    params["aprobado"] = json!(approved);
    let out = ask(ctx, "page_act", params, 30).await?;
    if out["ok"] == false {
        return Err(out["error"].as_str().unwrap_or("browser.action_failed").to_owned());
    }
    let mut said = format!("Done: {} on {}.", out["hecho"].as_str().unwrap_or(action), args["ref"].as_str().map(str::to_owned).unwrap_or_else(|| args["idx"].to_string()));
    if let Some(url) = out["url"].as_str() { said.push_str(&format!("\nURL now: {url}")); }
    if !out["valor"].is_null() { said.push_str(&format!("\nValue: {}", out["valor"])); }
    said.push_str("\n\nAsk browser.read to check the new state.");
    Ok(text(said))
}

fn click(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        // Irreversible elements (send, publish, delete, pay, accept) need browser.click_confirm.
        let snap = ask(&ctx, "page_snapshot", json!({ "tab_id": args["tab_id"] }), 30).await?;
        let found = snap["elementos"].as_array().and_then(|els| els.iter().find(|e| (!args["idx"].is_null() && e["idx"] == args["idx"]) || (args["ref"].is_string() && e["ref"] == args["ref"])).cloned());
        let Some(element) = found else { return Err("browser.no_such_element: ask browser.read".into()) };
        if element["riesgoso"] == true {
            return Err(format!("browser.irreversible: {:?} sends, publishes, deletes, pays or accepts. Tell the person what will happen and, once they agree in the chat, use browser.click_confirm.", element["texto"].as_str().unwrap_or("")));
        }
        let mut args = args;
        if args["snapshot"].is_null() { args["snapshot"] = snap["firma"].clone(); }
        act(&ctx, &args, "clic", false).await
    })
}

fn click_confirm(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move { act(&ctx, &args, "clic", true).await })
}

fn type_text(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move { act(&ctx, &args, "escribir", false).await })
}

fn hover(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let data = ask(&ctx, "page_hover", target(&args), 30).await?;
        Ok(text(format!("Hover on {}: {}.", data["ref"].as_str().map(str::to_owned).unwrap_or_else(|| data["idx"].to_string()), data["texto"].as_str().unwrap_or("(no text)"))))
    })
}

async fn key(ctx: &ToolCtx, args: &Value, approved: bool) -> Result<Value, String> {
    let data = ask(ctx, "page_key", json!({ "tab_id": args["tab_id"], "key": args["key"], "modifiers": args.get("modifiers").cloned().unwrap_or(json!([])), "aprobado": approved }), 20).await?;
    Ok(text(format!("Key {} sent.", data["key"].as_str().unwrap_or(""))))
}

fn press(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move { key(&ctx, &args, false).await })
}

fn press_confirm(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move { key(&ctx, &args, true).await })
}

fn navigate(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let data = ask(&ctx, "page_navigate", json!({ "tab_id": args["tab_id"], "url": args["url"] }), 35).await?;
        if data["ok"] != true { return Err("browser.navigation_timeout".into()); }
        Ok(text(format!("Navigation done: {}", data["url"].as_str().or(args["url"].as_str()).unwrap_or(""))))
    })
}

fn history(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let action = args["action"].as_str().unwrap_or("reload").to_owned();
        let data = ask(&ctx, "page_history", json!({ "tab_id": args["tab_id"], "action": action }), 30).await?;
        if data["ok"] != true { return Err("browser.navigation_timeout".into()); }
        Ok(text(format!("{action}: {}", data["url"].as_str().unwrap_or(""))))
    })
}

fn wait(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let kind = args["kind"].as_str().unwrap_or("load").to_owned();
        let value = args["value"].as_str().unwrap_or("").to_owned();
        if kind != "load" && value.is_empty() { return Err(format!("browser.wait_needs_value: kind={kind}")); }
        let ms = args["timeout_ms"].as_u64().unwrap_or(10_000);
        let data = ask(&ctx, "page_wait", json!({ "tab_id": args["tab_id"], "kind": kind, "value": value, "timeout_ms": ms }), (ms / 1000 + 3).clamp(2, 35)).await?;
        if data["ok"] != true { return Err(format!("browser.wait_timeout: {kind} {value}")); }
        Ok(text(format!("Condition met: {kind}{}.", if value.is_empty() { String::new() } else { format!(" = {value}") })))
    })
}

fn zoom(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let data = ask(&ctx, "page_zoom", json!({ "tab_id": args["tab_id"], "factor": args["factor"] }), 10).await?;
        Ok(text(format!("Zoom at {}%.", (data["factor"].as_f64().unwrap_or(1.0) * 100.0).round())))
    })
}

fn screenshot(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let data = ask(&ctx, "page_screenshot", json!({ "tab_id": args["tab_id"] }), 40).await?;
        let url = data["dataUrl"].as_str().ok_or("browser.no_image")?;
        let vp = &data["viewport"];
        image(url, format!("Screenshot of tab {} ({}x{} px). browser.click_xy coordinates are of THIS image, (0,0) top left; take another after a scroll.", args["tab_id"], vp["ancho"], vp["alto"]))
    })
}

async fn click_at(ctx: &ToolCtx, args: &Value, approved: bool) -> Result<Value, String> {
    let data = ask(ctx, "page_click_xy", json!({ "tab_id": args["tab_id"], "x": args["x"], "y": args["y"], "aprobado": approved }), 40).await?;
    let under = &data["bajo"];
    Ok(text(format!("Clicked ({},{}). Under it: <{}> {:?}.\nTake another screenshot to see the result.", args["x"], args["y"], under["tag"].as_str().unwrap_or("?"), under["texto"].as_str().unwrap_or(""))))
}

fn click_xy(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move { click_at(&ctx, &args, false).await })
}

fn click_xy_confirm(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move { click_at(&ctx, &args, true).await })
}

fn scroll(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let d = ask(&ctx, "page_scroll", json!({ "tab_id": args["tab_id"], "x": args["x"].as_i64().unwrap_or(400), "y": args["y"].as_i64().unwrap_or(300), "dx": args["dx"].as_i64().unwrap_or(0), "dy": args["dy"].as_i64().unwrap_or(600) }), 30).await?;
        let mut lines = vec![format!("Scrolled {}: {} px.", d["contenedor"].as_str().unwrap_or("the page"), d["movido"]), format!("At {} of {}.", d["posicion"], d["alto_total"])];
        if d["movido"].as_f64().unwrap_or(0.0) == 0.0 {
            lines.push("It did not move: that container is at its end. Try another part of the page or the other direction.".into());
        }
        lines.push("Ask browser.read to see the new content.".into());
        Ok(text(lines.join("\n")))
    })
}

fn capture_page(ctx: ToolCtx, _: Value) -> BoxRun {
    Box::pin(async move {
        let d = ask(&ctx, "capture_page_context", json!({}), 12).await?;
        Ok(text(format!("# {}\n{}\n\n{}{}", d["titulo"].as_str().unwrap_or(""), d["url"].as_str().unwrap_or(""), d["contenido"].as_str().unwrap_or(""),
            d["seleccion"].as_str().filter(|s| !s.is_empty()).map(|s| format!("\n\n## Selected\n{s}")).unwrap_or_default())))
    })
}

fn tab_list(ctx: ToolCtx, _: Value) -> BoxRun {
    Box::pin(async move {
        let d = ask(&ctx, "tabs_list", json!({}), 10).await?;
        let list = d["tabs"].as_array().or(d.as_array()).cloned().unwrap_or_default();
        let lines: Vec<String> = list.iter().map(|t| format!("- {} — {}", t["title"].as_str().unwrap_or("(untitled)"), t["url"].as_str().unwrap_or(""))).collect();
        Ok(text(if lines.is_empty() { "No open tabs.".into() } else { format!("The person's open tabs:\n{}", lines.join("\n")) }))
    })
}

fn youtube(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let d = ask(&ctx, "capture_youtube", args, 45).await?;
        Ok(text(d.as_str().map(str::to_owned).unwrap_or_else(|| serde_json::to_string_pretty(&d).unwrap_or_default())))
    })
}

fn low(_: &Value) -> (&'static str, String) {
    ("low", String::new())
}

fn url_low(args: &Value) -> (&'static str, String) {
    ("low", args["url"].as_str().unwrap_or_default().to_owned())
}

fn medium(_: &Value) -> (&'static str, String) {
    ("medium", String::new())
}

fn high(_: &Value) -> (&'static str, String) {
    ("high", String::new())
}

const URL: fn() -> Value = || json!({"type": "string", "minLength": 8, "maxLength": 4000, "description": "http(s) URL."});

pub const OPEN: Tool = Tool {
    name: "browser.open",
    description: "Open a URL in a new tab of your own browser workspace (never the person's tabs). Returns its tab_id.",
    input_schema: || json!({"type": "object", "additionalProperties": false, "required": ["url"], "properties": {"url": URL(), "activate": {"type": "boolean"}}}),
    risk: url_low,
    run: open,
};
pub const TABS: Tool = Tool { name: "browser.tabs", description: "List the tabs of your own browser workspace.", input_schema: || tab_schema(json!({})), risk: low, run: tabs };
pub const CLOSE: Tool = Tool { name: "browser.close", description: "Close one tab of your workspace (tab_id) or all of them.", input_schema: || tab_schema(json!({})), risk: low, run: close };
pub const READ: Tool = Tool {
    name: "browser.read",
    description: "Read a tab of your workspace: its text and the elements you can act on, each with an index and a ref for browser.click / browser.type.",
    input_schema: || tab_schema(json!({})),
    risk: low,
    run: read,
};
pub const CLICK: Tool = Tool {
    name: "browser.click",
    description: "Click an element (idx or ref from browser.read). Irreversible ones (send, publish, delete, pay) are refused: use browser.click_confirm after the person agrees.",
    input_schema: || tab_schema(element_props()),
    risk: medium,
    run: click,
};
pub const CLICK_CONFIRM: Tool = Tool {
    name: "browser.click_confirm",
    description: "Click an irreversible element, only after the person agreed in the chat.",
    input_schema: || tab_schema(element_props()),
    risk: high,
    run: click_confirm,
};
pub const TYPE: Tool = Tool {
    name: "browser.type",
    description: "Type text into a field (idx or ref from browser.read).",
    input_schema: || { let mut p = element_props(); p["text"] = json!({"type": "string", "maxLength": 20000}); tab_schema(p) },
    risk: medium,
    run: type_text,
};
pub const HOVER: Tool = Tool { name: "browser.hover", description: "Move the pointer over an element (idx or ref).", input_schema: || tab_schema(element_props()), risk: low, run: hover };
pub const KEY: Tool = Tool {
    name: "browser.key",
    description: "Press a key in a tab of your workspace (navigation keys; others need browser.key_confirm).",
    input_schema: || tab_schema(json!({"key": {"type": "string", "minLength": 1, "maxLength": 32}, "modifiers": {"type": "array", "maxItems": 4, "items": {"type": "string", "maxLength": 8}}})),
    risk: medium,
    run: press,
};
pub const KEY_CONFIRM: Tool = Tool {
    name: "browser.key_confirm",
    description: "Press any key, only after the person agreed.",
    input_schema: || tab_schema(json!({"key": {"type": "string", "minLength": 1, "maxLength": 32}, "modifiers": {"type": "array", "maxItems": 4, "items": {"type": "string", "maxLength": 8}}})),
    risk: high,
    run: press_confirm,
};
pub const NAVIGATE: Tool = Tool { name: "browser.navigate", description: "Go to a URL in a tab of your workspace.", input_schema: || tab_schema(json!({"url": URL()})), risk: url_low, run: navigate };
pub const HISTORY: Tool = Tool {
    name: "browser.history",
    description: "Back, forward or reload a tab of your workspace.",
    input_schema: || tab_schema(json!({"action": {"type": "string", "enum": ["back", "forward", "reload"]}})),
    risk: low,
    run: history,
};
pub const WAIT: Tool = Tool {
    name: "browser.wait",
    description: "Wait until a tab loads, shows a text, matches a selector or reaches a URL.",
    input_schema: || tab_schema(json!({"kind": {"type": "string", "enum": ["load", "text", "selector", "url"]}, "value": {"type": "string", "maxLength": 2000}, "timeout_ms": {"type": "integer", "minimum": 500, "maximum": 30000}})),
    risk: low,
    run: wait,
};
pub const ZOOM: Tool = Tool { name: "browser.zoom", description: "Zoom a tab of your workspace (factor 0.25–3).", input_schema: || tab_schema(json!({"factor": {"type": "number", "minimum": 0.25, "maximum": 3}})), risk: low, run: zoom };
pub const SCREENSHOT: Tool = Tool { name: "browser.screenshot", description: "Look at a tab of your workspace: an image of what it shows.", input_schema: || tab_schema(json!({})), risk: low, run: screenshot };
pub const CLICK_XY: Tool = Tool {
    name: "browser.click_xy",
    description: "Click at a point of the last browser.screenshot (x, y in its pixels). Irreversible targets need browser.click_xy_confirm.",
    input_schema: || tab_schema(json!({"x": {"type": "integer", "minimum": 0, "maximum": 20000}, "y": {"type": "integer", "minimum": 0, "maximum": 20000}})),
    risk: medium,
    run: click_xy,
};
pub const CLICK_XY_CONFIRM: Tool = Tool {
    name: "browser.click_xy_confirm",
    description: "Click an irreversible point, only after the person agreed.",
    input_schema: || tab_schema(json!({"x": {"type": "integer", "minimum": 0, "maximum": 20000}, "y": {"type": "integer", "minimum": 0, "maximum": 20000}})),
    risk: high,
    run: click_xy_confirm,
};
pub const SCROLL: Tool = Tool {
    name: "browser.scroll",
    description: "Scroll a tab of your workspace at a point (dx, dy in pixels).",
    input_schema: || tab_schema(json!({"x": {"type": "integer"}, "y": {"type": "integer"}, "dx": {"type": "integer", "minimum": -20000, "maximum": 20000}, "dy": {"type": "integer", "minimum": -20000, "maximum": 20000}})),
    risk: low,
    run: scroll,
};
pub const CAPTURE_PAGE: Tool = Tool {
    name: "capture.page",
    description: "Read the page the person has open right now (title, URL, main text, what they selected).",
    input_schema: || json!({"type": "object", "additionalProperties": false, "properties": {}}),
    risk: medium,
    run: capture_page,
};
pub const TAB_LIST: Tool = Tool {
    name: "tabs.list",
    description: "List the person's open browser tabs (titles and URLs).",
    input_schema: || json!({"type": "object", "additionalProperties": false, "properties": {}}),
    risk: medium,
    run: tab_list,
};
pub const YOUTUBE: Tool = Tool {
    name: "youtube.capture",
    description: "The transcript and details of the YouTube video the person has open.",
    input_schema: || json!({"type": "object", "additionalProperties": false, "properties": {"lang": {"type": "string", "maxLength": 16}}}),
    risk: medium,
    run: youtube,
};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_snapshot_reads_as_elements_then_text() {
        let snap = json!({"titulo": "Shop", "url": "https://s.x", "firma": "f1", "texto": "Hello", "elementos": [
            {"idx": 0, "ref": "e0", "tag": "a", "texto": "Home", "href": "/"},
            {"idx": 1, "ref": "e1", "role": "button", "texto": "Pay", "riesgoso": true},
            {"idx": 2, "tag": "input", "texto": "Name", "campo": true, "valor": ""}
        ]});
        let out = format_snapshot(&snap);
        assert!(out.starts_with("# Shop\nhttps://s.x\nsnapshot: f1"));
        assert!(out.contains("[0|e0] <a> Home → /"));
        assert!(out.contains("[1|e1] <button> Pay ⚠IRREVERSIBLE"));
        assert!(out.contains("[2|-] <input> Name [field, empty]"));
        assert!(out.ends_with("## Page text\nHello"));
        let pic = image("data:image/png;base64,QQ==", "c".into()).unwrap();
        assert_eq!(pic["content"][1], json!({"type": "image", "data": "QQ==", "mimeType": "image/png"}));
    }
}
