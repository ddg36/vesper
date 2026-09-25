// Chat commands that need more than Pi's RPC: /resume (the user's Pi
// sessions), /import (bring a .jsonl in), /share (a private gist of an HTML
// export, through `gh`) and /changelog (the installed Pi's CHANGELOG.md).
// Pi content stays in Pi's files: this only lists, copies and reads them.

use std::path::{Path, PathBuf};

use axum::extract::{Path as UrlPath, Query, State};
use axum::http::StatusCode;
use axum::Json;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::api::ApiError;
use crate::core::sessions::Caller;
use crate::core::{chats, discovery, paths, permissions, truncate_chars};
use crate::state::AppState;

const MAX_IMPORT_BYTES: u64 = 50 * 1024 * 1024;
const MAX_CHANGELOG_CHARS: usize = 60_000;

#[derive(Serialize)]
pub struct SessionFile {
    path: String,
    name: String,
    /// The folder Pi worked in (the header's `cwd`).
    cwd: String,
    modified: i64,
    bytes: u64,
}

/// A session's name: its last `session_info` name, else the start of its
/// first user message.
fn session_name(text: &str) -> String {
    let mut name = None;
    let mut first = None;
    for line in text.lines() {
        let Ok(entry) = serde_json::from_str::<Value>(line) else { continue };
        if let Some(n) = entry["name"].as_str().filter(|_| entry["type"] == "session_info") {
            name = Some(n.to_owned());
        }
        if first.is_none() && entry["message"]["role"] == "user" {
            let content = &entry["message"]["content"];
            let text = content.as_str().map(str::to_owned).or_else(|| {
                content.as_array().map(|parts| parts.iter().filter_map(|p| p["text"].as_str()).collect::<Vec<_>>().join(" "))
            });
            first = text.map(|t| truncate_chars(t.trim(), 80).to_owned());
        }
    }
    name.or(first).unwrap_or_default()
}

/// A session's name as `pi --resume` shows it (see `session_name`), read
/// from Pi's file, never stored in the DB. Remembered per file until it
/// changes (size or mtime), so a list reads each file once.
pub fn label(path: &Path) -> String {
    use std::collections::HashMap;
    use std::sync::{Mutex, OnceLock};
    // ponytail: grows with every session file seen (a few bytes each); an LRU if that ever matters.
    static CACHE: OnceLock<Mutex<HashMap<PathBuf, (u64, std::time::SystemTime, String)>>> = OnceLock::new();
    let Ok(meta) = std::fs::metadata(path) else { return String::new() };
    let key = (meta.len(), meta.modified().unwrap_or(std::time::UNIX_EPOCH));
    let cache = CACHE.get_or_init(Default::default);
    if let Some((len, mtime, name)) = cache.lock().unwrap().get(path) {
        if (*len, *mtime) == key {
            return name.clone();
        }
    }
    let name = std::fs::read_to_string(path).map(|t| session_name(&t)).unwrap_or_default();
    cache.lock().unwrap().insert(path.to_path_buf(), (key.0, key.1, name.clone()));
    name
}

/// Pi's sessions (`<pi home>/sessions/<folder>/*.jsonl`, Pi keeps one
/// folder per working directory), newest first. With `cwd`, only the ones
/// Pi ran in that folder, compared by real path: the same folder reached
/// through a symlink lands in another session folder, and both belong.
pub fn list_sessions(dir: &Path, cwd: Option<&Path>) -> Vec<SessionFile> {
    let wanted = cwd.map(|c| c.canonicalize().unwrap_or_else(|_| c.to_path_buf()));
    let folders = std::fs::read_dir(dir).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.is_dir());
    let mut out: Vec<SessionFile> = std::iter::once(dir.to_path_buf())
        .chain(folders)
        .flat_map(|folder| std::fs::read_dir(folder).into_iter().flatten().flatten())
        .filter(|e| e.path().extension().is_some_and(|x| x == "jsonl"))
        .filter_map(|e| {
            let meta = e.metadata().ok()?;
            let modified = meta.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_millis() as i64;
            let header = super::pi_sessions::header(&e.path())?;
            let session_cwd = header["cwd"].as_str().unwrap_or_default().to_owned();
            if let Some(wanted) = &wanted {
                let real = Path::new(&session_cwd).canonicalize().unwrap_or_else(|_| PathBuf::from(&session_cwd));
                if &real != wanted {
                    return None;
                }
            }
            Some(SessionFile { path: e.path().display().to_string(), name: label(&e.path()), cwd: session_cwd, modified, bytes: meta.len() })
        })
        .collect();
    out.sort_by(|a, b| b.modified.cmp(&a.modified));
    out
}

#[derive(Deserialize)]
pub struct SessionsQuery {
    workspace: Option<String>,
    chat: Option<String>,
}

/// Pi's sessions: all of them, the ones of a folder (`?workspace=`) or of
/// the folder a chat works in (`?chat=`).
pub async fn sessions(State(state): State<AppState>, caller: Caller, Query(q): Query<SessionsQuery>) -> Json<Vec<SessionFile>> {
    let dir = state.pi.agent_dir().join("sessions");
    let cwd = match q.chat {
        Some(chat) => paths::workspace(&state.db, &paths::data_dir(), caller.user_id, Some(&chat)).await.ok().flatten(),
        None => q.workspace.filter(|w| !w.is_empty()).map(PathBuf::from),
    };
    Json(tokio::task::spawn_blocking(move || list_sessions(&dir, cwd.as_deref())).await.unwrap_or_default())
}

async fn gate(state: &AppState, caller: &Caller, chat_id: &str, target: &str, resource: String, risk: &str) -> Result<(), ApiError> {
    let req = permissions::Request {
        user_id: caller.user_id,
        scope: "pi".into(),
        target: target.into(),
        resource,
        client: caller.client.clone(),
        chat_id: Some(chat_id.to_owned()),
        risk: risk.into(),
    };
    if permissions::check_and_wait(&state.db, &state.hub, &req, &caller.session_id).await? {
        Ok(())
    } else {
        Err(ApiError::new(StatusCode::FORBIDDEN, "permission.denied"))
    }
}

async fn owned_chat(state: &AppState, caller: &Caller, chat_id: &str) -> Result<(), ApiError> {
    if chats::owned(&state.db, caller.user_id, chat_id).await? { Ok(()) } else { Err(ApiError::new(StatusCode::NOT_FOUND, "chat.not_found")) }
}

#[derive(Deserialize)]
pub struct Import {
    path: String,
}

/// Copies a Pi session file from anywhere on this machine into the user's
/// sessions (reading any path = medium risk); the client then resumes it.
pub async fn import(State(state): State<AppState>, caller: Caller, UrlPath(chat_id): UrlPath<String>, Json(body): Json<Import>) -> Result<Json<Value>, ApiError> {
    owned_chat(&state, &caller, &chat_id).await?;
    let source = PathBuf::from(body.path.trim());
    let bad = |code: &str| ApiError::new(StatusCode::BAD_REQUEST, code.to_owned());
    if source.extension().is_none_or(|x| x != "jsonl") {
        return Err(bad("session.import_not_jsonl"));
    }
    gate(&state, &caller, &chat_id, "import", source.display().to_string(), "medium").await?;
    let meta = tokio::fs::metadata(&source).await.map_err(|_| bad("session.import_not_found"))?;
    if !meta.is_file() || meta.len() > MAX_IMPORT_BYTES {
        return Err(bad("session.import_not_found"));
    }
    let head = tokio::fs::read_to_string(&source).await.map_err(|_| bad("session.import_not_found"))?;
    if serde_json::from_str::<Value>(head.lines().next().unwrap_or_default()).ok().is_none_or(|v| v["type"] != "session") {
        return Err(bad("session.import_not_a_session"));
    }
    let dir = state.pi.agent_dir().join("sessions");
    tokio::fs::create_dir_all(&dir).await.map_err(|e| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, format!("session.import_failed: {e}")))?;
    let target = dir.join(format!("imported-{}.jsonl", uuid::Uuid::new_v4()));
    tokio::fs::write(&target, head).await.map_err(|e| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, format!("session.import_failed: {e}")))?;
    Ok(Json(json!({ "sessionPath": target.display().to_string() })))
}

#[derive(Deserialize)]
pub struct Share {
    path: String,
}

/// Uploads an HTML export (from Pi's `export_html`) as a private GitHub gist
/// with the person's `gh`. Sending the conversation out is high risk.
pub async fn share(State(state): State<AppState>, caller: Caller, UrlPath(chat_id): UrlPath<String>, Json(body): Json<Share>) -> Result<Json<Value>, ApiError> {
    owned_chat(&state, &caller, &chat_id).await?;
    let gh = discovery::find_binary("gh", &[]).ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "session.share_needs_gh"))?;
    let file = PathBuf::from(&body.path);
    let workspace = paths::workspace(&state.db, &paths::data_dir(), caller.user_id, Some(&chat_id)).await.ok().flatten();
    let allowed = [Some(state.pi.agent_dir()), workspace].into_iter().flatten().any(|dir| {
        matches!((dir.canonicalize(), file.canonicalize()), (Ok(dir), Ok(f)) if f.starts_with(&dir))
    });
    if !allowed || file.extension().is_none_or(|x| x != "html") {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "session.share_bad_file"));
    }
    gate(&state, &caller, &chat_id, "share", file.display().to_string(), "high").await?;
    let out = tokio::process::Command::new(gh).args(["gist", "create"]).arg(&file).output().await
        .map_err(|e| ApiError::new(StatusCode::BAD_GATEWAY, format!("session.share_failed: {e}")))?;
    if !out.status.success() {
        return Err(ApiError::new(StatusCode::BAD_GATEWAY, format!("session.share_failed: {}", String::from_utf8_lossy(&out.stderr).trim())));
    }
    Ok(Json(json!({ "url": String::from_utf8_lossy(&out.stdout).trim() })))
}

const MAX_SYSTEM_PROMPT_CHARS: usize = 100_000;

/// The chat's "system instruction" is Pi's own `~/.pi/agent/SYSTEM.md` (the
/// file Pi loads when a session starts, the same one the terminal's Pi
/// uses): one source of truth, read and written here, never copied.
pub async fn system_prompt(State(state): State<AppState>, _caller: Caller) -> Json<Value> {
    let text = tokio::fs::read_to_string(state.pi.agent_dir().join("SYSTEM.md")).await.unwrap_or_default();
    Json(json!({ "text": text }))
}

#[derive(Deserialize)]
pub struct SystemPrompt {
    text: String,
}

/// An empty text removes the file (Pi falls back to its default prompt).
/// Only the person's app: an agent never rewrites its own instructions.
pub async fn save_system_prompt(State(state): State<AppState>, caller: Caller, Json(body): Json<SystemPrompt>) -> Result<Json<Value>, ApiError> {
    if !crate::core::auth::LOGIN_CLIENTS.contains(&caller.client.as_str()) {
        return Err(crate::core::auth::AuthError::Forbidden.into());
    }
    if body.text.chars().count() > MAX_SYSTEM_PROMPT_CHARS {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "pi.system_prompt_too_long"));
    }
    let dir = state.pi.agent_dir();
    let io = |e: std::io::Error| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, format!("pi.system_prompt_failed: {e}"));
    if body.text.trim().is_empty() {
        let _ = tokio::fs::remove_file(dir.join("SYSTEM.md")).await;
    } else {
        tokio::fs::create_dir_all(&dir).await.map_err(io)?;
        tokio::fs::write(dir.join("SYSTEM.md"), &body.text).await.map_err(io)?;
    }
    // Live: every open Pi takes the new instructions now, not at its next start.
    state.pi.reload_all().await;
    Ok(Json(json!({ "text": body.text })))
}

/// Files Pi reads as instructions (Pi docs configuration.md): the only ones
/// the Instructions panel reads or writes, wherever Pi found them.
const INSTRUCTION_FILES: [&str; 7] = ["AGENTS.md", "AGENTS.MD", "AGENTS.override.md", "CLAUDE.md", "CLAUDE.MD", "SYSTEM.md", "APPEND_SYSTEM.md"];

fn instruction_path(path: &str) -> Result<PathBuf, ApiError> {
    let path = PathBuf::from(path);
    let named = path.file_name().and_then(|n| n.to_str()).is_some_and(|n| INSTRUCTION_FILES.contains(&n));
    let plain = path.is_absolute() && !path.components().any(|c| matches!(c, std::path::Component::ParentDir));
    if !named || !plain || path.parent().is_none_or(|dir| !dir.is_dir()) {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "instructions.not_allowed"));
    }
    Ok(path)
}

#[derive(Deserialize)]
pub struct InstructionQuery {
    path: String,
}

pub async fn instruction_file(caller: Caller, axum::extract::Query(q): axum::extract::Query<InstructionQuery>) -> Result<Json<Value>, ApiError> {
    if !crate::core::auth::LOGIN_CLIENTS.contains(&caller.client.as_str()) {
        return Err(crate::core::auth::AuthError::Forbidden.into());
    }
    let path = instruction_path(&q.path)?;
    let text = tokio::fs::read_to_string(&path).await.ok();
    Ok(Json(json!({ "path": path, "exists": text.is_some(), "text": text.unwrap_or_default() })))
}

#[derive(Deserialize)]
pub struct InstructionSave {
    path: String,
    text: String,
}

/// Writes one of Pi's instruction files (created when missing; empty = removed),
/// then every idle Pi of the account reloads. Only the person's app.
pub async fn save_instruction_file(State(state): State<AppState>, caller: Caller, Json(body): Json<InstructionSave>) -> Result<Json<Value>, ApiError> {
    if !crate::core::auth::LOGIN_CLIENTS.contains(&caller.client.as_str()) {
        return Err(crate::core::auth::AuthError::Forbidden.into());
    }
    if body.text.chars().count() > MAX_SYSTEM_PROMPT_CHARS {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "pi.system_prompt_too_long"));
    }
    let path = instruction_path(&body.path)?;
    let io = |e: std::io::Error| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, format!("instructions.write_failed: {e}"));
    if body.text.trim().is_empty() {
        let _ = tokio::fs::remove_file(&path).await;
    } else {
        tokio::fs::write(&path, &body.text).await.map_err(io)?;
    }
    state.pi.reload_all().await;
    Ok(Json(json!({ "path": path, "exists": !body.text.trim().is_empty(), "text": body.text })))
}

/// The installed Pi's package folder: the first ancestor of the `pi` binary
/// (symlinks resolved) that holds its CHANGELOG.md.
fn pi_package_dir() -> Option<PathBuf> {
    if let Some(dir) = std::env::var_os("VESPER_PI_PACKAGE_DIR") {
        return Some(PathBuf::from(dir));
    }
    let bin = discovery::find_pi()?.canonicalize().ok()?;
    bin.ancestors().find(|d| d.join("CHANGELOG.md").is_file() && d.join("package.json").is_file()).map(Path::to_path_buf)
}

/// A session file's entries and its leaf, read straight from Pi's `.jsonl`
/// (the header line is not an entry). The leaf is the last entry, as Pi
/// restores it when it opens the file. Unreadable lines are skipped.
pub fn read_entries(text: &str) -> (Vec<Value>, Option<String>) {
    let entries: Vec<Value> = text
        .lines()
        .filter_map(|line| serde_json::from_str::<Value>(line).ok())
        .filter(|e| e["type"] != "session" && e["id"].is_string())
        .collect();
    let leaf = entries.last().and_then(|e| e["id"].as_str()).map(str::to_owned);
    (entries, leaf)
}

/// The chat's history without waiting for its Pi to start: the view shows
/// this at once and attaches to Pi for what happens live. No session file
/// yet (nothing sent) = empty.
pub async fn entries(State(state): State<AppState>, caller: Caller, UrlPath(chat_id): UrlPath<String>) -> Result<Json<Value>, ApiError> {
    owned_chat(&state, &caller, &chat_id).await?;
    let path = chats::session_path(&state.db, caller.user_id, &chat_id, &state.pi.agent_dir()).await?;
    let text = match path {
        Some(path) => tokio::fs::read_to_string(path).await.unwrap_or_default(),
        None => String::new(),
    };
    let (entries, leaf) = read_entries(&text);
    Ok(Json(json!({ "entries": entries, "leafId": leaf })))
}

pub async fn changelog(_caller: Caller) -> Result<Json<Value>, ApiError> {
    let dir = pi_package_dir().ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "pi.changelog_not_found"))?;
    let text = tokio::fs::read_to_string(dir.join("CHANGELOG.md")).await.map_err(|_| ApiError::new(StatusCode::NOT_FOUND, "pi.changelog_not_found"))?;
    Ok(Json(json!({ "markdown": truncate_chars(&text, MAX_CHANGELOG_CHARS) })))
}

#[cfg(test)]
mod instruction_tests {
    use super::*;

    #[test]
    fn only_pi_instruction_files_by_absolute_path() {
        let dir = std::env::temp_dir();
        assert!(instruction_path(dir.join("AGENTS.md").to_str().unwrap()).is_ok());
        assert!(instruction_path(dir.join("APPEND_SYSTEM.md").to_str().unwrap()).is_ok());
        for bad in ["AGENTS.md", "/etc/passwd", "/nope-not-a-dir/AGENTS.md"] {
            assert!(instruction_path(bad).is_err(), "{bad}");
        }
        assert!(instruction_path(dir.join("x").join("..").join("AGENTS.md").to_str().unwrap()).is_err());
        assert!(instruction_path(dir.join(".bashrc").to_str().unwrap()).is_err());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn entries_come_from_the_file_with_the_last_one_as_leaf() {
        let text = concat!(
            "{\"type\":\"session\",\"version\":3,\"id\":\"s\"}\n",
            "{\"type\":\"message\",\"id\":\"a\",\"parentId\":null,\"message\":{\"role\":\"user\",\"content\":\"hi\"}}\n",
            "not json\n",
            "{\"type\":\"label\",\"id\":\"b\",\"parentId\":\"a\",\"targetId\":\"a\"}\n",
        );
        let (entries, leaf) = read_entries(text);
        assert_eq!(entries.len(), 2, "the header and a broken line are not entries");
        assert_eq!(leaf.as_deref(), Some("b"));
        assert_eq!(read_entries(""), (vec![], None));
    }

    #[test]
    fn sessions_are_named_and_newest_first() {
        let dir = std::env::temp_dir().join(format!("vesper-sessions-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let first = r#"{"type":"session","id":"a"}
{"type":"message","message":{"role":"user","content":[{"type":"text","text":"  fix the build  "}]}}"#;
        std::fs::write(dir.join("a.jsonl"), first).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(20));
        std::fs::write(dir.join("b.jsonl"), format!("{first}\n{{\"type\":\"session_info\",\"name\":\"Build fix\"}}")).unwrap();
        std::fs::write(dir.join("notes.txt"), "x").unwrap();
        let listed = list_sessions(&dir, None);
        assert_eq!(listed.iter().map(|s| s.name.as_str()).collect::<Vec<_>>(), ["Build fix", "fix the build"]);
        assert!(list_sessions(&dir.join("missing"), None).is_empty());

        // Pi's layout: one folder per working directory, the cwd in each header.
        let project = dir.join("project");
        std::fs::create_dir_all(&project).unwrap();
        let folder = dir.join("--project--");
        std::fs::create_dir_all(&folder).unwrap();
        let header = |cwd: &Path| format!("{{\"type\":\"session\",\"cwd\":{}}}", serde_json::json!(cwd.display().to_string()));
        std::fs::write(folder.join("c.jsonl"), header(&project)).unwrap();
        std::fs::write(folder.join("d.jsonl"), header(&dir.join("elsewhere"))).unwrap();
        assert_eq!(list_sessions(&dir, None).len(), 4, "every folder");
        let here = list_sessions(&dir, Some(&project));
        assert_eq!(here.iter().map(|s| s.path.ends_with("c.jsonl")).collect::<Vec<_>>(), [true], "only the sessions Pi ran in that folder");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_label_is_pis_name_else_the_first_message_and_follows_the_file() {
        let file = std::env::temp_dir().join(format!("vesper-label-{}.jsonl", uuid::Uuid::new_v4()));
        let head = "{\"type\":\"session\",\"cwd\":\"/x\"}\n{\"type\":\"message\",\"message\":{\"role\":\"user\",\"content\":\"fix the relay\"}}\n";
        std::fs::write(&file, head).unwrap();
        assert_eq!(label(&file), "fix the relay");
        std::fs::write(&file, format!("{head}{{\"type\":\"session_info\",\"name\":\"Relay work!\"}}\n")).unwrap();
        assert_eq!(label(&file), "Relay work!", "a changed file is read again");
        let _ = std::fs::remove_file(file);
    }
}
