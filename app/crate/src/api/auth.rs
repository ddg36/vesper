// Login, profiles and pairing. `Caller` is the session extractor: any route
// that takes it requires a live session (Bearer token or session cookie).
use axum::async_trait;
use axum::extract::{ConnectInfo, FromRequestParts, Path, State};
use std::net::SocketAddr;
use axum::http::header::{AUTHORIZATION, COOKIE, SET_COOKIE};
use axum::http::request::Parts;
use axum::http::StatusCode;
use axum::response::IntoResponse;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};

use super::{pc_policy, ApiError};
use crate::core::auth::{self, AuthError, PairingStatus, Profile};
use crate::core::auth_rate::{self, Operation};
use crate::core::sessions::{self, hash_token, Caller};
use crate::state::AppState;

const SESSION_COOKIE: &str = "vesper_session";

// Remote address comes from the listener, never X-Forwarded-For supplied by clients.
// When there is no transport peer (unit tests), share a conservative bucket.
fn source_of(peer: Option<ConnectInfo<SocketAddr>>) -> String {
    peer.map_or_else(|| "unattributed".to_owned(), |p| p.0.ip().to_string())
}

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/auth/profiles", get(list_profiles).post(create_profile))
        .route("/auth/login", post(login))
        .route("/auth/logout", post(logout))
        .route("/auth/me", get(me))
        .route("/auth/me/locale", axum::routing::put(set_locale))
        .route("/pair", post(pair))
        .route("/pair/:id", get(pairing_status))
        .route("/pair/code", post(pair_code))
        .route("/pair/redeem", post(redeem))
        .route("/auth/devices", get(devices))
        .route("/auth/devices/:id", axum::routing::delete(revoke_device))
        .route("/auth/devices/:id/capabilities", get(device_capabilities))
        .route("/auth/devices/:id/capabilities/:capability", axum::routing::put(grant_capability).delete(deny_capability))
}

fn bearer(parts: &Parts) -> Option<&str> {
    parts
        .headers
        .get(AUTHORIZATION)?
        .to_str()
        .ok()?
        .strip_prefix("Bearer ")
}

fn session_cookie(parts: &Parts) -> Option<&str> {
    parts
        .headers
        .get_all(COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .find_map(|c| c.trim().strip_prefix("vesper_session="))
}

#[async_trait]
impl FromRequestParts<AppState> for Caller {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, ApiError> {
        let token = bearer(parts)
            .or_else(|| session_cookie(parts))
            .ok_or(AuthError::Required)?;
        Ok(sessions::resolve(&state.db, token)
            .await?
            .ok_or(AuthError::Required)?)
    }
}

/// The caller proved it runs on this machine: it read `system.token`.
pub struct System;

#[async_trait]
impl FromRequestParts<AppState> for System {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, ApiError> {
        // Comparing hashes keeps `==` safe from timing: a mismatch position
        // says nothing about the token itself.
        match bearer(parts) {
            Some(token) if hash_token(token) == *state.system_token_hash => Ok(System),
            _ => Err(AuthError::Required.into()),
        }
    }
}

async fn list_profiles(State(state): State<AppState>) -> Result<Json<Vec<Profile>>, ApiError> {
    Ok(Json(auth::list_profiles(&state.db).await?))
}

#[derive(Deserialize)]
struct ProfileBody {
    name: String,
    password: Option<String>,
}

async fn create_profile(
    State(state): State<AppState>,
    caller: Option<Caller>,
    Json(body): Json<ProfileBody>,
) -> Result<Json<Profile>, ApiError> {
    let authorized = caller.is_some_and(|c| auth::LOGIN_CLIENTS.contains(&c.client.as_str()));
    Ok(Json(
        auth::create_profile(&state.db, &body.name, body.password.as_deref(), authorized).await?,
    ))
}

#[derive(Deserialize)]
struct LoginBody {
    name: String,
    password: Option<String>,
    client: Option<String>,
    /// "Remember me" (default): a lasting cookie and a 30-day sliding session.
    remember: Option<bool>,
}

/// The token goes in the body for clients without cookies (sidebar) and in
/// an HttpOnly cookie for the app, which the WebSocket reuses.
async fn login(
    State(state): State<AppState>,
    peer: Option<ConnectInfo<SocketAddr>>,
    Json(body): Json<LoginBody>,
) -> Result<impl IntoResponse, ApiError> {
    let source = source_of(peer);
    if !auth_rate::allow(&state.db, Operation::Login, &source, Some(&body.name)).await? {
        return Err(AuthError::TooMany.into());
    }
    let client = body.client.as_deref().unwrap_or("app");
    let remember = body.remember.unwrap_or(true);
    let (session, user_id) = auth::login(
        &state.db,
        &body.name,
        body.password.as_deref(),
        client,
        remember,
    )
    .await?;
    // Remembered: the cookie outlives the session and the server's sliding
    // expiry decides. Otherwise it is a browser-session cookie: closing the
    // browser ends it.
    // ponytail: browsers cap the cookie (Chrome 400 days, Brave 180), so a
    // daily user logs in again then; re-send it from /auth/me if that bites.
    let max_age = if remember {
        format!("; Max-Age={}", 400 * 24 * 60 * 60)
    } else {
        String::new()
    };
    let cookie = format!(
        "{SESSION_COOKIE}={}; HttpOnly; SameSite=Strict; Path=/{max_age}",
        session.token
    );
    let body = json!({ "user_id": user_id, "session_id": session.id, "token": session.token });
    Ok(([(SET_COOKIE, cookie)], Json(body)))
}

async fn logout(
    State(state): State<AppState>,
    caller: Caller,
) -> Result<impl IntoResponse, ApiError> {
    sessions::revoke(&state.db, &caller.session_id).await?;
    let cookie = format!("{SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0");
    Ok(([(SET_COOKIE, cookie)], Json(json!({ "ok": true }))))
}

/// The caller, and the person's language (`auto` = the browser's).
async fn me(State(state): State<AppState>, caller: Caller) -> Result<Json<Value>, ApiError> {
    let (locale,): (String,) = sqlx::query_as("SELECT locale FROM users WHERE id = ?")
        .bind(caller.user_id)
        .fetch_one(&state.db)
        .await?;
    let mut body = serde_json::to_value(&caller).map_err(ApiError::internal)?;
    body["locale"] = json!(locale);
    Ok(Json(body))
}

/// UI languages there are catalogs for (ui/src/locales), plus `auto`.
const LOCALES: [&str; 3] = ["auto", "en", "es"];

#[derive(Deserialize)]
struct LocaleBody {
    locale: String,
}

async fn set_locale(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<LocaleBody>,
) -> Result<Json<Value>, ApiError> {
    if !auth::LOGIN_CLIENTS.contains(&caller.client.as_str()) {
        return Err(AuthError::Forbidden.into());
    }
    if !LOCALES.contains(&body.locale.as_str()) {
        return Err(ApiError::new(
            axum::http::StatusCode::BAD_REQUEST,
            "auth.bad_locale",
        ));
    }
    sqlx::query("UPDATE users SET locale = ? WHERE id = ?")
        .bind(&body.locale)
        .bind(caller.user_id)
        .execute(&state.db)
        .await?;
    state.hub.publish(
        caller.user_id,
        json!({ "type": "locale_changed", "locale": body.locale }),
    );
    Ok(Json(json!({ "locale": body.locale })))
}

#[derive(Deserialize)]
struct PairBody {
    user: String,
    client: String,
    label: Option<String>,
}

async fn pair(
    State(state): State<AppState>,
    _: System,
    Json(body): Json<PairBody>,
) -> Result<Json<Value>, ApiError> {
    let approval =
        auth::request_pairing(&state.db, &body.user, &body.client, body.label.as_deref()).await?;
    Ok(Json(
        json!({ "pairing_id": approval.id, "expires_at": approval.expires_at }),
    ))
}

async fn pairing_status(
    State(state): State<AppState>,
    _: System,
    Path(id): Path<String>,
) -> Result<Json<PairingStatus>, ApiError> {
    Ok(Json(auth::poll_pairing(&state.db, &id).await?))
}

/// Only a person's own clients (app, sidebar) hand out codes and manage
/// devices: a paired client never pairs or revokes others.
pub(super) fn person(caller: &Caller) -> Result<(), ApiError> {
    if auth::LOGIN_CLIENTS.contains(&caller.client.as_str()) {
        Ok(())
    } else {
        Err(AuthError::Forbidden.into())
    }
}

#[derive(Deserialize)]
struct PairCodeBody {
    client: String,
}

async fn pair_code(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<PairCodeBody>,
) -> Result<Json<auth::PairCode>, ApiError> {
    person(&caller)?;
    if !auth_rate::allow(&state.db, Operation::Issue, &caller.session_id, Some(&caller.user_id.to_string())).await? {
        return Err(AuthError::TooMany.into());
    }
    Ok(Json(
        auth::create_pair_code_with_origin(&state.db, caller.user_id, &body.client, Some(&caller.session_id)).await?,
    ))
}

#[derive(Deserialize)]
struct RedeemBody {
    code: String,
    label: Option<String>,
}

/// No session and no system token: the one-time code is the proof.
async fn redeem(
    State(state): State<AppState>,
    peer: Option<ConnectInfo<SocketAddr>>,
    Json(body): Json<RedeemBody>,
) -> Result<Json<auth::Paired>, ApiError> {
    if !auth_rate::allow(&state.db, Operation::Redeem, &source_of(peer), None).await? {
        return Err(AuthError::TooMany.into());
    }
    let paired = auth::redeem_pair_code(&state.db, &body.code, body.label.as_deref()).await?;
    state
        .hub
        .publish(paired.user_id, json!({ "type": "devices_changed" }));
    Ok(Json(paired))
}

async fn devices(
    State(state): State<AppState>,
    caller: Caller,
) -> Result<Json<Vec<auth::Device>>, ApiError> {
    person(&caller)?;
    Ok(Json(auth::devices(&state.db, caller.user_id).await?))
}

async fn revoke_device(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    if !auth::revoke_device(&state.db, caller.user_id, &id).await? {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "device.not_found"));
    }
    state
        .hub
        .publish(caller.user_id, json!({ "type": "devices_changed" }));
    Ok(Json(json!({ "ok": true })))
}

async fn mobile_device(state: &AppState, caller: &Caller, id: &str) -> Result<(), ApiError> {
    person(caller)?;
    let count: (i64,) = sqlx::query_as(
        "SELECT COUNT(*) FROM mobile_sessions WHERE id = ? AND user_id = ?
         AND revoked_at IS NULL AND expires_at > ?",
    ).bind(id).bind(caller.user_id).bind(crate::core::now_ms())
        .fetch_one(&state.db).await?;
    if count.0 != 1 {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "device.not_found"));
    }
    Ok(())
}

async fn device_capabilities(
    State(state): State<AppState>, caller: Caller, Path(id): Path<String>
) -> Result<Json<Vec<String>>, ApiError> {
    mobile_device(&state, &caller, &id).await?;
    let values: Vec<(String,)> = sqlx::query_as(
        "SELECT capability FROM mobile_capabilities WHERE session_id = ? AND user_id = ? ORDER BY capability"
    ).bind(&id).bind(caller.user_id).fetch_all(&state.db).await?;
    Ok(Json(values.into_iter().map(|(cap,)| cap).collect()))
}

async fn change_capability(
    state: AppState, caller: Caller, id: String, capability: String, enabled: bool
) -> Result<Json<Value>, ApiError> {
    mobile_device(&state, &caller, &id).await?;
    if !pc_policy::known_capability(&capability) {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "device.capability_forbidden"));
    }
    if enabled {
        sqlx::query(
            "INSERT OR IGNORE INTO mobile_capabilities (session_id, user_id, capability, granted_at)
             SELECT id, user_id, ?, ? FROM mobile_sessions WHERE id = ? AND user_id = ?
               AND revoked_at IS NULL AND expires_at > ?"
        ).bind(&capability).bind(crate::core::now_ms()).bind(&id).bind(caller.user_id)
            .bind(crate::core::now_ms()).execute(&state.db).await?;
    } else {
        sqlx::query("DELETE FROM mobile_capabilities WHERE session_id = ? AND user_id = ? AND capability = ?")
            .bind(&id).bind(caller.user_id).bind(&capability).execute(&state.db).await?;
    }
    crate::core::audit::record(&state.db, caller.user_id, Some(&caller.session_id),
        "mobile.capability_changed", &capability, &json!({ "device_id": id, "enabled": enabled })
    ).await?;
    state.hub.publish(caller.user_id, json!({ "type": "devices_changed" }));
    Ok(Json(json!({ "ok": true })))
}

async fn grant_capability(
    State(state): State<AppState>, caller: Caller, Path((id, capability)): Path<(String, String)>
) -> Result<Json<Value>, ApiError> {
    change_capability(state, caller, id, capability, true).await
}

async fn deny_capability(
    State(state): State<AppState>, caller: Caller, Path((id, capability)): Path<(String, String)>
) -> Result<Json<Value>, ApiError> {
    change_capability(state, caller, id, capability, false).await
}

#[cfg(test)]
mod phase_one_security_tests {
    use super::*;
    use axum::body::Body;
    use axum::http::Request;
    use std::sync::Arc;
    use tower::ServiceExt;

    #[tokio::test]
    async fn mobile_pair_redeem_guesses_return_http_429_after_limit() {
        let db = crate::db::testing::TestDb::new().await;
        let hub: Arc<crate::core::hub::Hub> = Default::default();
        let state = AppState {
            db: db.pool.clone(),
            pi: Arc::new(crate::pi::PiManager::new(
                db.pool.clone(), std::env::temp_dir(), std::env::temp_dir(), hub.clone()
            )),
            system_token_hash: Arc::from("unused"),
            hub,
        };
        let app = routes().with_state(state);
        let request = || Request::builder().method("POST").uri("/pair/redeem")
            .header("content-type", "application/json")
            .body(Body::from(r#"{"code":"AAAAAAAA"}"#)).unwrap();
        for _ in 0..8 {
            let response = app.clone().oneshot(request()).await.unwrap();
            assert_eq!(response.status(), StatusCode::NOT_FOUND, "invalid code must not authenticate");
        }
        let blocked = app.oneshot(request()).await.unwrap();
        assert_eq!(blocked.status(), StatusCode::TOO_MANY_REQUESTS);
        db.close().await;
    }
}
