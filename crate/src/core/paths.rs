// Where vesper keeps its data. Everything lives under one data dir so the
// whole install can move by setting VESPER_DATA_DIR.

use std::path::{Path, PathBuf};

use sqlx::SqlitePool;

/// `<vesper>` in dev builds: the folder that holds the crate.
fn dev_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).parent().expect("crate has a parent").to_path_buf()
}

pub fn data_dir() -> PathBuf {
    // ponytail: dev default is <vesper>/data next to the crate; a read-only
    // AppImage must set VESPER_DATA_DIR (packaging phase decides the default).
    std::env::var_os("VESPER_DATA_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| dev_root().join("data"))
}

/// Entry point of the TypeScript extension every vesper Pi loads.
pub fn pi_extension() -> PathBuf {
    // ponytail: dev default is <vesper>/pi-extension; packaging ships it next
    // to the binary and sets VESPER_PI_EXTENSION.
    std::env::var_os("VESPER_PI_EXTENSION").map(PathBuf::from).unwrap_or_else(|| {
        dev_root().join("pi-extension").join("vesper-session-control.ts")
    })
}

/// The built UI (`vite build` of `dev/`): `VESPER_UI_DIR`, dev default
/// `<vesper>/dev/dist`. Served by the backend when it exists (production);
/// in development Vite serves the UI on :1420 instead.
pub fn ui_dir() -> PathBuf {
    std::env::var_os("VESPER_UI_DIR").map(PathBuf::from).unwrap_or_else(|| dev_root().join("dev").join("dist"))
}

/// Where vesper listens (`VESPER_ADDR`, default loopback 127.0.0.1:7780).
pub fn listen_addr() -> std::net::SocketAddr {
    std::env::var("VESPER_ADDR")
        .ok()
        .and_then(|a| a.parse().ok())
        .unwrap_or_else(|| std::net::SocketAddr::from(([127, 0, 0, 1], 7780)))
}

/// How local processes (Pi and its extension) reach vesper: always over
/// loopback, even when vesper listens on every interface.
pub fn local_url() -> String {
    let addr = listen_addr();
    let host = if addr.ip().is_unspecified() || addr.ip().is_loopback() { "127.0.0.1".to_string() } else { addr.ip().to_string() };
    format!("http://{host}:{}", addr.port())
}

/// Pi's own home (auth, settings, models, extensions, SYSTEM.md, sessions
/// per folder): `PI_CODING_AGENT_DIR` as Pi reads it, else `~/.pi/agent`.
/// One Pi per OS account: vesper's profiles share it (the OS account is the
/// real boundary, anyone with a terminal on it runs the same Pi).
pub fn pi_home() -> PathBuf {
    std::env::var_os("PI_CODING_AGENT_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| home_dir().unwrap_or_default().join(".pi").join("agent"))
}

/// The person's home folder (HOME, or USERPROFILE on Windows).
pub fn home_dir() -> Option<PathBuf> {
    std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from)
}

pub fn secrets_dir() -> PathBuf {
    data_dir().join("secrets")
}

pub fn db_file() -> PathBuf {
    data_dir().join("db").join("vesper.db")
}

/// Where a user's processes (Pi, terminals) start: `users.workspace_root`,
/// or a per-user sandbox under the data dir, never vesper's own source tree.
/// Created if missing. `None` = the user does not exist.
pub async fn user_workspace(db: &SqlitePool, data_dir: &Path, user_id: i64) -> std::io::Result<Option<PathBuf>> {
    let row: Option<(Option<String>,)> = sqlx::query_as("SELECT workspace_root FROM users WHERE id = ?")
        .bind(user_id)
        .fetch_optional(db)
        .await
        .map_err(std::io::Error::other)?;
    let Some((root,)) = row else { return Ok(None) };
    let dir = root.map(PathBuf::from).unwrap_or_else(|| data_dir.join("workspaces").join(user_id.to_string()));
    std::fs::create_dir_all(&dir)?;
    Ok(Some(dir))
}

/// Where a chat's Pi works: the folder chosen for the chat, else the
/// person's default. A chosen folder is never created here (an unmounted
/// drive must not become an empty folder): missing = NotFound.
pub async fn workspace(db: &SqlitePool, data_dir: &Path, user_id: i64, chat_id: Option<&str>) -> std::io::Result<Option<PathBuf>> {
    if let Some(chat_id) = chat_id {
        let row: Option<(Option<String>,)> = sqlx::query_as("SELECT workspace FROM chats WHERE id = ? AND user_id = ?")
            .bind(chat_id)
            .bind(user_id)
            .fetch_optional(db)
            .await
            .map_err(std::io::Error::other)?;
        if let Some((Some(dir),)) = row {
            let dir = PathBuf::from(dir);
            if !dir.is_dir() {
                return Err(std::io::Error::new(std::io::ErrorKind::NotFound, format!("chat.workspace_missing: {}", dir.display())));
            }
            return Ok(Some(dir));
        }
    }
    user_workspace(db, data_dir, user_id).await
}
