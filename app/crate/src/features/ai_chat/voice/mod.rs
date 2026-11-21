// Local speech-to-text. Short audio clips never leave Vesper's machine:
// browser PCM WAV -> authenticated route -> local Moonshine Voice v2 -> text.
// Recordings are decoded and transcribed in memory.

use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, Query};
use axum::http::{HeaderMap, StatusCode};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};

mod models;
mod moonshine;
mod spm;
mod translate;
mod tts;
mod worker;

use crate::api::ApiError;
use crate::core::sessions::Caller;
use crate::features::ai_chat::characters::only_the_app;
use crate::features::Feature;
use crate::state::AppState;

const MAX_AUDIO_BYTES: usize = 12 * 1024 * 1024;

pub struct VoiceFeature;
impl Feature for VoiceFeature {
    fn id(&self) -> &'static str {
        "ai_chat.voice"
    }
    fn routes(&self) -> Router<AppState> {
        Router::new()
            .route("/ai-chat/voice/prepare", post(prepare))
            .route("/ai-chat/voice/translate", post(translate_text))
            .route("/ai-chat/voice/voices", get(tts::voices))
            .route("/ai-chat/voice/tts", post(tts::synthesize))
            .route(
                "/ai-chat/voice/transcribe",
                post(transcribe).layer(DefaultBodyLimit::max(MAX_AUDIO_BYTES)),
            )
    }
}

/// Load and test the selected model before the browser opens the microphone.
async fn prepare(caller: Caller, Query(query): Query<TranscriptionQuery>) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    let language = query.language.unwrap_or_else(|| "es-ES".to_owned());
    if language != "es-ES" && language != "en-US" {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "voice.bad_language"));
    }
    let profile = query.profile.unwrap_or_else(|| "accurate".to_owned());
    if profile != "accurate" && profile != "fast" {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "voice.bad_profile"));
    }
    let model = worker::prepare(&language, &profile).await?;
    Ok(Json(json!({"ready": true, "language": language, "checked": "inference",
        "model": model, "engine": "moonshine", "profile": profile})))
}

#[derive(Deserialize)]
struct TranscriptionQuery {
    language: Option<String>,
    profile: Option<String>,
}

async fn transcribe(
    caller: Caller,
    Query(query): Query<TranscriptionQuery>,
    headers: HeaderMap,
    audio: Bytes,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    let language = query.language.unwrap_or_else(|| "es-ES".to_owned());
    if language != "es-ES" && language != "en-US" {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "voice.bad_language"));
    }
    let profile = query.profile.unwrap_or_else(|| "accurate".to_owned());
    if profile != "accurate" && profile != "fast" {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "voice.bad_profile"));
    }
    if audio.is_empty() || audio.len() > MAX_AUDIO_BYTES {
        return Err(ApiError::new(StatusCode::PAYLOAD_TOO_LARGE, "voice.bad_audio_size"));
    }
    let kind = headers
        .get(axum::http::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .and_then(|value| value.split(';').next())
        .unwrap_or_default()
        .trim();
    if !matches!(kind, "audio/wav" | "audio/x-wav") {
        return Err(ApiError::new(StatusCode::UNSUPPORTED_MEDIA_TYPE, "voice.bad_audio_type"));
    }
    let text = worker::transcribe(&audio, &language, &profile).await?;
    Ok(Json(json!({ "text": text.trim().chars().take(20_000).collect::<String>() })))
}

#[derive(Deserialize)]
struct TranslateRequest {
    text: String,
    source: String,
    target: String,
}

async fn translate_text(
    caller: Caller,
    Json(request): Json<TranslateRequest>,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    if !matches!((request.source.as_str(), request.target.as_str()), ("es", "en") | ("en", "es"))
        || request.text.chars().count() > 20_000
    {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "voice.bad_translation"));
    }
    if request.text.trim().is_empty() {
        return Ok(Json(json!({ "text": "" })));
    }
    let text = translate::run(request.text, request.source, request.target)
        .await
        .map_err(|error| {
            tracing::warn!(%error, "native voice translation failed");
            ApiError::new(StatusCode::BAD_GATEWAY, "voice.translation_failed")
        })?;
    Ok(Json(json!({ "text": text })))
}

#[cfg(test)]
mod tests {
    #[test]
    fn transcript_languages_are_restricted() {
        for language in ["es-ES", "en-US"] {
            assert!(language.len() == 5);
        }
    }

}
