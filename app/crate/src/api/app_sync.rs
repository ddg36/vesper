// Owner-only application release feed operations.
use axum::{http::StatusCode, routing::{get, post}, Json, Router};
use serde::Serialize;
use crate::{core::{app_sync, auth::LOGIN_CLIENTS, sessions::Caller}, state::AppState};
use super::ApiError;

fn owner(caller: &Caller) -> Result<(), ApiError> {
    if LOGIN_CLIENTS.contains(&caller.client.as_str()) {
        Ok(())
    } else {
        Err(ApiError::new(StatusCode::FORBIDDEN, "auth.forbidden"))
    }
}

#[derive(Serialize)]
struct AppInfo {
    version: &'static str,
    os: &'static str,
    arch: &'static str,
}

fn installed_info() -> AppInfo {
    AppInfo {
        version: env!("CARGO_PKG_VERSION"),
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
    }
}

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/app-info", get(info))
        .route("/app-sync", get(status).put(save))
        .route("/app-sync/check", post(check))
        .route("/app-sync/github/start", post(github_start))
        .route("/app-sync/github/poll", post(github_poll))
        .route("/app-sync/github/disconnect", post(github_disconnect))
        .route("/app-sync/prepare", post(prepare))
        .route("/app-sync/install", post(install))
}
async fn info(caller: Caller) -> Result<Json<AppInfo>, ApiError> {
    owner(&caller)?;
    Ok(Json(installed_info()))
}

async fn status(axum::extract::State(state): axum::extract::State<AppState>, caller: Caller)
    -> Result<Json<app_sync::Status>, ApiError> {
    owner(&caller)?;
    Ok(Json(app_sync::status(&state.db, caller.user_id).await?))
}
async fn save(axum::extract::State(state): axum::extract::State<AppState>, caller: Caller,
    Json(feed): Json<app_sync::Feed>) -> Result<Json<app_sync::Status>, ApiError> {
    owner(&caller)?;
    app_sync::save_feed(&state.db, caller.user_id, feed).await?;
    Ok(Json(app_sync::status(&state.db, caller.user_id).await?))
}
async fn check(axum::extract::State(state): axum::extract::State<AppState>, caller: Caller)
    -> Result<Json<app_sync::Check>, ApiError> {
    owner(&caller)?;
    Ok(Json(app_sync::check(&state.db, caller.user_id).await?))
}
async fn github_start(axum::extract::State(state): axum::extract::State<AppState>, caller: Caller)
    -> Result<Json<crate::core::app_sync_github::DeviceStart>, ApiError> {
    owner(&caller)?;
    let feed = app_sync::get_feed(&state.db, caller.user_id).await?;
    Ok(Json(crate::core::app_sync_github::start(caller.user_id, &feed.client_id).await?))
}
async fn github_poll(caller: Caller)
    -> Result<Json<crate::core::app_sync_github::PollResult>, ApiError> {
    owner(&caller)?;
    Ok(Json(crate::core::app_sync_github::poll(caller.user_id).await?))
}
async fn github_disconnect(caller: Caller) -> Result<Json<serde_json::Value>, ApiError> {
    owner(&caller)?;
    crate::core::app_sync_github::disconnect(caller.user_id).await?;
    Ok(Json(serde_json::json!({"connected":false})))
}
async fn prepare(axum::extract::State(state): axum::extract::State<AppState>, caller: Caller)
    -> Result<Json<app_sync::Ready>, ApiError> {
    owner(&caller)?;
    Ok(Json(app_sync::prepare(&state.db, caller.user_id).await?))
}
async fn install(caller: Caller) -> Result<Json<serde_json::Value>, ApiError> {
    owner(&caller)?;
    let installer = app_sync::verified_installer(caller.user_id).await?;
    #[cfg(windows)]
    {
        if installer.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("exe")) {
            std::process::Command::new(&installer).spawn().map_err(ApiError::internal)?;
        } else if installer.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("msi")) {
            std::process::Command::new("msiexec.exe").arg("/i").arg(&installer)
                .spawn().map_err(ApiError::internal)?;
        } else {
            return Err(ApiError::new(StatusCode::CONFLICT, "app_sync.unsupported"));
        }
        return Ok(Json(serde_json::json!({"started": true})));
    }
    #[cfg(not(windows))]
    {
        let _ = installer;
        Err(ApiError::new(StatusCode::CONFLICT, "app_sync.unsupported"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn about_info_uses_the_compiled_executable_version() {
        let value = serde_json::to_value(installed_info()).unwrap();
        assert_eq!(value["version"], env!("CARGO_PKG_VERSION"));
        assert_eq!(value["os"], std::env::consts::OS);
        assert_eq!(value["arch"], std::env::consts::ARCH);
    }
}
