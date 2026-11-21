// Pi Sessions, inside the chat: where every Pi session of this OS account
// points (the folder it ran in), grouped by folder — what `pi --resume`
// cannot show, since it only lists the current folder's. Reads only each
// file's header line; a session's conversation is read only when the person
// opens it (entries), and it becomes a chat only when they continue it (open).
// Routes: /api/ai-chat/pi-sessions (list, delete), /pi-sessions/entries, /pi-sessions/open.

use std::collections::HashMap;
use std::io::BufRead;
use std::path::{Path, PathBuf};

use axum::extract::State;
use axum::http::StatusCode;
use axum::Json;
use serde::{Deserialize, Serialize};

use crate::api::ApiError;
use crate::core::auth::{AuthError, LOGIN_CLIENTS};
use crate::core::chats;
use crate::core::sessions::Caller;
use crate::state::AppState;

#[derive(Serialize, Debug, PartialEq)]
pub struct Session {
    /// Relative to Pi's home, as `pi_resources` keeps it.
    file: String,
    started_at: String,
    modified: i64,
    bytes: u64,
    /// The vesper chat bound to it, if any.
    chat: Option<ChatRef>,
}

#[derive(Serialize, Debug, PartialEq, Clone, sqlx::FromRow)]
pub struct ChatRef {
    id: String,
    title: String,
    archived: bool,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Folder {
    cwd: String,
    exists: bool,
    sessions: Vec<Session>,
}

/// The header line of a session file: `{"type":"session", "cwd", "timestamp"...}`.
pub fn header(path: &Path) -> Option<serde_json::Value> {
    let mut line = String::new();
    std::io::BufReader::new(std::fs::File::open(path).ok()?)
        .read_line(&mut line)
        .ok()?;
    serde_json::from_str::<serde_json::Value>(&line)
        .ok()
        .filter(|h| h["type"] == "session")
}

/// Every session under `<pi home>/sessions`, grouped by the folder it ran in
/// (the header's `cwd`: Pi's folder names lose `-` vs `/`), newest folder first.
fn scan(agent_dir: &Path, chats: &HashMap<String, ChatRef>) -> Vec<Folder> {
    let root = agent_dir.join("sessions");
    let dirs = std::fs::read_dir(&root)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_dir());
    let mut by_cwd: HashMap<String, Vec<Session>> = HashMap::new();
    for entry in std::iter::once(root.clone())
        .chain(dirs)
        .flat_map(|d| std::fs::read_dir(d).into_iter().flatten().flatten())
    {
        let path = entry.path();
        if path.extension().is_none_or(|x| x != "jsonl") {
            continue;
        }
        let (Some(head), Ok(meta)) = (header(&path), entry.metadata()) else {
            continue;
        };
        let modified = meta
            .modified()
            .ok()
            .and_then(|m| m.duration_since(std::time::UNIX_EPOCH).ok())
            .map_or(0, |d| d.as_millis() as i64);
        let file = path
            .strip_prefix(agent_dir)
            .unwrap_or(&path)
            .display()
            .to_string();
        by_cwd
            .entry(head["cwd"].as_str().unwrap_or_default().to_owned())
            .or_default()
            .push(Session {
                // Its name is Pi's (read only for sessions that are chats: a few files).
                chat: chats.get(&file).cloned().map(|c| ChatRef {
                    title: super::sessions::label(&path),
                    ..c
                }),
                file,
                started_at: head["timestamp"].as_str().unwrap_or_default().to_owned(),
                modified,
                bytes: meta.len(),
            });
    }
    let mut folders: Vec<Folder> = by_cwd
        .into_iter()
        .map(|(cwd, mut sessions)| {
            sessions.sort_by(|a, b| b.modified.cmp(&a.modified));
            Folder {
                exists: Path::new(&cwd).is_dir(),
                cwd,
                sessions,
            }
        })
        .collect();
    folders.sort_by(|a, b| b.sessions[0].modified.cmp(&a.sessions[0].modified));
    folders
}

pub async fn list(
    State(state): State<AppState>,
    caller: Caller,
) -> Result<Json<Vec<Folder>>, ApiError> {
    let rows: Vec<(String, String, String, bool)> = sqlx::query_as(
        "SELECT r.path, c.id, '', c.archived_at IS NOT NULL FROM chats c JOIN pi_resources r ON r.id = c.pi_session_id WHERE c.user_id = ?",
    )
    .bind(caller.user_id)
    .fetch_all(&state.db)
    .await?;
    let chats = rows
        .into_iter()
        .map(|(path, id, title, archived)| {
            (
                path,
                ChatRef {
                    id,
                    title,
                    archived,
                },
            )
        })
        .collect();
    let agent_dir = state.pi.agent_dir();
    Ok(Json(
        tokio::task::spawn_blocking(move || scan(&agent_dir, &chats))
            .await
            .map_err(ApiError::internal)?,
    ))
}

#[derive(Deserialize)]
pub struct SessionRef {
    file: String,
}

/// A session file named by the client: only one inside Pi's `sessions/`
/// with a session header. Returns its path and header.
fn session_file(agent_dir: &Path, file: &str) -> Result<(PathBuf, serde_json::Value), ApiError> {
    let not_found = || ApiError::new(StatusCode::NOT_FOUND, "pi_sessions.not_found");
    let sessions = agent_dir
        .join("sessions")
        .canonicalize()
        .map_err(|_| not_found())?;
    let path = agent_dir
        .join(file)
        .canonicalize()
        .ok()
        .filter(|f| f.starts_with(&sessions) && f.extension().is_some_and(|x| x == "jsonl"))
        .ok_or_else(not_found)?;
    let head = header(&path).ok_or_else(not_found)?;
    Ok((path, head))
}

/// The person's chat bound to a session file (relative to Pi's home).
async fn bound_chat(
    state: &AppState,
    user_id: i64,
    file: &str,
) -> Result<Option<String>, sqlx::Error> {
    let row: Option<(String,)> = sqlx::query_as("SELECT c.id FROM chats c JOIN pi_resources r ON r.id = c.pi_session_id WHERE c.user_id = ? AND r.path = ?")
        .bind(user_id)
        .bind(file)
        .fetch_optional(&state.db)
        .await?;
    Ok(row.map(|(id,)| id))
}

/// Moves a session file to the trash (gone from `pi --resume` too) and
/// deletes the person's chat bound to it, open or archived. The UI does not ask: the
/// person asked for a one-click delete here. Only the person's app.
pub async fn remove(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<SessionRef>,
) -> Result<StatusCode, ApiError> {
    if !LOGIN_CLIENTS.contains(&caller.client.as_str()) {
        return Err(AuthError::Forbidden.into());
    }
    let agent_dir = state.pi.agent_dir();
    let (path, _) = session_file(&agent_dir, &body.file)?;
    if let Some(chat) = bound_chat(&state, caller.user_id, &body.file).await? {
        state.pi.stop(caller.user_id, Some(&chat)).await?;
        chats::delete(&state.db, caller.user_id, &chat, &agent_dir, false).await?;
    }
    // ponytail: other profiles' chats on this file keep a pointer to nothing and open empty.
    super::trash::put(&super::trash::user_dir(caller.user_id), &agent_dir, &path)
        .map_err(ApiError::internal)?;
    state.hub.publish(
        caller.user_id,
        serde_json::json!({ "type": "chats_changed", "draft_only": false }),
    );
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
pub struct EntriesQuery {
    file: String,
}

/// A session's history straight from Pi's file, to read it without making
/// it a chat (no row until the person continues it). Only the person's app.
pub async fn entries(
    caller: Caller,
    State(state): State<AppState>,
    axum::extract::Query(q): axum::extract::Query<EntriesQuery>,
) -> Result<Json<serde_json::Value>, ApiError> {
    if !LOGIN_CLIENTS.contains(&caller.client.as_str()) {
        return Err(AuthError::Forbidden.into());
    }
    let (path, _) = session_file(&state.pi.agent_dir(), &q.file)?;
    let text = tokio::fs::read_to_string(path)
        .await
        .map_err(ApiError::internal)?;
    let (entries, leaf) = super::sessions::read_entries(&text);
    Ok(Json(
        serde_json::json!({ "entries": entries, "leafId": leaf }),
    ))
}

/// The chat for a session: the one bound to it, else a new chat in the
/// session's folder bound to it (restored if archived). Only the person's app.
pub async fn open(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<SessionRef>,
) -> Result<Json<chats::Chat>, ApiError> {
    if !LOGIN_CLIENTS.contains(&caller.client.as_str()) {
        return Err(AuthError::Forbidden.into());
    }
    let agent_dir = state.pi.agent_dir();
    let (_, head) = session_file(&agent_dir, &body.file)?;
    let file = agent_dir.join(&body.file);
    let bound = bound_chat(&state, caller.user_id, &body.file)
        .await?
        .map(|id| (id,));
    // A new chat works where the session ran (the default folder if that one is gone).
    let (id, workspace) = match bound {
        Some((id,)) => (id, None),
        None => {
            let chat = chats::create(&state.db, caller.user_id, "").await?;
            chats::bind_session(&state.db, caller.user_id, &chat.id, &agent_dir, &file).await?;
            (
                chat.id,
                Some(
                    head["cwd"]
                        .as_str()
                        .filter(|c| Path::new(c).is_dir())
                        .unwrap_or_default()
                        .to_owned(),
                ),
            )
        }
    };
    let patch = chats::ChatPatch {
        archived: Some(false),
        workspace,
        ..Default::default()
    };
    let chat = chats::update(&state.db, caller.user_id, &id, &patch)
        .await?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "chat.not_found"))?;
    state.hub.publish(
        caller.user_id,
        serde_json::json!({ "type": "chats_changed", "chat_id": chat.id, "draft_only": false }),
    );
    Ok(Json(chat))
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Hit {
    file: String,
    cwd: String,
    entry_id: String,
    role: String,
    snippet: String,
    timestamp: i64,
}

const HITS_MAX: usize = 100;
const HITS_PER_FILE: usize = 5;

/// A message's words: text blocks of the person's and the model's messages.
fn message_text(message: &serde_json::Value) -> String {
    match &message["content"] {
        serde_json::Value::String(text) => text.clone(),
        serde_json::Value::Array(blocks) => blocks
            .iter()
            .filter_map(|b| (b["type"] == "text").then(|| b["text"].as_str()).flatten())
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    }
}

/// Around the first match, on char boundaries.
fn snippet(text: &str, at: usize, len: usize) -> String {
    let chars: Vec<(usize, char)> = text.char_indices().collect();
    let first = chars.iter().position(|(i, _)| *i >= at).unwrap_or(0);
    let start = first.saturating_sub(60);
    let end = (first + len + 100).min(chars.len());
    let body: String = chars[start..end].iter().map(|(_, c)| *c).collect();
    format!(
        "{}{}{}",
        if start > 0 { "…" } else { "" },
        body.split_whitespace().collect::<Vec<_>>().join(" "),
        if end < chars.len() { "…" } else { "" }
    )
}

/// Every message of every Pi session whose text holds each word of `query`, in any
/// order (case-insensitive), newest session first. A line is parsed only when its raw
/// text already matches.
pub fn search_files(agent_dir: &Path, query: &str) -> Vec<Hit> {
    let words: Vec<String> = query
        .to_lowercase()
        .split_whitespace()
        .map(str::to_owned)
        .collect();
    let Some(needle) = words.first() else {
        return Vec::new();
    };
    let holds = |text: &str| words.iter().all(|w| text.contains(w.as_str()));
    let root = agent_dir.join("sessions");
    let dirs = std::fs::read_dir(&root)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_dir());
    let mut files: Vec<(i64, PathBuf)> = std::iter::once(root.clone())
        .chain(dirs)
        .flat_map(|d| std::fs::read_dir(d).into_iter().flatten().flatten())
        .filter(|e| e.path().extension().is_some_and(|x| x == "jsonl"))
        .map(|e| {
            (
                e.metadata()
                    .ok()
                    .and_then(|m| m.modified().ok())
                    .and_then(|m| m.duration_since(std::time::UNIX_EPOCH).ok())
                    .map_or(0, |d| d.as_millis() as i64),
                e.path(),
            )
        })
        .collect();
    files.sort_by(|a, b| b.0.cmp(&a.0));
    let mut hits = Vec::new();
    for (_, path) in files {
        let Ok(file) = std::fs::File::open(&path) else {
            continue;
        };
        let mut lines = std::io::BufReader::new(file).lines();
        let Some(Ok(first)) = lines.next() else {
            continue;
        };
        let Ok(head) = serde_json::from_str::<serde_json::Value>(&first) else {
            continue;
        };
        if head["type"] != "session" {
            continue;
        }
        let relative = path
            .strip_prefix(agent_dir)
            .unwrap_or(&path)
            .display()
            .to_string();
        let mut in_file = 0;
        for line in lines.map_while(Result::ok) {
            if !holds(&line.to_lowercase()) {
                continue;
            }
            let Ok(entry) = serde_json::from_str::<serde_json::Value>(&line) else {
                continue;
            };
            let message = &entry["message"];
            let role = message["role"].as_str().unwrap_or_default();
            if entry["type"] != "message" || !matches!(role, "user" | "assistant") {
                continue;
            }
            let text = message_text(message);
            let lower = text.to_lowercase();
            let Some(at) = lower.find(needle.as_str()).filter(|_| holds(&lower)) else {
                continue;
            };
            hits.push(Hit {
                file: relative.clone(),
                cwd: head["cwd"].as_str().unwrap_or_default().to_owned(),
                entry_id: entry["id"].as_str().unwrap_or_default().to_owned(),
                role: role.to_owned(),
                snippet: snippet(&text, at, needle.len()),
                timestamp: message["timestamp"].as_i64().unwrap_or(0),
            });
            in_file += 1;
            if hits.len() >= HITS_MAX {
                return hits;
            }
            if in_file >= HITS_PER_FILE {
                break;
            }
        }
    }
    hits
}

#[derive(Deserialize)]
pub struct SearchQuery {
    q: String,
}

/// Full-text search over every Pi session of this OS account. Only the person's app.
pub async fn search(
    caller: Caller,
    State(state): State<AppState>,
    axum::extract::Query(q): axum::extract::Query<SearchQuery>,
) -> Result<Json<Vec<Hit>>, ApiError> {
    if !LOGIN_CLIENTS.contains(&caller.client.as_str()) {
        return Err(AuthError::Forbidden.into());
    }
    let query = q.q.trim().to_owned();
    if query.chars().count() < 2 {
        return Ok(Json(vec![]));
    }
    let agent_dir = state.pi.agent_dir();
    Ok(Json(
        tokio::task::spawn_blocking(move || search_files(&agent_dir, &query))
            .await
            .map_err(ApiError::internal)?,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sessions_group_by_the_folder_in_their_header_and_never_read_past_it() {
        let agent = std::env::temp_dir().join(format!("vesper-pis-{}", uuid::Uuid::new_v4()));
        let dir = agent.join("sessions").join("--a-b--");
        std::fs::create_dir_all(&dir).unwrap();
        let head = |cwd: &str| {
            format!("{{\"type\":\"session\",\"id\":\"x\",\"timestamp\":\"2026-01-01\",\"cwd\":\"{cwd}\"}}\n")
        };
        std::fs::write(dir.join("1.jsonl"), head("/a-b") + "not json at all").unwrap();
        std::fs::write(dir.join("2.jsonl"), head(agent.to_str().unwrap())).unwrap();
        std::fs::write(dir.join("junk.jsonl"), "{\"type\":\"message\"}\n").unwrap();
        std::fs::write(dir.join("notes.txt"), head("/a-b")).unwrap();
        let chats = HashMap::from([(
            format!("sessions{0}--a-b--{0}1.jsonl", std::path::MAIN_SEPARATOR),
            ChatRef {
                id: "c".into(),
                title: "T".into(),
                archived: false,
            },
        )]);

        let folders = scan(&agent, &chats);
        assert_eq!(
            folders.len(),
            2,
            "one per cwd; a file without a session header is not a session"
        );
        let ab = folders.iter().find(|f| f.cwd == "/a-b").unwrap();
        assert!(
            !ab.exists && ab.sessions.len() == 1 && ab.sessions[0].chat.as_ref().unwrap().id == "c"
        );
        assert!(folders
            .iter()
            .any(|f| f.exists && f.sessions[0].chat.is_none()));
        let _ = std::fs::remove_dir_all(&agent);
    }

    #[test]
    fn search_finds_words_of_messages_only() {
        let agent = std::env::temp_dir().join(format!("vesper-pis-{}", uuid::Uuid::new_v4()));
        let dir = agent.join("sessions").join("--x--");
        std::fs::create_dir_all(&dir).unwrap();
        let lines = [
            r#"{"type":"session","id":"s","timestamp":"t","cwd":"/x"}"#,
            r#"{"type":"message","id":"e1","message":{"role":"user","content":"Where is the Ñandú?","timestamp":5}}"#,
            r#"{"type":"message","id":"e2","message":{"role":"assistant","content":[{"type":"thinking","thinking":"ñandú"},{"type":"text","text":"The ñandú runs."}],"timestamp":6}}"#,
            r#"{"type":"message","id":"e3","message":{"role":"toolResult","content":"ñandú"}}"#,
            r#"{"type":"model_change","id":"m","provider":"ñandú"}"#,
        ];
        std::fs::write(dir.join("a.jsonl"), lines.join("\n")).unwrap();
        let hits = search_files(&agent, "ÑANDÚ".to_lowercase().as_str());
        assert_eq!(
            hits.iter().map(|h| h.entry_id.as_str()).collect::<Vec<_>>(),
            ["e1", "e2"]
        );
        assert_eq!(hits[1].snippet, "The ñandú runs.");
        assert_eq!(hits[0].cwd, "/x");
        assert!(search_files(&agent, "nothing like it").is_empty());
        assert_eq!(
            search_files(&agent, "runs ñandú").len(),
            1,
            "every word, in any order"
        );
        assert!(search_files(&agent, "ñandú flies").is_empty());
        let _ = std::fs::remove_dir_all(&agent);
    }
}
