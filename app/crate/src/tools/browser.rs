// Aurora Hub commands use the paired user's extension and a workspace per client
// session. Every operation first passes Vesper's normal tool permissions.
use std::time::Duration;

use serde_json::{json, Value};

use super::{BoxRun, Tool, ToolCtx};

macro_rules! browser_tool {
    ($id:ident, $name:literal, $description:literal, $command:literal, $risk:literal,
        $required:tt, $properties:tt) => {
        pub const $id: Tool = Tool {
            name: concat!("aurora.browser.", $name),
            description: $description,
            input_schema: || json!({
                "type": "object",
                "additionalProperties": false,
                "required": $required,
                "properties": $properties,
            }),
            risk: |args| ($risk, resource(args)),
            run: |ctx, args| dispatch(ctx, $command, $name, args),
        };
    };
}

browser_tool!(
    OPEN, "open", "Open an HTTP(S) page in the calling client's browser workspace.",
    "workspace_open", "medium", ["url"], {
        "url": {"type":"string","minLength":1,"maxLength":2048},
        "activate": {"type":"boolean"},
        "timeout_ms": {"type":"integer","minimum":2000,"maximum":30000},
    }
);
browser_tool!(
    TABS, "tabs", "List browser tabs belonging to this MCP client's workspace.",
    "workspace_tabs", "low", [], {

    }
);
browser_tool!(
    CLOSE, "close", "Close one tab or all tabs in this MCP client's workspace.",
    "workspace_close", "medium", [], {
        "tab_id": {"type":"integer","minimum":1,"maximum":2147483647},
    }
);
browser_tool!(
    READ, "read", "Read text and numbered controls from a workspace tab. Use its snapshot signature before taking an action.",
    "page_snapshot", "low", ["tab_id"], {
        "tab_id": {"type":"integer","minimum":1,"maximum":2147483647},
        "mode": {"type":"string","enum":["compact","content","full"]},
        "offset": {"type":"integer","minimum":0,"maximum":250000},
        "limit": {"type":"integer","minimum":200,"maximum":12000},
        "controls_offset": {"type":"integer","minimum":0,"maximum":1500},
        "controls_limit": {"type":"integer","minimum":1,"maximum":60},
    }
);
browser_tool!(
    NAVIGATE, "navigate", "Navigate a workspace tab to an HTTP(S) URL.",
    "page_navigate", "medium", ["tab_id","url"], {
        "tab_id": {"type":"integer","minimum":1,"maximum":2147483647},
        "url": {"type":"string","minLength":1,"maxLength":2048},
    }
);
browser_tool!(
    BACK, "back", "Back in the workspace tab's history.",
    "page_history", "medium", ["tab_id"], {
        "tab_id": {"type":"integer","minimum":1,"maximum":2147483647},
    }
);
browser_tool!(
    FORWARD, "forward", "Forward in the workspace tab's history.",
    "page_history", "medium", ["tab_id"], {
        "tab_id": {"type":"integer","minimum":1,"maximum":2147483647},
    }
);
browser_tool!(
    RELOAD, "reload", "Reload in the workspace tab's history.",
    "page_history", "medium", ["tab_id"], {
        "tab_id": {"type":"integer","minimum":1,"maximum":2147483647},
    }
);
browser_tool!(
    WAKE, "wait", "Wait for a load, text, selector, or URL fragment in a workspace tab.",
    "page_wait", "low", ["tab_id"], {
        "tab_id": {"type":"integer","minimum":1,"maximum":2147483647},
        "kind": {"type":"string","enum":["load","text","selector","url"]},
        "value": {"type":"string","minLength":1,"maxLength":2000},
        "text": {"type":"string","minLength":1,"maxLength":2000},
        "selector": {"type":"string","minLength":1,"maxLength":2000},
        "url": {"type":"string","minLength":1,"maxLength":2048},
        "timeout_ms": {"type":"integer","minimum":250,"maximum":30000},
    }
);
browser_tool!(
    SCREENSHOT, "screenshot", "Capture a screenshot of a workspace tab.",
    "page_screenshot", "low", ["tab_id"], {
        "tab_id": {"type":"integer","minimum":1,"maximum":2147483647},
    }
);
browser_tool!(
    CLICK, "click", "Click a control from the current snapshot. The browser refuses irreversible actions.",
    "page_act", "medium", ["tab_id","snapshot"], {
        "tab_id": {"type":"integer","minimum":1,"maximum":2147483647},
        "idx": {"type":"integer","minimum":0,"maximum":1500},
        "ref": {"type":"string","minLength":1,"maxLength":120},
        "snapshot": {"type":"string","minLength":1,"maxLength":160},
    }
);
browser_tool!(
    CLICK_CONFIRM, "click_confirm", "Click a snapshot control. Requires human approval for protected clicks; approved clients can click routine controls directly.",
    "page_act", "high", ["tab_id", "snapshot"], {
        "tab_id": {"type":"integer","minimum":1,"maximum":2147483647},
        "idx": {"type":"integer","minimum":0,"maximum":1500},
        "ref": {"type":"string","minLength":1,"maxLength":120},
        "snapshot": {"type":"string","minLength":1,"maxLength":160},
    }
);
browser_tool!(
    TYPE, "type", "Enter text into a workspace control from the current snapshot. Do not use for credentials.",
    "page_act", "medium", ["tab_id","snapshot","texto"], {
        "tab_id": {"type":"integer","minimum":1,"maximum":2147483647},
        "idx": {"type":"integer","minimum":0,"maximum":1500},
        "ref": {"type":"string","minLength":1,"maxLength":120},
        "snapshot": {"type":"string","minLength":1,"maxLength":160},
        "texto": {"type":"string","minLength":1,"maxLength":16000},
    }
);
browser_tool!(
    HOVER, "hover", "Hover over a control from the workspace tab's current snapshot.",
    "page_hover", "medium", ["tab_id","snapshot"], {
        "tab_id": {"type":"integer","minimum":1,"maximum":2147483647},
        "idx": {"type":"integer","minimum":0,"maximum":1500},
        "ref": {"type":"string","minLength":1,"maxLength":120},
        "snapshot": {"type":"string","minLength":1,"maxLength":160},
    }
);
browser_tool!(
    KEY, "key", "Send a navigation key to a workspace tab. The browser blocks restricted keys.",
    "page_key", "medium", ["tab_id","key"], {
        "tab_id": {"type":"integer","minimum":1,"maximum":2147483647},
        "key": {"type":"string","minLength":1,"maxLength":32},
        "modifiers": {"type":"array","items":{"type":"string","enum":["Alt","Control","Meta","Shift"]}},
    }
);
browser_tool!(
    KEY_CONFIRM, "key_confirm", "Request human approval before sending a key that may submit a form.",
    "page_key", "high", ["tab_id", "key"], {
        "tab_id": {"type":"integer","minimum":1,"maximum":2147483647},
        "key": {"type":"string","minLength":1,"maxLength":32},
        "modifiers": {"type":"array","items":{"type":"string","enum":["Alt","Control","Meta","Shift"]}},
    }
);
browser_tool!(
    CLICK_COORDINATE, "click_xy", "Click a screenshot coordinate in a workspace tab. The browser refuses irreversible actions.",
    "page_click_xy", "medium", ["tab_id","x","y"], {
        "tab_id": {"type":"integer","minimum":1,"maximum":2147483647},
        "x": {"type":"integer","minimum":0,"maximum":32768},
        "y": {"type":"integer","minimum":0,"maximum":32768},
    }
);
browser_tool!(
    CLICK_COORDINATE_CONFIRM, "click_xy_confirm", "Click a screenshot coordinate. Requires human approval for protected clicks.",
    "page_click_xy", "high", ["tab_id", "x", "y"], {
        "tab_id": {"type":"integer","minimum":1,"maximum":2147483647},
        "x": {"type":"integer","minimum":0,"maximum":32768},
        "y": {"type":"integer","minimum":0,"maximum":32768},
    }
);
browser_tool!(
    SCROLL, "scroll", "Scroll a workspace tab at a viewport coordinate.",
    "page_scroll", "low", ["tab_id"], {
        "tab_id": {"type":"integer","minimum":1,"maximum":2147483647},
        "x": {"type":"integer","minimum":0,"maximum":32768},
        "y": {"type":"integer","minimum":0,"maximum":32768},
        "dx": {"type":"integer","minimum":-10000,"maximum":10000},
        "dy": {"type":"integer","minimum":-10000,"maximum":10000},
    }
);
browser_tool!(
    MOVE, "move", "Move the pointer in a workspace tab without clicking.",
    "page_move", "medium", ["tab_id","x","y"], {
        "tab_id": {"type":"integer","minimum":1,"maximum":2147483647},
        "x": {"type":"integer","minimum":0,"maximum":32768},
        "y": {"type":"integer","minimum":0,"maximum":32768},
    }
);
browser_tool!(
    ZOOM, "zoom", "Set the zoom of a workspace tab. A factor of 1 is 100%.",
    "page_zoom", "low", ["tab_id","factor"], {
        "tab_id": {"type":"integer","minimum":1,"maximum":2147483647},
        "factor": {"type":"number","minimum":0.25,"maximum":5},
    }
);

fn resource(args: &Value) -> String {
    if let Some(url) = args["url"].as_str() {
        url.to_owned()
    } else {
        args["tab_id"].as_i64().map(|id| format!("tab:{id}")).unwrap_or_default()
    }
}

fn prepare_control(args: &mut Value, action: &str) -> Result<(), String> {
    if args["idx"].is_null() && args["ref"].is_null() {
        return Err("browser.control_required".into());
    }
    args["firma"] = args["snapshot"].take();
    args["accion"] = json!(if action == "type" { "escribir" } else { "clic" });
    Ok(())
}

/// The regular click path enforces the extension's target validation and
/// irreversible-action guard. A refusal is distinct from an uncertain outcome.
pub(super) async fn try_routine_click(
    user_id: i64, session: &str, tool: &str, mut args: Value,
) -> Result<Option<Value>, String> {
    let command = if tool == CLICK_CONFIRM.name {
        prepare_control(&mut args, "click")?;
        "page_act"
    } else {
        "page_click_xy"
    };
    args["owner"] = json!(format!("vesper-{session}"));
    args["aprobado"] = json!(false);
    match crate::extension::command_detailed(user_id, command, args, Duration::from_secs(35)).await {
        Ok(result) => Ok(Some(result)),
        Err(failure) if failure.data["riesgoso"] == true
            || (tool == CLICK_COORDINATE_CONFIRM.name && failure.data["bajo"]["riesgoso"] == true) => Ok(None),
        Err(failure) => Err(failure.message),
    }
}

fn dispatch(ctx: ToolCtx, command: &'static str, action: &'static str, mut args: Value) -> BoxRun {
    Box::pin(async move {
        if matches!(action, "open" | "navigate") {
            let url = reqwest::Url::parse(args["url"].as_str().unwrap_or_default())
                .map_err(|_| "web.invalid_url")?;
            if !matches!(url.scheme(), "http" | "https") || !url.username().is_empty()
                || url.password().is_some()
            {
                return Err("web.invalid_url".into());
            }
        }
        args["owner"] = json!(format!("vesper-{}", ctx.session_id));
        if action.ends_with("_confirm") {
            args["aprobado"] = json!(true);
        }
        match action {
            "click" | "click_confirm" | "type" | "hover" => {
                prepare_control(&mut args, action)?;
            }
            "back" | "forward" | "reload" => args["action"] = json!(action),
            "wait" => {
                for shortcut in ["text", "selector", "url"] {
                    if let Some(value) = args[shortcut].as_str() {
                        let value = value.to_owned();
                        args["kind"] = json!(shortcut);
                        args["value"] = json!(value);
                        break;
                    }
                }
            }
            _ => {}
        }
        let answer = crate::extension::command(ctx.user_id, command, args.clone(), Duration::from_secs(35)).await?;
        match action {
            "read" => browser_read(answer, &args),
            "screenshot" => screenshot(answer),
            _ => Ok(answer),
        }
    })
}

fn browser_read(snapshot: Value, args: &Value) -> Result<Value, String> {
    let signature = snapshot["firma"].as_str().ok_or("browser.snapshot_unavailable")?;
    let text = snapshot["texto"].as_str().unwrap_or_default();
    let start = args["offset"].as_u64().unwrap_or(0) as usize;
    let limit = args["limit"].as_u64().unwrap_or(3500) as usize;
    let content: String = text.chars().skip(start).take(limit).collect();
    let offset = args["controls_offset"].as_u64().unwrap_or(0) as usize;
    let controls_limit = args["controls_limit"].as_u64().unwrap_or(20) as usize;
    let controls: Vec<_> = snapshot["elementos"].as_array().into_iter().flatten()
        .skip(offset).take(controls_limit).map(|item| json!({
            "idx": item["idx"], "ref": item["ref"], "tag": item["tag"],
            "text": item["texto"], "href": item["href"], "risky": item["riesgoso"],
        })).collect();
    Ok(json!({
        "title": snapshot["titulo"], "url": snapshot["url"], "snapshot": signature,
        "text": content, "controls": controls, "next_text_offset":
            (start + limit < text.chars().count()).then_some(start + limit),
        "next_controls_offset": snapshot["elementos"].as_array()
            .filter(|items| offset + controls_limit < items.len()).map(|_| offset + controls_limit),
    }))
}

fn screenshot(result: Value) -> Result<Value, String> {
    let png = result["dataUrl"].as_str().and_then(|url| url.strip_prefix("data:image/png;base64,"))
        .ok_or("browser.screenshot_unavailable")?;
    Ok(json!({"content": [
        {"type":"text","text":format!("Workspace screenshot: {}", result["imagen"])},
        {"type":"image","mimeType":"image/png","data":png},
    ]}))
}
