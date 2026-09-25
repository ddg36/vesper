// HTTP/WS bus. No tab: features mount their own routes.
use axum::extract::{Request, State};
use axum::http::{header::HOST, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::{routing::get, Json, Router};
use serde_json::json;

use crate::core::approvals::ApprovalError;
use crate::core::auth::AuthError;
use crate::core::{check_health, Health};
use crate::state::AppState;

mod appearance;
mod approvals;
mod auth;
mod events;
mod extensions;
mod mcp;
mod notifications;
mod permissions;
mod relay;
mod tools;

/// `{"error": "<stable code>", "detail"?: "..."}`; the UI translates the code.
pub struct ApiError {
    status: StatusCode,
    message: String,
}

impl ApiError {
    pub(crate) fn new(status: StatusCode, message: impl Into<String>) -> Self {
        Self { status, message: message.into() }
    }

    /// The stable code (the message before any `: detail`).
    pub(crate) fn code(&self) -> &str {
        self.message.split_once(": ").map_or(self.message.as_str(), |(code, _)| code)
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

async fn health(State(state): State<AppState>) -> Json<Health> {
    Json(check_health(&state.db).await)
}

async fn root() -> &'static str {
    "vesper"
}

/// `loopback_only`: vesper is bound to loopback, so only loopback Host
/// headers are legitimate. Anything else is DNS rebinding: a web page that
/// points its own domain at 127.0.0.1 still sends its own Host.
pub fn router(state: AppState, loopback_only: bool) -> Router {
    // The built UI when there is one: every path that is not the API is the
    // app (index.html for its own routes), same origin as the API.
    let ui = crate::core::paths::ui_dir();
    let index = ui.join("index.html");
    let router = if index.is_file() {
        Router::new().fallback_service(tower_http::services::ServeDir::new(&ui).fallback(tower_http::services::ServeFile::new(index)))
    } else {
        Router::new().route("/", get(root))
    };
    let router = router
        .route("/health", get(health))
        .nest(
            "/api",
            auth::routes()
                .merge(appearance::routes())
                .merge(approvals::routes())
                .merge(events::routes())
                .merge(extensions::routes())
                .merge(permissions::routes())
                .merge(notifications::routes())
                .merge(tools::routes())
                .merge(relay::routes())
                .merge(mcp::routes())
                .merge(crate::features::router()),
        )
        .with_state(state);
    // ponytail: no host check when bound beyond loopback; add a VESPER_HOSTS
    // allowlist when LAN access becomes a supported setup.
    if loopback_only {
        router.layer(middleware::from_fn(loopback_host))
    } else {
        router
    }
}

async fn loopback_host(req: Request, next: Next) -> Response {
    let ok = req.headers().get(HOST).and_then(|h| h.to_str().ok()).is_some_and(is_loopback_host);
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
    headers.get(axum::http::header::ORIGIN).map_or(true, |origin| {
        origin
            .to_str()
            .ok()
            .and_then(|o| o.split_once("://"))
            .is_some_and(|(_, rest)| is_loopback_host(rest.split('/').next().unwrap_or_default()))
    })
}

pub fn is_loopback_host(host: &str) -> bool {
    let name = match host.rsplit_once(':') {
        Some((name, port)) if !port.is_empty() && port.bytes().all(|b| b.is_ascii_digit()) => name,
        _ => host,
    };
    matches!(name.to_ascii_lowercase().as_str(), "localhost" | "127.0.0.1" | "[::1]")
}

#[cfg(test)]
mod tests {
    #[test]
    fn loopback_hosts_only() {
        for ok in ["localhost", "localhost:1420", "127.0.0.1:7780", "[::1]:7780", "LOCALHOST"] {
            assert!(super::is_loopback_host(ok), "{ok}");
        }
        for bad in ["evil.com", "evil.com:7780", "127.0.0.1.evil.com", "localhost.evil.com:80", "", "[::1"] {
            assert!(!super::is_loopback_host(bad), "{bad}");
        }
    }
}
