//! Provision a Vesper-owned HTTP MCP entry for Codex on this Windows account.

use std::io::{self, Write};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use tokio::sync::Mutex;
use toml_edit::{DocumentMut, Item, Table};

use super::{integrations, ngrok, paths, secure_store, sessions};

const SERVER: &str = "vesper_native";
const SESSION_LABEL: &str = "Codex";
pub const HEADER_FLAG: &str = "--codex-mcp-headers";
static PROVISION: Mutex<()> = Mutex::const_new(());

#[derive(Debug, thiserror::Error)]
pub enum ConnectError {
    #[error("integrations.codex_endpoint_unavailable")]
    Endpoint,
    #[error("integrations.codex_conflict")]
    Conflict,
    #[error("integrations.codex_config_failed")]
    Config,
    #[error("integrations.codex_credential_failed")]
    Credential,
}

#[derive(Serialize)]
pub struct Connection {
    server: &'static str,
    url: String,
}

#[derive(Serialize, Deserialize)]
struct Credential {
    user_id: i64,
    session_id: String,
    url: String,
    token: String,
}

fn config_file() -> Result<PathBuf, ConnectError> {
    let home = std::env::var_os("CODEX_HOME").filter(|path| !path.is_empty())
        .map(PathBuf::from).or_else(|| paths::home_dir().map(|dir| dir.join(".codex")))
        .filter(|path| path.is_absolute()).ok_or(ConnectError::Config)?;
    Ok(home.join("config.toml"))
}

fn credential_file(dir: &Path, user_id: i64, url: &str) -> PathBuf {
    dir.join(format!("codex-mcp-{user_id}-{}.dpapi", sessions::hash_token(url)))
}

fn cmd_path(path: &Path) -> Result<String, ConnectError> {
    let string = path.to_str().filter(|_| path.is_absolute()).ok_or(ConnectError::Config)?;
    if string.chars().any(|c| c.is_control() || matches!(c, '"' | '%' | '!' | '^')) {
        return Err(ConnectError::Config);
    }
    Ok(format!("\"{string}\""))
}

fn helper(exe: &Path, credential: &Path, config: &Path) -> Result<String, ConnectError> {
    // The installed executable uses the Windows GUI subsystem. Wait for its
    // short-lived helper so Codex's command receives its exit status and stdout.
    Ok(format!("start \"\" /b /wait {} {HEADER_FLAG} {} {}",
        cmd_path(exe)?, cmd_path(credential)?, cmd_path(config)?))
}

fn read_config(path: &Path) -> Result<Option<String>, ConnectError> {
    match std::fs::symlink_metadata(path) {
        Ok(meta) if meta.is_file() => std::fs::read_to_string(path).map(Some).map_err(|_| ConnectError::Config),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        _ => Err(ConnectError::Config),
    }
}

fn managed_entry(doc: &DocumentMut) -> Result<Option<(&str, &str)>, ConnectError> {
    let Some(servers) = doc.get("mcp_servers") else { return Ok(None); };
    let servers = servers.as_table_like().ok_or(ConnectError::Conflict)?;
    let Some(entry) = servers.get(SERVER) else { return Ok(None); };
    let entry = entry.as_table_like().ok_or(ConnectError::Conflict)?;
    if entry.len() != 2 {
        return Err(ConnectError::Conflict);
    }
    let url = entry.get("url").and_then(Item::as_str).ok_or(ConnectError::Conflict)?;
    let command = entry.get("http_headers_helper").and_then(Item::as_str).ok_or(ConnectError::Conflict)?;
    Ok(Some((url, command)))
}

fn configure(doc: &mut DocumentMut, url: &str, command: &str) -> Result<(), ConnectError> {
    if doc.get("mcp_servers").is_none() {
        let mut servers = Table::new();
        servers.set_implicit(true);
        doc["mcp_servers"] = Item::Table(servers);
    }
    let servers = doc["mcp_servers"].as_table_like_mut().ok_or(ConnectError::Conflict)?;
    let mut entry = Table::new();
    entry["url"] = toml_edit::value(url);
    entry["http_headers_helper"] = toml_edit::value(command);
    servers.insert(SERVER, Item::Table(entry));
    Ok(())
}

fn staged_write(path: &Path, value: &[u8]) -> io::Result<tempfile::NamedTempFile> {
    let dir = path.parent().ok_or(io::ErrorKind::InvalidInput)?;
    std::fs::create_dir_all(dir)?;
    let mut pending = tempfile::NamedTempFile::new_in(dir)?;
    pending.write_all(value)?;
    pending.as_file().sync_all()?;
    Ok(pending)
}

async fn endpoint() -> Result<String, ConnectError> {
    let mcp = integrations::status().await.map_err(|_| ConnectError::Endpoint)?;
    if !mcp.enabled || !mcp.running {
        return Err(ConnectError::Endpoint);
    }
    if let Some(url) = mcp.local_url {
        return Ok(url);
    }
    let tunnel = ngrok::status().await.map_err(|_| ConnectError::Endpoint)?;
    if tunnel.enabled && tunnel.running && tunnel.mcp_url.starts_with("https://") {
        return Ok(tunnel.mcp_url);
    }
    Err(ConnectError::Endpoint)
}

async fn load_credential(path: &Path) -> Result<Option<Credential>, ConnectError> {
    let encrypted = match tokio::fs::read_to_string(path).await {
        Ok(value) => value,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(ConnectError::Credential),
    };
    let json = secure_store::dpapi("unprotect", &encrypted).await.map_err(|_| ConnectError::Credential)?;
    serde_json::from_str(&json).map(Some).map_err(|_| ConnectError::Credential)
}

async fn is_live(db: &SqlitePool, credential: &Credential) -> Result<bool, ConnectError> {
    Ok(sessions::resolve(db, &credential.token).await.map_err(|_| ConnectError::Credential)?
        .is_some_and(|caller| caller.client == "mcp" && caller.user_id == credential.user_id
            && caller.session_id == credential.session_id))
}

pub async fn connect(db: &SqlitePool, user_id: i64) -> Result<Connection, ConnectError> {
    let _guard = PROVISION.lock().await;
    let exe = std::env::current_exe().map_err(|_| ConnectError::Config)?;
    let secrets = std::path::absolute(paths::secrets_dir()).map_err(|_| ConnectError::Credential)?;
    provision(db, user_id, endpoint().await?, &config_file()?, &exe, &secrets).await
}

async fn provision(
    db: &SqlitePool, user_id: i64, url: String, config: &Path, exe: &Path, secrets: &Path,
) -> Result<Connection, ConnectError> {
    let original = read_config(config)?;
    let mut doc: DocumentMut = original.as_deref().unwrap_or("").parse().map_err(|_| ConnectError::Config)?;
    let previous = managed_entry(&doc)?.map(|(old_url, old_command)| {
        let path = credential_file(secrets, user_id, old_url);
        if helper(exe, &path, config)? != old_command {
            return Err(ConnectError::Conflict);
        }
        Ok((old_url.to_owned(), path))
    }).transpose()?;
    let path = credential_file(secrets, user_id, &url);
    let command = helper(exe, &path, config)?;
    let pending_config = if previous.as_ref().is_some_and(|(old_url, _)| old_url == &url) {
        None
    } else {
        configure(&mut doc, &url, &command)?;
        Some(staged_write(config, doc.to_string().as_bytes()).map_err(|_| ConnectError::Config)?)
    };
    let existing = load_credential(&path).await?;
    if existing.as_ref().is_some_and(|credential| credential.user_id != user_id || credential.url != url) {
        return Err(ConnectError::Conflict);
    }
    let mut created = None;
    let session = match existing {
        Some(ref credential) if is_live(db, credential).await? => credential.session_id.clone(),
        _ => {
            let new = sessions::create(db, user_id, "mcp", Some(SESSION_LABEL), None)
                .await.map_err(|_| ConnectError::Credential)?;
            created = Some(new.id.clone());
            let credential = Credential { user_id, session_id: new.id, url: url.clone(), token: new.token };
            if let Err(error) = save_credential(&path, &credential).await {
                let _ = sessions::revoke(db, &credential.session_id).await;
                return Err(error);
            }
            credential.session_id
        }
    };
    if let Some(pending) = pending_config {
        let installed = read_config(config).is_ok_and(|current| current == original)
            && pending.persist(config).is_ok();
        if !installed {
            if let Some(id) = created {
                let _ = sessions::revoke(db, &id).await;
                let _ = std::fs::remove_file(path);
            }
            return Err(ConnectError::Config);
        }
    }
    retire_previous(db, user_id, &session).await;
    if let Some((_, old_path)) = previous.filter(|(_, old_path)| old_path != &path) {
        let _ = std::fs::remove_file(old_path);
    }
    Ok(Connection { server: SERVER, url })
}

async fn save_credential(path: &Path, credential: &Credential) -> Result<(), ConnectError> {
    let plaintext = serde_json::to_string(credential).map_err(|_| ConnectError::Credential)?;
    let encrypted = secure_store::dpapi("protect", &plaintext).await.map_err(|_| ConnectError::Credential)?;
    staged_write(path, encrypted.as_bytes()).and_then(|pending| pending.persist(path).map_err(|e| e.error))
        .map(drop).map_err(|_| ConnectError::Credential)
}

async fn retire_previous(db: &SqlitePool, user_id: i64, selected: &str) {
    if let Err(error) = sqlx::query("UPDATE sessions SET revoked_at = ? WHERE user_id = ?
        AND client = 'mcp' AND label = ? AND id != ? AND revoked_at IS NULL")
        .bind(super::now_ms()).bind(user_id).bind(SESSION_LABEL).bind(selected)
        .execute(db).await
    {
        tracing::warn!(%error, "could not retire an old Codex MCP session");
    }
}

#[cfg(feature = "desktop")]
pub fn print_headers(path: &Path, config: &Path) -> Result<(), ()> {
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().map_err(|_| ())?;
    let document: DocumentMut = read_config(config).map_err(|_| ())?.ok_or(())?.parse().map_err(|_| ())?;
    let (url, command) = managed_entry(&document).map_err(|_| ())?.ok_or(())?;
    let exe = std::env::current_exe().map_err(|_| ())?;
    if helper(&exe, path, config).map_err(|_| ())? != command {
        return Err(());
    }
    let credential = runtime.block_on(load_credential(path)).map_err(|_| ())?.ok_or(())?;
    if credential.url != url || credential.token.len() != 64
        || !credential.token.bytes().all(|byte| byte.is_ascii_hexdigit())
    {
        return Err(());
    }
    let mut stdout = io::stdout().lock();
    serde_json::to_writer(&mut stdout, &serde_json::json!({"Authorization": format!("Bearer {}", credential.token)}))
        .map_err(|_| ())?;
    stdout.write_all(b"\n").and_then(|_| stdout.flush()).map_err(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::testing::TestDb;

    const LOCAL: &str = "http://127.0.0.1:17800/mcp";

    #[test]
    fn codex_mcp_quotes_windows_paths_and_refuses_shell_expansion() {
        let config = Path::new(r"C:\Users\A B\Codex & notes\config.toml");
        let credential = Path::new(r"C:\Users\A B\Vesper\codex.dpapi");
        let exe = Path::new(r"C:\Program Files (x86)\Vesper\Vesper.exe");
        assert_eq!(helper(exe, credential, config).unwrap(), concat!(
            r#"start "" /b /wait "C:\Program Files (x86)\Vesper\Vesper.exe" --codex-mcp-headers "#,
            r#""C:\Users\A B\Vesper\codex.dpapi" "C:\Users\A B\Codex & notes\config.toml""#,
        ));
        for bad in [r"C:\Users\%PATH%\config.toml", r"C:\Users\a!b\config.toml", r"local\config.toml"] {
            assert!(matches!(cmd_path(Path::new(bad)), Err(ConnectError::Config)));
        }
    }

    #[test]
    fn codex_mcp_keeps_existing_inline_server_config() {
        let mut doc: DocumentMut = r#"mcp_servers = { unrelated = { url = "https://example.invalid/mcp" } }"#
            .parse().unwrap();
        configure(&mut doc, LOCAL, "helper").unwrap();
        let parsed: DocumentMut = doc.to_string().parse().unwrap();
        assert_eq!(parsed["mcp_servers"]["unrelated"]["url"].as_str(), Some("https://example.invalid/mcp"));
        assert_eq!(managed_entry(&parsed).unwrap(), Some((LOCAL, "helper")));
    }

    #[tokio::test]
    async fn codex_mcp_keeps_unowned_servers_and_rotates_reliably() {
        let fixture = tempfile::tempdir().unwrap();
        let config = fixture.path().join("Codex home").join("config.toml");
        let secrets = fixture.path().join("Vesper data");
        let exe = fixture.path().join("Vesper.exe");
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0), (2, 'b', 0)").await;
        let original = "# Keep this comment.\nmodel = 'custom'\n\n[mcp_servers.other]\nurl = 'https://example.invalid/mcp'\n";
        std::fs::create_dir_all(config.parent().unwrap()).unwrap();
        std::fs::write(&config, original).unwrap();
        let first = provision(&db.pool, 1, LOCAL.into(), &config, &exe, &secrets).await.unwrap();
        let saved = std::fs::read_to_string(&config).unwrap();
        let path = credential_file(&secrets, 1, LOCAL);
        let credential = load_credential(&path).await.unwrap().unwrap();
        assert!(saved.contains(original));
        assert!(!saved.contains(&credential.token));
        assert!(!std::fs::read_to_string(&path).unwrap().contains(&credential.token));
        assert_eq!(first.server, SERVER);
        assert!(is_live(&db.pool, &credential).await.unwrap());
        assert!(matches!(provision(&db.pool, 2, LOCAL.into(), &config, &exe, &secrets).await,
            Err(ConnectError::Conflict)));
        provision(&db.pool, 1, LOCAL.into(), &config, &exe, &secrets).await.unwrap();
        assert_eq!(load_credential(&path).await.unwrap().unwrap().session_id, credential.session_id);
        sessions::revoke(&db.pool, &credential.session_id).await.unwrap();
        provision(&db.pool, 1, LOCAL.into(), &config, &exe, &secrets).await.unwrap();
        let replacement = load_credential(&path).await.unwrap().unwrap();
        assert_ne!(replacement.session_id, credential.session_id);
        assert!(is_live(&db.pool, &replacement).await.unwrap());
        let other_url = "https://vesper.example.invalid/mcp";
        provision(&db.pool, 1, other_url.into(), &config, &exe, &secrets).await.unwrap();
        assert!(!is_live(&db.pool, &replacement).await.unwrap());
        assert!(!path.exists());
        assert!(std::fs::read_to_string(&config).unwrap().contains(other_url));
        std::fs::write(&config, format!("{original}\n[mcp_servers.{SERVER}]\nurl = '{LOCAL}'\n")).unwrap();
        assert!(matches!(provision(&db.pool, 1, LOCAL.into(), &config, &exe, &secrets).await,
            Err(ConnectError::Conflict)));
        assert_eq!(db.int("SELECT count(*) FROM sessions WHERE revoked_at IS NULL").await, 1);
        db.close().await;
    }
}
