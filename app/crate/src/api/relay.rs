// The relay's tool protocol (Aurora's `/vigilia/ejecutar`): a web AI in a
// browser tab writes a tool request as text, the extension posts it here and
// types the `feedback` back into the chat. The run itself is the same as
// `/api/tools/:name/run` (Pi's tools in the chat-less lane, vesper's tools
// through their gate, `request_id` replay); this only speaks the relay's
// words: `[tool:x OK · 1.2 s · exit 0]` + the output + one line that tells
// the model how to go on.
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use axum::extract::{DefaultBodyLimit, State};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};

use super::ApiError;
use crate::core::auth::AuthError;
use crate::core::sessions::Caller;
use crate::core::{now_ms, permissions};
use crate::state::AppState;
use crate::tools;

// The ordinary Axum JSON body cap is 2 MB. Pi's write tool has no such
// file-size cap; only the authenticated tool execution endpoint needs this.
const RELAY_TOOL_REQUEST_MAX_BYTES: usize = 32 * 1024 * 1024;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route(
            "/relay/run",
            post(run).layer(DefaultBodyLimit::max(RELAY_TOOL_REQUEST_MAX_BYTES)),
        )
        .route("/relay/mode", get(mode_get).put(mode_set))
        .route("/relay/cancel", post(cancel))
        .route("/relay/incident", post(incident))
        .route("/relay/multipart/load", post(multipart_load))
        .route("/relay/multipart/save", post(multipart_save))
        .route("/relay/multipart/clear", post(multipart_clear))
}

// ponytail: in-memory, per process (as Aurora): a restart forgets running
// runs and half-sent multipart messages; the tab re-sends what it needs.
type Key = (i64, String);
fn running() -> &'static Mutex<HashMap<Key, tokio::task::AbortHandle>> {
    static RUNNING: OnceLock<Mutex<HashMap<Key, tokio::task::AbortHandle>>> = OnceLock::new();
    RUNNING.get_or_init(Default::default)
}
fn multipart() -> &'static Mutex<HashMap<Key, (Instant, Value)>> {
    static PARTS: OnceLock<Mutex<HashMap<Key, (Instant, Value)>>> = OnceLock::new();
    PARTS.get_or_init(Default::default)
}
const MULTIPART_TTL: Duration = Duration::from_secs(10 * 60);
const MULTIPART_MAX_PARTS: usize = 64;
const MULTIPART_MAX_PART_CHARS: usize = 200_000;

#[derive(Deserialize)]
struct RunBody {
    #[serde(rename = "requestId", alias = "request_id")]
    request_id: Option<String>,
    tool: String,
    #[serde(default)]
    args: Value,
    #[serde(rename = "toolFormat", default)]
    tool_format: Option<String>,
}

const BASH_TIMEOUT_DEFAULT: f64 = 150.0;
const BASH_TIMEOUT_MIN: f64 = 30.0;
const BASH_TIMEOUT_MAX: f64 = 900.0;

/// `vesper.web.fetch`, `vesper_web_fetch` → `web.fetch`.
pub fn tool_name(asked: &str) -> String {
    let name = asked.trim();
    let name = name.strip_prefix("vesper.").unwrap_or(name);
    match name.strip_prefix("vesper_") {
        Some(rest) if rest != "help" => rest.replacen('_', ".", 1),
        _ => name.to_owned(),
    }
}

/// How the model goes on: a short beat after success, the whole rule after a failure.
pub fn continuation(ok: bool, format: &str) -> String {
    if ok {
        return "[Vesper Extension:on]".into();
    }
    let how = if format == "xml" {
        "as a complete <tool_call> XML element (a fenced ```xml block is allowed), never hidden inside thinking/reasoning and with nothing after it:\n<tool_call name=\"name\"><arguments></arguments></tool_call>\nUse <tool_call name=\"vesper_help\"><arguments></arguments></tool_call> only if you need the contract."
    } else {
        "as a fenced ```json block, never as loose/unfenced text, and never wrapped in HTML (no <pre>, <code>, <div> or any markup):\n```json\n{\"tool\":\"name\",\"args\":{}}\n```\nUse {\"tool\":\"vesper_help\",\"args\":{}} only if you need the contract."
    };
    format!("[Vesper Extension message: continue the original task. Read the tool result above. If work remains, write the next complete tool request directly in your visible reply — {how} Otherwise reply normally.]")
}

fn duration(ms: f64) -> String {
    if ms < 1000.0 {
        format!("{} ms", ms.round())
    } else {
        format!("{:.2} s", ms / 1000.0)
    }
}

/// Pi's bash ends its text with "Command exited with code N": the code goes in the header.
fn bash_exit(text: &str) -> (String, Option<i64>) {
    let trimmed = text.trim_end();
    if let Some(at) = trimmed.rfind("Command exited with code ") {
        if let Ok(code) = trimmed[at + "Command exited with code ".len()..]
            .trim()
            .parse()
        {
            return (trimmed[..at].trim_end().to_owned(), Some(code));
        }
    }
    let body = if trimmed.trim() == "(no output)" {
        ""
    } else {
        trimmed
    };
    (body.to_owned(), None)
}

pub fn feedback(
    tool: &str,
    failed: bool,
    body: &str,
    ms: f64,
    exit: Option<i64>,
    format: &str,
) -> String {
    let mut head = vec![
        if failed {
            "ERROR".to_owned()
        } else {
            "OK".to_owned()
        },
        duration(ms),
    ];
    if let Some(code) = exit {
        head.push(format!("exit {code}"));
    }
    let body = if body.trim().is_empty() {
        "(no output)"
    } else {
        body
    };
    format!(
        "[tool:{tool} {}]\n{body}\n\n{}",
        head.join(" · "),
        continuation(!failed, format)
    )
}

/// What the relay reads from a run: text, a first image (a data URL), failure.
fn read_result(data: &Value) -> (String, Option<String>, bool) {
    let Some(content) = data["content"].as_array() else {
        let text = data
            .as_str()
            .map(str::to_owned)
            .unwrap_or_else(|| serde_json::to_string_pretty(data).unwrap_or_default());
        return (text, None, false);
    };
    let text = content
        .iter()
        .filter(|c| c["type"] == "text")
        .filter_map(|c| c["text"].as_str())
        .collect::<Vec<_>>()
        .join("\n");
    let image = content.iter().find(|c| c["type"] == "image").and_then(|c| {
        Some(format!(
            "data:{};base64,{}",
            c["mimeType"].as_str().unwrap_or("image/png"),
            c["data"].as_str()?
        ))
    });
    (text, image, data["isError"] == true)
}

async fn relay_format(state: &AppState, user_id: i64) -> String {
    sqlx::query_as::<_, (Option<String>,)>("SELECT json_extract(config, '$.tool_format') FROM user_extensions WHERE user_id = ? AND extension_id = 'relay'")
        .bind(user_id)
        .fetch_optional(&state.db)
        .await
        .ok()
        .flatten()
        .and_then(|(f,)| f)
        .unwrap_or_else(|| "default".into())
}

async fn help(state: &AppState, user_id: i64) -> Result<String, ApiError> {
    let mut lines = vec!["vesper tools (write one request at a time):".to_owned()];
    lines.extend(
        ["read", "bash", "edit", "write", "grep", "find", "ls"]
            .iter()
            .map(|t| format!("- {t} (Pi's own tool)")),
    );
    let mut available = tools::catalog();
    available.extend(crate::mcp::catalog(&state.db, user_id).await?);
    for tool in available {
        lines.push(format!(
            "- {}: {}",
            tool["name"].as_str().unwrap_or_default(),
            tool["description"].as_str().unwrap_or_default()
        ));
    }
    Ok(lines.join("\n"))
}

async fn run(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<RunBody>,
) -> Result<Json<Value>, ApiError> {
    let format = relay_format(&state, caller.user_id).await;
    let asked = body.tool.trim().to_owned();
    let incoming = body.tool_format.as_deref().unwrap_or("").to_lowercase();
    if matches!(format.as_str(), "json" | "xml")
        && matches!(incoming.as_str(), "json" | "xml")
        && incoming != format
    {
        return Ok(Json(json!({
            "ok": false, "kind": "tool_format_mismatch",
            "feedback": format!("[tool:{asked} ERROR · format]\nvesper did not run it: this AI is set to {}, but it wrote {}.\n\n{}", format.to_uppercase(), incoming.to_uppercase(), continuation(false, &format)),
        })));
    }
    let name = tool_name(&asked);
    if name == "help" || asked == "vesper_help" {
        return Ok(Json(
            json!({ "ok": true, "kind": "tool_result", "feedback": feedback(&asked, false, &help(&state, caller.user_id).await?, 0.0, None, &format) }),
        ));
    }
    let mut args = if body.args.is_object() {
        body.args
    } else {
        json!({})
    };
    if name == "bash" {
        let asked_timeout = args["timeout"]
            .as_f64()
            .filter(|t| t.is_finite())
            .unwrap_or(BASH_TIMEOUT_DEFAULT);
        args["timeout"] = json!(asked_timeout
            .clamp(BASH_TIMEOUT_MIN, BASH_TIMEOUT_MAX)
            .ceil());
    }
    let started = Instant::now();
    // A task of its own, so `/relay/cancel` can stop it by its request id.
    let (task_state, task_caller, task_name, request_id) = (
        state.clone(),
        caller.clone(),
        name.clone(),
        body.request_id.clone(),
    );
    let task = tokio::spawn(async move {
        let who = tools::Caller {
            user_id: task_caller.user_id,
            session_id: &task_caller.session_id,
            client: &task_caller.client,
            chat_id: None,
        };
        if super::tools::PI_TOOLS.contains(&task_name.as_str()) {
            super::tools::run_pi_tool(&task_state, &who, &task_name, args, request_id.as_deref())
                .await
        } else if task_name.starts_with("mcp.") {
            super::tools::run_mcp_tool(&task_state, &who, &task_name, args, request_id.as_deref())
                .await
        } else if let Some((aurora_tool, aurora_args)) =
            super::tools::aurora_browser_alias(&task_name, args.clone())
        {
            super::tools::run_mcp_tool(&task_state, &who, &aurora_tool, aurora_args, request_id.as_deref())
                .await
        } else if task_name.starts_with("forge.") {
            super::tools::run_forge_tool(&task_state, &who, &task_name, args, request_id.as_deref())
                .await
        } else {
            tools::run(
                &task_state.db,
                &task_state.hub,
                &who,
                &task_name,
                args,
                request_id.as_deref(),
            )
            .await
            .map_err(ApiError::from)
        }
    });
    let key = body.request_id.clone().map(|id| (caller.user_id, id));
    if let Some(key) = &key {
        running()
            .lock()
            .unwrap()
            .insert(key.clone(), task.abort_handle());
    }
    let joined = task.await;
    if let Some(key) = &key {
        running().lock().unwrap().remove(key);
    }
    let ms = started.elapsed().as_secs_f64() * 1000.0;
    let Ok(outcome) = joined else {
        return Ok(Json(
            json!({ "ok": false, "kind": "cancelled", "feedback": feedback(&asked, true, "Cancelled by the person.", ms, None, &format) }),
        ));
    };
    let reply = match outcome {
        Ok(data) => {
            let (text, image, failed) = read_result(&data);
            let (text, exit) = if name == "bash" {
                bash_exit(&text)
            } else {
                (text, None)
            };
            let mut reply = json!({ "ok": true, "kind": if failed { "tool_error" } else { "tool_result" }, "feedback": feedback(&asked, failed, &text, ms, exit, &format) });
            if let Some(image) = image {
                reply["isImage"] = json!(true);
                reply["image"] = json!(image);
                reply["requestId"] = json!(body.request_id);
            }
            reply
        }
        Err(err) => {
            let code = err.code();
            let why = match code {
                "permission.denied" | "tool.denied" => "The person did not allow it (denied, or no answer in time). Do not retry it: explain what you wanted to do and why, and wait for them to ask.".to_owned(),
                "tool.not_found" => format!("There is no tool called {asked}. Ask for vesper_help to see them."),
                _ => err.message.clone(),
            };
            json!({ "ok": false, "kind": "tool_error", "error": code, "feedback": feedback(&asked, true, &why, ms, None, &format) })
        }
    };
    Ok(Json(reply))
}

#[derive(Deserialize)]
struct CancelBody {
    #[serde(rename = "requestIds", default)]
    request_ids: Vec<String>,
}

async fn cancel(caller: Caller, Json(body): Json<CancelBody>) -> Result<Json<Value>, ApiError> {
    let ids: Vec<String> = body
        .request_ids
        .into_iter()
        .map(|id| id.trim().to_owned())
        .filter(|id| !id.is_empty())
        .collect();
    if ids.is_empty() || ids.len() > 8 {
        return Err(ApiError::new(
            axum::http::StatusCode::BAD_REQUEST,
            "relay.invalid_request",
        ));
    }
    let mut map = running().lock().unwrap();
    let (mut cancelled, mut not_running) = (vec![], vec![]);
    for id in ids {
        match map.remove(&(caller.user_id, id.clone())) {
            Some(handle) => {
                handle.abort();
                cancelled.push(id);
            }
            None => not_running.push(id),
        }
    }
    Ok(Json(
        json!({ "ok": true, "cancelled": cancelled, "not_running": not_running }),
    ))
}

/// A tool request the extension could not read or run: one audit row, so
/// "what fails, with which provider" has an answer without anyone watching.
async fn incident(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<Value>,
) -> Result<Json<Value>, ApiError> {
    crate::core::audit::record(
        &state.db,
        caller.user_id,
        Some(&caller.session_id),
        "relay.incident",
        &caller.client,
        &body,
    )
    .await?;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
struct Channel {
    #[serde(rename = "channelId", default)]
    channel_id: String,
    #[serde(default)]
    estado: Value,
}

fn channel(caller: &Caller, body: &Channel) -> Result<Key, ApiError> {
    let id = body.channel_id.trim();
    if id.is_empty() || id.len() > 512 {
        return Err(ApiError::new(
            axum::http::StatusCode::BAD_REQUEST,
            "relay.missing_channel",
        ));
    }
    Ok((caller.user_id, id.to_owned()))
}

/// A long message sent in parts: the parts, where it is, a few counters.
fn valid_parts(state: &Value) -> bool {
    let Some(parts) = state["partes"].as_array() else {
        return false;
    };
    let index = state["indice"].as_u64().unwrap_or(u64::MAX) as usize;
    (2..=MULTIPART_MAX_PARTS).contains(&parts.len())
        && parts.iter().all(|p| {
            p.as_str()
                .is_some_and(|p| p.chars().count() <= MULTIPART_MAX_PART_CHARS)
        })
        && index < parts.len()
}

async fn multipart_load(
    caller: Caller,
    Json(body): Json<Channel>,
) -> Result<Json<Value>, ApiError> {
    let key = channel(&caller, &body)?;
    let mut map = multipart().lock().unwrap();
    map.retain(|_, (at, _)| at.elapsed() < MULTIPART_TTL);
    Ok(Json(
        json!({ "ok": true, "estado": map.get(&key).map(|(_, v)| v.clone()) }),
    ))
}

async fn multipart_save(
    caller: Caller,
    Json(body): Json<Channel>,
) -> Result<Json<Value>, ApiError> {
    let key = channel(&caller, &body)?;
    if !valid_parts(&body.estado) {
        return Err(ApiError::new(
            axum::http::StatusCode::BAD_REQUEST,
            "relay.invalid_parts",
        ));
    }
    multipart()
        .lock()
        .unwrap()
        .insert(key, (Instant::now(), body.estado));
    Ok(Json(json!({ "ok": true })))
}

async fn multipart_clear(
    caller: Caller,
    Json(body): Json<Channel>,
) -> Result<Json<Value>, ApiError> {
    let key = channel(&caller, &body)?;
    multipart().lock().unwrap().remove(&key);
    Ok(Json(json!({ "ok": true })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn relay_words() {
        assert_eq!(tool_name("vesper.web.fetch"), "web.fetch");
        assert_eq!(
            tool_name("aurora.web.fetch"),
            "aurora.web.fetch",
            "Aurora's names are not aliases: vesper has its own"
        );
        assert_eq!(tool_name("vesper_notes_append"), "notes.append");
        assert_eq!(tool_name("bash"), "bash");
        assert_eq!(tool_name("vesper_help"), "vesper_help");
        assert_eq!(
            bash_exit("hi\n\nCommand exited with code 2\n"),
            ("hi".into(), Some(2))
        );
        assert_eq!(bash_exit("(no output)"), (String::new(), None));
        let ok = feedback("bash", false, "", 1500.0, Some(0), "default");
        assert!(
            ok.starts_with(
                "[tool:bash OK · 1.50 s · exit 0]\n(no output)\n\n[Vesper Extension:on]"
            ),
            "{ok}"
        );
        assert!(feedback("x", true, "boom", 3.0, None, "xml").contains("<tool_call name=\"name\">"));
        let (text, image, failed) = read_result(
            &json!({"content": [{"type": "text", "text": "a"}, {"type": "image", "data": "QQ==", "mimeType": "image/png"}], "isError": true}),
        );
        assert_eq!(
            (text.as_str(), image.as_deref(), failed),
            ("a", Some("data:image/png;base64,QQ=="), true)
        );
        assert_eq!(read_result(&json!({"x": 1})).0, "{\n  \"x\": 1\n}");
        assert!(valid_parts(&json!({"partes": ["a", "b"], "indice": 1})));
        assert!(!valid_parts(&json!({"partes": ["a"], "indice": 0})));
        assert!(!valid_parts(&json!({"partes": ["a", "b"], "indice": 2})));
        assert!(!valid_parts(&json!({"partes": ["a", 3], "indice": 0})));
    }
}

const MODE_DEFAULT_MINUTES: i64 = 30;
const MODE_MAX_MINUTES: i64 = 240;

async fn mode_get(State(state): State<AppState>, caller: Caller) -> Result<Json<Value>, ApiError> {
    let row: Option<(Option<String>, Option<i64>)> = sqlx::query_as(
        "SELECT json_extract(config, '$.permission_mode'), json_extract(config, '$.permission_until') FROM user_extensions WHERE user_id = ? AND extension_id = 'relay'",
    )
    .bind(caller.user_id)
    .fetch_optional(&state.db)
    .await?;
    let (mode, until) = row.unwrap_or_default();
    let live = until
        .filter(|u| *u > now_ms())
        .zip(mode.filter(|m| permissions::RELAY_MODES.contains(&m.as_str())));
    Ok(Json(match live {
        Some((until, mode)) => json!({ "mode": mode, "until": until }),
        None => json!({ "mode": "ask", "until": null }),
    }))
}

#[derive(Deserialize)]
struct ModeBody {
    mode: String,
    minutes: Option<i64>,
}

/// `ask` (the default) or a timed `auto` / `block` for what the extension relays.
async fn mode_set(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<ModeBody>,
) -> Result<Json<Value>, ApiError> {
    if !["app", "sidebar", "extension"].contains(&caller.client.as_str()) {
        return Err(AuthError::Forbidden.into());
    }
    let patch = match body.mode.as_str() {
        "ask" => json!({ "permission_mode": null, "permission_until": null }),
        m if permissions::RELAY_MODES.contains(&m) => {
            let minutes = body
                .minutes
                .unwrap_or(MODE_DEFAULT_MINUTES)
                .clamp(1, MODE_MAX_MINUTES);
            json!({ "permission_mode": m, "permission_until": now_ms() + minutes * 60_000 })
        }
        _ => {
            return Err(ApiError::new(
                axum::http::StatusCode::BAD_REQUEST,
                "relay.bad_mode",
            ))
        }
    };
    sqlx::query("UPDATE user_extensions SET config = json_patch(config, ?), updated_at = ? WHERE user_id = ? AND extension_id = 'relay'")
        .bind(patch.to_string())
        .bind(now_ms())
        .bind(caller.user_id)
        .execute(&state.db)
        .await?;
    state.hub.publish(
        caller.user_id,
        json!({ "type": "extensions_changed", "id": "relay" }),
    );
    mode_get(State(state), caller).await
}
