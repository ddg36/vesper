// Where vesper keeps its data. Everything lives under one data dir so the
// whole install can move by setting VESPER_DATA_DIR.

use std::path::{Path, PathBuf};

use sqlx::SqlitePool;

/// The repository root above `app/crate` in development builds.
fn dev_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("crate has a parent")
        .parent()
        .expect("app has a parent")
        .to_path_buf()
}

pub fn data_dir() -> PathBuf {
    // ponytail: dev default is <vesper>/data next to the crate; a read-only
    // AppImage must set VESPER_DATA_DIR (packaging phase decides the default).
    std::env::var_os("VESPER_DATA_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| dev_root().join("users"))
}

/// Entry point of the TypeScript extension every vesper Pi loads.
pub fn pi_extension() -> PathBuf {
    // ponytail: dev default is <vesper>/pi-extension; packaging ships it next
    // to the binary and sets VESPER_PI_EXTENSION. The Windows .exe carries the
    // sources inside and unpacks them under the data dir instead.
    if let Some(path) = std::env::var_os("VESPER_PI_EXTENSION") {
        return PathBuf::from(path);
    }
    #[cfg(feature = "desktop")]
    return crate::core::assets::pi_extension_on_disk();
    #[cfg(not(feature = "desktop"))]
    return dev_root()
        .join("app")
        .join("pi-extension")
        .join("vesper-session-control.ts");
}

/// The built UI (`vite build` of `dev/`): `VESPER_UI_DIR`, dev default
/// `<vesper>/tmp/build/ui`. Served by the backend when it exists (production);
/// in development Vite serves the UI on :1420 instead.
pub fn ui_dir() -> PathBuf {
    std::env::var_os("VESPER_UI_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| dev_root().join("tmp").join("build").join("ui"))
}

/// User-selected application listener. `app.port` records the *running*
/// instance and must never be confused with this persistent preference.
pub fn app_addr_file() -> PathBuf { data_dir().join("app.addr") }

fn saved_app_addr(value: &str) -> Option<std::net::SocketAddr> {
    let value = value.trim();
    if let Ok(port) = value.parse::<u16>() {
        return (port > 1024).then(|| ([127, 0, 0, 1], port).into());
    }
    value.parse::<std::net::SocketAddr>().ok()
        .filter(|addr| addr.port() > 1024 && addr.ip().is_loopback())
}

fn resolve_listen_addr(env: Option<&str>, file: Option<&str>, default_port: u16) -> std::net::SocketAddr {
    env.and_then(|value| value.parse().ok())
        .or_else(|| file.and_then(saved_app_addr))
        .unwrap_or_else(|| ([127, 0, 0, 1], default_port).into())
}

fn default_app_port() -> u16 {
    #[cfg(feature = "desktop")]
    if crate::core::integrations::is_packaged() { return 7785; }
    7780
}

/// Priority: VESPER_ADDR -> app.addr -> packaged 7785 / development 7780.
pub fn listen_addr() -> std::net::SocketAddr {
    let env = std::env::var("VESPER_ADDR").ok();
    let file = std::fs::read_to_string(app_addr_file()).ok();
    resolve_listen_addr(env.as_deref(), file.as_deref(), default_app_port())
}

static ACTIVE_APP_ADDR: std::sync::OnceLock<std::net::SocketAddr> = std::sync::OnceLock::new();

/// Frozen at bind: saving a new preference cannot move an active HTTP server.
pub fn set_active_app_addr(addr: std::net::SocketAddr) {
    let _ = ACTIVE_APP_ADDR.set(addr);
}
pub fn active_app_addr() -> std::net::SocketAddr {
    ACTIVE_APP_ADDR.get().copied().unwrap_or_else(listen_addr)
}
pub fn active_app_port() -> u16 { active_app_addr().port() }

#[cfg(test)]
mod app_port_tests {
    use super::*;

    #[test]
    fn saved_file_overrides_default_but_not_environment() {
        let dir = std::env::temp_dir().join(format!("vesper-port-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&dir).unwrap();
        let path = dir.join("app.addr");
        std::fs::write(&path, "7900
").unwrap();
        let content = std::fs::read_to_string(&path).unwrap();
        assert_eq!(resolve_listen_addr(None, Some(&content), 7785).port(), 7900);
        assert_eq!(resolve_listen_addr(Some("127.0.0.1:7901"), Some(&content), 7785).port(), 7901);
        std::fs::write(&path, "1024").unwrap();
        let invalid = std::fs::read_to_string(&path).unwrap();
        assert_eq!(resolve_listen_addr(None, Some(&invalid), 7785).port(), 7785);
        assert_eq!(resolve_listen_addr(None, Some("0.0.0.0:7900"), 7780).port(), 7780);
        assert_eq!(resolve_listen_addr(None, Some("127.0.0.1:8000"), 7785).port(), 8000);
        std::fs::remove_dir_all(dir).unwrap();
    }
}

/// Local processes (Pi and its extension) reach vesper over loopback, even
/// when vesper listens on every interface. Also the address of its window.
pub fn local_url() -> String {
    let addr = active_app_addr();
    let host = if addr.is_ipv6() {
        if addr.ip().is_unspecified() { "[::1]".to_string() }
        else { format!("[{}]", addr.ip()) }
    } else if addr.ip().is_unspecified() {
        "127.0.0.1".to_string()
    } else { addr.ip().to_string() };
    format!("http://{host}:{}", addr.port())
}

/// Where a packaged Vesper keeps its data when nothing says otherwise: the
/// OS's per-user data dir (`%LOCALAPPDATA%\vesper` on Windows), never the dev
/// default (the folder the build ran in). Windows only: it is the desktop .exe.
#[cfg(all(windows, feature = "desktop"))]
pub fn packaged_data_dir() -> Option<PathBuf> {
    std::env::var_os("LOCALAPPDATA")
        .or_else(|| std::env::var_os("APPDATA"))
        .map(PathBuf::from)
        .map(|base| base.join("vesper"))
}

/// Where a running desktop instance says it listens, so a second launch opens
/// one more window on it instead of a second backend on the same database.
#[cfg(feature = "desktop")]
pub fn instance_file() -> PathBuf {
    data_dir().join("app.port")
}

/// A native desktop launch attaches to the existing backend rather than
/// trying to bind a second server on the same database and TCP port.
#[cfg(feature = "desktop")]
pub fn running_instance() -> Option<std::net::SocketAddr> {
    let timeout = std::time::Duration::from_millis(300);
    if let Ok(text) = std::fs::read_to_string(instance_file()) {
        if let Ok(addr) = text.trim().parse::<std::net::SocketAddr>() {
            if std::net::TcpStream::connect_timeout(&addr, timeout).is_ok() {
                return Some(addr);
            }
        }
    }
    // Compatibility with the older supervisor's --headless process, which
    // listens on the packaged port but never wrote app.port. Do not attach to
    // an arbitrary service merely because its port happens to be open.
    let addr = listen_addr();
    if !addr.ip().is_loopback() { return None; }
    use std::io::{Read, Write};
    let mut stream = std::net::TcpStream::connect_timeout(&addr, timeout).ok()?;
    stream.set_read_timeout(Some(timeout)).ok()?;
    stream.set_write_timeout(Some(timeout)).ok()?;
    write!(stream, "GET /health HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\n\r\n", addr.port()).ok()?;
    let mut response = Vec::new();
    stream.take(4096).read_to_end(&mut response).ok()?;
    if !response.starts_with(b"HTTP/1.1 200") { return None; }
    let body = response.windows(4).position(|bytes| bytes == b"\r\n\r\n")? + 4;
    let health: serde_json::Value = serde_json::from_slice(&response[body..]).ok()?;
    (health["status"] == "ok" && health["version"].is_string()
        && health["db_schema"].is_number()).then_some(addr)
}

#[cfg(feature = "desktop")]
pub fn write_instance(addr: std::net::SocketAddr) {
    let _ = std::fs::write(instance_file(), addr.to_string());
}

#[cfg(feature = "desktop")]
pub fn clear_instance() {
    let _ = std::fs::remove_file(instance_file());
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
pub async fn user_workspace(
    db: &SqlitePool,
    data_dir: &Path,
    user_id: i64,
) -> std::io::Result<Option<PathBuf>> {
    let row: Option<(Option<String>,)> =
        sqlx::query_as("SELECT workspace_root FROM users WHERE id = ?")
            .bind(user_id)
            .fetch_optional(db)
            .await
            .map_err(std::io::Error::other)?;
    let Some((root,)) = row else { return Ok(None) };
    let dir = root
        .map(PathBuf::from)
        .unwrap_or_else(|| data_dir.join("workspaces").join(user_id.to_string()));
    std::fs::create_dir_all(&dir)?;
    Ok(Some(dir))
}

/// Where a chat's Pi works: the folder chosen for the chat, else the
/// person's default. A chosen folder is never created here (an unmounted
/// drive must not become an empty folder): missing = NotFound.
pub async fn workspace(
    db: &SqlitePool,
    data_dir: &Path,
    user_id: i64,
    chat_id: Option<&str>,
) -> std::io::Result<Option<PathBuf>> {
    if let Some(chat_id) = chat_id {
        let row: Option<(Option<String>,)> =
            sqlx::query_as("SELECT workspace FROM chats WHERE id = ? AND user_id = ?")
                .bind(chat_id)
                .bind(user_id)
                .fetch_optional(db)
                .await
                .map_err(std::io::Error::other)?;
        if let Some((Some(dir),)) = row {
            let dir = PathBuf::from(dir);
            if !dir.is_dir() {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::NotFound,
                    format!("chat.workspace_missing: {}", dir.display()),
                ));
            }
            return Ok(Some(dir));
        }
    }
    user_workspace(db, data_dir, user_id).await
}
