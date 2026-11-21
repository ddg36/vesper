// The trash: a deleted chat's or Pi session's file waits here 30 days before
// it is gone for good (Pi's `--resume` stops listing it at once). Per person,
// under vesper's data dir: `<data>/trash/<user>/<id>.jsonl` + `<id>.json`.
// Routes: /api/ai-chat/trash (list), /trash/:id/restore, DELETE /trash/:id.

use std::path::{Path, PathBuf};

use axum::extract::{Path as UrlPath, State};
use axum::http::StatusCode;
use axum::Json;
use serde::{Deserialize, Serialize};

use crate::api::ApiError;
use crate::core::auth::{AuthError, LOGIN_CLIENTS};
use crate::core::paths;
use crate::core::sessions::Caller;
use crate::state::AppState;

const KEEP_MS: i64 = 30 * 24 * 60 * 60 * 1000;

#[derive(Serialize, Deserialize, Debug, PartialEq, Clone)]
pub struct Trashed {
    id: String,
    /// Where it was, relative to Pi's home.
    file: String,
    name: String,
    cwd: String,
    deleted_at: i64,
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

pub fn user_dir(user_id: i64) -> PathBuf {
    paths::data_dir().join("trash").join(user_id.to_string())
}

/// A rename, or copy + remove when the trash is on another disk.
fn move_file(from: &Path, to: &Path) -> std::io::Result<()> {
    if std::fs::rename(from, to).is_ok() {
        return Ok(());
    }
    std::fs::copy(from, to)?;
    std::fs::remove_file(from)
}

/// Moves a session file (inside `agent_dir`) into `trash`.
pub fn put(trash: &Path, agent_dir: &Path, file: &Path) -> std::io::Result<Trashed> {
    std::fs::create_dir_all(trash)?;
    let real = |p: &Path| p.canonicalize().unwrap_or_else(|_| p.to_path_buf());
    let item = Trashed {
        id: uuid::Uuid::new_v4().to_string(),
        file: real(file)
            .strip_prefix(real(agent_dir))
            .unwrap_or(file)
            .display()
            .to_string(),
        name: super::sessions::label(file),
        cwd: super::pi_sessions::header(file)
            .and_then(|h| h["cwd"].as_str().map(str::to_owned))
            .unwrap_or_default(),
        deleted_at: now_ms(),
    };
    move_file(file, &trash.join(format!("{}.jsonl", item.id)))?;
    std::fs::write(
        trash.join(format!("{}.json", item.id)),
        serde_json::to_vec(&item)?,
    )?;
    Ok(item)
}

/// What is in the trash, newest first; anything older than 30 days is removed on the way.
pub fn list(trash: &Path, now: i64) -> Vec<Trashed> {
    let mut items: Vec<Trashed> = std::fs::read_dir(trash)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.path().extension().is_some_and(|x| x == "json"))
        .filter_map(|e| serde_json::from_slice::<Trashed>(&std::fs::read(e.path()).ok()?).ok())
        .filter(|item| {
            let old = now - item.deleted_at > KEEP_MS;
            if old {
                forget(trash, &item.id);
            }
            !old
        })
        .collect();
    items.sort_by(|a, b| b.deleted_at.cmp(&a.deleted_at));
    items
}

fn forget(trash: &Path, id: &str) {
    let _ = std::fs::remove_file(trash.join(format!("{id}.jsonl")));
    let _ = std::fs::remove_file(trash.join(format!("{id}.json")));
}

/// Puts the file back where it was; the relative path it returns is what
/// `pi-sessions/open` takes. A file already there is never overwritten.
pub fn restore(trash: &Path, agent_dir: &Path, id: &str) -> Result<String, &'static str> {
    if uuid::Uuid::parse_str(id).is_err() {
        return Err("trash.not_found");
    }
    let item: Trashed = std::fs::read(trash.join(format!("{id}.json")))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .ok_or("trash.not_found")?;
    let target = agent_dir.join(&item.file);
    let sessions = agent_dir.join("sessions");
    if !target.starts_with(&sessions) || item.file.split(['/', '\\']).any(|part| part == "..") {
        return Err("trash.not_found");
    }
    if target.exists() {
        return Err("trash.occupied");
    }
    std::fs::create_dir_all(target.parent().unwrap_or(&sessions)).map_err(|_| "trash.io")?;
    move_file(&trash.join(format!("{id}.jsonl")), &target).map_err(|_| "trash.io")?;
    let _ = std::fs::remove_file(trash.join(format!("{id}.json")));
    Ok(item.file)
}

fn app_only(caller: &Caller) -> Result<(), ApiError> {
    if LOGIN_CLIENTS.contains(&caller.client.as_str()) {
        Ok(())
    } else {
        Err(AuthError::Forbidden.into())
    }
}

pub async fn get(caller: Caller) -> Result<Json<Vec<Trashed>>, ApiError> {
    app_only(&caller)?;
    let dir = user_dir(caller.user_id);
    Ok(Json(
        tokio::task::spawn_blocking(move || list(&dir, now_ms()))
            .await
            .map_err(ApiError::internal)?,
    ))
}

#[derive(Serialize)]
pub struct Restored {
    file: String,
}

pub async fn put_back(
    State(state): State<AppState>,
    caller: Caller,
    UrlPath(id): UrlPath<String>,
) -> Result<Json<Restored>, ApiError> {
    app_only(&caller)?;
    let agent_dir = state.pi.agent_dir();
    let file = restore(&user_dir(caller.user_id), &agent_dir, &id).map_err(|code| {
        ApiError::new(
            if code == "trash.occupied" {
                StatusCode::CONFLICT
            } else if code == "trash.io" {
                StatusCode::INTERNAL_SERVER_ERROR
            } else {
                StatusCode::NOT_FOUND
            },
            code,
        )
    })?;
    Ok(Json(Restored { file }))
}

pub async fn remove(caller: Caller, UrlPath(id): UrlPath<String>) -> Result<StatusCode, ApiError> {
    app_only(&caller)?;
    if uuid::Uuid::parse_str(&id).is_err() {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "trash.not_found"));
    }
    forget(&user_dir(caller.user_id), &id);
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_deleted_session_waits_in_the_trash_and_comes_back() {
        let root = std::env::temp_dir().join(format!("vesper-trash-{}", uuid::Uuid::new_v4()));
        let (agent, trash) = (root.join("agent"), root.join("trash"));
        let dir = agent.join("sessions").join("--x--");
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("a.jsonl");
        std::fs::write(&file, "{\"type\":\"session\",\"cwd\":\"/x\"}\n{\"type\":\"message\",\"message\":{\"role\":\"user\",\"content\":\"hello there\"}}\n").unwrap();

        let item = put(&trash, &agent, &file).unwrap();
        assert!(!file.exists());
        assert_eq!(
            (item.cwd.as_str(), item.name.as_str()),
            ("/x", "hello there")
        );
        assert_eq!(list(&trash, now_ms()), vec![item.clone()]);

        std::fs::write(&file, "someone else").unwrap();
        assert_eq!(restore(&trash, &agent, &item.id), Err("trash.occupied"));
        std::fs::remove_file(&file).unwrap();
        assert_eq!(restore(&trash, &agent, &item.id).unwrap(), item.file);
        assert!(file.exists() && list(&trash, now_ms()).is_empty());
        assert_eq!(restore(&trash, &agent, "../../etc"), Err("trash.not_found"));

        let old = put(&trash, &agent, &file).unwrap();
        assert!(
            list(&trash, now_ms() + KEEP_MS + 1).is_empty(),
            "past 30 days it is gone"
        );
        assert!(!trash.join(format!("{}.jsonl", old.id)).exists());
        std::fs::remove_dir_all(root).unwrap();
    }
}
