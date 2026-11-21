// The Tool Forge for agents: see the person's forge tools, and write a new
// one as a draft. A draft never runs until the person tests and approves it
// in the Toolkit tab (typing its name@version).

use serde_json::{json, Value};

use super::{BoxRun, Tool, ToolCtx};
use crate::features::toolkit::forge;

fn list(ctx: ToolCtx, _: Value) -> BoxRun {
    Box::pin(async move {
        Ok(
            json!({ "versions": forge::list(&ctx.db, ctx.user_id).await.map_err(|e| e.to_string())?, "sandbox": forge::sandbox_available() }),
        )
    })
}

fn draft(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let id = forge::create(
            &ctx.db,
            ctx.user_id,
            &ctx.session_id,
            &args["manifest"],
            args["code"].as_str().unwrap_or_default(),
        )
        .await
        .map_err(|e| e.to_string())?;
        ctx.hub
            .publish(ctx.user_id, json!({ "type": "forge_changed" }));
        Ok(
            json!({ "id": id, "next": "The person tests and approves it in the Toolkit tab; until then it does not run." }),
        )
    })
}

pub const FORGE_LIST: Tool = Tool {
    name: "toolkit.forge_list",
    description: "The person's Tool Forge: every version of every forged tool, its status (draft, tested, failed, approved, retired) and test report.",
    input_schema: || json!({"type": "object", "additionalProperties": false, "properties": {}}),
    risk: |_| ("low", String::new()),
    run: list,
};
pub const FORGE_DRAFT: Tool = Tool {
    name: "toolkit.forge_draft",
    description: "Write a new tool as a draft. manifest: {name: 'forge.<a-z0-9_>', version: '1.0.0', description, language: python|js|sh, input_schema (object), tests: [{input, expect}], permissions: [workspace:read|workspace:write|network], risk, timeout}. code: the handler, which reads its arguments as JSON on stdin and prints one JSON object. It runs only after the person tests and approves it.",
    input_schema: || json!({"type": "object", "additionalProperties": false, "required": ["manifest", "code"], "properties": {
        "manifest": {"type": "object"}, "code": {"type": "string", "minLength": 1, "maxLength": 120000}
    }}),
    risk: |args| ("medium", args["manifest"]["name"].as_str().unwrap_or_default().to_owned()),
    run: draft,
};
