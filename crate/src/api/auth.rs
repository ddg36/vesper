// Login, profiles and pairing. `Caller` is the session extractor: any route
// that takes it requires a live session (Bearer token or session cookie).
use axum::async_trait;
use axum::extract::{FromRequestParts, Path, State};
use axum::http::StatusCode;
use axum::http::header::{AUTHORIZATION, COOKIE, SET_COOKIE};
use axum::http::request::Parts;
use axum::response::IntoResponse;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};

use super::ApiError;
use crate::core::auth::{self, AuthError, PairingStatus, Profile};
use crate::core::sessions::{self, hash_token, Caller};
use crate::state::AppState;

const SESSION_COOKIE: &str = "vesper_session";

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
}

fn bearer(parts: &Parts) -> Option<&str> {
    parts.headers.get(AUTHORIZATION)?.to_str().ok()?.strip_prefix("Bearer ")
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
        let token = bearer(parts).or_else(|| session_cookie(parts)).ok_or(AuthError::Required)?;
        Ok(sessions::resolve(&state.db, token).await?.ok_or(AuthError::Required)?)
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
    Ok(Json(auth::create_profile(&state.db, &body.name, body.password.as_deref(), authorized).await?))
}

#[derive(Deserialize)]
struct LoginBody {
    name: String,
    password: Option<String>,
    client: Option<String>,
}

/// The token goes in the body for clients without cookies (sidebar) and in
/// an HttpOnly cookie for the app, which the WebSocket reuses.
async fn login(State(state): State<AppState>, Json(body): Json<LoginBody>) -> Result<impl IntoResponse, ApiError> {
    let client = body.client.as_deref().unwrap_or("app");
    let (session, user_id) = auth::login(&state.db, &body.name, body.password.as_deref(), client).await?;
    let cookie = format!(
        "{SESSION_COOKIE}={}; HttpOnly; SameSite=Strict; Path=/; Max-Age={}",
        session.token,
        auth::SESSION_TTL_MS / 1000
    );
    let body = json!({ "user_id": user_id, "session_id": session.id, "token": session.token });
    Ok(([(SET_COOKIE, cookie)], Json(body)))
}

async fn logout(State(state): State<AppState>, caller: Caller) -> Result<impl IntoResponse, ApiError> {
    sessions::revoke(&state.db, &caller.session_id).await?;
    let cookie = format!("{SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0");
    Ok(([(SET_COOKIE, cookie)], Json(json!({ "ok": true }))))
}

/// The caller, and the person's language (`auto` = the browser's).
async fn me(State(state): State<AppState>, caller: Caller) -> Result<Json<Value>, ApiError> {
    let (locale,): (String,) = sqlx::query_as("SELECT locale FROM users WHERE id = ?").bind(caller.user_id).fetch_one(&state.db).await?;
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

async fn set_locale(State(state): State<AppState>, caller: Caller, Json(body): Json<LocaleBody>) -> Result<Json<Value>, ApiError> {
    if !auth::LOGIN_CLIENTS.contains(&caller.client.as_str()) {
        return Err(AuthError::Forbidden.into());
    }
    if !LOCALES.contains(&body.locale.as_str()) {
        return Err(ApiError::new(axum::http::StatusCode::BAD_REQUEST, "auth.bad_locale"));
    }
    sqlx::query("UPDATE users SET locale = ? WHERE id = ?").bind(&body.locale).bind(caller.user_id).execute(&state.db).await?;
    state.hub.publish(caller.user_id, json!({ "type": "locale_changed", "locale": body.locale }));
    Ok(Json(json!({ "locale": body.locale })))
}

#[derive(Deserialize)]
struct PairBody {
    user: String,
    client: String,
    label: Option<String>,
}

async fn pair(State(state): State<AppState>, _: System, Json(body): Json<PairBody>) -> Result<Json<Value>, ApiError> {
    let approval = auth::request_pairing(&state.db, &body.user, &body.client, body.label.as_deref()).await?;
    Ok(Json(json!({ "pairing_id": approval.id, "expires_at": approval.expires_at })))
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
    if auth::LOGIN_CLIENTS.contains(&caller.client.as_str()) { Ok(()) } else { Err(AuthError::Forbidden.into()) }
}

#[derive(Deserialize)]
struct PairCodeBody {
    client: String,
}

async fn pair_code(State(state): State<AppState>, caller: Caller, Json(body): Json<PairCodeBody>) -> Result<Json<auth::PairCode>, ApiError> {
    person(&caller)?;
    Ok(Json(auth::create_pair_code(&state.db, caller.user_id, &body.client).await?))
}

#[derive(Deserialize)]
struct RedeemBody {
    code: String,
    label: Option<String>,
}

/// No session and no system token: the one-time code is the proof.
async fn redeem(State(state): State<AppState>, Json(body): Json<RedeemBody>) -> Result<Json<auth::Paired>, ApiError> {
    let paired = auth::redeem_pair_code(&state.db, &body.code, body.label.as_deref()).await?;
    state.hub.publish(paired.user_id, json!({ "type": "devices_changed" }));
    Ok(Json(paired))
}

async fn devices(State(state): State<AppState>, caller: Caller) -> Result<Json<Vec<auth::Device>>, ApiError> {
    person(&caller)?;
    Ok(Json(auth::devices(&state.db, caller.user_id).await?))
}

async fn revoke_device(State(state): State<AppState>, caller: Caller, Path(id): Path<String>) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    if !auth::revoke_device(&state.db, caller.user_id, &id).await? {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "device.not_found"));
    }
    state.hub.publish(caller.user_id, json!({ "type": "devices_changed" }));
    Ok(Json(json!({ "ok": true })))
}
