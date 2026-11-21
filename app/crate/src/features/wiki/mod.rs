// Wiki tab: the person's markdown notes as plain files in `<workspace>/wiki`
// (Pi reads and edits them with its own tools, any editor opens them). A
// save names the version it was made on: a file changed since (by Pi, by
// another device) is never overwritten, the person decides (Aurora's
// autosave overwrote in silence). Mirror of ui/src/modules/wiki/.
// Routes under /api/wiki/: tree, file (GET / PUT / DELETE), dir, move, search.

use std::path::{Component, Path, PathBuf};

use axum::extract::{Query, State};
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::api::ApiError;
use crate::core::auth::{AuthError, LOGIN_CLIENTS};
use crate::core::paths;
use crate::core::sessions::Caller;
use crate::features::Feature;
use crate::state::AppState;

pub struct WikiFeature;

impl Feature for WikiFeature {
    fn id(&self) -> &'static str {
        "wiki"
    }

    fn routes(&self) -> Router<AppState> {
        Router::new()
            .route("/wiki/tree", get(tree))
            .route("/wiki/file", get(read).put(write).delete(remove))
            .route("/wiki/dir", post(make_dir))
            .route("/wiki/move", post(move_path))
            .route("/wiki/search", get(search))
    }
}

const MAX_FILE_BYTES: usize = 2 * 1024 * 1024;
const TEXT_EXTENSIONS: [&str; 3] = ["md", "markdown", "txt"];

async fn root(state: &AppState, caller: &Caller) -> Result<PathBuf, ApiError> {
    if !LOGIN_CLIENTS.contains(&caller.client.as_str()) {
        return Err(AuthError::Forbidden.into());
    }
    let workspace = paths::user_workspace(&state.db, &paths::data_dir(), caller.user_id)
        .await
        .map_err(ApiError::internal)?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "auth.user_not_found"))?;
    let dir = workspace.join("wiki");
    std::fs::create_dir_all(&dir).map_err(ApiError::internal)?;
    Ok(dir)
}

/// A path the client names, relative to the wiki: plain parts only (no `..`,
/// no root, no hidden parts), never through a link out of the wiki.
pub fn inside(root: &Path, relative: &str) -> Result<PathBuf, ApiError> {
    let bad = || ApiError::new(StatusCode::BAD_REQUEST, "wiki.bad_path");
    let rel = Path::new(relative);
    if relative.trim().is_empty() || relative.len() > 1024 {
        return Err(bad());
    }
    for part in rel.components() {
        match part {
            Component::Normal(name) if !name.to_string_lossy().starts_with('.') => {}
            _ => return Err(bad()),
        }
    }
    let full = root.join(rel);
    // The deepest part that exists must still be inside once links are resolved.
    let existing = full.ancestors().find(|p| p.exists()).ok_or_else(bad)?;
    let real_root = root.canonicalize().map_err(ApiError::internal)?;
    if !existing
        .canonicalize()
        .map_err(ApiError::internal)?
        .starts_with(&real_root)
    {
        return Err(bad());
    }
    Ok(full)
}

fn is_text(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| TEXT_EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()))
}

fn modified(path: &Path) -> i64 {
    std::fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|m| m.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_millis() as i64)
}

/// Folders first, then files, by name; only text files; hidden entries left out.
pub fn list(dir: &Path, root: &Path) -> Vec<Value> {
    // Links are left out: one could lead out of the wiki (or loop).
    let mut entries: Vec<_> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| {
            !e.file_name().to_string_lossy().starts_with('.')
                && e.file_type().is_ok_and(|t| !t.is_symlink())
        })
        .collect();
    entries.sort_by_key(|e| {
        (
            !e.path().is_dir(),
            e.file_name().to_string_lossy().to_lowercase(),
        )
    });
    entries
        .into_iter()
        .filter_map(|e| {
            let path = e.path();
            let rel = path.strip_prefix(root).ok()?.to_string_lossy().replace('\\', "/");
            let name = e.file_name().to_string_lossy().into_owned();
            if path.is_dir() {
                Some(json!({ "path": rel, "name": name, "dir": true, "children": list(&path, root) }))
            } else if is_text(&path) {
                Some(json!({ "path": rel, "name": name, "dir": false, "modified": modified(&path) }))
            } else {
                None
            }
        })
        .collect()
}

async fn tree(State(state): State<AppState>, caller: Caller) -> Result<Json<Value>, ApiError> {
    let root = root(&state, &caller).await?;
    let entries = tokio::task::spawn_blocking({
        let root = root.clone();
        move || list(&root, &root)
    })
    .await
    .map_err(ApiError::internal)?;
    Ok(Json(json!({ "root": root, "entries": entries })))
}

#[derive(Deserialize)]
struct PathQuery {
    path: String,
}

async fn read(
    State(state): State<AppState>,
    caller: Caller,
    Query(q): Query<PathQuery>,
) -> Result<Json<Value>, ApiError> {
    let root = root(&state, &caller).await?;
    let path = inside(&root, &q.path)?;
    if !path.is_file() || !is_text(&path) {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "wiki.not_found"));
    }
    let text = tokio::fs::read_to_string(&path)
        .await
        .map_err(|_| ApiError::new(StatusCode::UNPROCESSABLE_ENTITY, "wiki.not_text"))?;
    Ok(Json(
        json!({ "path": q.path, "text": text, "modified": modified(&path) }),
    ))
}

#[derive(Deserialize)]
struct Save {
    path: String,
    text: String,
    /// The `modified` the text was edited from; absent = a new file.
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
    if !is_text(&path) {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "wiki.not_text"));
    }
    if body.text.len() > MAX_FILE_BYTES {
        return Err(ApiError::new(
            StatusCode::PAYLOAD_TOO_LARGE,
            "wiki.too_large",
        ));
    }
    let current = path.is_file().then(|| modified(&path));
    if !body.force && current != body.base {
        let theirs = tokio::fs::read_to_string(&path).await.ok();
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            format!(
                "wiki.changed: {}",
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
    let now = modified(&path);
    state.hub.publish(
        caller.user_id,
        json!({ "type": "wiki_changed", "path": body.path }),
    );
    Ok(Json(json!({ "path": body.path, "modified": now })))
}

async fn remove(
    State(state): State<AppState>,
    caller: Caller,
    Query(q): Query<PathQuery>,
) -> Result<StatusCode, ApiError> {
    let root = root(&state, &caller).await?;
    let path = inside(&root, &q.path)?;
    let done = if path.is_dir() {
        tokio::fs::remove_dir(&path).await
    } else {
        tokio::fs::remove_file(&path).await
    };
    done.map_err(|_| ApiError::new(StatusCode::CONFLICT, "wiki.cannot_remove"))?;
    state.hub.publish(
        caller.user_id,
        json!({ "type": "wiki_changed", "path": q.path }),
    );
    Ok(StatusCode::NO_CONTENT)
}

async fn make_dir(
    State(state): State<AppState>,
    caller: Caller,
    Json(q): Json<PathQuery>,
) -> Result<StatusCode, ApiError> {
    let root = root(&state, &caller).await?;
    tokio::fs::create_dir_all(inside(&root, &q.path)?)
        .await
        .map_err(ApiError::internal)?;
    state.hub.publish(
        caller.user_id,
        json!({ "type": "wiki_changed", "path": q.path }),
    );
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct Move {
    from: String,
    to: String,
}

async fn move_path(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<Move>,
) -> Result<StatusCode, ApiError> {
    let root = root(&state, &caller).await?;
    let (from, to) = (inside(&root, &body.from)?, inside(&root, &body.to)?);
    if !from.exists() || to.exists() || (from.is_file() && !is_text(&to)) {
        return Err(ApiError::new(StatusCode::CONFLICT, "wiki.cannot_move"));
    }
    if let Some(dir) = to.parent() {
        tokio::fs::create_dir_all(dir)
            .await
            .map_err(ApiError::internal)?;
    }
    tokio::fs::rename(&from, &to)
        .await
        .map_err(|_| ApiError::new(StatusCode::CONFLICT, "wiki.cannot_move"))?;
    state.hub.publish(
        caller.user_id,
        json!({ "type": "wiki_changed", "path": body.to }),
    );
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct SearchQuery {
    q: String,
}

/// Lines holding the words (case-insensitive), file by file; 200 hits at most.
pub fn grep(root: &Path, query: &str) -> Vec<Value> {
    let needle = query.to_lowercase();
    let mut hits = vec![];
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        for entry in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
            let path = entry.path();
            if entry.file_name().to_string_lossy().starts_with('.')
                || entry.file_type().map_or(true, |t| t.is_symlink())
            {
                continue;
            }
            if path.is_dir() {
                stack.push(path);
            } else if is_text(&path) {
                let Ok(text) = std::fs::read_to_string(&path) else {
                    continue;
                };
                let rel = path
                    .strip_prefix(root)
                    .unwrap_or(&path)
                    .to_string_lossy()
                    .replace('\\', "/");
                let name_hit = rel.to_lowercase().contains(&needle);
                let lines: Vec<(usize, &str)> = text
                    .lines()
                    .enumerate()
                    .filter(|(_, l)| l.to_lowercase().contains(&needle))
                    .take(5)
                    .collect();
                if name_hit && lines.is_empty() {
                    hits.push(json!({ "path": rel, "line": 0, "text": "" }));
                }
                for (n, line) in lines {
                    hits.push(json!({ "path": rel, "line": n + 1, "text": line.trim().chars().take(240).collect::<String>() }));
                }
                if hits.len() >= 200 {
                    return hits;
                }
            }
        }
    }
    hits
}

async fn search(
    State(state): State<AppState>,
    caller: Caller,
    Query(q): Query<SearchQuery>,
) -> Result<Json<Vec<Value>>, ApiError> {
    let root = root(&state, &caller).await?;
    let query = q.q.trim().to_owned();
    if query.chars().count() < 2 {
        return Ok(Json(vec![]));
    }
    Ok(Json(
        tokio::task::spawn_blocking(move || grep(&root, &query))
            .await
            .map_err(ApiError::internal)?,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_stay_inside_the_wiki_and_only_text_is_listed() {
        let root = std::env::temp_dir().join(format!("vesper-wiki-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(root.join("ideas")).unwrap();
        std::fs::write(root.join("ideas").join("Plan.md"), "# Plan\nBuy a Ñandú\n").unwrap();
        std::fs::write(root.join("photo.png"), [0u8; 4]).unwrap();
        std::fs::write(root.join(".secret.md"), "x").unwrap();
        for bad in ["../x.md", "/etc/passwd", "a/../../x.md", ".git/config", ""] {
            assert!(inside(&root, bad).is_err(), "{bad}");
        }
        assert!(inside(&root, "ideas/new.md").is_ok());
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink("/etc", root.join("out")).unwrap();
            assert!(
                inside(&root, "out/passwd").is_err(),
                "a link out of the wiki"
            );
        }
        let listed = list(&root, &root);
        assert_eq!(listed.len(), 1, "{listed:?}");
        assert_eq!(listed[0]["children"][0]["path"], "ideas/Plan.md");
        let hits = grep(&root, "ñandú");
        assert_eq!(
            (hits[0]["path"].as_str(), hits[0]["line"].as_i64()),
            (Some("ideas/Plan.md"), Some(2))
        );
        assert_eq!(grep(&root, "plan")[0]["line"], 1);
        std::fs::remove_dir_all(root).unwrap();
    }
}
