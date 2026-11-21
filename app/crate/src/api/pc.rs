// The phone's link to a PC. Vesper on a phone keeps its own scratchpad, home and settings; the AI side (Pi, chat,
// images, ComfyUI, the permission gate) lives on the PC, so a linked phone's backend forwards those routes there.
//
// The UI talks only to its own origin. The phone backend forwards a narrow,
// method-and-capability-checked set of HTTP/WS routes using a PC mobile-class
// session obtained from a one-time code. Remote SSE events are relayed into
// the owning phone user's hub. The PC bearer never reaches the WebView.
// The entire remote link remains disabled behind ENABLED until release checks pass.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, OnceLock, RwLock};
use std::time::Duration;

use axum::body::Body;
use axum::extract::ws::{CloseFrame, Message as Local, WebSocket, WebSocketUpgrade};
use axum::extract::{FromRequestParts, Request, State};
use axum::http::header::{ACCEPT, AUTHORIZATION, SET_COOKIE};
use axum::http::request::Parts;
use axum::http::{HeaderMap, HeaderName, HeaderValue, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::ApiError;
use crate::core::hub::Hub;
use crate::core::sessions::Caller;
use crate::state::AppState;

/// Phase 0 stop-ship gate. Do not enable before per-user authorization, revocation,
/// and the remote transport security checks in docs/mobile/IMPLEMENTATION_PLAN.md.
pub const ENABLED: bool = false;

/// Candidate prefixes to intercept, including sensitive families that must
/// be rejected. Only pc_policy::classify can actually authorize forwarding.
const PC_ROUTES: &[&str] = &[
    "/api/ai-chat",
    "/api/comfyui",
    "/api/suno-integration",
    "/api/toolkit",
    "/api/terminal",
    "/api/editor",
    "/api/tools",
    "/api/mcp",
    "/api/approvals",
    "/api/permissions",
];

const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
const STATUS_TIMEOUT: Duration = Duration::from_secs(3);
const RETRY: Duration = Duration::from_secs(3);
const MAX_PROXY_BODY: usize = 16 * 1024 * 1024;
const MAX_SSE_BUFFER: usize = 256 * 1024;

#[derive(Clone, Serialize, Deserialize)]
struct Link {
    /// The pinned loopback test endpoint or private HTTPS tailnet hostname.
    url: String,
    /// The PC session the phone holds for the person.
    token: String,
    /// The phone's own user the PC's events are replayed to.
    user_id: i64,
}

// Each local profile owns exactly its own link; a second user never inherits
// the first user's remote bearer or event relay.
static LINKS: OnceLock<RwLock<HashMap<i64, Link>>> = OnceLock::new();
static GENERATIONS: OnceLock<RwLock<HashMap<i64, u64>>> = OnceLock::new();

fn links() -> &'static RwLock<HashMap<i64, Link>> {
    LINKS.get_or_init(|| RwLock::new(HashMap::new()))
}
fn generations() -> &'static RwLock<HashMap<i64, u64>> {
    GENERATIONS.get_or_init(|| RwLock::new(HashMap::new()))
}
fn generation(user_id: i64) -> u64 {
    *generations().read().unwrap().get(&user_id).unwrap_or(&0)
}
fn invalidate(user_id: i64) -> u64 {
    let mut generations = generations().write().unwrap();
    let entry = generations.entry(user_id).or_insert(0);
    *entry += 1;
    *entry
}
fn file(user_id: i64) -> PathBuf {
    crate::core::paths::secrets_dir().join("pc-links").join(format!("{user_id}.json"))
}

fn revocation_file(user_id: i64) -> PathBuf {
    crate::core::paths::secrets_dir().join("pc-links").join(format!("{user_id}.revocation"))
}

/// Legacy pc.json contained an app-class password-login token: never import it.
/// Load only owner-labelled links from app-private files, rejecting symlinks,
/// permissive Unix file modes and malformed/stale link formats.
pub fn load() {
    let dir = crate::core::paths::secrets_dir().join("pc-links");
    let Ok(entries) = std::fs::read_dir(dir) else { return; };
    let mut loaded = HashMap::new();
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(user_id) = path.file_stem()
            .and_then(|s| s.to_str()).and_then(|s| s.parse::<i64>().ok()) else { continue; };
        if user_id <= 0 || path.extension().and_then(|s| s.to_str()) != Some("json")
            || revocation_file(user_id).exists() { continue; }
        let Ok(meta) = std::fs::symlink_metadata(&path) else { continue; };
        if !meta.file_type().is_file() || meta.len() > 2048 { continue; }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            if meta.permissions().mode() & 0o077 != 0 { continue; }
        }
        let Ok(bytes) = std::fs::read(&path) else { continue; };
        let Ok(link) = serde_json::from_slice::<Link>(&bytes) else { continue; };
        if link.user_id == user_id && link.token.len() == 64
            && link.token.bytes().all(|b| b.is_ascii_hexdigit())
            && normalize_url(&link.url).ok().as_deref() == Some(link.url.as_str()) {
            loaded.insert(user_id, link);
        }
    }
    *links().write().unwrap() = loaded;
}

fn current(user_id: i64) -> Option<Link> {
    links().read().unwrap().get(&user_id).cloned()
}

fn save(user_id: i64, link: Option<&Link>) -> std::io::Result<()> {
    if user_id <= 0 || link.is_some_and(|link| link.user_id != user_id) {
        return Err(std::io::Error::new(std::io::ErrorKind::PermissionDenied, "pc.link_owner"));
    }
    let path = file(user_id);
    match link {
        Some(link) => {
            if let Some(dir) = path.parent() {
                std::fs::create_dir_all(dir)?;
            }
            write_private(&path, &serde_json::to_vec(link).map_err(std::io::Error::other)?)?;
            links().write().unwrap().insert(user_id, link.clone());
        }
        None => {
            match std::fs::remove_file(&path) {
                Err(err) if err.kind() != std::io::ErrorKind::NotFound => return Err(err),
                _ => {}
            }
            links().write().unwrap().remove(&user_id);
        }
    }
    invalidate(user_id);
    Ok(())
}

/// Atomic, same-directory replacement, so crashes cannot leave partial tokens.
/// Only app-private backend code reads this; the WebView never receives it.
fn write_private(path: &std::path::Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let temporary = path.with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
    let result = (|| {
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        let mut target = options.open(&temporary)?;
        target.write_all(bytes)?;
        target.sync_all()?;
        std::fs::rename(&temporary, path)
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(temporary);
    }
    result
}

/// Keep the mobile bearer until the PC acknowledges logout. Losing network
/// must not silently discard the only credential able to revoke that session.
/// The file is backend-private, atomic, and blocks a new link for its owner.
fn pending_revocation(user_id: i64) -> std::io::Result<Option<Link>> {
    pending_revocation_at(&revocation_file(user_id), user_id)
}

fn pending_revocation_at(path: &std::path::Path, user_id: i64) -> std::io::Result<Option<Link>> {
    let meta = match std::fs::symlink_metadata(path) {
        Ok(meta) => meta,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e),
    };
    let invalid = || std::io::Error::new(std::io::ErrorKind::InvalidData, "pc.invalid_revocation");
    if !meta.file_type().is_file() || meta.len() > 2048 { return Err(invalid()); }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if meta.permissions().mode() & 0o077 != 0 { return Err(invalid()); }
    }
    let link: Link = serde_json::from_slice(&std::fs::read(path)?).map_err(|_| invalid())?;
    if link.user_id != user_id || link.token.len() != 64
        || !link.token.bytes().all(|b| b.is_ascii_hexdigit())
        || normalize_url(&link.url).ok().as_deref() != Some(link.url.as_str()) {
        return Err(invalid());
    }
    Ok(Some(link))
}

async fn flush_revocation(user_id: i64) -> Result<bool, ApiError> {
    let Some(old) = pending_revocation(user_id).map_err(ApiError::internal)? else { return Ok(true); };
    let transport = match pc_client(&old.url).await {
        Ok(transport) => transport,
        Err(_) => return Ok(false),
    };
    let result = transport.post(format!("{}/api/auth/logout", old.url))
        .bearer_auth(&old.token).timeout(STATUS_TIMEOUT).send().await;
    let confirmed = result.is_ok_and(|res| res.status().is_success()
        || res.status() == StatusCode::UNAUTHORIZED);
    if confirmed {
        // Two concurrent status requests may confirm the same revocation.
        match std::fs::remove_file(revocation_file(user_id)) {
            Err(err) if err.kind() != std::io::ErrorKind::NotFound =>
                return Err(ApiError::internal(err)),
            _ => {}
        }
    }
    Ok(confirmed)
}

pub fn routes() -> Router<AppState> {
    if !ENABLED {
        // Read-only status is safe for the UI; linking and unlinking are not mounted.
        return Router::new().route("/pc-link/status", get(|| async {
            Json(json!({ "linked": false, "enabled": false }))
        }));
    }
    Router::new()
        .route("/pc-link", get(show).put(connect).delete(unlink))
        .route("/pc-link/status", get(status))
}

/// `http://host:port` and nothing else: no credentials, path, query or fragment to smuggle anything in.
fn normalize_url(raw: &str) -> Result<String, ApiError> {
    let bad = || ApiError::new(StatusCode::BAD_REQUEST, "pc.bad_url");
    let url = reqwest::Url::parse(raw.trim()).map_err(|_| bad())?;
    let host = url.host_str().ok_or_else(bad)?;
    let local = matches!(host, "localhost" | "127.0.0.1" | "[::1]");
    let tailnet = host.ends_with(".ts.net") && host.len() > ".ts.net".len()
        && host.split('.').all(|label| !label.is_empty()
            && !label.starts_with('-') && !label.ends_with('-')
            && label.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-'));
    if !url.username().is_empty() || url.password().is_some()
        || url.query().is_some() || url.fragment().is_some() || url.path() != "/"
        || !(local && matches!(url.scheme(), "http" | "https")
             || tailnet && url.scheme() == "https" && url.port().is_none()) {
        return Err(bad());
    }
    Ok(url.as_str().trim_end_matches('/').to_owned())
}

fn tailnet_ip(ip: std::net::IpAddr) -> bool {
    match ip {
        std::net::IpAddr::V4(v4) => {
            let b = v4.octets();
            b[0] == 100 && (64..=127).contains(&b[1])
        }
        std::net::IpAddr::V6(v6) => v6.octets()[..6] == [0xfd, 0x7a, 0x11, 0x5c, 0xa1, 0xe0],
    }
}

/// Resolve once per outgoing connection and reject public/LAN/loopback/private
/// targets for tailnet HTTPS names. No untrusted proxy or redirects.
async fn pc_addresses(url: &str) -> Result<Option<(String, Vec<std::net::SocketAddr>)>, ApiError> {
    let parsed = reqwest::Url::parse(url).map_err(ApiError::internal)?;
    let host = parsed.host_str().ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "pc.bad_url"))?;
    let port = parsed.port_or_known_default().unwrap_or(443);
    if matches!(host, "localhost" | "127.0.0.1" | "[::1]") {
        // Never ask DNS to resolve a loopback-only test destination. Pinning
        // also prevents a tampered hosts entry from turning localhost into SSRF.
        let ips: Vec<std::net::IpAddr> = if host == "localhost" {
            vec![std::net::Ipv4Addr::LOCALHOST.into(), std::net::Ipv6Addr::LOCALHOST.into()]
        } else {
            vec![host.trim_matches(&['[', ']'][..]).parse().map_err(|_| {
                ApiError::new(StatusCode::BAD_REQUEST, "pc.bad_destination")
            })?]
        };
        let addresses = ips.into_iter().map(|ip| std::net::SocketAddr::new(ip, port)).collect();
        return Ok(Some((host.to_owned(), addresses)));
    }
    let addresses: Vec<_> = tokio::net::lookup_host((host, port)).await
        .map_err(|_| ApiError::new(StatusCode::BAD_GATEWAY, "pc.unreachable"))?.collect();
    if addresses.is_empty() || addresses.iter().any(|a| !tailnet_ip(a.ip())) {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "pc.bad_destination"));
    }
    Ok(Some((host.to_owned(), addresses)))
}

async fn pc_client(url: &str) -> Result<reqwest::Client, ApiError> {
    let addresses = pc_addresses(url).await?;
    let mut builder = reqwest::Client::builder().connect_timeout(CONNECT_TIMEOUT)
        .no_proxy().redirect(reqwest::redirect::Policy::none());
    if let Some((host, addrs)) = addresses {
        builder = builder.resolve_to_addrs(&host, &addrs);
    }
    builder.build().map_err(ApiError::internal)
}

#[derive(Serialize)]
struct Shown {
    linked: bool,
    url: Option<String>,
}

async fn show(caller: Caller) -> Result<Json<Shown>, ApiError> {
    super::auth::person(&caller)?;
    let link = current(caller.user_id);
    Ok(Json(Shown { linked: link.is_some(), url: link.map(|l| l.url) }))
}

#[derive(Deserialize)]
struct PairRequest {
    url: String,
    code: String,
    label: Option<String>,
}

#[derive(Deserialize)]
struct Redeemed {
    token: String,
    client: String,
    user_id: i64,
}

/// Redeem only a one-time mobile code; never accept a PC user password.
/// This endpoint is not mounted while ENABLED is false.
async fn connect(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<PairRequest>,
) -> Result<Json<Value>, ApiError> {
    super::auth::person(&caller)?;
    if current(caller.user_id).is_some() {
        return Err(ApiError::new(StatusCode::CONFLICT, "pc.already_linked"));
    }
    if !flush_revocation(caller.user_id).await? {
        return Err(ApiError::new(StatusCode::CONFLICT, "pc.revocation_pending"));
    }
    if body.code.len() > 32 || body.code.len() < 8
        || body.label.as_deref().is_some_and(|l| l.len() > 80) {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "pc.bad_pairing"));
    }
    let url = normalize_url(&body.url)?;
    let transport = pc_client(&url).await?;
    let reply = transport.post(format!("{url}/api/pair/redeem"))
        .json(&json!({ "code": body.code, "label": body.label }))
        .timeout(STATUS_TIMEOUT).send().await
        .map_err(|_| ApiError::new(StatusCode::BAD_GATEWAY, "pc.unreachable"))?;
    if !reply.status().is_success() {
        return Err(ApiError::new(
            if reply.status() == StatusCode::TOO_MANY_REQUESTS { StatusCode::TOO_MANY_REQUESTS }
            else { StatusCode::UNAUTHORIZED }, "pc.pair_failed"
        ));
    }
    let paired: Redeemed = reply.json().await
        .map_err(|_| ApiError::new(StatusCode::BAD_GATEWAY, "pc.bad_pairing"))?;
    if paired.client != "mobile" || paired.user_id <= 0 || paired.token.len() != 64 {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "pc.bad_pairing"));
    }
    let link = Link { url, token: paired.token, user_id: caller.user_id };
    save(caller.user_id, Some(&link)).map_err(ApiError::internal)?;
    let generation = generation(caller.user_id);
    tokio::spawn(relay(link, state.hub, generation));
    Ok(Json(json!({ "linked": true })))
}

async fn unlink(State(_): State<AppState>, caller: Caller) -> Result<Json<Value>, ApiError> {
    super::auth::person(&caller)?;
    if let Some(old) = current(caller.user_id) {
        // Persist the revocation before clearing the link, including offline.
        // Never replace an earlier unresolved revocation with another token.
        if pending_revocation(caller.user_id).map_err(ApiError::internal)?.is_some() {
            return Err(ApiError::new(StatusCode::CONFLICT, "pc.revocation_pending"));
        }
        write_private(&revocation_file(caller.user_id), &serde_json::to_vec(&old).map_err(ApiError::internal)?)
            .map_err(ApiError::internal)?;
        links().write().unwrap().remove(&caller.user_id);
        invalidate(caller.user_id);
    }
    save(caller.user_id, None).map_err(ApiError::internal)?;
    let confirmed = flush_revocation(caller.user_id).await?;
    Ok(Json(json!({ "ok": true, "revocation_pending": !confirmed })))
}

/// Is the PC there, and does it still know this session?
async fn status(caller: Caller) -> Result<Json<Value>, ApiError> {
    super::auth::person(&caller)?;
    let Some(link) = current(caller.user_id) else {
        // Polling retries a durable offline unlink on the next safe connection.
        let confirmed = flush_revocation(caller.user_id).await?;
        return Ok(Json(json!({ "linked": false, "revocation_pending": !confirmed })));
    };
    let me = match pc_client(&link.url).await {
        Ok(transport) => transport.get(format!("{}/api/auth/me", link.url))
            .bearer_auth(&link.token).timeout(STATUS_TIMEOUT).send().await,
        Err(_) => return Ok(Json(json!({ "linked": true, "url": link.url, "reachable": false }))),
    };
    Ok(Json(match me {
        Ok(res) if res.status().is_success() => {
            let who: Value = res.json().await.unwrap_or(Value::Null);
            json!({ "linked": true, "url": link.url, "reachable": true, "signed_in": true, "pc_user": who["user_name"] })
        }
        // The PC answered but no longer knows the session (it was revoked, or the PC was reset).
        Ok(_) => json!({ "linked": true, "url": link.url, "reachable": true, "signed_in": false }),
        Err(_) => json!({ "linked": true, "url": link.url, "reachable": false }),
    }))
}

fn wants(path: &str) -> bool {
    PC_ROUTES
        .iter()
        .any(|prefix| path == *prefix || path.strip_prefix(prefix).is_some_and(|rest| rest.starts_with('/')))
}

/// Headers that are about one hop, or about who is asking: they do not travel to the PC.
fn local_only(name: &HeaderName) -> bool {
    matches!(
        name.as_str(),
        "host" | "connection" | "keep-alive" | "proxy-authenticate" | "proxy-authorization" | "te" | "trailer"
            | "transfer-encoding" | "upgrade" | "cookie" | "authorization" | "origin" | "referer"
            | "sec-websocket-key" | "sec-websocket-version" | "sec-websocket-extensions" | "sec-websocket-accept"
            | "forwarded" | "x-forwarded-for" | "x-forwarded-host" | "x-forwarded-proto"
            | "x-real-ip" | "proxy-connection"
    )
}

fn is_websocket(headers: &HeaderMap) -> bool {
    headers
        .get("upgrade")
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.eq_ignore_ascii_case("websocket"))
}

/// Middleware: with a link, the PC's routes (and `/api/pc/*`) go to the PC; everything else stays here.
pub async fn forward(State(state): State<AppState>, req: Request, next: Next) -> Response {
    let path = req.uri().path().to_owned();
    let target = match path.strip_prefix("/api/pc/") {
        Some(rest) => {
            let candidate = format!("/api/{rest}");
            if !wants(&candidate) {
                return StatusCode::FORBIDDEN.into_response();
            }
            candidate
        }
        None if wants(&path) => path.clone(),
        None => return next.run(req).await,
    };
    // A prefix alone never authorizes a method or a capability.
    if super::pc_policy::classify(req.method(), &target).is_none() {
        return StatusCode::FORBIDDEN.into_response();
    }
    let (mut parts, body) = req.into_parts();
    let caller = match Caller::from_request_parts(&mut parts, &state).await {
        Ok(caller) => caller,
        Err(err) => return err.into_response(),
    };
    if let Err(err) = super::auth::person(&caller) {
        return err.into_response();
    }
    let Some(link) = current(caller.user_id) else {
        // Explicit PC URLs must never fall through to a local feature.
        if path.starts_with("/api/pc/") {
            return StatusCode::FORBIDDEN.into_response();
        }
        return next.run(Request::from_parts(parts, body)).await;
    };
    proxy(link, Request::from_parts(parts, body), target).await
}

fn unreachable_response() -> Response {
    ApiError::new(StatusCode::BAD_GATEWAY, "pc.unreachable").into_response()
}

async fn proxy(link: Link, req: Request, path: String) -> Response {
    let (mut parts, body) = req.into_parts();
    let query = parts.uri.query().map(|q| format!("?{q}")).unwrap_or_default();
    let url = format!("{}{}{}", link.url, path, query);
    if parts.headers.get(axum::http::header::CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse::<usize>().ok())
        .is_some_and(|n| n > MAX_PROXY_BODY)
    {
        return StatusCode::PAYLOAD_TOO_LARGE.into_response();
    }
    if is_websocket(&parts.headers) {
        return websocket(link, &mut parts, url).await;
    }
    let body = match axum::body::to_bytes(body, MAX_PROXY_BODY).await {
        Ok(bytes) => bytes,
        Err(_) => return StatusCode::PAYLOAD_TOO_LARGE.into_response(),
    };
    let mut headers = HeaderMap::new();
    for (name, value) in &parts.headers {
        if !local_only(name) {
            headers.append(name.clone(), value.clone());
        }
    }
    let Ok(bearer) = HeaderValue::from_str(&format!("Bearer {}", link.token)) else {
        return unreachable_response();
    };
    headers.insert(AUTHORIZATION, bearer);
    let transport = match pc_client(&link.url).await {
        Ok(transport) => transport,
        Err(err) => return err.into_response(),
    };
    let sent = transport
        .request(parts.method.clone(), &url)
        .headers(headers)
        .body(body)
        .send()
        .await;
    let Ok(res) = sent else {
        return unreachable_response();
    };
    if res.status().is_redirection() {
        return ApiError::new(StatusCode::FORBIDDEN, "pc.redirect_forbidden").into_response();
    }
    let mut out = Response::builder().status(res.status());
    for (name, value) in res.headers() {
        // The PC's cookies are the PC's: they never become the phone's.
        if !local_only(name) && name != SET_COOKIE {
            out = out.header(name, value);
        }
    }
    out.body(Body::from_stream(res.bytes_stream()))
        .unwrap_or_else(|_| unreachable_response())
}

async fn websocket(link: Link, parts: &mut Parts, url: String) -> Response {
    if !super::websocket_origin_ok(&parts.headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let upgrade = match WebSocketUpgrade::from_request_parts(parts, &()).await {
        Ok(upgrade) => upgrade.max_frame_size(64 * 1024).max_message_size(256 * 1024),
        Err(err) => return err.into_response(),
    };
    let ws_url = url.replacen("http", "ws", 1);
    upgrade.on_upgrade(move |socket| bridge(socket, ws_url, link))
}

/// Frames in both directions, untouched, until either side goes.
async fn bridge(mut phone: WebSocket, url: String, link: Link) {
    use tokio_tungstenite::tungstenite::{client::IntoClientRequest, Message as Remote};
    let request = url.into_client_request().ok().and_then(|mut r| {
        r.headers_mut().insert(AUTHORIZATION, HeaderValue::from_str(&format!("Bearer {}", link.token)).ok()?);
        Some(r)
    });
    // Connect to the pre-validated IP, not a second DNS lookup. The TLS layer
    // still verifies the original tailnet hostname and rejects a bad cert.
    let pc = if let Some(request) = request {
        let targets = match pc_addresses(&link.url).await {
            Ok(Some((_, addresses))) => addresses,
            Ok(None) => {
                let parsed = reqwest::Url::parse(&link.url).ok();
                if let Some(parsed) = parsed {
                    let host = parsed.host_str().unwrap_or("127.0.0.1");
                    let port = parsed.port_or_known_default().unwrap_or(80);
                    tokio::net::lookup_host((host, port)).await.map(|a| a.collect()).unwrap_or_default()
                } else { vec![] }
            }
            Err(_) => vec![],
        };
        let mut connected = None;
        for addr in targets {
            let tcp = match tokio::time::timeout(CONNECT_TIMEOUT, tokio::net::TcpStream::connect(addr)).await {
                Ok(Ok(tcp)) => tcp,
                _ => continue,
            };
            let config = tokio_tungstenite::tungstenite::protocol::WebSocketConfig {
                max_frame_size: Some(64 * 1024),
                max_message_size: Some(256 * 1024),
                ..Default::default()
            };
            if let Ok(pair) = tokio_tungstenite::client_async_tls_with_config(request.clone(), tcp, Some(config), None).await {
                connected = Some(pair);
                break;
            }
        }
        connected
    } else { None };
    let Some((pc, _)) = pc else {
        let _ = phone
            .send(Local::Close(Some(CloseFrame { code: 1011, reason: "pc.unreachable".into() })))
            .await;
        return;
    };
    let (mut to_pc, mut from_pc) = pc.split();
    let (mut to_phone, mut from_phone) = phone.split();
    let up = async {
        while let Some(Ok(message)) = from_phone.next().await {
            let sent = match message {
                Local::Text(text) => Remote::Text(text),
                Local::Binary(bytes) => Remote::Binary(bytes),
                Local::Ping(bytes) => Remote::Ping(bytes),
                Local::Pong(bytes) => Remote::Pong(bytes),
                Local::Close(_) => break,
            };
            if to_pc.send(sent).await.is_err() {
                break;
            }
        }
        let _ = to_pc.close().await;
    };
    let down = async {
        while let Some(Ok(message)) = from_pc.next().await {
            let sent = match message {
                Remote::Text(text) => Local::Text(text),
                Remote::Binary(bytes) => Local::Binary(bytes),
                Remote::Ping(bytes) => Local::Ping(bytes),
                Remote::Pong(bytes) => Local::Pong(bytes),
                Remote::Close(_) => break,
                Remote::Frame(_) => continue,
            };
            if to_phone.send(sent).await.is_err() {
                break;
            }
        }
        let _ = to_phone.close().await;
    };
    tokio::select! { _ = up => {}, _ = down => {} }
}

/// Replays the PC's live events into this phone's hub, for as long as this link is the current one.
pub fn start_relay(hub: Arc<Hub>) {
    for link in links().read().unwrap().values().cloned().collect::<Vec<_>>() {
        let generation = invalidate(link.user_id);
        tokio::spawn(relay(link, hub.clone(), generation));
    }
}

async fn relay(link: Link, hub: Arc<Hub>, expected_generation: u64) {
    while generation(link.user_id) == expected_generation {
        let res = match pc_client(&link.url).await {
            Ok(transport) => transport.get(format!("{}/api/events", link.url))
                .bearer_auth(&link.token).header(ACCEPT, "text/event-stream")
                .send().await,
            Err(_) => {
                tokio::time::sleep(RETRY).await;
                continue;
            }
        };
        if let Ok(res) = res.and_then(|r| r.error_for_status()) {
            let mut stream = res.bytes_stream();
            let mut buffer = String::new();
            while let Some(Ok(chunk)) = stream.next().await {
                if generation(link.user_id) != expected_generation {
                    return;
                }
                if !push_sse(&mut buffer, &chunk) {
                    // A peer that never terminates an event must not grow our heap.
                    break;
                }
                for event in drain_events(&mut buffer) {
                    hub.publish(link.user_id, event);
                }
            }
        }
        tokio::time::sleep(RETRY).await;
    }
}

/// Reject an incomplete SSE frame before its accumulation becomes unbounded.
fn push_sse(buffer: &mut String, chunk: &[u8]) -> bool {
    let incoming = String::from_utf8_lossy(chunk);
    if buffer.len().saturating_add(incoming.len()) > MAX_SSE_BUFFER {
        return false;
    }
    buffer.push_str(&incoming);
    true
}

/// The complete SSE events in `buffer` (blank-line separated), as JSON, tagged as the PC's; a partial one stays.
fn drain_events(buffer: &mut String) -> Vec<Value> {
    let mut events = vec![];
    while let Some(end) = buffer.find("\n\n") {
        let frame: String = buffer.drain(..end + 2).collect();
        for line in frame.lines() {
            if let Some(data) = line.strip_prefix("data:") {
                if let Ok(mut event) = serde_json::from_str::<Value>(data.trim()) {
                    if let Some(object) = event.as_object_mut() {
                        object.insert("pc".into(), json!(true));
                    }
                    events.push(event);
                }
            }
        }
    }
    events
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn offline_revocation_file_is_private_and_owner_bound() {
        let dir = std::env::temp_dir().join(format!("vesper-revoke-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&dir).unwrap();
        let path = dir.join("7.revocation");
        let old = Link { url: "https://pc.tailnet.ts.net".into(), token: "a".repeat(64), user_id: 7 };
        write_private(&path, &serde_json::to_vec(&old).unwrap()).unwrap();
        assert!(pending_revocation_at(&path, 7).unwrap().is_some());
        assert!(pending_revocation_at(&path, 8).is_err());
        #[cfg(unix)] {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(&path).unwrap().permissions().mode() & 0o077, 0);
        }
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn remote_linking_is_disabled_until_phase_one() {
        assert!(!ENABLED, "PC linking must remain gated off until Phase 1 security is complete");
    }

    #[tokio::test]
    async fn disabled_link_routes_expose_status_but_not_mutations() {
        use crate::db::testing::TestDb;
        use tower::ServiceExt;

        let db = TestDb::new().await;
        let hub: Arc<Hub> = Default::default();
        let state = AppState {
            db: db.pool.clone(),
            pi: Arc::new(crate::pi::PiManager::new(
                db.pool.clone(), std::env::temp_dir(), std::env::temp_dir(), hub.clone()
            )),
            system_token_hash: Arc::from("unused-test-hash"),
            hub,
        };
        let router = routes().with_state(state);

        let response = router.clone().oneshot(
            Request::builder().uri("/pc-link/status").body(Body::empty()).unwrap()
        ).await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let json: Value = serde_json::from_slice(
            &axum::body::to_bytes(response.into_body(), 1024).await.unwrap()
        ).unwrap();
        assert_eq!(json, json!({ "linked": false, "enabled": false }));

        for method in ["GET", "PUT", "DELETE"] {
            let response = router.clone().oneshot(
                Request::builder().method(method).uri("/pc-link").body(Body::empty()).unwrap()
            ).await.unwrap();
            assert_eq!(response.status(), StatusCode::NOT_FOUND, "{method}");
        }
        db.close().await;
    }

    #[test]
    fn only_a_plain_host_is_a_pc() {
        assert!(normalize_url(" http://192.168.1.20:7780/ ").is_err());
        assert_eq!(normalize_url("http://127.0.0.1:7780").ok().as_deref(), Some("http://127.0.0.1:7780"));
        assert_eq!(normalize_url("https://pc.tailnet.ts.net").ok().as_deref(), Some("https://pc.tailnet.ts.net"));
        for bad in [
            "",
            "pc:7780",
            "ftp://pc",
            "http://",
            "http://user:pass@pc",
            "http://pc/path",
            "http://pc?x=1",
            "http://pc#frag",
            "http://pc evil",
            "javascript://pc",
        ] {
            assert!(normalize_url(bad).is_err(), "{bad}");
        }
    }

    #[tokio::test]
    async fn loopback_targets_are_pinned_and_never_resolve_through_dns() {
        for url in ["http://localhost:7780", "http://127.0.0.1:7780", "http://[::1]:7780"] {
            let Some((_, addresses)) = pc_addresses(url).await.ok().flatten() else { panic!("no pin: {url}"); };
            assert!(!addresses.is_empty() && addresses.iter().all(|a| a.ip().is_loopback()));
        }
    }

    #[test]
    fn only_tailnet_addresses_can_be_remote_destinations() {
        for ip in ["100.64.0.1", "100.127.255.254", "fd7a:115c:a1e0::1"] {
            assert!(tailnet_ip(ip.parse().unwrap()), "{ip}");
        }
        for ip in ["127.0.0.1", "10.0.0.1", "172.16.0.1", "192.168.1.1",
            "169.254.1.2", "8.8.8.8", "100.63.255.254", "100.128.0.1",
            "::1", "fe80::1", "fd7a:115c:a1e1::1"] {
            assert!(!tailnet_ip(ip.parse().unwrap()), "{ip}");
        }
    }

    #[test]
    fn the_pcs_routes_are_exactly_its_prefixes() {
        for yes in ["/api/ai-chat", "/api/ai-chat/chats", "/api/ai-chat/ws", "/api/comfyui/x", "/api/approvals/1"] {
            assert!(wants(yes), "{yes}");
        }
        for no in ["/api/scratchpad/notes", "/api/home/links", "/api/ai-chatter", "/api/events", "/api/auth/me", "/health", "/api/pc-link"] {
            assert!(!wants(no), "{no}");
        }
    }

    #[test]
    fn who_is_asking_stays_on_the_phone() {
        for name in ["cookie", "authorization", "host", "origin", "upgrade", "connection"] {
            assert!(local_only(&HeaderName::from_static(name)), "{name}");
        }
        for name in ["content-type", "accept", "last-event-id", "x-request-id"] {
            assert!(!local_only(&HeaderName::from_static(name)), "{name}");
        }
    }

    #[test]
    fn sse_rejects_unterminated_oversized_frames() {
        let mut buffer = String::new();
        assert!(push_sse(&mut buffer, b"data: {\\\"type\\\":\\\"small\\\"}"));
        let before = buffer.clone();
        assert!(!push_sse(&mut buffer, &vec![b'a'; MAX_SSE_BUFFER]));
        assert_eq!(buffer, before, "oversized stream must not be buffered");
    }

    #[test]
    fn sse_events_are_cut_at_blank_lines_and_tagged() {
        let mut buffer = ": ready\n\ndata: {\"type\":\"a\",\"n\":1}\n\ndata: {\"type\":\"b\"".to_owned();
        let events = drain_events(&mut buffer);
        assert_eq!(events, [json!({ "type": "a", "n": 1, "pc": true })], "comments are skipped; the first event is whole");
        assert_eq!(buffer, "data: {\"type\":\"b\"", "a partial event waits for the rest");
        buffer.push_str(",\"x\":2}\n\n");
        assert_eq!(drain_events(&mut buffer), [json!({ "type": "b", "x": 2, "pc": true })]);
        assert_eq!(buffer, "");
    }
}

#[cfg(test)]
mod proxy_tests {
    use std::convert::Infallible;

    use axum::extract::ws::Message as Frame;
    use axum::http::header::COOKIE;
    use axum::http::Uri;
    use axum::response::sse::{Event, Sse};
    use axum::routing::post;
    use tokio::net::TcpListener;
    use tokio_tungstenite::tungstenite::client::IntoClientRequest;

    use super::*;

    async fn serve(app: Router) -> (String, tokio::task::JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        (url, tokio::spawn(async move { axum::serve(listener, app).await.unwrap() }))
    }

    fn set(link: Option<Link>) {
        let mut all = links().write().unwrap();
        all.clear();
        if let Some(link) = link {
            all.insert(link.user_id, link);
        }
    }

    /// A stand-in for the PC: what it receives is what it reports back.
    fn fake_pc() -> Router {
        let said = |h: &HeaderMap, name| h.get(name).and_then(|v| v.to_str().ok()).map(str::to_owned);
        Router::new()
            .route(
                "/api/auth/me",
                get(move |h: HeaderMap| async move {
                    if said(&h, AUTHORIZATION).as_deref() == Some("Bearer pc-token") {
                        Json(json!({ "user_name": "me" })).into_response()
                    } else {
                        StatusCode::UNAUTHORIZED.into_response()
                    }
                }),
            )
            .route(
                "/api/ai-chat/chats",
                get(move |uri: Uri, h: HeaderMap| async move {
                    Json(json!({ "from": "pc", "auth": said(&h, AUTHORIZATION), "cookie": said(&h, COOKIE), "query": uri.query() }))
                }).post(|body: String| async move { body }),
            )
            .route("/api/ai-chat/echo", post(|body: String| async move { body }))
            .route(
                "/api/ai-chat/ws",
                get(|ws: WebSocketUpgrade| async move {
                    ws.on_upgrade(|mut socket| async move {
                        while let Some(Ok(Frame::Text(text))) = socket.recv().await {
                            let _ = socket.send(Frame::Text(format!("pc:{text}"))).await;
                        }
                    })
                }),
            )
            .route(
                "/api/events",
                get(|| async {
                    let first = futures_util::stream::iter([Ok::<_, Infallible>(Event::default().data(r#"{"type":"approval","id":"a1"}"#))]);
                    Sse::new(first.chain(futures_util::stream::pending()))
                }),
            )
    }

    #[tokio::test]
    async fn a_linked_phone_sends_the_pcs_routes_there_and_keeps_its_own() {
        let (pc, pc_server) = serve(fake_pc()).await;
        let db = crate::db::testing::TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (7, 'phone', 0), (8, 'other', 0)").await;
        let session = crate::core::sessions::create(&db.pool, 7, "app", None, None).await.unwrap();
        let other = crate::core::sessions::create(&db.pool, 8, "app", None, None).await.unwrap();
        let state_hub: Arc<Hub> = Default::default();
        let state = AppState {
            db: db.pool.clone(),
            pi: Arc::new(crate::pi::PiManager::new(
                db.pool.clone(), std::env::temp_dir(), std::env::temp_dir(), state_hub.clone()
            )),
            system_token_hash: Arc::from("unused"),
            hub: state_hub,
        };
        let phone = Router::new()
            .route("/api/ai-chat/chats", get(|| async { "local" }))
            .route("/api/scratchpad/notes", get(|| async { "notes" }))
            .with_state(state.clone())
            .layer(axum::middleware::from_fn_with_state(state, forward));
        let (phone_url, _phone_server) = serve(phone).await;
        let http = reqwest::Client::new();
        let get_text = |path: &str| {
            let request = http
                .get(format!("{phone_url}{path}"))
                .header(COOKIE, "vesper_session=phone-secret; other=1")
                .bearer_auth(&session.token);
            async move { request.send().await.unwrap().text().await.unwrap() }
        };

        // No link: nothing leaves the phone.
        set(None);
        assert_eq!(get_text("/api/ai-chat/chats").await, "local");

        // Linked: the PC's routes go there with the PC's session, never the phone's.
        set(Some(Link { url: pc.clone(), token: "pc-token".into(), user_id: 7 }));
        let answer: Value = serde_json::from_str(&get_text("/api/ai-chat/chats?page=2").await).unwrap();
        assert_eq!(answer, json!({ "from": "pc", "auth": "Bearer pc-token", "cookie": null, "query": "page=2" }), "the phone's cookie and token stay home");
        assert_eq!(get_text("/api/scratchpad/notes").await, "notes", "the phone's own routes stay");
        let forbidden = http.get(format!("{phone_url}/api/pc/auth/me")).send().await.unwrap();
        assert_eq!(forbidden.status(), StatusCode::FORBIDDEN, "arbitrary PC endpoints cannot be proxied");
        let allowed: Value = serde_json::from_str(&get_text("/api/pc/ai-chat/chats").await).unwrap();
        assert_eq!(allowed["from"], "pc");
        let denied = http.post(format!("{phone_url}/api/ai-chat/echo")).bearer_auth(&session.token)
            .body("disallowed").send().await.unwrap();
        assert_eq!(denied.status(), StatusCode::FORBIDDEN, "a prefix must never grant an unlisted method/path");
        let echoed = http.post(format!("{phone_url}/api/ai-chat/chats")).bearer_auth(&session.token)
            .body("a bounded body").send().await.unwrap().text().await.unwrap();
        assert_eq!(echoed, "a bounded body");
        let no_session = http.get(format!("{phone_url}/api/ai-chat/chats")).send().await.unwrap();
        assert_eq!(no_session.status(), StatusCode::UNAUTHORIZED);
        let wrong_owner = http.get(format!("{phone_url}/api/pc/ai-chat/chats"))
            .bearer_auth(&other.token).send().await.unwrap();
        assert_eq!(wrong_owner.status(), StatusCode::FORBIDDEN);
        let own_local = http.get(format!("{phone_url}/api/ai-chat/chats"))
            .bearer_auth(&other.token).send().await.unwrap().text().await.unwrap();
        assert_eq!(own_local, "local", "another local user never inherits the PC link");
        let oversized = Request::builder().method("POST").uri("/api/ai-chat/chats")
            .header("content-length", (MAX_PROXY_BODY + 1).to_string())
            .body(Body::empty()).unwrap();
        assert_eq!(
            proxy(Link { url: pc.clone(), token: "pc-token".into(), user_id: 7 },
                  oversized, "/api/ai-chat/chats".into()).await.status(),
            StatusCode::PAYLOAD_TOO_LARGE
        );

        // A WebSocket goes through both ways.
        let mut ws_request = format!("ws://{}/api/ai-chat/ws", phone_url.trim_start_matches("http://"))
            .into_client_request().unwrap();
        ws_request.headers_mut().insert(
            COOKIE, HeaderValue::from_str(&format!("vesper_session={}", session.token)).unwrap()
        );
        let (mut socket, _) = tokio_tungstenite::connect_async(ws_request).await.unwrap();
        socket.send(tokio_tungstenite::tungstenite::Message::Text("ping".into())).await.unwrap();
        let reply = tokio::time::timeout(Duration::from_secs(5), socket.next()).await.unwrap().unwrap().unwrap();
        assert_eq!(reply.into_text().unwrap(), "pc:ping");

        // The PC's live events wake this phone's own hub.
        let hub: Arc<Hub> = Default::default();
        let mut events = hub.subscribe(7);
        start_relay(hub.clone());
        let event = tokio::time::timeout(Duration::from_secs(5), events.recv()).await.unwrap().unwrap();
        assert_eq!(event, json!({ "type": "approval", "id": "a1", "pc": true }));

        // The PC goes away: a clear answer, not a hang.
        pc_server.abort();
        tokio::time::sleep(Duration::from_millis(100)).await;
        let down = http.get(format!("{phone_url}/api/ai-chat/chats"))
            .bearer_auth(&session.token).send().await.unwrap();
        assert_eq!(down.status(), StatusCode::BAD_GATEWAY);
        assert_eq!(down.json::<Value>().await.unwrap()["error"], "pc.unreachable");

        set(None);
        invalidate(7);
        db.close().await;
    }
}
