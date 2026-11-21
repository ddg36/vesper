// Private GitHub Releases transport and GitHub OAuth device authorization.
// Credentials never enter SQLite, release manifests, UI status or logs.
use std::{collections::HashMap, path::PathBuf, process::Stdio, sync::OnceLock, time::{Duration, Instant}};
use axum::http::StatusCode;
use reqwest::{header, Client, Response, Url};
use serde::{Deserialize, Serialize};
use tokio::{io::AsyncWriteExt, process::Command, sync::Mutex};

use super::{app_sync::{Feed, Manifest, Package}, paths, secure_store};
use crate::api::ApiError;

fn error(code: &'static str, status: StatusCode) -> ApiError { ApiError::new(status, code) }
fn bad() -> ApiError { error("app_sync.invalid", StatusCode::BAD_REQUEST) }
fn auth_required() -> ApiError { error("app_sync.github_auth_required", StatusCode::UNAUTHORIZED) }
fn github_error(status: StatusCode) -> ApiError {
    if status == StatusCode::UNAUTHORIZED || status == StatusCode::FORBIDDEN {
        error("app_sync.github_access_denied", StatusCode::FORBIDDEN)
    } else if status == StatusCode::NOT_FOUND {
        error("app_sync.github_not_found", StatusCode::NOT_FOUND)
    } else { error("app_sync.network", StatusCode::BAD_GATEWAY) }
}
fn invalid_data() -> ApiError { error("app_sync.corrupt", StatusCode::BAD_GATEWAY) }

fn segment(value: &str) -> bool {
    !value.is_empty() && value.len() <= 100 &&
        value.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_' || b == b'.')
        && !value.starts_with('.') && !value.ends_with('.')
}
pub fn validate_feed(feed: &Feed) -> Result<(), ApiError> {
    if (feed.owner.is_empty() && feed.repo.is_empty() && feed.client_id.is_empty())
        || (segment(&feed.owner) && segment(&feed.repo)
            && (feed.client_id.is_empty() || (feed.client_id.len() <= 100 && feed.client_id.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'.'))))
    { Ok(()) } else { Err(bad()) }
}
pub fn configured(feed: &Feed) -> bool { segment(&feed.owner) && segment(&feed.repo) }
fn secret_path(user_id: i64) -> PathBuf {
    paths::data_dir().join("secrets").join(format!("github-updates-{user_id}.dpapi"))
}
// Existing Git Credential Manager authentication is sufficient for a private
// GitHub release feed; installing or registering a separate OAuth App is not
// required. Credential lookup is noninteractive, scoped to github.com and
// never persists or logs the token in Vesper's database.
fn parse_git_credential(output: &[u8]) -> Option<String> {
    if output.len() > 8192 { return None; }
    let text = std::str::from_utf8(output).ok()?;
    let mut protocol = None;
    let mut host = None;
    let mut password = None;
    for line in text.lines() {
        if let Some((key, value)) = line.trim_end_matches('\r').split_once('=') {
            match key {
                "protocol" => protocol = Some(value),
                "host" => host = Some(value),
                "password" => password = Some(value),
                _ => (),
            }
        }
    }
    if protocol != Some("https") || host != Some("github.com") { return None; }
    let token = password?;
    if !(20..=2048).contains(&token.len()) || !token.bytes().all(|b| b.is_ascii_graphic()) {
        return None;
    }
    Some(token.to_owned())
}

async fn git_credential() -> Result<String, ApiError> {
    let mut command = Command::new("git");
    crate::core::process::hide_console(&mut command);
    let mut child = command
        .args(["credential", "fill"])
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GCM_INTERACTIVE", "never")
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn().map_err(|_| auth_required())?;
    let mut stdin = child.stdin.take().ok_or_else(auth_required)?;
    stdin.write_all(b"protocol=https\nhost=github.com\n\n")
        .await.map_err(|_| auth_required())?;
    drop(stdin);
    let output = tokio::time::timeout(Duration::from_secs(10), child.wait_with_output())
        .await.map_err(|_| auth_required())?.map_err(|_| auth_required())?;
    if !output.status.success() { return Err(auth_required()); }
    parse_git_credential(&output.stdout).ok_or_else(auth_required)
}

pub async fn auth_source(user_id: i64) -> &'static str {
    if secret_path(user_id).is_file() { "vesper" }
    else if git_credential().await.is_ok() { "git" }
    else { "none" }
}
pub async fn connected(user_id: i64) -> bool { auth_source(user_id).await != "none" }

pub async fn access_token(user_id: i64) -> Result<String, ApiError> {
    if !secret_path(user_id).is_file() { return git_credential().await; }
    let blob = tokio::fs::read_to_string(secret_path(user_id)).await.map_err(|_| auth_required())?;
    let token = secure_store::dpapi("unprotect", &blob).await
        .map_err(|_| error("app_sync.github_auth_unavailable", StatusCode::SERVICE_UNAVAILABLE))?;
    if token.len() < 20 || token.len() > 2048 { return Err(auth_required()); }
    Ok(token)
}
async fn save_token(user_id: i64, token: &str) -> Result<(), ApiError> {
    if token.len() < 20 || token.len() > 2048 || !token.bytes().all(|b| b.is_ascii_graphic()) {
        return Err(bad());
    }
    let ciphertext = secure_store::dpapi("protect", token).await
        .map_err(|_| error("app_sync.github_auth_unavailable", StatusCode::SERVICE_UNAVAILABLE))?;
    let path = secret_path(user_id);
    tokio::fs::create_dir_all(path.parent().ok_or_else(bad)?).await.map_err(ApiError::internal)?;
    let temporary = path.with_extension(format!("{}.part", uuid::Uuid::new_v4()));
    tokio::fs::write(&temporary, ciphertext).await.map_err(ApiError::internal)?;
    if path.exists() { tokio::fs::remove_file(&path).await.map_err(ApiError::internal)?; }
    tokio::fs::rename(&temporary, path).await.map_err(ApiError::internal)
}
pub async fn disconnect(user_id: i64) -> Result<(), ApiError> {
    pending().lock().await.remove(&user_id);
    let marker = paths::data_dir().join("updates").join(user_id.to_string()).join("ready.json");
    match tokio::fs::remove_file(marker).await {
        Ok(()) => (),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => (),
        Err(err) => return Err(ApiError::internal(err)),
    }
    match tokio::fs::remove_file(secret_path(user_id)).await {
        Ok(()) => Ok(()),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(err) => Err(ApiError::internal(err)),
    }
}

pub fn api_client() -> Result<Client, ApiError> {
    Client::builder().user_agent("Vesper-Private-Updates/1.0")
        .connect_timeout(Duration::from_secs(12))
        .timeout(Duration::from_secs(30))
        .redirect(reqwest::redirect::Policy::none()).build().map_err(ApiError::internal)
}
pub fn download_client() -> Result<Client, ApiError> {
    Client::builder().user_agent("Vesper-Private-Updates/1.0")
        .connect_timeout(Duration::from_secs(12))
        .timeout(Duration::from_secs(1200))
        .redirect(reqwest::redirect::Policy::none()).build().map_err(ApiError::internal)
}
fn github_get(client: &Client, url: String, token: &str) -> reqwest::RequestBuilder {
    client.get(url)
        .header(header::ACCEPT, "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28")
        .bearer_auth(token)
}
async fn response_ok(response: Response) -> Result<Response, ApiError> {
    let status = response.status();
    if !status.is_success() { return Err(github_error(status)); }
    Ok(response)
}

#[derive(Debug, Deserialize)]
struct GithubRelease {
    tag_name: String,
    draft: bool,
    prerelease: bool,
    assets: Vec<GithubAsset>,
}
#[derive(Clone, Debug, Deserialize)]
struct GithubAsset {
    id: u64,
    name: String,
    size: u64,
    #[serde(default)]
    digest: Option<String>,
    state: String,
}
pub struct AvailableRelease {
    pub manifest: Manifest,
    pub package: Option<Package>,
    pub package_asset: Option<u64>,
}
fn choose_assets(feed: &Feed, release: GithubRelease, manifest: Manifest) -> Result<AvailableRelease, ApiError> {
    if release.draft || release.prerelease || manifest.channel != "stable" ||
        release.tag_name.strip_prefix('v').unwrap_or(&release.tag_name) !=
        manifest.version.strip_prefix('v').unwrap_or(&manifest.version) {
        return Err(invalid_data());
    }
    let package = super::app_sync::select(&manifest)?;
    let package_asset = if let Some(pkg) = &package {
        let asset = release.assets.iter().find(|a| a.name == pkg.file && a.state == "uploaded"
            && a.size == pkg.size).ok_or_else(invalid_data)?;
        if let Some(digest) = &asset.digest {
            if digest.to_lowercase() != format!("sha256:{}", pkg.sha256.to_lowercase()) {
                return Err(invalid_data());
            }
        }
        Some(asset.id)
    } else { None };
    if !configured(feed) { return Err(bad()); }
    Ok(AvailableRelease { manifest, package, package_asset })
}
fn api_base(feed: &Feed) -> String {
    format!("https://api.github.com/repos/{}/{}", feed.owner, feed.repo)
}
pub async fn get_asset(client: &Client, feed: &Feed, token: &str, asset_id: u64) -> Result<Response, ApiError> {
    let first = client.get(format!("{}/releases/assets/{asset_id}", api_base(feed)))
        .header(header::ACCEPT, "application/octet-stream")
        .header("X-GitHub-Api-Version", "2022-11-28")
        .bearer_auth(token).send().await.map_err(|_| error("app_sync.network", StatusCode::BAD_GATEWAY))?;
    if first.status().is_redirection() {
        let address = first.headers().get(header::LOCATION).ok_or_else(invalid_data)?
            .to_str().map_err(|_| invalid_data())?;
        let url = Url::parse(address).map_err(|_| invalid_data())?;
        let host = url.host_str().ok_or_else(invalid_data)?;
        if url.scheme() != "https" ||
            !(host == "githubusercontent.com" || host.ends_with(".githubusercontent.com")) ||
            !url.username().is_empty() || url.password().is_some() {
            return Err(invalid_data());
        }
        // Signed CDN URL only: never forward the GitHub bearer outside api.github.com.
        let second = client.get(url).send().await
            .map_err(|_| error("app_sync.network", StatusCode::BAD_GATEWAY))?;
        return response_ok(second).await;
    }
    let response = response_ok(first).await?;
    if response.headers().get(header::CONTENT_TYPE).is_some_and(|v| {
        v.to_str().unwrap_or("").to_ascii_lowercase().contains("json")
    }) { return Err(invalid_data()); }
    Ok(response)
}
pub async fn latest(feed: &Feed, user_id: i64) -> Result<AvailableRelease, ApiError> {
    if !configured(feed) { return Err(bad()); }
    let token = access_token(user_id).await?;
    let client = api_client()?;
    // Never accept a public repository, even if the user accidentally pastes one.
    let details: serde_json::Value = response_ok(github_get(&client, api_base(feed), &token)
        .send().await.map_err(|_| error("app_sync.network", StatusCode::BAD_GATEWAY))?).await?
        .json().await.map_err(|_| invalid_data())?;
    if details.get("private").and_then(|value| value.as_bool()) != Some(true) {
        return Err(error("app_sync.github_must_be_private", StatusCode::CONFLICT));
    }
    let release: GithubRelease = response_ok(github_get(&client,
        format!("{}/releases/latest", api_base(feed)), &token)
        .send().await.map_err(|_| error("app_sync.network", StatusCode::BAD_GATEWAY))?).await?
        .json().await.map_err(|_| invalid_data())?;
    let asset = release.assets.iter().find(|a| a.name == "manifest.json" && a.state == "uploaded"
        && a.size > 0 && a.size <= 64 * 1024).ok_or_else(invalid_data)?;
    let response = get_asset(&client, feed, &token, asset.id).await?;
    let mut body = Vec::new();
    use futures_util::StreamExt;
    let mut chunks = response.bytes_stream();
    while let Some(chunk) = chunks.next().await {
        let chunk = chunk.map_err(|_| invalid_data())?;
        if body.len().saturating_add(chunk.len()) > 64 * 1024 { return Err(invalid_data()); }
        body.extend_from_slice(&chunk);
    }
    let manifest = serde_json::from_slice(&body).map_err(|_| invalid_data())?;
    choose_assets(feed, release, manifest)
}

#[derive(Serialize)]
pub struct DeviceStart {
    pub user_code: String,
    pub verification_uri: String,
    pub expires_in: u64,
    pub interval: u64,
}
#[derive(Deserialize)]
struct DeviceCode {
    device_code: String,
    user_code: String,
    verification_uri: String,
    expires_in: u64,
    interval: u64,
}
#[derive(Deserialize)]
struct DevicePoll {
    #[serde(default)]
    access_token: Option<String>,
    #[serde(default)]
    error: Option<String>,
}
struct Pending {
    device_code: String,
    client_id: String,
    expires: Instant,
    next_poll: Instant,
    interval: Duration,
}
static PENDING: OnceLock<Mutex<HashMap<i64, Pending>>> = OnceLock::new();
fn pending() -> &'static Mutex<HashMap<i64, Pending>> { PENDING.get_or_init(|| Mutex::new(HashMap::new())) }

pub async fn start(user_id: i64, client_id: &str) -> Result<DeviceStart, ApiError> {
    if client_id.is_empty() || client_id.len() > 100 || !client_id.bytes()
        .all(|c| c.is_ascii_alphanumeric() || c == b'.') { return Err(bad()); }
    let response = api_client()?.post("https://github.com/login/device/code")
        .header(header::ACCEPT, "application/json")
        .header(header::CONTENT_TYPE, "application/x-www-form-urlencoded")
        .body(format!("client_id={client_id}&scope=repo"))
        .send().await.map_err(|_| error("app_sync.network", StatusCode::BAD_GATEWAY))?;
    if !response.status().is_success() {
        return Err(error("app_sync.github_client_invalid", StatusCode::BAD_REQUEST));
    }
    let response: DeviceCode = response.json().await.map_err(|_| invalid_data())?;
    if response.device_code.is_empty() || response.expires_in == 0 ||
        response.verification_uri != "https://github.com/login/device" { return Err(invalid_data()); }
    let interval = Duration::from_secs(response.interval.max(5));
    pending().lock().await.insert(user_id, Pending {
        device_code: response.device_code,
        client_id: client_id.to_owned(),
        expires: Instant::now() + Duration::from_secs(response.expires_in.min(900)),
        next_poll: Instant::now() + interval,
        interval,
    });
    Ok(DeviceStart { user_code: response.user_code,
        verification_uri: response.verification_uri,
        expires_in: response.expires_in, interval: interval.as_secs() })
}
#[derive(Serialize)]
pub struct PollResult { pub connected: bool, pub pending: bool, pub interval: u64 }
pub async fn poll(user_id: i64) -> Result<PollResult, ApiError> {
    let mut map = pending().lock().await;
    let state = map.get_mut(&user_id).ok_or_else(|| error("app_sync.github_auth_expired", StatusCode::GONE))?;
    let now = Instant::now();
    if now >= state.expires {
        map.remove(&user_id);
        return Err(error("app_sync.github_auth_expired", StatusCode::GONE));
    }
    if now < state.next_poll {
        return Ok(PollResult { connected: false, pending: true, interval: state.interval.as_secs() });
    }
    let client_id = state.client_id.clone();
    let device_code = state.device_code.clone();
    state.next_poll = now + state.interval;
    drop(map);
    let reply = api_client()?.post("https://github.com/login/oauth/access_token")
        .header(header::ACCEPT, "application/json")
        .header(header::CONTENT_TYPE, "application/x-www-form-urlencoded")
        .body(format!("client_id={client_id}&device_code={device_code}&grant_type=urn:ietf:params:oauth:grant-type:device_code"))
        .send().await.map_err(|_| error("app_sync.network", StatusCode::BAD_GATEWAY))?;
    if !reply.status().is_success() { return Err(github_error(reply.status())); }
    let answer: DevicePoll = reply.json().await.map_err(|_| invalid_data())?;
    if let Some(token) = answer.access_token {
        save_token(user_id, &token).await?;
        pending().lock().await.remove(&user_id);
        return Ok(PollResult { connected: true, pending: false, interval: 0 });
    }
    if answer.error.as_deref() == Some("slow_down") {
        if let Some(p) = pending().lock().await.get_mut(&user_id) {
            p.interval += Duration::from_secs(5);
            p.next_poll = Instant::now() + p.interval;
            return Ok(PollResult { connected: false, pending: true, interval: p.interval.as_secs() });
        }
    }
    if answer.error.as_deref() == Some("authorization_pending") {
        let interval = pending().lock().await.get(&user_id)
            .map_or(5, |state| state.interval.as_secs());
        return Ok(PollResult { connected: false, pending: true, interval });
    }
    pending().lock().await.remove(&user_id);
    Err(error("app_sync.github_auth_expired", StatusCode::GONE))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn parses_existing_git_credential_without_accepting_another_host() {
        let data = b"protocol=https\nhost=github.com\nusername=git\npassword=github_pat_valid_example_token\n\n";
        assert_eq!(parse_git_credential(data).as_deref(), Some("github_pat_valid_example_token"));
        assert!(parse_git_credential(b"protocol=https\nhost=evil.example\npassword=github_pat_valid_example_token\n").is_none());
        assert!(parse_git_credential(b"protocol=http\nhost=github.com\npassword=github_pat_valid_example_token\n").is_none());
        assert!(parse_git_credential(b"protocol=https\nhost=github.com\npassword=invalid\n").is_none());
    }
    #[test]
    fn rejects_invalid_repository_identifiers() {
        assert!(validate_feed(&Feed { owner: "alice".into(), repo: "vesper".into(), client_id: "".into() }).is_ok());
        for value in ["../private", "a/b", "https://github.com", ""] {
            assert!(validate_feed(&Feed { owner: value.into(), repo: "vesper".into(), client_id: "".into() }).is_err());
        }
    }
    #[test]
    fn rejects_mismatched_tag_asset_and_digest() {
        let feed = Feed { owner: "alice".into(), repo: "vesper".into(), client_id: "".into() };
        let manifest = Manifest { schema: 1, product: "vesper-unified".into(), version: "0.7.0".into(),
            channel: "stable".into(), packages: vec![Package { os: std::env::consts::OS.into(),
            arch: std::env::consts::ARCH.into(), file: "Vesper-Setup-0.7.0-x64.exe".into(),
            sha256: "a".repeat(64), size: 10 }] };
        let release = |tag: &str, digest: &str| GithubRelease { tag_name: tag.into(), draft: false,
            prerelease: false, assets: vec![GithubAsset { id: 2,
            name: "Vesper-Setup-0.7.0-x64.exe".into(), size: 10,
            digest: Some(format!("sha256:{digest}")), state: "uploaded".into() }] };
        assert!(choose_assets(&feed, release("v0.7.0", &"a".repeat(64)), manifest.clone()).is_ok());
        assert!(choose_assets(&feed, release("v0.8.0", &"a".repeat(64)), manifest.clone()).is_err());
        assert!(choose_assets(&feed, release("v0.7.0", &"b".repeat(64)), manifest).is_err());
    }
}
