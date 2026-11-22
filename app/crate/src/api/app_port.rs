//! Owner-controlled HTTP listener port; independent from the native MCP port.
use axum::{http::StatusCode, routing::get, Json, Router};
use serde::{Deserialize, Serialize};
use crate::{core::{auth::LOGIN_CLIENTS, paths, sessions::Caller}, state::AppState};
use super::ApiError;

#[derive(Serialize)]
struct PortStatus {
    current_port: u16,
    configured_port: u16,
    current_url: String,
    restart_required: bool,
    restart_supported: bool,
    environment_override: bool,
}

#[derive(Deserialize)]
struct PortChange { port: u16 }

pub fn routes() -> Router<AppState> {
    Router::new().route("/settings/app-port", get(current).put(change))
        .route("/settings/app-port/restart", axum::routing::post(restart))
}

fn owner(caller: &Caller) -> Result<(), ApiError> {
    if LOGIN_CLIENTS.contains(&caller.client.as_str()) { Ok(()) }
    else { Err(ApiError::new(StatusCode::FORBIDDEN, "auth.forbidden")) }
}

#[cfg(all(feature = "desktop", windows))]
fn restart_available() -> bool { crate::desktop::restart_available() }
#[cfg(not(all(feature = "desktop", windows)))]
fn restart_available() -> bool { false }

fn status() -> PortStatus {
    let environment_override = std::env::var("VESPER_ADDR").ok()
        .and_then(|value| value.parse::<std::net::SocketAddr>().ok()).is_some();
    let current_port = paths::active_app_port();
    let configured_port = paths::listen_addr().port();
    PortStatus {
        current_port, configured_port,
        current_url: paths::local_url(),
        restart_required: configured_port != current_port,
        restart_supported: restart_available(),
        environment_override,
    }
}

async fn current(caller: Caller) -> Result<Json<PortStatus>, ApiError> {
    owner(&caller)?;
    Ok(Json(status()))
}

fn valid_port(port: u16) -> bool { port > 1024 }

async fn change(caller: Caller, Json(body): Json<PortChange>) -> Result<Json<PortStatus>, ApiError> {
    if caller.client != "app" { return Err(ApiError::new(StatusCode::FORBIDDEN, "auth.forbidden")); }
    if !valid_port(body.port) {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "app_port.invalid"));
    }
    if status().environment_override {
        return Err(ApiError::new(StatusCode::CONFLICT, "app_port.env_override"));
    }
    // Reject a conflicting listener while the old address still works.
    if body.port != paths::active_app_port() {
        let port = body.port;
        std::net::TcpListener::bind(("127.0.0.1", port))
            .map_err(|_| ApiError::new(StatusCode::CONFLICT, "app_port.unavailable"))?;
    }
    let file = paths::app_addr_file();
    std::fs::create_dir_all(file.parent().expect("app.addr has parent"))
        .map_err(ApiError::internal)?;
    if std::fs::symlink_metadata(&file).is_ok_and(|meta| !meta.file_type().is_file()) {
        return Err(ApiError::new(StatusCode::CONFLICT, "app_port.invalid_file"));
    }
    std::fs::write(&file, body.port.to_string()).map_err(ApiError::internal)?;
    Ok(Json(status()))
}

async fn restart(caller: Caller) -> Result<Json<serde_json::Value>, ApiError> {
    if caller.client != "app" { return Err(ApiError::new(StatusCode::FORBIDDEN, "auth.forbidden")); }
    if !status().restart_required {
        return Err(ApiError::new(StatusCode::CONFLICT, "app_port.restart_not_required"));
    }
    #[cfg(all(feature = "desktop", windows))]
    if crate::desktop::request_restart() {
        return Ok(Json(serde_json::json!({"restarting":true})));
    }
    Err(ApiError::new(StatusCode::NOT_IMPLEMENTED, "app_port.restart_manual"))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_privileged_and_zero_ports() {
        assert!(!valid_port(0));
        assert!(!valid_port(1024));
        assert!(valid_port(1025));
        assert!(valid_port(65535));
    }
}
