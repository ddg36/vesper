// Cross-device application releases from one private GitHub repository.
// Download and verification never overwrite the running binary or user data.
use std::{cmp::Ordering, path::PathBuf};
use axum::http::StatusCode;
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::SqlitePool;
use tokio::io::AsyncWriteExt;

use crate::api::ApiError;
use crate::core::paths;

const CONFIG_KEY: &str = "app_sync.feed";
const MAX_PACKAGE: u64 = 3 * 1024 * 1024 * 1024;

fn invalid() -> ApiError { ApiError::new(StatusCode::BAD_REQUEST, "app_sync.invalid") }
fn corrupt() -> ApiError { ApiError::new(StatusCode::BAD_GATEWAY, "app_sync.corrupt") }

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Feed {
    pub owner: String,
    pub repo: String,
    pub client_id: String,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Package {
    pub os: String,
    pub arch: String,
    pub file: String,
    pub sha256: String,
    pub size: u64,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Manifest {
    pub schema: u32,
    pub product: String,
    pub version: String,
    pub channel: String,
    pub packages: Vec<Package>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Ready {
    pub version: String,
    pub file: String,
    pub sha256: String,
    pub size: u64,
}
#[derive(Serialize)]
pub struct Status {
    pub installed: &'static str,
    pub os: &'static str,
    pub arch: &'static str,
    pub feed: Feed,
    pub connected: bool,
    pub auth_source: &'static str,
    pub ready: Option<Ready>,
}
#[derive(Serialize)]
pub struct Check {
    pub installed: &'static str,
    pub latest: String,
    pub available: bool,
    pub package: Option<Package>,
}

fn basename(s: &str) -> bool {
    !s.is_empty() && s.len() <= 180 && s != "." && s != ".."
        && s.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
        && !s.starts_with('.') && !s.ends_with('.')
        && !matches!(s.split('.').next().unwrap_or_default().to_ascii_uppercase().as_str(),
            "CON" | "PRN" | "AUX" | "NUL" | "COM1" | "COM2" | "COM3" | "COM4" | "COM5" | "COM6" | "COM7" | "COM8" | "COM9" | "LPT1" | "LPT2" | "LPT3" | "LPT4" | "LPT5" | "LPT6" | "LPT7" | "LPT8" | "LPT9")
        && (s.ends_with(".exe") || s.ends_with(".msi") || s.ends_with(".AppImage"))
}
fn sha_ok(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit())
}
fn version(value: &str) -> Option<([u32; 3], Option<&str>)> {
    let clean = value.strip_prefix('v').unwrap_or(value);
    let (numbers, pre) = match clean.split_once('-') {
        Some((number, qualifier)) if !qualifier.is_empty() && qualifier.split('.')
            .all(|part| !part.is_empty() && part.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-'))
                => (number, Some(qualifier)),
        Some(_) => return None,
        None => (clean, None),
    };
    let parts: Vec<_> = numbers.split('.').collect();
    if parts.len() != 3 { return None; }
    let vals: Vec<u32> = parts.iter().map(|s| if s.is_empty() || !s.bytes().all(|b| b.is_ascii_digit()) {
        None
    } else { s.parse::<u32>().ok() }).collect::<Option<_>>()?;
    Some(([vals[0], vals[1], vals[2]], pre))
}
fn prerelease_cmp(a: &str, b: &str) -> Ordering {
    for (left, right) in a.split('.').zip(b.split('.')) {
        let order = match (left.parse::<u32>(), right.parse::<u32>()) {
            (Ok(a), Ok(b)) => a.cmp(&b),
            (Ok(_), Err(_)) => Ordering::Less,
            (Err(_), Ok(_)) => Ordering::Greater,
            (Err(_), Err(_)) => left.cmp(right),
        };
        if order != Ordering::Equal { return order; }
    }
    a.split('.').count().cmp(&b.split('.').count())
}
fn newer(candidate: &str, installed: &str) -> Result<bool, ApiError> {
    let (a, pre_a) = version(candidate).ok_or_else(invalid)?;
    let (b, pre_b) = version(installed).ok_or_else(invalid)?;
    Ok(match a.cmp(&b) {
        Ordering::Greater => true,
        Ordering::Less => false,
        Ordering::Equal => match (pre_a, pre_b) {
            (None, Some(_)) => true,
            (Some(a), Some(b)) => prerelease_cmp(a, b) == Ordering::Greater,
            _ => false,
        },
    })
}
pub(crate) fn select(manifest: &Manifest) -> Result<Option<Package>, ApiError> {
    if manifest.schema != 1 || manifest.product != "vesper-unified" ||
        version(&manifest.version).is_none() || !matches!(manifest.channel.as_str(), "stable" | "beta")
        || manifest.packages.len() > 12 { return Err(corrupt()); }
    for package in &manifest.packages {
        if !basename(&package.file) || !sha_ok(&package.sha256)
            || package.size == 0 || package.size > MAX_PACKAGE { return Err(corrupt()); }
    }
    Ok(manifest.packages.iter()
        .find(|p| p.os == std::env::consts::OS && p.arch == std::env::consts::ARCH).cloned())
}
fn update_dir(user_id: i64) -> PathBuf {
    paths::data_dir().join("updates").join(user_id.to_string())
}
fn read_ready(user_id: i64) -> Option<Ready> {
    let dir = update_dir(user_id);
    let ready: Ready = serde_json::from_slice(&std::fs::read(dir.join("ready.json")).ok()?).ok()?;
    if !basename(&ready.file) || !sha_ok(&ready.sha256) || ready.size == 0 || ready.size > MAX_PACKAGE
        || version(&ready.version).is_none() { return None; }
    let meta = std::fs::symlink_metadata(dir.join(&ready.file)).ok()?;
    if !meta.file_type().is_file() || meta.len() != ready.size { return None; }
    Some(ready)
}
pub async fn get_feed(db: &SqlitePool, user_id: i64) -> Result<Feed, ApiError> {
    let saved: Option<(String,)> = sqlx::query_as(
        "SELECT value FROM user_settings WHERE user_id = ? AND key = ?")
        .bind(user_id).bind(CONFIG_KEY).fetch_optional(db).await?;
    Ok(saved.and_then(|(data,)| serde_json::from_str(&data).ok()).unwrap_or_default())
}
pub async fn save_feed(db: &SqlitePool, user_id: i64, feed: Feed) -> Result<Feed, ApiError> {
    let feed = Feed { owner: feed.owner.trim().into(), repo: feed.repo.trim().into(),
        client_id: feed.client_id.trim().into() };
    crate::core::app_sync_github::validate_feed(&feed)?;
    let previous = get_feed(db, user_id).await?;
    if previous.owner != feed.owner || previous.repo != feed.repo {
        match std::fs::remove_file(update_dir(user_id).join("ready.json")) {
            Ok(()) => (),
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => (),
            Err(err) => return Err(ApiError::internal(err)),
        }
    }
    sqlx::query("INSERT INTO user_settings (user_id, key, value, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
        .bind(user_id).bind(CONFIG_KEY).bind(serde_json::to_string(&feed).map_err(ApiError::internal)?)
        .bind(crate::core::now_ms()).execute(db).await?;
    Ok(feed)
}
pub async fn status(db: &SqlitePool, user_id: i64) -> Result<Status, ApiError> {
    let source = crate::core::app_sync_github::auth_source(user_id).await;
    Ok(Status {
        installed: env!("CARGO_PKG_VERSION"),
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        feed: get_feed(db, user_id).await?,
        connected: source != "none",
        auth_source: source,
        ready: read_ready(user_id).filter(|r| newer(&r.version, env!("CARGO_PKG_VERSION")).is_ok_and(|v| v)),
    })
}
async fn release(db: &SqlitePool, user_id: i64) -> Result<crate::core::app_sync_github::AvailableRelease, ApiError> {
    let feed = get_feed(db, user_id).await?;
    crate::core::app_sync_github::latest(&feed, user_id).await
}
pub async fn check(db: &SqlitePool, user_id: i64) -> Result<Check, ApiError> {
    let found = release(db, user_id).await?;
    let available = newer(&found.manifest.version, env!("CARGO_PKG_VERSION"))
        .map_err(|_| corrupt())? && found.package.is_some();
    Ok(Check { installed: env!("CARGO_PKG_VERSION"),
        latest: found.manifest.version, available, package: found.package })
}
struct TempFile(PathBuf);
impl Drop for TempFile { fn drop(&mut self) { let _ = std::fs::remove_file(&self.0); } }

pub async fn prepare(db: &SqlitePool, user_id: i64) -> Result<Ready, ApiError> {
    let found = release(db, user_id).await?;
    if !newer(&found.manifest.version, env!("CARGO_PKG_VERSION")).map_err(|_| corrupt())? {
        return Err(ApiError::new(StatusCode::CONFLICT, "app_sync.not_newer"));
    }
    let package = found.package.ok_or_else(|| ApiError::new(StatusCode::CONFLICT, "app_sync.unsupported"))?;
    let asset_id = found.package_asset.ok_or_else(corrupt)?;
    let version = found.manifest.version;
    let feed = get_feed(db, user_id).await?;
    let token = crate::core::app_sync_github::access_token(user_id).await?;
    let dir = update_dir(user_id);
    tokio::fs::create_dir_all(&dir).await.map_err(ApiError::internal)?;
    let target = dir.join(&package.file);
    let temp = dir.join(format!(".{}.part", uuid::Uuid::new_v4()));
    let guard = TempFile(temp.clone());
    let response = crate::core::app_sync_github::get_asset(
        &crate::core::app_sync_github::download_client()?, &feed, &token, asset_id).await?;
    if response.content_length().is_some_and(|n| n != package.size) { return Err(corrupt()); }
    let mut output = tokio::fs::OpenOptions::new().create_new(true).write(true)
        .open(&temp).await.map_err(ApiError::internal)?;
    let mut digest = Sha256::new();
    let mut count = 0_u64;
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(ApiError::internal)?;
        count = count.checked_add(chunk.len() as u64).ok_or_else(corrupt)?;
        if count > package.size { return Err(corrupt()); }
        output.write_all(&chunk).await.map_err(ApiError::internal)?;
        digest.update(&chunk);
    }
    if count != package.size || format!("{:x}", digest.finalize()) != package.sha256.to_lowercase() { return Err(corrupt()); }
    output.sync_all().await.map_err(ApiError::internal)?;
    drop(output);
    // On Windows rename does not replace an existing file. Remove only an
    // already staged artifact with this exact validated name, never installed files.
    if tokio::fs::symlink_metadata(&target).await.is_ok() {
        let meta = tokio::fs::symlink_metadata(&target).await.map_err(ApiError::internal)?;
        if !meta.file_type().is_file() { return Err(corrupt()); }
        tokio::fs::remove_file(&target).await.map_err(ApiError::internal)?;
    }
    tokio::fs::rename(&temp, &target).await.map_err(ApiError::internal)?;
    drop(guard);
    let ready = Ready { version, file: package.file, sha256: package.sha256, size: count };
    // The marker is emitted only once the entire package is verified and staged.
    let marker = dir.join("ready.json");
    let marker_temp = dir.join(format!(".{}.json", uuid::Uuid::new_v4()));
    let marker_guard = TempFile(marker_temp.clone());
    tokio::fs::write(&marker_temp, serde_json::to_vec(&ready).map_err(ApiError::internal)?)
        .await.map_err(ApiError::internal)?;
    if tokio::fs::symlink_metadata(&marker).await.is_ok() {
        tokio::fs::remove_file(&marker).await.map_err(ApiError::internal)?;
    }
    tokio::fs::rename(&marker_temp, marker).await.map_err(ApiError::internal)?;
    drop(marker_guard);
    Ok(ready)
}
pub async fn verified_installer(user_id: i64) -> Result<PathBuf, ApiError> {
    let ready = read_ready(user_id).ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "app_sync.not_ready"))?;
    if !newer(&ready.version, env!("CARGO_PKG_VERSION"))? {
        return Err(ApiError::new(StatusCode::CONFLICT, "app_sync.not_newer"));
    }
    let path = update_dir(user_id).join(&ready.file);
    let (path_for_hash, expected, expected_size) = (path.clone(), ready.sha256.to_lowercase(), ready.size);
    let verified = tokio::task::spawn_blocking(move || -> std::io::Result<bool> {
        use std::io::Read;
        let mut file = std::fs::File::open(path_for_hash)?;
        let mut digest = Sha256::new();
        let mut count = 0_u64;
        let mut buffer = [0_u8; 256 * 1024];
        loop {
            let n = file.read(&mut buffer)?;
            if n == 0 { break; }
            count += n as u64;
            if count > expected_size { return Ok(false); }
            digest.update(&buffer[..n]);
        }
        Ok(count == expected_size && format!("{:x}", digest.finalize()) == expected)
    }).await.map_err(ApiError::internal)?.map_err(ApiError::internal)?;
    if !verified { return Err(corrupt()); }
    Ok(path)
}

/// Check configured private releases and raise one notification per new version.
pub async fn notify_updates(db: &SqlitePool, hub: &crate::core::hub::Hub) -> Result<(), sqlx::Error> {
    let users: Vec<(i64,)> = sqlx::query_as(
        "SELECT user_id FROM user_settings WHERE key = ?")
        .bind(CONFIG_KEY).fetch_all(db).await?;
    for (user_id,) in users {
        if !crate::core::app_sync_github::connected(user_id).await { continue; }
        let result = match check(db, user_id).await {
            Ok(value) if value.available => value,
            _ => continue,
        };
        let version = result.latest;
        let prior: Option<(String,)> = sqlx::query_as(
            "SELECT value FROM user_settings WHERE user_id = ? AND key = 'app_sync.notified'")
            .bind(user_id).fetch_optional(db).await?;
        // user_settings.value enforces json_valid(value); compare and save JSON.
        let marker = serde_json::json!(version).to_string();
        if prior.is_some_and(|(v,)| v == marker) { continue; }
        let dedup = format!("app_sync:{version}");
        crate::core::notifications::notify(db, hub,
            crate::core::notifications::NewNotification {
                user_id, level: "info", kind: "updates",
                message_key: "app_sync",
                params: serde_json::json!({"version":version}),
                fallback_text: "A new Vesper version is available",
                approval_id: None, actions: serde_json::json!([]),
                link: Some(serde_json::json!({"view":"settings","id":"app-sync"})),
                dedup_key: Some(&dedup),
            }).await?;
        sqlx::query("INSERT INTO user_settings (user_id, key, value, updated_at) VALUES (?, 'app_sync.notified', ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
            .bind(user_id).bind(marker).bind(crate::core::now_ms()).execute(db).await?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn update_notification_marker_satisfies_json_checked_settings() {
        let db = crate::db::testing::TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'tester', 0)").await;
        let marker = serde_json::json!("0.7.10").to_string();
        sqlx::query("INSERT INTO user_settings (user_id, key, value, updated_at) VALUES (1, 'app_sync.notified', ?, 0)")
            .bind(&marker).execute(&db.pool).await.unwrap();
        let (stored,): (String,) = sqlx::query_as("SELECT value FROM user_settings WHERE user_id = 1 AND key = 'app_sync.notified'")
            .fetch_one(&db.pool).await.unwrap();
        assert_eq!(serde_json::from_str::<String>(&stored).unwrap(), "0.7.10");
        db.close().await;
    }
    #[test]
    fn accepts_private_repository_configuration_only() {
        assert!(crate::core::app_sync_github::validate_feed(&Feed {
            owner: "deml".into(), repo: "vesper".into(), client_id: "".into() }).is_ok());
        assert!(crate::core::app_sync_github::validate_feed(&Feed {
            owner: "../other".into(), repo: "vesper".into(), client_id: "".into() }).is_err());
    }
    #[test]
    fn prevents_path_escape_and_bad_hashes() {
        for file in ["../Vesper.exe", "/tmp/Vesper.exe", ".hidden.exe", "x\\y.exe", "foo.zip", "CON.exe"] {
            assert!(!basename(file), "{file}");
        }
        assert!(!sha_ok("abc"));
        assert!(sha_ok(&"a".repeat(64)));
    }
    #[test]
    fn compares_stable_and_prerelease_versions() {
        assert!(newer("0.6.1", "0.6.0").is_ok_and(|v| v));
        assert!(newer("0.6.1", "0.6.1-beta").is_ok_and(|v| v));
        assert!(newer("0.6.1-beta.10", "0.6.1-beta.2").is_ok_and(|v| v));
        assert!(newer("0.6.1-beta", "0.6.1").is_ok_and(|v| !v));
        assert!(newer("0.5.9", "0.6.0").is_ok_and(|v| !v));
    }
    #[test]
    fn selects_matching_platform_only() {
        let p = Package { os: std::env::consts::OS.into(), arch: std::env::consts::ARCH.into(),
            file: "Vesper-Setup-0.6.1-x64.exe".into(), sha256: "a".repeat(64), size: 42 };
        let manifest = Manifest { schema: 1, product: "vesper-unified".into(), version: "0.6.1".into(),
            channel: "stable".into(), packages: vec![p.clone()] };
        assert!(select(&manifest).is_ok_and(|p| p.is_some()));
        let mut wrong = manifest;
        wrong.packages[0].arch = "unknown".into();
        assert!(select(&wrong).is_ok_and(|p| p.is_none()));
    }
}