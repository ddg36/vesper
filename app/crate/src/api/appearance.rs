// The person's appearance, read by every client (app, sidebar, extension)
// and changed from Settings; a change wakes the person's other devices.
use axum::extract::State;
use axum::http::StatusCode;
use axum::routing::get;
use axum::{Json, Router};
use serde_json::json;

use super::auth::person;
use super::ApiError;
use crate::core::appearance::{self, Appearance, AppearanceError, Change, Theme};
use crate::core::sessions::Caller;
use crate::state::AppState;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/appearance", get(current).put(change))
        .route("/appearance/themes", get(themes))
}

impl From<AppearanceError> for ApiError {
    fn from(err: AppearanceError) -> Self {
        match err {
            AppearanceError::Invalid(code) => ApiError::new(StatusCode::BAD_REQUEST, code),
            AppearanceError::Db(err) => err.into(),
        }
    }
}

async fn current(
    State(state): State<AppState>,
    caller: Caller,
) -> Result<Json<Appearance>, ApiError> {
    Ok(Json(appearance::get(&state.db, caller.user_id).await?))
}

async fn themes(
    State(state): State<AppState>,
    caller: Caller,
) -> Result<Json<Vec<Theme>>, ApiError> {
    Ok(Json(appearance::themes(&state.db, caller.user_id).await?))
}

async fn change(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<Change>,
) -> Result<Json<Appearance>, ApiError> {
    person(&caller)?;
    let updated = appearance::update(&state.db, caller.user_id, &caller.session_id, body).await?;
    state
        .hub
        .publish(caller.user_id, json!({ "type": "appearance_changed" }));
    Ok(Json(updated))
}
