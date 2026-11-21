// Built-in prompts preserved from Aurora's MCP protocol.
use serde_json::{json, Value};

struct Prompt {
    name: &'static str,
    description: &'static str,
    argument: &'static str,
    instruction: &'static str,
}

const PROMPTS: &[Prompt] = &[
    Prompt { name: "aurora-agent-plan", description: "Plan a task using Aurora tools.", argument: "goal",
        instruction: "Write a brief plan to reach this goal with Aurora:" },
    Prompt { name: "aurora-code-review", description: "Review code for bugs and regressions.", argument: "scope",
        instruction: "Review this scope, prioritizing bugs, risks, and missing tests:" },
    Prompt { name: "aurora-md-summary", description: "Summarize a Markdown document.", argument: "path",
        instruction: "Summarize this Markdown while preserving decisions and tasks:" },
    Prompt { name: "aurora-web-research", description: "Analyze a web capture.", argument: "capture",
        instruction: "Summarize this capture, listing entities, claims, decisions, sources, and questions:" },
    Prompt { name: "aurora-task-from-web", description: "Derive actionable tasks from web context.", argument: "context",
        instruction: "Turn this web context into actionable tasks with priorities and next steps:" },
    Prompt { name: "aurora-meeting-summary", description: "Summarize a meeting transcript.", argument: "transcript",
        instruction: "Summarize this meeting with decisions, open tasks, and a timeline:" },
    Prompt { name: "aurora-price-watch", description: "Extract price-watch information.", argument: "product",
        instruction: "Extract the product name, store, price, currency, availability, and selectors:" },
    Prompt { name: "aurora-tab-session-summary", description: "Summarize a browser tab session.", argument: "tabs",
        instruction: "Group and summarize these tabs by project, priority, and next action:" },
];

pub fn list() -> Value {
    let prompts: Vec<_> = PROMPTS.iter().map(|prompt| json!({
        "name":prompt.name,"description":prompt.description,
        "arguments":[{"name":prompt.argument,"required":true}],
    })).collect();
    json!({"prompts":prompts})
}

pub fn get(params: &Value) -> Result<Value, (i32, String)> {
    let prompt = PROMPTS.iter().find(|prompt| params["name"] == prompt.name)
        .ok_or((-32602, "Unknown prompt".into()))?;
    let value = params["arguments"][prompt.argument].as_str()
        .filter(|value| !value.is_empty() && value.len() <= 100_000)
        .ok_or((-32602, format!("Missing or oversized argument {}", prompt.argument)))?;
    Ok(json!({"description":prompt.description,"messages":[{
        "role":"user","content":{"type":"text","text":format!("{}\n\n{value}",prompt.instruction)},
    }]}))
}
