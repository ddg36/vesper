// Editor tab: the person's workspace (the folder Pi and the terminal start
// in), one folder at a time; a text file opened, saved with its base
// version (a change made elsewhere is a conflict, never overwritten) and
// run by its language's interpreter — the scratchpad's runner, behind the
// permission gate. Mirror of ui/src/modules/editor/. Routes under /api/editor/.

use std::path::{Path as FsPath, PathBuf};

use axum::extract::{Query, State};
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::api::ApiError;
use crate::core::auth::{AuthError, LOGIN_CLIENTS, PAIRING_CLIENTS};
use crate::core::paths;
use crate::core::sessions::Caller;
use crate::features::scratchpad::runs;
use crate::features::wiki::inside;
use crate::features::Feature;
use crate::state::AppState;

pub struct EditorFeature;

impl Feature for EditorFeature {
    fn id(&self) -> &'static str {
        "editor"
    }

    fn routes(&self) -> Router<AppState> {
        Router::new()
            .route("/editor/dir", get(dir))
            .route("/editor/file", get(read).put(write))
            .route("/editor/run", post(run))
    }
}

const MAX_BYTES: u64 = 2 * 1024 * 1024;
const MAX_ENTRIES: usize = 500;

async fn root(state: &AppState, caller: &Caller) -> Result<PathBuf, ApiError> {
    let allowed = LOGIN_CLIENTS.contains(&caller.client.as_str())
        || PAIRING_CLIENTS.contains(&caller.client.as_str());
    if !allowed {
        return Err(AuthError::Forbidden.into());
    }
    paths::user_workspace(&state.db, &paths::data_dir(), caller.user_id)
        .await
        .map_err(ApiError::internal)?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "auth.user_not_found"))
}

fn target(root: &FsPath, path: &str) -> Result<PathBuf, ApiError> {
    if path.is_empty() {
        Ok(root.to_path_buf())
    } else {
        inside(root, path)
    }
}

fn modified(path: &FsPath) -> i64 {
    std::fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|m| m.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_millis() as i64)
}

/// One folder: its folders first, then its files; hidden ones and links left out.
pub fn entries(dir: &FsPath, root: &FsPath) -> Vec<Value> {
    let mut list: Vec<_> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| {
            !e.file_name().to_string_lossy().starts_with('.')
                && e.file_type().is_ok_and(|t| !t.is_symlink())
        })
        .collect();
    list.sort_by_key(|e| {
        (
            !e.path().is_dir(),
            e.file_name().to_string_lossy().to_lowercase(),
        )
    });
    list.into_iter()
        .take(MAX_ENTRIES)
        .filter_map(|e| {
            let path = e.path();
            let rel = path.strip_prefix(root).ok()?.to_string_lossy().replace('\\', "/");
            let meta = e.metadata().ok()?;
            Some(json!({ "name": e.file_name().to_string_lossy(), "path": rel, "dir": meta.is_dir(), "size": meta.len() }))
        })
        .collect()
}

#[derive(Deserialize)]
struct PathQuery {
    #[serde(default)]
    path: String,
}

async fn dir(
    State(state): State<AppState>,
    caller: Caller,
    Query(q): Query<PathQuery>,
) -> Result<Json<Value>, ApiError> {
    let root = root(&state, &caller).await?;
    let dir = target(&root, &q.path)?;
    if !dir.is_dir() {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "editor.not_found"));
    }
    let list = tokio::task::spawn_blocking({
        let root = root.clone();
        move || entries(&dir, &root)
    })
    .await
    .map_err(ApiError::internal)?;
    Ok(Json(
        json!({ "root": root, "path": q.path, "entries": list }),
    ))
}

async fn read(
    State(state): State<AppState>,
    caller: Caller,
    Query(q): Query<PathQuery>,
) -> Result<Json<Value>, ApiError> {
    let root = root(&state, &caller).await?;
    let path = inside(&root, &q.path)?;
    let meta = std::fs::metadata(&path)
        .map_err(|_| ApiError::new(StatusCode::NOT_FOUND, "editor.not_found"))?;
    if !meta.is_file() {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "editor.not_found"));
    }
    if meta.len() > MAX_BYTES {
        return Err(ApiError::new(
            StatusCode::PAYLOAD_TOO_LARGE,
            "editor.too_large",
        ));
    }
    let text = tokio::fs::read_to_string(&path)
        .await
        .map_err(|_| ApiError::new(StatusCode::UNPROCESSABLE_ENTITY, "editor.not_text"))?;
    Ok(Json(
        json!({ "path": q.path, "text": text, "modified": modified(&path) }),
    ))
}

#[derive(Deserialize)]
struct Save {
    path: String,
    text: String,
    base: Option<i64>,
    #[serde(default)]
    force: bool,
}

async fn write(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<Save>,
) -> Result<Json<Value>, ApiError> {
    let root = root(&state, &caller).await?;
    let path = inside(&root, &body.path)?;
    if body.text.len() as u64 > MAX_BYTES {
        return Err(ApiError::new(
            StatusCode::PAYLOAD_TOO_LARGE,
            "editor.too_large",
        ));
    }
    let current = path.is_file().then(|| modified(&path));
    if !body.force && current != body.base {
        let theirs = tokio::fs::read_to_string(&path).await.ok();
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            format!(
                "editor.changed: {}",
                json!({ "modified": current, "text": theirs })
            ),
        ));
    }
    if let Some(dir) = path.parent() {
        tokio::fs::create_dir_all(dir)
            .await
            .map_err(ApiError::internal)?;
    }
    tokio::fs::write(&path, &body.text)
        .await
        .map_err(ApiError::internal)?;
    Ok(Json(
        json!({ "path": body.path, "modified": modified(&path) }),
    ))
}

/// A file's language by its extension, as the runner names it.
pub fn language(path: &FsPath) -> Option<&'static str> {
    match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "sh" | "bash" => Some("sh"),
        "py" => Some("python"),
        "js" | "mjs" => Some("js"),
        "ps1" => Some("powershell"),
        "rb" => Some("ruby"),
        _ => None,
    }
}

#[derive(Deserialize)]
struct RunBody {
    path: String,
}

/// Runs the saved file in its folder (the gate asks: scope `tool`, target `editor.run`, medium).
async fn run(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<RunBody>,
) -> Result<Json<Value>, ApiError> {
    let root = root(&state, &caller).await?;
    let path = inside(&root, &body.path)?;
    let lang = language(&path)
        .ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "notes.run_unsupported"))?;
    let (program, args) = runs::interpreter(lang)
        .ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "notes.run_unsupported"))?;
    let code = tokio::fs::read_to_string(&path)
        .await
        .map_err(|_| ApiError::new(StatusCode::NOT_FOUND, "editor.not_found"))?;
    let req = crate::core::permissions::Request {
        user_id: caller.user_id,
        scope: "tool".into(),
        target: "editor.run".into(),
        resource: format!("{}: {}", body.path, crate::core::truncate_chars(&code, 300)),
        client: caller.client.clone(),
        chat_id: None,
        risk: "medium".into(),
    };
    if !crate::core::permissions::check_and_wait(&state.db, &state.hub, &req, &caller.session_id)
        .await?
    {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "permission.denied"));
    }
    let started = std::time::Instant::now();
    let cwd = path.parent().unwrap_or(&root).to_path_buf();
    let (ok, stdout, stderr, error) = runs::execute(&program, args, &code, &cwd).await;
    Ok(Json(
        json!({ "ok": ok, "stdout": stdout, "stderr": stderr, "error": error, "duration_ms": started.elapsed().as_millis() as u64 }),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folders_list_lazily_and_languages_by_extension() {
        let root = std::env::temp_dir().join(format!("vesper-editor-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(root.join("src")).unwrap();
        std::fs::write(root.join("run.py"), "print(1)").unwrap();
        std::fs::write(root.join(".env"), "SECRET=1").unwrap();
        let listed = entries(&root, &root);
        assert_eq!(
            listed
                .iter()
                .map(|e| e["path"].as_str().unwrap())
                .collect::<Vec<_>>(),
            ["src", "run.py"],
            "folders first, hidden left out"
        );
        assert_eq!(language(&root.join("run.py")), Some("python"));
        assert_eq!(language(&root.join("notes.md")), None);
        std::fs::remove_dir_all(root).unwrap();
    }
}
