// HTTP/WS bus. No tab: features mount their own routes.
use std::sync::Arc;

use axum::extract::{ConnectInfo, Request, State};
use std::net::SocketAddr;
use axum::http::{header::HOST, HeaderValue, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::{routing::get, Json, Router};
use serde_json::json;

use crate::core::approvals::ApprovalError;
use crate::core::auth::AuthError;
use crate::core::{check_health, Health};
use crate::state::AppState;

mod appearance;
mod app_sync;
mod app_port;
mod approvals;
mod auth;
mod events;
mod extensions;
mod integrations;
mod mcp_gateway;
mod mcp_agents;
mod mcp_oauth;
pub(crate) use mcp_gateway::listener_router as mcp_listener_router;
mod mcp;
mod mobile_guard;
mod notifications;
pub(crate) mod pc;
pub(crate) mod pc_policy;
pub(crate) mod permissions;
mod relay;
mod tools;

/// `{"error": "<stable code>", "detail"?: "..."}`; the UI translates the code.
#[derive(Debug)]
pub struct ApiError {
    status: StatusCode,
    message: String,
}

impl ApiError {
    pub(crate) fn new(status: StatusCode, message: impl Into<String>) -> Self {
        Self {
            status,
            message: message.into(),
        }
    }

    /// The stable code (the message before any `: detail`).
    pub(crate) fn code(&self) -> &str {
        self.message
            .split_once(": ")
            .map_or(self.message.as_str(), |(code, _)| code)
    }

    pub(crate) fn internal(err: impl std::fmt::Display) -> Self {
        tracing::error!("internal error: {err}");
        Self::new(StatusCode::INTERNAL_SERVER_ERROR, "internal")
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let body = match self.message.split_once(": ") {
            Some((code, detail)) => json!({ "error": code, "detail": detail }),
            None => json!({ "error": self.message }),
        };
        (self.status, Json(body)).into_response()
    }
}

impl From<sqlx::Error> for ApiError {
    fn from(err: sqlx::Error) -> Self {
        Self::internal(err)
    }
}

impl From<ApprovalError> for ApiError {
    fn from(err: ApprovalError) -> Self {
        let status = match &err {
            ApprovalError::Invalid(_) => StatusCode::BAD_REQUEST,
            ApprovalError::TooMany => StatusCode::TOO_MANY_REQUESTS,
            ApprovalError::NotFound => StatusCode::NOT_FOUND,
            ApprovalError::Expired => StatusCode::GONE,
            ApprovalError::AlreadyResolved => StatusCode::CONFLICT,
            ApprovalError::Db(_) => return Self::internal(err),
        };
        Self::new(status, err.to_string())
    }
}

impl From<crate::core::permissions::RuleError> for ApiError {
    fn from(err: crate::core::permissions::RuleError) -> Self {
        use crate::core::permissions::RuleError;
        let status = match &err {
            RuleError::NotFound => StatusCode::NOT_FOUND,
            RuleError::DefaultRule => StatusCode::CONFLICT,
            RuleError::InvalidDecision => StatusCode::BAD_REQUEST,
            RuleError::Db(_) => return Self::internal(err),
        };
        Self::new(status, err.to_string())
    }
}

impl From<AuthError> for ApiError {
    fn from(err: AuthError) -> Self {
        let status = match err {
            AuthError::Required | AuthError::InvalidCredentials => StatusCode::UNAUTHORIZED,
            AuthError::Forbidden => StatusCode::FORBIDDEN,
            AuthError::TooMany => StatusCode::TOO_MANY_REQUESTS,
            AuthError::Invalid(_) => StatusCode::BAD_REQUEST,
            AuthError::NameTaken => StatusCode::CONFLICT,
            AuthError::PairingNotFound => StatusCode::NOT_FOUND,
            AuthError::PairingExpired | AuthError::PairingConsumed => StatusCode::GONE,
            AuthError::Approval(err) => return err.into(),
            AuthError::Db(err) => return Self::internal(err),
        };
        Self::new(status, err.to_string())
    }
}

async fn health(State(state): State<AppState>) -> impl IntoResponse {
    let proof = HeaderValue::from_str(crate::core::ngrok::INSTANCE_PROOF.as_str())
        .expect("UUID is a valid HTTP header");
    ([(crate::core::ngrok::PROOF_HEADER, proof)], Json::<Health>(check_health(&state.db).await))
}

async fn root() -> &'static str {
    "vesper"
}

/// The UI as a service: the embedded one (a Windows `.exe`) wins, else the
/// built `tmp/build/ui` on disk, else nothing (the API alone).
fn ui_router() -> Router<AppState> {
    #[cfg(feature = "desktop")]
    if crate::core::assets::ui_index().is_some() {
        return Router::new().fallback(get(embedded_ui));
    }
    let ui = crate::core::paths::ui_dir();
    let index = ui.join("index.html");
    if index.is_file() {
        Router::new().fallback_service(
            tower_http::services::ServeDir::new(&ui)
                .fallback(tower_http::services::ServeFile::new(index)),
        )
    } else {
        Router::new().route("/", get(root))
    }
}

/// Serves the UI baked into the executable: every path that is not the API is
/// the app, and an unknown one is `index.html` (the app's own routes).
#[cfg(feature = "desktop")]
async fn embedded_ui(uri: axum::http::Uri) -> Response {
    use axum::http::header;
    let (bytes, mime) = crate::core::assets::ui_file(uri.path())
        .or_else(crate::core::assets::ui_index)
        .unwrap_or((b"vesper".as_slice(), "text/plain; charset=utf-8"));
    let mut res = axum::body::Bytes::from_static(bytes).into_response();
    if let Ok(value) = mime.parse() {
        res.headers_mut().insert(header::CONTENT_TYPE, value);
    }
    res
}

/// `loopback_only`: vesper is bound to loopback, so only loopback Host
/// headers are legitimate. Anything else is DNS rebinding: a web page that
/// points its own domain at 127.0.0.1 still sends its own Host.
pub fn router(state: AppState, loopback_only: bool) -> Router {
    let hub = state.hub.clone();
    // The built UI when there is one: every path that is not the API is the
    // app (index.html for its own routes), same origin as the API.
    let router = ui_router().layer(middleware::from_fn(browser_embed_frame_policy));
    let router = router
        .route("/health", get(health))
        .route("/mcp", axum::routing::any(|| async { StatusCode::NOT_FOUND }))
        .nest(
            "/api",
            auth::routes()
                .merge(appearance::routes())
                .merge(app_sync::routes())
                .merge(app_port::routes())
                .merge(approvals::routes())
                .merge(events::routes())
                .merge(extensions::routes())
                .merge(integrations::routes())
                .merge(permissions::routes())
                .merge(notifications::routes())
                .merge(tools::routes())
                .merge(relay::routes())
                .merge(mcp::routes())
                .merge(mcp_gateway::routes())
                .merge(pc::routes())
                .merge(crate::features::router())
                .fallback(|| async { StatusCode::NOT_FOUND }),
        )
        .with_state(state.clone());
    // Phase 0: PC forwarding is disabled until device pairing and permission isolation are secure.
    // Do not load saved links or relay events while the gate is closed.
    let router = if pc::ENABLED {
        pc::load();
        pc::start_relay(hub);
        router.layer(middleware::from_fn_with_state(state.clone(), pc::forward))
    } else {
        router
    };
    // All mobile-class PC sessions are restricted to explicit per-device grants.
    // Keep this guard outside the optional phone proxy, so it cannot be bypassed by forwarding.
    let router = router.layer(middleware::from_fn_with_state(state, mobile_guard::restrict));
    // On Android every app can reach loopback: the app's own shell proves itself with a key only it knows
    // (VESPER_SHELL_KEY, set by the shell that starts this backend; its WebView carries it as a cookie).
    let router = match std::env::var("VESPER_SHELL_KEY") {
        Ok(key) if !key.is_empty() => router.layer(middleware::from_fn_with_state(Arc::<str>::from(key), shell_key)),
        _ => router,
    };
    // The application is never a remote listener: even a misconfigured bind
    // must not expose any endpoint. Private HTTPS is terminated by a separate
    // tailnet proxy that reaches this listener only over loopback.
    if !loopback_only {
        return router.layer(middleware::from_fn(reject_remote_listener));
    }
    router.layer(middleware::from_fn(loopback_host))
}

/// The live Chromium surface can be framed only by an extension origin,
/// never by a random website (DNS rebinding and clickjacking defense).
fn is_browser_embed(uri: &axum::http::Uri) -> bool {
    if uri.path() != "/" { return false; }
    uri.query().and_then(|query| reqwest::Url::parse(&format!("http://localhost/?{query}")).ok())
        .is_some_and(|url| url.query_pairs().any(|(k, v)| k == "vesper_embed" && v == "1"))
}

async fn browser_embed_frame_policy(req: Request, next: Next) -> Response {
    let embed = is_browser_embed(req.uri());
    let mut response = next.run(req).await;
    if embed && response.status().is_success() {
        response.headers_mut().insert(axum::http::header::CONTENT_SECURITY_POLICY,
            HeaderValue::from_static("frame-ancestors chrome-extension:"));
    }
    response
}

async fn reject_remote_listener(_req: Request, _next: Next) -> Response {
    ApiError::new(StatusCode::FORBIDDEN, "host.non_loopback_disabled").into_response()
}

/// `/health` is open (the shell polls it before it has a cookie); everything else needs the key.
async fn shell_key(State(key): State<Arc<str>>, req: Request, next: Next) -> Response {
    let sent = req
        .headers()
        .get_all(axum::http::header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|cookies| cookies.split(';'))
        .filter_map(|cookie| cookie.trim().strip_prefix("vesper_shell="))
        .any(|value| same(value, &key));
    if sent || req.uri().path() == "/health" {
        next.run(req).await
    } else {
        StatusCode::FORBIDDEN.into_response()
    }
}

/// Equal without stopping at the first difference: the time says nothing about how much of a guess was right.
fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn configured_tailnet_host() -> Option<String> {
    let host = std::env::var("VESPER_PRIVATE_HOST").ok()?.to_ascii_lowercase();
    if !host.ends_with(".ts.net") || host.len() <= ".ts.net".len()
        || host.split('.').any(|part| part.is_empty() || part.starts_with('-')
            || part.ends_with('-') || !part.bytes().all(|b|
                b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')) {
        return None;
    }
    Some(host)
}

fn allowed_private_host(host: &str, peer: Option<&ConnectInfo<SocketAddr>>) -> bool {
    // Only a locally terminated private TLS Serve proxy is a valid ingress.
    // Ignore untrusted X-Forwarded-* headers completely.
    pc::ENABLED && peer.is_some_and(|p| p.0.ip().is_loopback())
        && configured_tailnet_host().is_some_and(|name|
            host.eq_ignore_ascii_case(&name) || host.eq_ignore_ascii_case(&format!("{name}:443")))
}

/// The private tailnet ingress must not accept a browser Origin for another
/// site, scheme or port. Non-browser Rust clients may omit Origin entirely.
fn private_origin_ok(host: &str, headers: &axum::http::HeaderMap) -> bool {
    let mut origins = headers.get_all(axum::http::header::ORIGIN).iter();
    let Some(value) = origins.next() else { return true; };
    if origins.next().is_some() { return false; }
    let Ok(value) = value.to_str() else { return false; };
    let Ok(origin) = reqwest::Url::parse(value) else { return false; };
    origin.scheme() == "https" && origin.port().is_none()
        && origin.path() == "/" && origin.query().is_none() && origin.fragment().is_none()
        && origin.host_str().is_some_and(|name| name.eq_ignore_ascii_case(host.strip_suffix(":443").unwrap_or(host)))
}

async fn loopback_host(req: Request, next: Next) -> Response {
    let ok = req.headers().get(HOST).and_then(|h| h.to_str().ok())
        .is_some_and(|h| is_loopback_host(h)
            || allowed_private_host(h, req.extensions().get::<ConnectInfo<SocketAddr>>())
                && private_origin_ok(h, req.headers()));
    if ok {
        next.run(req).await
    } else {
        ApiError::new(StatusCode::FORBIDDEN, "host.not_allowed").into_response()
    }
}

/// Cross-site WebSocket hijacking guard for every feature WebSocket:
/// browsers always send Origin and it must be vesper's own (loopback);
/// other local clients (vscode) send none.
/// ponytail: extension origins (chrome-extension://) join with phase 5.
pub fn websocket_origin_ok(headers: &axum::http::HeaderMap) -> bool {
    headers.get(axum::http::header::ORIGIN).map_or(true, |value| {
        let Ok(value) = value.to_str() else { return false; };
        let Ok(origin) = reqwest::Url::parse(value) else { return false; };
        if origin.path() != "/" || origin.query().is_some() || origin.fragment().is_some()
            || !matches!(origin.scheme(), "http" | "https") {
            return false;
        }
        let Some(host) = origin.host_str() else { return false; };
        is_loopback_host(&format!("{}:{}", host, origin.port_or_known_default().unwrap_or(0)))
            || pc::ENABLED && origin.scheme() == "https" && origin.port().is_none()
                && configured_tailnet_host().is_some_and(|name| name == host)
    })
}

pub fn is_loopback_host(host: &str) -> bool {
    let name = match host.rsplit_once(':') {
        Some((name, port)) if !port.is_empty() && port.bytes().all(|b| b.is_ascii_digit()) => name,
        _ => host,
    };
    matches!(
        name.to_ascii_lowercase().as_str(),
        "localhost" | "127.0.0.1" | "[::1]"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn full_router_keeps_pc_link_disabled() {
        use axum::body::{to_bytes, Body};
        use axum::http::Request;
        use tower::ServiceExt;

        let db = crate::db::testing::TestDb::new().await;
        let hub: Arc<crate::core::hub::Hub> = Default::default();
        let state = crate::state::AppState {
            db: db.pool.clone(),
            pi: Arc::new(crate::pi::PiManager::new(
                db.pool.clone(), std::env::temp_dir(), std::env::temp_dir(), hub.clone(),
            )),
            system_token_hash: Arc::from("unused-test-hash"),
            hub,
        };
        let app = super::router(state.clone(), true);
        let remote = super::router(state, false);
        let request = |method: &str, path: &str| Request::builder()
            .method(method)
            .uri(path)
            .header("host", "127.0.0.1:7780")
            .body(Body::empty())
            .unwrap();

        for path in ["/health", "/api/auth/login", "/api/pc-link/status"] {
            let response = remote.clone().oneshot(request("GET", path)).await.unwrap();
            assert_eq!(response.status(), StatusCode::FORBIDDEN, "remote listener: {path}");
        }
        let status = app.clone().oneshot(request("GET", "/api/pc-link/status")).await.unwrap();
        assert_eq!(status.status(), StatusCode::OK);
        let response: serde_json::Value = serde_json::from_slice(
            &to_bytes(status.into_body(), 1024).await.unwrap()
        ).unwrap();
        assert_eq!(response, json!({ "linked": false, "enabled": false }));

        for method in ["GET", "PUT", "DELETE"] {
            let response = app.clone().oneshot(request(method, "/api/pc-link")).await.unwrap();
            assert_eq!(response.status(), StatusCode::NOT_FOUND, "{method} /api/pc-link");
        }
        let response = app.oneshot(request("GET", "/api/pc/ai-chat/chats")).await.unwrap();
        assert_eq!(response.status(), StatusCode::NOT_FOUND, "remote proxy shortcut must not be mounted");
        db.close().await;
    }

    #[test]
    fn private_ingress_rejects_cross_site_or_insecure_origins() {
        use axum::http::{header::ORIGIN, HeaderMap, HeaderValue};
        let mut headers = HeaderMap::new();
        assert!(private_origin_ok("pc.tailnet.ts.net", &headers));
        headers.insert(ORIGIN, HeaderValue::from_static("https://pc.tailnet.ts.net"));
        assert!(private_origin_ok("pc.tailnet.ts.net:443", &headers));
        for origin in ["https://evil.ts.net", "http://pc.tailnet.ts.net",
            "https://pc.tailnet.ts.net:8443", "https://pc.tailnet.ts.net.evil.com",
            "https://pc.tailnet.ts.net/path", "null"] {
            headers.insert(ORIGIN, HeaderValue::from_str(origin).unwrap());
            assert!(!private_origin_ok("pc.tailnet.ts.net", &headers), "{origin}");
        }
        headers.insert(ORIGIN, HeaderValue::from_static("https://pc.tailnet.ts.net"));
        headers.append(ORIGIN, HeaderValue::from_static("https://evil.ts.net"));
        assert!(!private_origin_ok("pc.tailnet.ts.net", &headers));
    }

    #[test]
    fn loopback_hosts_only() {
        for ok in [
            "localhost",
            "localhost:1420",
            "127.0.0.1:7780",
            "[::1]:7780",
            "LOCALHOST",
        ] {
            assert!(super::is_loopback_host(ok), "{ok}");
        }
        for bad in [
            "evil.com",
            "evil.com:7780",
            "127.0.0.1.evil.com",
            "localhost.evil.com:80",
            "",
            "[::1",
        ] {
            assert!(!super::is_loopback_host(bad), "{bad}");
        }
    }
}

#[cfg(test)]
mod browser_embed_tests {
    use super::*;
    #[test]
    fn frame_policy_only_for_live_browser_shell() {
        assert!(is_browser_embed(&"/?vesper_embed=1".parse().unwrap()));
        assert!(is_browser_embed(&"/?vesper_embed=%31".parse().unwrap()));
        assert!(!is_browser_embed(&"/?vesper_embed=0".parse().unwrap()));
        assert!(!is_browser_embed(&"/api/auth/me?vesper_embed=1".parse().unwrap()));
    }
}
