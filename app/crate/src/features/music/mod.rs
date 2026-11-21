// Music tab (Aurora's musica): the person's music folder on this machine,
// its tracks with their tags (read with lofty, cached by size + mtime),
// streamed to the browser (Range requests: seeking works), cover art (the
// file's own picture, else cover.jpg / folder.jpg next to it) and tag
// editing. Playback is the browser's: it works from any device. Mirror of
// ui/src/modules/music/. Routes under /api/music/.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use axum::body::Body;
use axum::extract::{Query, Request, State};
use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use lofty::prelude::*;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tower::ServiceExt;

use crate::api::ApiError;
use crate::core::auth::{AuthError, LOGIN_CLIENTS};
use crate::core::sessions::Caller;
use crate::core::{now_ms, paths};
use crate::features::Feature;
use crate::state::AppState;

pub struct MusicFeature;

impl MusicFeature {
    pub fn new() -> Self {
        Self
    }
}

impl Feature for MusicFeature {
    fn id(&self) -> &'static str {
        "music"
    }

    fn routes(&self) -> Router<AppState> {
        Router::new()
            .route("/music/config", get(config).put(set_config))
            .route("/music/folders", get(browse_folders))
            .route("/music/library", get(library))
            .route("/music/file", get(file))
            .route("/music/art", get(art))
            .route("/music/tags", axum::routing::put(set_tags))
            .route("/music/action", axum::routing::post(action))
            .route("/music/file/delete", axum::routing::post(delete_file))
            .route("/music/folder/delete", axum::routing::post(delete_folder))
            .route("/music/state", get(read_state).put(write_state))
            .route("/music/cues", get(read_cues).put(write_cues))
    }
}

const EXTENSIONS: [&str; 8] = ["mp3", "flac", "m4a", "wav", "ogg", "opus", "webm", "aac"];
const COVERS: [&str; 6] = [
    "cover.jpg",
    "cover.jpeg",
    "cover.png",
    "folder.jpg",
    "folder.jpeg",
    "folder.png",
];
const SETTING: &str = "music.root";

fn is_music(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()))
}

/// The person's music folder: the one they chose, else ~/Music.
pub(crate) async fn root(state: &AppState, user_id: i64) -> Result<Option<PathBuf>, ApiError> {
    let chosen: Option<(String,)> = sqlx::query_as(
        "SELECT json_extract(value, '$') FROM user_settings WHERE user_id = ? AND key = ?",
    )
    .bind(user_id)
    .bind(SETTING)
    .fetch_optional(&state.db)
    .await?;
    let dir = chosen
        .map(|(p,)| PathBuf::from(p))
        .or_else(|| paths::home_dir().map(|h| h.join("Music")));
    Ok(dir
        .filter(|d| d.is_dir())
        .and_then(|d| d.canonicalize().ok()))
}

fn person(caller: &Caller) -> Result<(), ApiError> {
    if LOGIN_CLIENTS.contains(&caller.client.as_str()) {
        Ok(())
    } else {
        Err(AuthError::Forbidden.into())
    }
}

/// A track named by the client: relative, inside the folder (links resolved), music.
fn track(root: &Path, rel: &str) -> Result<PathBuf, ApiError> {
    let not_found = || ApiError::new(StatusCode::NOT_FOUND, "music.not_found");
    let path = root.join(rel).canonicalize().map_err(|_| not_found())?;
    if !path.starts_with(root) || !path.is_file() || !is_music(&path) {
        return Err(not_found());
    }
    Ok(path)
}

async fn config(State(state): State<AppState>, caller: Caller) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    Ok(Json(json!({ "root": root(&state, caller.user_id).await? })))
}

/// Expand local paths. This Linux/WSL-only compatibility conversion accepts
/// Windows drive paths typed by the user, mapping C:\Music to /mnt/c/Music.
/// The final canonicalization still verifies the destination is a directory.
fn folder_path(input: &str) -> PathBuf {
    let raw = input.trim();
    if raw == "~" {
        return paths::home_dir().unwrap_or_else(|| PathBuf::from(raw));
    }
    if let Some(relative) = raw.strip_prefix("~/").or_else(|| raw.strip_prefix("~\\")) {
        return paths::home_dir().unwrap_or_default().join(relative);
    }
    // Native Windows never takes this Linux-only branch or wakes a WSL distro.
    if cfg!(unix) && std::env::var_os("WSL_DISTRO_NAME").is_some() {
        let bytes = raw.as_bytes();
        if bytes.len() >= 3 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':'
            && (bytes[2] == b'\\' || bytes[2] == b'/')
        {
            let drive = (bytes[0] as char).to_ascii_lowercase();
            let relative = raw[3..].replace('\\', "/");
            return PathBuf::from(format!("/mnt/{drive}")).join(relative);
        }
    }
    PathBuf::from(raw)
}

// Browse directories on the machine running the Rust backend. Browsers cannot
// reveal an absolute folder path via <input webkitdirectory>, so the folder
// picker must use this local, authenticated API instead of file uploads.
#[derive(Deserialize)]
struct FolderQuery {
    path: Option<String>,
}

fn directory_entries(dir: &Path) -> Result<Vec<Value>, ApiError> {
    let mut entries = std::fs::read_dir(dir)
        .map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "music.bad_folder"))?
        .filter_map(Result::ok)
        .filter(|entry| entry.path().is_dir())
        .map(|entry| {
            let name = entry.file_name().to_string_lossy().into_owned();
            let path = entry.path().display().to_string();
            (name, path)
        })
        .collect::<Vec<_>>();
    entries.sort_by(|a, b| a.0.to_lowercase().cmp(&b.0.to_lowercase()));
    Ok(entries.into_iter().take(300).map(|(name, path)| json!({"name": name, "path": path})).collect())
}

fn folder_places() -> Vec<Value> {
    let mut places = Vec::new();
    let mut add = |name: String, dir: PathBuf| {
        if dir.is_dir() && !places.iter().any(|place: &Value| place["path"] == dir.display().to_string()) {
            places.push(json!({"name": name, "path": dir.display().to_string()}));
        }
    };
    if let Some(home) = paths::home_dir() {
        add("home".to_owned(), home.clone());
        add("music".to_owned(), home.join("Music"));
    }
    if cfg!(windows) {
        for letter in b'A'..=b'Z' {
            let drive = format!("{}:\\", letter as char);
            add(drive.clone(), PathBuf::from(drive));
        }
    } else {
        add("filesystem".to_owned(), PathBuf::from("/"));
        add("mnt".to_owned(), PathBuf::from("/mnt"));
        // WSL mounts Windows volumes here; exposing these shortcuts makes
        // Windows music accessible while Rust continues running in Linux.
        for letter in b'a'..=b'z' {
            let dir = PathBuf::from(format!("/mnt/{}", letter as char));
            add(format!("{}:", (letter as char).to_ascii_uppercase()), dir);
        }
    }
    places
}

async fn browse_folders(
    caller: Caller,
    Query(query): Query<FolderQuery>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let default = paths::home_dir()
        .filter(|p| p.is_dir())
        .unwrap_or_else(|| if cfg!(windows) { PathBuf::from("C:\\") } else { PathBuf::from("/") });
    let chosen = query.path.as_deref().filter(|s| !s.trim().is_empty());
    let requested = chosen.map(folder_path).unwrap_or(default);
    if !requested.is_absolute() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "music.bad_folder"));
    }
    let dir = requested.canonicalize()
        .ok()
        .filter(|p| p.is_dir())
        .ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "music.bad_folder"))?;
    let parent = dir.parent().map(|p| p.display().to_string());
    let folders = directory_entries(&dir)?;
    Ok(Json(json!({
        "path": dir.display().to_string(),
        "parent": parent,
        "folders": folders,
        "places": folder_places(),
    })))
}

#[derive(Deserialize)]
struct RootBody {
    path: String,
}

async fn set_config(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<RootBody>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let dir = folder_path(&body.path)
        .canonicalize()
        .ok()
        .filter(|d| d.is_dir())
        .ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "music.bad_folder"))?;
    sqlx::query("INSERT INTO user_settings (user_id, key, value, updated_at) VALUES (?, ?, json_quote(?), ?) ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
        .bind(caller.user_id).bind(SETTING).bind(dir.display().to_string()).bind(now_ms()).execute(&state.db).await?;
    state
        .hub
        .publish(caller.user_id, json!({ "type": "music_changed" }));
    Ok(Json(json!({ "root": dir })))
}

#[derive(Clone, serde::Serialize, Deserialize)]
struct Tags {
    title: Option<String>,
    artist: Option<String>,
    album: Option<String>,
    genre: Option<String>,
    track: Option<u32>,
    year: Option<u16>,
    seconds: u64,
    picture: bool,
}

type Cache = HashMap<PathBuf, (u64, i64, Tags)>;

/// Tags by path + size + mtime, kept in `<data>/cache/music-tags.json` so a
/// restart does not read a big library again.
fn cache() -> &'static Mutex<Cache> {
    static CACHE: OnceLock<Mutex<Cache>> = OnceLock::new();
    CACHE.get_or_init(|| {
        let saved = std::fs::read(cache_file())
            .ok()
            .and_then(|b| serde_json::from_slice::<Vec<(PathBuf, u64, i64, Tags)>>(&b).ok())
            .unwrap_or_default();
        Mutex::new(
            saved
                .into_iter()
                .map(|(p, s, m, t)| (p, (s, m, t)))
                .collect(),
        )
    })
}

fn cache_file() -> PathBuf {
    paths::data_dir().join("cache").join("music-tags.json")
}

fn save_cache() {
    let list: Vec<(PathBuf, u64, i64, Tags)> = cache()
        .lock()
        .unwrap()
        .iter()
        .map(|(p, (s, m, t))| (p.clone(), *s, *m, t.clone()))
        .collect();
    let file = cache_file();
    if let Some(dir) = file.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let _ = std::fs::write(&file, serde_json::to_vec(&list).unwrap_or_default());
}

/// A file's tags: from the cache while its size and mtime match, else read with lofty.
fn read_tags(path: &Path) -> Tags {
    let meta = std::fs::metadata(path).ok();
    let size = meta.as_ref().map_or(0, |m| m.len());
    let mtime = meta
        .and_then(|m| m.modified().ok())
        .and_then(|m| m.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_millis() as i64);
    if let Some((s, m, tags)) = cache().lock().unwrap().get(path) {
        if *s == size && *m == mtime {
            return tags.clone();
        }
    }
    let empty = Tags {
        title: None,
        artist: None,
        album: None,
        genre: None,
        track: None,
        year: None,
        seconds: 0,
        picture: false,
    };
    let tags = match lofty::read_from_path(path) {
        Ok(file) => {
            let seconds = file.properties().duration().as_secs();
            match file.primary_tag().or_else(|| file.first_tag()) {
                Some(tag) => Tags {
                    title: tag.title().map(|t| t.into_owned()),
                    artist: tag.artist().map(|t| t.into_owned()),
                    album: tag.album().map(|t| t.into_owned()),
                    genre: tag.genre().map(|t| t.into_owned()),
                    track: tag.track(),
                    year: tag.date().map(|d| d.year),
                    seconds,
                    picture: tag.picture_count() > 0,
                },
                None => Tags { seconds, ..empty },
            }
        }
        Err(_) => empty,
    };
    cache()
        .lock()
        .unwrap()
        .insert(path.to_path_buf(), (size, mtime, tags.clone()));
    tags
}

/// Every music file under the folder (links not followed), sorted. Only the
/// folder listing: fast even for a big library on a slow disk.
pub fn files(root: &Path) -> Vec<PathBuf> {
    let mut found = vec![];
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        for entry in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
            let path = entry.path();
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            if kind.is_symlink() || entry.file_name().to_string_lossy().starts_with('.') {
                continue;
            }
            if kind.is_dir() {
                stack.push(path);
            } else if is_music(&path) {
                found.push(path);
            }
        }
    }
    found.sort();
    found
}

fn entry(root: &Path, path: &Path, tags: Option<&Tags>) -> Value {
    let rel = path
        .strip_prefix(root)
        .unwrap_or(path)
        .to_string_lossy()
        .replace('\\', "/");
    let folder = Path::new(&rel)
        .parent()
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_default();
    let t = |f: fn(&Tags) -> Value| tags.map_or(Value::Null, f);
    json!({
        "path": rel, "folder": folder, "name": path.file_name().map(|n| n.to_string_lossy().into_owned()),
        "title": t(|x| json!(x.title)), "artist": t(|x| json!(x.artist)), "album": t(|x| json!(x.album)), "genre": t(|x| json!(x.genre)),
        "track": t(|x| json!(x.track)), "year": t(|x| json!(x.year)), "seconds": t(|x| json!(x.seconds)), "picture": tags.is_some_and(|x| x.picture),
    })
}

/// The tag reading going on for a folder: how far it is.
struct Scan {
    done: std::sync::Arc<std::sync::atomic::AtomicUsize>,
    total: usize,
    finished: bool,
}

fn scans() -> &'static Mutex<HashMap<PathBuf, Scan>> {
    static SCANS: OnceLock<Mutex<HashMap<PathBuf, Scan>>> = OnceLock::new();
    SCANS.get_or_init(Default::default)
}

const SCAN_THREADS: usize = 8;

/// Reads (or checks) every file's tags in the background, a few threads at
/// once; once per folder and process, again when new files appear. Tells
/// the person's devices when it is done.
fn start_scan(state: &AppState, user_id: i64, root: &Path, files: Vec<PathBuf>, missing: usize) {
    let mut all = scans().lock().unwrap();
    let running = all.get(root).is_some_and(|s| !s.finished);
    let checked = all
        .get(root)
        .is_some_and(|s| s.finished && s.total == files.len());
    if running || (checked && missing == 0) {
        return;
    }
    let done = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
    all.insert(
        root.to_path_buf(),
        Scan {
            done: done.clone(),
            total: files.len(),
            finished: false,
        },
    );
    drop(all);
    let (hub, root) = (state.hub.clone(), root.to_path_buf());
    tokio::task::spawn_blocking(move || {
        let chunk = files.len().div_ceil(SCAN_THREADS).max(1);
        std::thread::scope(|scope| {
            for part in files.chunks(chunk) {
                let done = done.clone();
                scope.spawn(move || {
                    for path in part {
                        read_tags(path);
                        done.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                    }
                });
            }
        });
        save_cache();
        if let Some(scan) = scans().lock().unwrap().get_mut(&root) {
            scan.finished = true;
        }
        hub.publish(user_id, json!({ "type": "music_changed" }));
    });
}

/// The tracks at once — tags from the cache, the rest as file names while
/// they are read in the background (`scanning`: how far).
async fn library(State(state): State<AppState>, caller: Caller) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let Some(dir) = root(&state, caller.user_id).await? else {
        return Ok(Json(
            json!({ "root": null, "tracks": [], "scanning": null }),
        ));
    };
    let found = tokio::task::spawn_blocking({
        let dir = dir.clone();
        move || files(&dir)
    })
    .await
    .map_err(ApiError::internal)?;
    let (tracks, missing) = {
        let cached = cache().lock().unwrap();
        let tracks: Vec<Value> = found
            .iter()
            .map(|p| entry(&dir, p, cached.get(p).map(|(_, _, t)| t)))
            .collect();
        let missing = found.iter().filter(|p| !cached.contains_key(*p)).count();
        (tracks, missing)
    };
    start_scan(&state, caller.user_id, &dir, found, missing);
    let scanning = scans().lock().unwrap().get(&dir).filter(|s| !s.finished).map(|s| json!({ "done": s.done.load(std::sync::atomic::Ordering::Relaxed), "total": s.total }));
    Ok(Json(
        json!({ "root": dir, "tracks": tracks, "scanning": scanning }),
    ))
}

#[derive(Deserialize)]
struct PathQuery {
    path: String,
}

/// The audio itself, with Range support (tower-http's ServeFile).
async fn file(
    State(state): State<AppState>,
    caller: Caller,
    Query(q): Query<PathQuery>,
    request: Request,
) -> Result<Response, ApiError> {
    person(&caller)?;
    let dir = root(&state, caller.user_id)
        .await?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "music.no_folder"))?;
    let path = track(&dir, &q.path)?;
    let served = tower_http::services::ServeFile::new(path)
        .oneshot(request)
        .await
        .map_err(ApiError::internal)?;
    Ok(served.map(Body::new))
}

fn picture_of(path: &Path) -> Option<(Vec<u8>, String)> {
    if let Ok(file) = lofty::read_from_path(path) {
        if let Some(pic) = file
            .primary_tag()
            .or_else(|| file.first_tag())
            .and_then(|t| t.pictures().first())
        {
            let mime = pic
                .mime_type()
                .map_or("image/jpeg".to_owned(), |m| m.as_str().to_owned());
            return Some((pic.data().to_vec(), mime));
        }
    }
    let folder = path.parent()?;
    COVERS
        .iter()
        .map(|n| folder.join(n))
        .find(|p| p.is_file())
        .and_then(|p| {
            let mime = if p.extension().is_some_and(|e| e == "png") {
                "image/png"
            } else {
                "image/jpeg"
            };
            Some((std::fs::read(p).ok()?, mime.to_owned()))
        })
}

async fn art(
    State(state): State<AppState>,
    caller: Caller,
    Query(q): Query<PathQuery>,
) -> Result<Response, ApiError> {
    person(&caller)?;
    let dir = root(&state, caller.user_id)
        .await?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "music.no_folder"))?;
    let path = track(&dir, &q.path)?;
    let (bytes, mime) = tokio::task::spawn_blocking(move || picture_of(&path))
        .await
        .map_err(ApiError::internal)?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "music.no_art"))?;
    // Only images: the mime type a file declares is never trusted as-is.
    let mime = if mime == "image/png" || mime == "image/webp" || mime == "image/gif" {
        mime
    } else {
        "image/jpeg".to_owned()
    };
    Ok((
        [
            (header::CONTENT_TYPE, mime),
            (header::CACHE_CONTROL, "private, max-age=3600".to_owned()),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff".to_owned()),
        ],
        bytes,
    )
        .into_response())
}

#[derive(Deserialize)]
struct TagsBody {
    path: String,
    title: Option<String>,
    artist: Option<String>,
    album: Option<String>,
    genre: Option<String>,
    track: Option<u32>,
}

/// Writes the tags the person changed (an empty text removes that tag).
async fn set_tags(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<TagsBody>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let dir = root(&state, caller.user_id)
        .await?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "music.no_folder"))?;
    let path = track(&dir, &body.path)?;
    let saved = path.clone();
    tokio::task::spawn_blocking(move || -> Result<(), String> {
        let mut file = lofty::read_from_path(&path).map_err(|e| e.to_string())?;
        if file.primary_tag().is_none() {
            let kind = file.primary_tag_type();
            file.insert_tag(lofty::tag::Tag::new(kind));
        }
        let tag = file.primary_tag_mut().ok_or("music.no_tag")?;
        let text = |value: Option<String>, set: &mut dyn FnMut(Option<String>)| {
            if let Some(v) = value {
                set(Some(v.trim().to_owned()).filter(|v| !v.is_empty()))
            }
        };
        text(body.title, &mut |v| match v {
            Some(v) => tag.set_title(v),
            None => tag.remove_title(),
        });
        text(body.artist, &mut |v| match v {
            Some(v) => tag.set_artist(v),
            None => tag.remove_artist(),
        });
        text(body.album, &mut |v| match v {
            Some(v) => tag.set_album(v),
            None => tag.remove_album(),
        });
        text(body.genre, &mut |v| match v {
            Some(v) => tag.set_genre(v),
            None => tag.remove_genre(),
        });
        if let Some(n) = body.track {
            tag.set_track(n);
        }
        file.save_to_path(&path, lofty::config::WriteOptions::default())
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(ApiError::internal)?
    .map_err(|e| {
        ApiError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            format!("music.tags_failed: {e}"),
        )
    })?;
    // The listing reads tags from the cache: refresh this file's entry now (its
    // size / mtime changed), or the old tags would show until a restart.
    tokio::task::spawn_blocking(move || {
        read_tags(&saved);
        save_cache();
    })
    .await
    .map_err(ApiError::internal)?;
    state
        .hub
        .publish(caller.user_id, json!({ "type": "music_changed" }));
    Ok(Json(json!({ "ok": true })))
}

/// A folder named by the client, inside the music folder ("" = the folder itself).
fn folder(root: &Path, rel: &str) -> Result<PathBuf, ApiError> {
    let rel = rel.trim_matches('/');
    if rel.is_empty() {
        return Ok(root.to_path_buf());
    }
    let path = root
        .join(rel)
        .canonicalize()
        .map_err(|_| ApiError::new(StatusCode::NOT_FOUND, "music.not_found"))?;
    if !path.starts_with(root) || !path.is_dir() {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "music.not_found"));
    }
    Ok(path)
}

/// A folder the person may delete: inside the music folder, never the folder itself.
fn deletable_folder(root: &Path, rel: &str) -> Result<PathBuf, ApiError> {
    let target = folder(root, rel)?;
    if target == root {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "music.root_stays"));
    }
    Ok(target)
}

#[derive(Deserialize)]
struct ActionBody {
    action: String,
    paths: Vec<String>,
    #[serde(default)]
    destination: String,
}

/// Moves or copies tracks into a folder of the library; a name already there is never overwritten.
async fn action(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<ActionBody>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    if !matches!(body.action.as_str(), "move" | "copy")
        || body.paths.is_empty()
        || body.paths.len() > 500
    {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "music.bad_action"));
    }
    let dir = root(&state, caller.user_id)
        .await?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "music.no_folder"))?;
    let target = folder(&dir, &body.destination)?;
    let copy = body.action == "copy";
    let paths = body.paths;
    let (done, failed) =
        tokio::task::spawn_blocking(move || move_or_copy(&dir, &target, &paths, copy))
            .await
            .map_err(ApiError::internal)?;
    state
        .hub
        .publish(caller.user_id, json!({ "type": "music_changed" }));
    Ok(Json(json!({ "done": done, "failed": failed })))
}

/// Moves (or copies) tracks of the library into `target`; a name already
/// there is never overwritten. How many were done, and the ones that were not.
fn move_or_copy(root: &Path, target: &Path, paths: &[String], copy: bool) -> (usize, Vec<String>) {
    let (mut done, mut failed) = (0, vec![]);
    for rel in paths {
        let outcome = track(root, rel).and_then(|from| {
            let to = target.join(from.file_name().unwrap_or_default());
            if to.exists() {
                return Err(ApiError::new(StatusCode::CONFLICT, "music.exists"));
            }
            let io = if copy {
                std::fs::copy(&from, &to).map(|_| ())
            } else {
                std::fs::rename(&from, &to).or_else(|_| {
                    std::fs::copy(&from, &to).and_then(|_| std::fs::remove_file(&from))
                })
            };
            io.map_err(|e| {
                ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, format!("music.io: {e}"))
            })
        });
        match outcome {
            Ok(()) => done += 1,
            Err(_) => failed.push(rel.clone()),
        }
    }
    (done, failed)
}

/// Deleted music waits in vesper's trash (`<data>/trash/<user>/music/`), never gone at once.
pub(crate) fn to_trash(user_id: i64, path: &Path) -> Result<PathBuf, ApiError> {
    move_to(
        &paths::data_dir()
            .join("trash")
            .join(user_id.to_string())
            .join("music"),
        path,
    )
}

/// Moves a file or a folder into `trash`, under a name of its own.
fn move_to(trash: &Path, path: &Path) -> Result<PathBuf, ApiError> {
    std::fs::create_dir_all(trash).map_err(ApiError::internal)?;
    let name = format!(
        "{}-{}",
        now_ms(),
        path.file_name().unwrap_or_default().to_string_lossy()
    );
    let to = trash.join(name);
    std::fs::rename(path, &to)
        .or_else(|_| {
            if path.is_dir() {
                Err(std::io::Error::other("a folder on another disk"))
            } else {
                std::fs::copy(path, &to).and_then(|_| std::fs::remove_file(path))
            }
        })
        .map_err(|e| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, format!("music.io: {e}")))?;
    Ok(to)
}

#[derive(Deserialize)]
struct PathBody {
    path: String,
}

async fn delete_file(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<PathBody>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let dir = root(&state, caller.user_id)
        .await?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "music.no_folder"))?;
    let to = to_trash(caller.user_id, &track(&dir, &body.path)?)?;
    state
        .hub
        .publish(caller.user_id, json!({ "type": "music_changed" }));
    Ok(Json(json!({ "trash": to })))
}

async fn delete_folder(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<PathBody>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let dir = root(&state, caller.user_id)
        .await?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "music.no_folder"))?;
    let to = to_trash(caller.user_id, &deletable_folder(&dir, &body.path)?)?;
    state
        .hub
        .publish(caller.user_id, json!({ "type": "music_changed" }));
    Ok(Json(json!({ "trash": to })))
}

const CUES_PREFIX: &str = "music.cues.";
const CUES_MAX_COUNT: usize = 250;
const CUES_MAX_BYTES: usize = 64 * 1024;
const CUE_MAX_SECONDS: f64 = 86_400.0;

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
struct Cue {
    id: String,
    start: f64,
    end: f64,
    label: Option<String>,
}

#[derive(Debug, Deserialize)]
struct CueInput {
    #[serde(default)]
    id: Option<String>,
    start: f64,
    end: f64,
    #[serde(default)]
    label: Option<String>,
}

#[derive(Deserialize)]
struct CuesBody {
    path: String,
    cues: Vec<CueInput>,
}

/// Each track has an independent, per-user setting; saving cues cannot overwrite player preferences.
fn cue_setting(path: &Path) -> String {
    let path = path.to_string_lossy();
    let digest = Sha256::digest(path.as_bytes());
    let hash = digest
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>();
    format!("{CUES_PREFIX}{hash}")
}

/// Normalize intervals before they are persisted or sent back to the client.
fn normalize_cues(inputs: Vec<CueInput>) -> Result<Vec<Cue>, &'static str> {
    if inputs.len() > CUES_MAX_COUNT {
        return Err("too_many_cues");
    }
    let mut ids = std::collections::HashSet::new();
    let mut cues = Vec::with_capacity(inputs.len());
    for input in inputs {
        if !input.start.is_finite()
            || !input.end.is_finite()
            || input.start < 0.0
            || input.end <= input.start
            || input.end > CUE_MAX_SECONDS
        {
            return Err("bad_cue_range");
        }
        let id = input.id.unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
        let id = id.trim().to_owned();
        if id.is_empty() || id.chars().count() > 80 || !ids.insert(id.clone()) {
            return Err("bad_cue_id");
        }
        let label = input
            .label
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty());
        if label
            .as_ref()
            .is_some_and(|value| value.chars().count() > 120)
        {
            return Err("bad_cue_label");
        }
        cues.push(Cue {
            id,
            start: input.start,
            end: input.end,
            label,
        });
    }
    cues.sort_by(|a, b| a.start.total_cmp(&b.start));
    Ok(cues)
}

/// Read a track's cue intervals. The track must belong to the caller's music library.
async fn read_cues(
    State(state): State<AppState>,
    caller: Caller,
    Query(q): Query<PathQuery>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let dir = root(&state, caller.user_id)
        .await?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "music.no_folder"))?;
    let path = track(&dir, &q.path)?;
    let key = cue_setting(&path);
    let row: Option<(String,)> =
        sqlx::query_as("SELECT value FROM user_settings WHERE user_id = ? AND key = ?")
            .bind(caller.user_id)
            .bind(key)
            .fetch_optional(&state.db)
            .await?;
    let cues = row
        .and_then(|(value,)| serde_json::from_str::<Vec<Cue>>(&value).ok())
        .unwrap_or_default();
    Ok(Json(json!({ "path": q.path, "cues": cues })))
}

/// Replace just this track's cues after validating the path and every interval.
async fn write_cues(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<CuesBody>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let dir = root(&state, caller.user_id)
        .await?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "music.no_folder"))?;
    let file = track(&dir, &body.path)?;
    let cues = normalize_cues(body.cues)
        .map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "music.bad_cues"))?;
    let encoded = serde_json::to_string(&cues).map_err(ApiError::internal)?;
    if encoded.len() > CUES_MAX_BYTES {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "music.bad_cues"));
    }
    let key = cue_setting(&file);
    sqlx::query(
        "INSERT INTO user_settings (user_id, key, value, updated_at) VALUES (?1, ?2, ?3, ?4)\n         ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    )
    .bind(caller.user_id).bind(key).bind(encoded).bind(now_ms())
    .execute(&state.db).await?;
    state.hub.publish(
        caller.user_id,
        json!({ "type": "music_cues_changed", "path": body.path }),
    );
    Ok(Json(json!({ "path": body.path, "cues": cues })))
}

const STATE_KEY: &str = "music.state";
const STATE_MAX_BYTES: usize = 512 * 1024;

/// The person's player state: favorites, where each track was left, view preferences.
async fn read_state(
    State(state): State<AppState>,
    caller: Caller,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let row: Option<(String,)> =
        sqlx::query_as("SELECT value FROM user_settings WHERE user_id = ? AND key = ?")
            .bind(caller.user_id)
            .bind(STATE_KEY)
            .fetch_optional(&state.db)
            .await?;
    Ok(Json(
        row.and_then(|(v,)| serde_json::from_str(&v).ok())
            .unwrap_or_else(|| json!({})),
    ))
}

/// Merges keys into the state (a null value removes the key).
async fn write_state(
    State(state): State<AppState>,
    caller: Caller,
    Json(patch): Json<Value>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    if !patch.is_object() || patch.to_string().len() > STATE_MAX_BYTES {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "music.bad_state"));
    }
    sqlx::query(
        "INSERT INTO user_settings (user_id, key, value, updated_at) VALUES (?1, ?2, json_patch('{}', ?3), ?4)
         ON CONFLICT (user_id, key) DO UPDATE SET value = json_patch(value, ?3), updated_at = ?4",
    )
    .bind(caller.user_id).bind(STATE_KEY).bind(patch.to_string()).bind(now_ms())
    .execute(&state.db).await?;
    read_state(State(state), caller).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cue_input(start: f64, end: f64, id: &str) -> CueInput {
        CueInput {
            id: Some(id.to_owned()),
            start,
            end,
            label: None,
        }
    }

    #[test]
    fn cues_are_sorted_and_keep_ids() {
        let cues = normalize_cues(vec![
            cue_input(10.0, 12.0, "later"),
            cue_input(1.0, 3.0, "first"),
        ])
        .unwrap();
        assert_eq!(cues.len(), 2);
        assert_eq!(cues[0].id, "first");
        assert_eq!(cues[0].start, 1.0);
        assert_eq!(cues[1].id, "later");
    }

    #[test]
    fn cues_reject_invalid_ranges_and_duplicate_ids() {
        assert!(normalize_cues(vec![cue_input(2.0, 2.0, "zero")]).is_err());
        assert!(normalize_cues(vec![cue_input(-1.0, 2.0, "negative")]).is_err());
        assert!(normalize_cues(vec![
            cue_input(1.0, 3.0, "same"),
            cue_input(4.0, 5.0, "same")
        ])
        .is_err());
        assert!(normalize_cues(vec![cue_input(1.0, CUE_MAX_SECONDS + 1.0, "long")]).is_err());
    }

    #[test]
    fn cue_settings_are_separate_per_track() {
        let a = cue_setting(Path::new("Album/one.mp3"));
        let b = cue_setting(Path::new("Album/two.mp3"));
        assert!(a.starts_with(CUES_PREFIX));
        assert_ne!(a, b);
    }

    #[test]
    fn only_music_inside_the_folder() {
        let root = std::env::temp_dir().join(format!("vesper-music-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(root.join("Album")).unwrap();
        std::fs::write(root.join("Album").join("01 Song.mp3"), b"not really mp3").unwrap();
        std::fs::write(root.join("notes.txt"), b"x").unwrap();
        let root = root.canonicalize().unwrap();
        let found = files(&root);
        assert_eq!(found.len(), 1);
        let first = entry(&root, &found[0], None);
        assert_eq!(
            (
                first["path"].as_str(),
                first["folder"].as_str(),
                first["title"].is_null()
            ),
            (Some("Album/01 Song.mp3"), Some("Album"), true)
        );
        assert!(track(&root, "Album/01 Song.mp3").is_ok());
        assert!(track(&root, "notes.txt").is_err());
        assert!(track(&root, "../../etc/passwd").is_err());
        std::fs::remove_dir_all(root).unwrap();
    }

    fn temp(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("vesper-music-{name}-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir.canonicalize().unwrap()
    }

    fn ok<T>(result: Result<T, ApiError>) -> T {
        result.ok().expect("an ApiError")
    }

    #[test]
    fn move_and_copy_never_overwrite() {
        let root = temp("action");
        std::fs::create_dir_all(root.join("A")).unwrap();
        std::fs::create_dir_all(root.join("B")).unwrap();
        std::fs::write(root.join("A").join("one.mp3"), b"1").unwrap();
        std::fs::write(root.join("A").join("two.mp3"), b"2").unwrap();
        std::fs::write(root.join("B").join("two.mp3"), b"already").unwrap();
        let paths = ["A/one.mp3", "A/two.mp3", "A/missing.mp3", "../outside.mp3"].map(String::from);
        let (done, failed) = move_or_copy(&root, &ok(folder(&root, "B")), &paths, false);
        assert_eq!(
            (done, failed),
            (
                1,
                vec![
                    "A/two.mp3".to_owned(),
                    "A/missing.mp3".to_owned(),
                    "../outside.mp3".to_owned()
                ]
            )
        );
        assert!(
            root.join("B").join("one.mp3").is_file() && !root.join("A").join("one.mp3").exists(),
            "moved"
        );
        assert_eq!(
            std::fs::read(root.join("B").join("two.mp3")).unwrap(),
            b"already",
            "a name already there is kept"
        );
        let (done, _) = move_or_copy(
            &root,
            &ok(folder(&root, "")),
            &["A/two.mp3".to_owned()],
            true,
        );
        assert_eq!(done, 1);
        assert!(
            root.join("two.mp3").is_file() && root.join("A").join("two.mp3").is_file(),
            "copied, the original stays"
        );
        assert!(
            folder(&root, "..").is_err(),
            "never a folder outside the library"
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn deleting_goes_to_the_trash() {
        let (root, trash) = (temp("delete"), temp("trash"));
        std::fs::create_dir_all(root.join("Album").join("CD1")).unwrap();
        std::fs::write(root.join("Album").join("CD1").join("01.mp3"), b"x").unwrap();
        std::fs::write(root.join("single.mp3"), b"y").unwrap();
        let file = ok(move_to(&trash, &ok(track(&root, "single.mp3"))));
        assert!(!root.join("single.mp3").exists() && file.is_file() && file.starts_with(&trash));
        for rel in ["", "/", "..", "Album/CD1/01.mp3"] {
            assert!(
                deletable_folder(&root, rel).is_err(),
                "{rel:?} is not a folder that may go"
            );
        }
        let gone = ok(move_to(&trash, &ok(deletable_folder(&root, "Album"))));
        assert!(!root.join("Album").exists() && gone.join("CD1").join("01.mp3").is_file());
        std::fs::remove_dir_all(root).unwrap();
        std::fs::remove_dir_all(trash).unwrap();
    }
}
