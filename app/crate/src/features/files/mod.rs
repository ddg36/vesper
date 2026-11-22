// Device-local file explorer. The backend owns every filesystem operation;
// browsers receive only entries under roots explicitly chosen by the user.
// Remote SSH mounts will implement the same contract, never direct UI shell calls.
use std::io;
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;

use axum::body::{Body, Bytes};
use axum::extract::{Path as RoutePath, Query, State};
use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use futures_util::{stream, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::json;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use uuid::Uuid;

use crate::api::ApiError;
use crate::core::auth::{AuthError, LOGIN_CLIENTS};
use crate::core::paths;
use crate::core::sessions::Caller;
use crate::features::Feature;
use crate::state::AppState;

pub struct FilesFeature;
impl Feature for FilesFeature {
    fn id(&self) -> &'static str { "files" }
    fn routes(&self) -> Router<AppState> {
        Router::new()
            .route("/files/roots", get(roots).post(add_root))
            .route("/files/roots/:id", axum::routing::delete(remove_root))
            .route("/files/list", get(list))
            .route("/files/mkdir", axum::routing::post(mkdir))
            .route("/files/rename", axum::routing::post(rename))
            .route("/files/transfer", axum::routing::post(transfer))
            .route("/files/download", get(download))
            .route("/files/upload", axum::routing::post(upload))
    }
}

const SETTING: &str = "files.roots";
const MAX_ROOTS: usize = 16;
const MAX_NAME: usize = 255;
const MAX_UPLOAD: u64 = 128 * 1024 * 1024 * 1024;

fn person(caller: &Caller) -> Result<(), ApiError> {
    if LOGIN_CLIENTS.contains(&caller.client.as_str()) { Ok(()) } else { Err(AuthError::Forbidden.into()) }
}
fn bad() -> ApiError { ApiError::new(StatusCode::BAD_REQUEST, "files.invalid_path") }
fn not_found() -> ApiError { ApiError::new(StatusCode::NOT_FOUND, "files.not_found") }
fn forbidden() -> ApiError { ApiError::new(StatusCode::FORBIDDEN, "files.outside_root") }
fn conflict() -> ApiError { ApiError::new(StatusCode::CONFLICT, "files.already_exists") }
fn io_error(err: io::Error) -> ApiError {
    match err.kind() {
        io::ErrorKind::NotFound => not_found(),
        io::ErrorKind::AlreadyExists => conflict(),
        io::ErrorKind::PermissionDenied => ApiError::new(StatusCode::FORBIDDEN, "files.permission_denied"),
        _ => ApiError::internal(err),
    }
}

#[derive(Clone, Serialize, Deserialize)]
struct Root { id: String, name: String, path: String }
fn home_root() -> Option<Root> {
    let path = paths::home_dir()?.canonicalize().ok()?;
    Some(Root { id: "home".into(), name: "Home".into(), path: path.to_string_lossy().into_owned() })
}
async fn saved_roots(state: &AppState, user_id: i64) -> Result<Vec<Root>, ApiError> {
    let stored: Option<(String,)> = sqlx::query_as("SELECT value FROM user_settings WHERE user_id = ? AND key = ?")
        .bind(user_id).bind(SETTING).fetch_optional(&state.db).await?;
    Ok(stored.and_then(|(value,)| serde_json::from_str(&value).ok()).unwrap_or_default())
}
async fn persist_roots(state: &AppState, user_id: i64, roots: &[Root]) -> Result<(), ApiError> {
    sqlx::query("INSERT INTO user_settings (user_id, key, value, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
        .bind(user_id).bind(SETTING).bind(serde_json::to_string(roots).map_err(ApiError::internal)?)
        .bind(crate::core::now_ms()).execute(&state.db).await?;
    Ok(())
}
async fn all_roots(state: &AppState, user_id: i64) -> Result<Vec<Root>, ApiError> {
    let mut roots = Vec::new();
    if let Some(home) = home_root() { roots.push(home); }
    roots.extend(saved_roots(state, user_id).await?);
    Ok(roots)
}
pub(crate) async fn selected_root(state: &AppState, user_id: i64, id: &str) -> Result<PathBuf, ApiError> {
    let root = all_roots(state, user_id).await?.into_iter().find(|r| r.id == id).ok_or_else(not_found)?;
    PathBuf::from(root.path).canonicalize().map_err(io_error)
}
fn relative_path(path: &str) -> Result<&Path, ApiError> {
    if path.len() > 4096 || path.contains('\0') || path.contains('\\') { return Err(bad()); }
    let rel = Path::new(path);
    if !rel.components().all(|part| matches!(part, Component::Normal(_))) { return Err(bad()); }
    Ok(rel)
}
pub(crate) fn inside(root: &Path, rel: &str) -> Result<PathBuf, ApiError> {
    let requested = root.join(relative_path(rel)?);
    let canonical = requested.canonicalize().map_err(io_error)?;
    if !canonical.starts_with(root) { return Err(forbidden()); }
    Ok(canonical)
}
fn child_name(name: &str) -> Result<&str, ApiError> {
    if name.is_empty() || name.len() > MAX_NAME || name.trim() != name || name.contains(['/', '\\', ':', '\0'])
        || name.ends_with('.') || name.ends_with(' ') || name.chars().any(char::is_control)
        || !matches!(Path::new(name).components().next(), Some(Component::Normal(_)))
        || Path::new(name).components().count() != 1
    { return Err(bad()); }
    // Windows reserved names are forbidden on every platform for cross-device transfers.
    let stem = name.split('.').next().unwrap_or_default().to_ascii_uppercase();
    if matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL" | "COM1" | "COM2" | "COM3" | "COM4" | "COM5" | "COM6" | "COM7" | "COM8" | "COM9" | "LPT1" | "LPT2" | "LPT3" | "LPT4" | "LPT5" | "LPT6" | "LPT7" | "LPT8" | "LPT9") { return Err(bad()); }
    Ok(name)
}
fn destination(root: &Path, folder: &str, name: &str) -> Result<PathBuf, ApiError> {
    let parent = inside(root, folder)?;
    if !parent.is_dir() { return Err(bad()); }
    Ok(parent.join(child_name(name)?))
}

#[derive(Deserialize)]
struct RootBody { path: String, name: Option<String> }
async fn roots(State(state): State<AppState>, caller: Caller) -> Result<Json<serde_json::Value>, ApiError> {
    person(&caller)?;
    Ok(Json(json!({"roots": all_roots(&state, caller.user_id).await?})))
}
async fn add_root(State(state): State<AppState>, caller: Caller, Json(body): Json<RootBody>) -> Result<Json<serde_json::Value>, ApiError> {
    person(&caller)?;
    let raw = Path::new(body.path.trim());
    if !raw.is_absolute() || body.path.len() > 4096 { return Err(bad()); }
    let dir = raw.canonicalize().map_err(io_error)?;
    if !dir.is_dir() { return Err(bad()); }
    let name = body.name.as_deref().map(str::trim).filter(|n| !n.is_empty())
        .map(str::to_owned).unwrap_or_else(|| dir.file_name().unwrap_or(dir.as_os_str()).to_string_lossy().into_owned());
    if name.len() > 60 { return Err(bad()); }
    let mut saved = saved_roots(&state, caller.user_id).await?;
    if let Some(existing) = all_roots(&state, caller.user_id).await?.into_iter().find(|r| Path::new(&r.path) == dir) {
        return Ok(Json(json!({"root": existing})));
    }
    if saved.len() >= MAX_ROOTS { return Err(ApiError::new(StatusCode::BAD_REQUEST, "files.too_many_roots")); }
    let root = Root { id: Uuid::new_v4().to_string(), name, path: dir.to_string_lossy().into_owned() };
    saved.push(root.clone());
    persist_roots(&state, caller.user_id, &saved).await?;
    Ok(Json(json!({"root": root})))
}
async fn remove_root(State(state): State<AppState>, caller: Caller, RoutePath(id): RoutePath<String>) -> Result<Json<serde_json::Value>, ApiError> {
    person(&caller)?;
    if id == "home" { return Err(bad()); }
    let mut saved = saved_roots(&state, caller.user_id).await?;
    let count = saved.len();
    saved.retain(|r| r.id != id);
    if count == saved.len() { return Err(not_found()); }
    persist_roots(&state, caller.user_id, &saved).await?;
    Ok(Json(json!({"removed": true})))
}

#[derive(Deserialize)]
struct Location { root: String, #[serde(default)] path: String }
#[derive(Serialize)]
struct Entry { name: String, path: String, kind: &'static str, size: u64, modified: Option<u64> }
async fn list(State(state): State<AppState>, caller: Caller, Query(loc): Query<Location>) -> Result<Json<serde_json::Value>, ApiError> {
    person(&caller)?;
    let root = selected_root(&state, caller.user_id, &loc.root).await?;
    let dir = inside(&root, &loc.path)?;
    if !dir.is_dir() { return Err(bad()); }
    let mut entries = Vec::new();
    for item in std::fs::read_dir(&dir).map_err(io_error)? {
        let item = item.map_err(io_error)?;
        let meta = item.path().symlink_metadata().map_err(io_error)?;
        let safe = item.path().canonicalize().is_ok_and(|p| p.starts_with(&root));
        let kind = if meta.file_type().is_symlink() || !safe { "link" } else if meta.is_dir() { "directory" } else { "file" };
        let name = item.file_name().to_string_lossy().into_owned();
        let path = if loc.path.is_empty() { name.clone() } else { format!("{}/{}", loc.path, name) };
        let modified = meta.modified().ok().and_then(|v| v.duration_since(UNIX_EPOCH).ok()).map(|v| v.as_millis() as u64);
        entries.push(Entry { name, path, kind, size: if meta.is_file() { meta.len() } else { 0 }, modified });
    }
    entries.sort_by(|a,b| (a.kind != "directory").cmp(&(b.kind != "directory"))
        .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase())));
    let total = entries.len();
    entries.truncate(1000);
    Ok(Json(json!({"path": loc.path, "root": root.to_string_lossy(), "entries": entries, "total": total, "truncated": total > 1000})))
}

#[derive(Deserialize)]
struct Create { root: String, #[serde(default)] path: String, name: String }
async fn mkdir(State(state): State<AppState>, caller: Caller, Json(body): Json<Create>) -> Result<Json<serde_json::Value>, ApiError> {
    person(&caller)?;
    let root = selected_root(&state, caller.user_id, &body.root).await?;
    let path = destination(&root, &body.path, &body.name)?;
    std::fs::create_dir(&path).map_err(io_error)?;
    Ok(Json(json!({"created": true})))
}
async fn rename(State(state): State<AppState>, caller: Caller, Json(body): Json<Create>) -> Result<Json<serde_json::Value>, ApiError> {
    person(&caller)?;
    if body.path.is_empty() { return Err(bad()); }
    let root = selected_root(&state, caller.user_id, &body.root).await?;
    let source = inside(&root, &body.path)?;
    if source == root { return Err(bad()); }
    let parent = source.parent().ok_or_else(bad)?;
    let dest = parent.join(child_name(&body.name)?);
    if source == dest { return Ok(Json(json!({"renamed": false}))); }
    if dest.exists() { return Err(conflict()); }
    std::fs::rename(&source, dest).map_err(io_error)?;
    Ok(Json(json!({"renamed": true})))
}
#[derive(Deserialize)]
struct Transfer { root: String, path: String, to_root: String, #[serde(default)] to_path: String, #[serde(default)] move_file: bool }
async fn transfer(State(state): State<AppState>, caller: Caller, Json(body): Json<Transfer>) -> Result<Json<serde_json::Value>, ApiError> {
    person(&caller)?;
    if body.path.is_empty() { return Err(bad()); }
    let root = selected_root(&state, caller.user_id, &body.root).await?;
    let target_root = selected_root(&state, caller.user_id, &body.to_root).await?;
    let source = inside(&root, &body.path)?;
    if source == root { return Err(bad()); }
    let name = source.file_name().ok_or_else(bad)?.to_string_lossy().into_owned();
    let dest = destination(&target_root, &body.to_path, &name)?;
    if dest.exists() || dest == source { return Err(conflict()); }
    if source.is_dir() {
        if !body.move_file || dest.starts_with(&source) { return Err(bad()); }
        std::fs::rename(source, dest).map_err(io_error)?;
    } else if body.move_file {
        std::fs::rename(source, dest).map_err(io_error)?;
    } else {
        // Model files can be tens of GB; don't block a Tokio request worker.
        tokio::task::spawn_blocking(move || {
            let mut from = std::fs::File::open(source).map_err(io_error)?;
            let mut to = std::fs::OpenOptions::new().write(true).create_new(true).open(&dest).map_err(io_error)?;
            if let Err(err) = io::copy(&mut from, &mut to).and_then(|_| to.sync_all()) {
                drop(to);
                let _ = std::fs::remove_file(dest);
                return Err(io_error(err));
            }
            Ok::<_, ApiError>(())
        }).await.map_err(ApiError::internal)??;
    }
    Ok(Json(json!({"transferred": true})))
}

async fn download(State(state): State<AppState>, caller: Caller, Query(loc): Query<Location>) -> Result<Response, ApiError> {
    person(&caller)?;
    let root = selected_root(&state, caller.user_id, &loc.root).await?;
    let path = inside(&root, &loc.path)?;
    if !path.is_file() { return Err(bad()); }
    let file = tokio::fs::File::open(&path).await.map_err(io_error)?;
    let safe = path.file_name().unwrap_or_default().to_string_lossy().chars()
        .map(|c| if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') { c } else { '_' }).collect::<String>();
    let stream = stream::try_unfold(file, |mut file| async move {
        let mut buffer = vec![0u8; 256 * 1024];
        let count = file.read(&mut buffer).await?;
        if count == 0 { Ok::<_, io::Error>(None) } else { buffer.truncate(count); Ok(Some((Bytes::from(buffer), file))) }
    });
    Ok(([(header::CONTENT_TYPE, "application/octet-stream"), (header::CACHE_CONTROL, "no-store"),
         (header::CONTENT_DISPOSITION, &format!("attachment; filename=\"{safe}\""))],
        Body::from_stream(stream)).into_response())
}

// Delete partially received uploads even when the HTTP request is cancelled.
struct UploadGuard(PathBuf);
impl Drop for UploadGuard { fn drop(&mut self) { let _ = std::fs::remove_file(&self.0); } }

#[derive(Deserialize)]
struct UploadQuery { root: String, #[serde(default)] path: String, name: String }
async fn upload(State(state): State<AppState>, caller: Caller, Query(loc): Query<UploadQuery>, body: Body) -> Result<Json<serde_json::Value>, ApiError> {
    person(&caller)?;
    let root = selected_root(&state, caller.user_id, &loc.root).await?;
    let target = destination(&root, &loc.path, &loc.name)?;
    if target.exists() { return Err(conflict()); }
    let temp = target.with_file_name(format!(".vesper-upload-{}.part", Uuid::new_v4()));
    let guard = UploadGuard(temp.clone());
    let mut file = tokio::fs::OpenOptions::new().write(true).create_new(true).open(&temp).await.map_err(io_error)?;
    let mut stream = body.into_data_stream();
    let mut total = 0u64;
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(ApiError::internal)?;
        total = total.checked_add(chunk.len() as u64).ok_or_else(bad)?;
        if total > MAX_UPLOAD { return Err(ApiError::new(StatusCode::PAYLOAD_TOO_LARGE, "files.too_large")); }
        file.write_all(&chunk).await.map_err(io_error)?;
    }
    file.sync_all().await.map_err(io_error)?;
    drop(file);
    // Hard-linking creates the final name only when absent; it cannot overwrite.
    // Both paths are on the same filesystem, even when on a different drive.
    tokio::fs::hard_link(&temp, &target).await.map_err(io_error)?;
    drop(guard);
    Ok(Json(json!({"uploaded": true, "bytes": total})))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_traversal_and_absolute_paths() {
        for input in ["../x", "/etc", "a/../b", "C:\\Windows", "a\\b"] {
            assert!(relative_path(input).is_err(), "{input}");
        }
        assert!(relative_path("models/qwen").is_ok());
        assert!(relative_path("").is_ok());
    }
    #[test]
    fn rejects_unsafe_names() {
        for input in ["..", ".", "a/b", "a\\b", "C:", "CON.txt", "name.", "bad\nname", " spaced"] {
            assert!(child_name(input).is_err(), "{input:?}");
        }
        assert!(child_name("model-v1.gguf").is_ok());
    }
    #[test]
    fn disallows_symlink_escape() {
        let root = std::env::temp_dir().join(format!("vesper-files-{}", Uuid::new_v4()));
        std::fs::create_dir(&root).unwrap();
        let root = root.canonicalize().unwrap();
        std::fs::create_dir(root.join("safe")).unwrap();
        assert!(inside(&root, "safe").is_ok_and(|path| path.starts_with(&root)));
        #[cfg(unix)]
        { std::os::unix::fs::symlink(std::env::temp_dir(), root.join("escape")).unwrap();
          assert!(inside(&root, "escape").is_err()); }
        #[cfg(windows)]
        { if std::os::windows::fs::symlink_dir(std::env::temp_dir(), root.join("escape")).is_ok() {
              assert!(inside(&root, "escape").is_err());
          }
        }
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn authenticated_file_operations_are_isolated_and_do_not_overwrite() {
        use axum::body::{to_bytes, Body};
        use axum::http::Request;
        use std::sync::Arc;
        use tower::ServiceExt;

        let db = crate::db::testing::TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'first', 0), (2, 'second', 0)").await;
        let owner = crate::core::sessions::create(&db.pool, 1, "app", None, None).await.unwrap();
        let other = crate::core::sessions::create(&db.pool, 2, "app", None, None).await.unwrap();
        let extension = crate::core::sessions::create(&db.pool, 1, "extension", None, None).await.unwrap();
        let hub: Arc<crate::core::hub::Hub> = Default::default();
        let state = AppState {
            db: db.pool.clone(),
            pi: Arc::new(crate::pi::PiManager::new(
                db.pool.clone(), std::env::temp_dir(), std::env::temp_dir(), hub.clone(),
            )),
            system_token_hash: Arc::from("unused"),
            hub,
        };
        let app = FilesFeature.routes().with_state(state.clone());
        let base = std::env::temp_dir().join(format!("vesper-files-api-{}", Uuid::new_v4()));
        std::fs::create_dir_all(base.join("source")).unwrap();
        std::fs::create_dir_all(base.join("target")).unwrap();
        std::fs::write(base.join("source").join("original.txt"), b"original").unwrap();
        let source = base.join("source").canonicalize().unwrap();
        let target = base.join("target").canonicalize().unwrap();
        persist_roots(&state, 1, &[
            Root { id: "src".into(), name: "Source".into(), path: source.to_string_lossy().into_owned() },
            Root { id: "dst".into(), name: "Target".into(), path: target.to_string_lossy().into_owned() },
        ]).await.unwrap();

        let request = |method: &str, url: &str, token: Option<&str>, body: Body| {
            let mut builder = Request::builder().method(method).uri(url);
            if let Some(token) = token { builder = builder.header("authorization", format!("Bearer {token}")); }
            builder.header("content-type", "application/json").body(body).unwrap()
        };
        let send = |method: &str, url: &str, token: Option<&str>, data: serde_json::Value| {
            request(method, url, token, Body::from(data.to_string()))
        };
        assert_eq!(app.clone().oneshot(request("GET", "/files/roots", None, Body::empty())).await.unwrap().status(), StatusCode::UNAUTHORIZED);
        assert_eq!(app.clone().oneshot(request("GET", "/files/roots", Some(&extension.token), Body::empty())).await.unwrap().status(), StatusCode::FORBIDDEN);
        let second = app.clone().oneshot(request("GET", "/files/roots", Some(&other.token), Body::empty())).await.unwrap();
        assert_eq!(second.status(), StatusCode::OK);
        let json: serde_json::Value = serde_json::from_slice(&to_bytes(second.into_body(), 65536).await.unwrap()).unwrap();
        assert!(!json["roots"].as_array().unwrap().iter().any(|r| r["id"] == "src"));
        assert_eq!(app.clone().oneshot(request("GET", "/files/list?root=src", Some(&other.token), Body::empty())).await.unwrap().status(), StatusCode::NOT_FOUND);

        let listed = app.clone().oneshot(request("GET", "/files/list?root=src", Some(&owner.token), Body::empty())).await.unwrap();
        assert_eq!(listed.status(), StatusCode::OK);
        let listed: serde_json::Value = serde_json::from_slice(&to_bytes(listed.into_body(), 65536).await.unwrap()).unwrap();
        assert_eq!(listed["entries"][0]["name"], "original.txt");
        assert_eq!(app.clone().oneshot(request("GET", "/files/list?root=src&path=..%2Ftarget", Some(&owner.token), Body::empty())).await.unwrap().status(), StatusCode::BAD_REQUEST);

        let make = send("POST", "/files/mkdir", Some(&owner.token), json!({"root":"src","name":"new-folder"}));
        assert_eq!(app.clone().oneshot(make).await.unwrap().status(), StatusCode::OK);
        assert!(source.join("new-folder").is_dir());

        let upload_url = "/files/upload?root=src&name=test.bin";
        assert_eq!(app.clone().oneshot(request("POST", upload_url, Some(&owner.token), Body::from(b"test bytes".as_slice()))).await.unwrap().status(), StatusCode::OK);
        assert_eq!(std::fs::read(source.join("test.bin")).unwrap(), b"test bytes");
        assert_eq!(app.clone().oneshot(request("POST", upload_url, Some(&owner.token), Body::from("overwrite"))).await.unwrap().status(), StatusCode::CONFLICT);
        assert_eq!(std::fs::read(source.join("test.bin")).unwrap(), b"test bytes");

        let fetched = app.clone().oneshot(request("GET", "/files/download?root=src&path=test.bin", Some(&owner.token), Body::empty())).await.unwrap();
        assert_eq!(fetched.status(), StatusCode::OK);
        assert_eq!(&to_bytes(fetched.into_body(), 65536).await.unwrap()[..], b"test bytes");

        let copy = send("POST", "/files/transfer", Some(&owner.token), json!({
            "root":"src","path":"test.bin","to_root":"dst","move_file":false
        }));
        assert_eq!(app.clone().oneshot(copy).await.unwrap().status(), StatusCode::OK);
        assert_eq!(std::fs::read(target.join("test.bin")).unwrap(), b"test bytes");
        let copy_again = send("POST", "/files/transfer", Some(&owner.token), json!({
            "root":"src","path":"test.bin","to_root":"dst","move_file":false
        }));
        assert_eq!(app.clone().oneshot(copy_again).await.unwrap().status(), StatusCode::CONFLICT);

        let renamed = send("POST", "/files/rename", Some(&owner.token), json!({
            "root":"src","path":"original.txt","name":"renamed.txt"
        }));
        assert_eq!(app.clone().oneshot(renamed).await.unwrap().status(), StatusCode::OK);
        assert!(source.join("renamed.txt").is_file());
        assert!(!source.join("original.txt").exists());

        let remove = app.clone().oneshot(request("DELETE", "/files/roots/src", Some(&owner.token), Body::empty())).await.unwrap();
        assert_eq!(remove.status(), StatusCode::OK);
        assert_eq!(app.oneshot(request("GET", "/files/list?root=src", Some(&owner.token), Body::empty())).await.unwrap().status(), StatusCode::NOT_FOUND);
        db.close().await;
        std::fs::remove_dir_all(base).unwrap();
    }
}
