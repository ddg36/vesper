// Rust-only Edge neural TTS client. The original Aurora voices require Microsoft's
// online speech service; synthesis does NOT require Python or any shell process.
use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use msedge_tts::tts::{client::tokio_runtime::connect_async, SpeechConfig};
use serde::Deserialize;
use serde_json::{json, Value};
use std::time::Duration;

use crate::api::ApiError;
use crate::core::sessions::Caller;
use crate::features::ai_chat::characters::only_the_app;

const DEFAULT_VOICE: &str = "es-MX-DaliaNeural";
const VOICES: [(&str, &str, &str); 5] = [
    ("es-MX-DaliaNeural", "Dalia (es-MX)", "es-MX"),
    ("es-MX-JorgeNeural", "Jorge (es-MX)", "es-MX"),
    ("es-ES-ElviraNeural", "Elvira (es-ES)", "es-ES"),
    ("es-AR-ElenaNeural", "Elena (es-AR)", "es-AR"),
    ("en-US-AriaNeural", "Aria (en-US)", "en-US"),
];

#[derive(Deserialize)]
pub(super) struct Request {
    text: String,
    voice: Option<String>,
    rate: Option<i32>,
}

pub(super) async fn voices(caller: Caller) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    Ok(Json(json!({
        "voices": VOICES.iter().map(|(id, label, lang)| json!({
            "id":id, "name":label, "language":lang
        })).collect::<Vec<_>>(),
        "default": DEFAULT_VOICE,
        "engine": "edge-tts-rust",
        "online": true
    })))
}

pub(super) async fn synthesize(
    caller: Caller,
    Json(req): Json<Request>,
) -> Result<Response, ApiError> {
    only_the_app(&caller)?;
    let text = req.text.trim();
    if text.is_empty() || text.chars().count() > 3000 {
        return Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            "voice.tts_invalid_text",
        ));
    }
    let requested = req.voice.as_deref().unwrap_or(DEFAULT_VOICE);
    let Some((voice, _, _language)) = VOICES.iter().find(|(id, _, _)| *id == requested) else {
        return Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            "voice.tts_invalid_voice",
        ));
    };
    let rate = req.rate.unwrap_or(0);
    if !(-50..=100).contains(&rate) {
        return Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            "voice.tts_invalid_rate",
        ));
    }
    let bytes = tokio::time::timeout(Duration::from_secs(60), synthesize_audio(text, voice, rate))
        .await
        .map_err(|_| ApiError::new(StatusCode::GATEWAY_TIMEOUT, "voice.tts_timeout"))?
        .map_err(|error| {
            tracing::warn!(%error, "native TTS service failed");
            ApiError::new(StatusCode::BAD_GATEWAY, "voice.tts_failed")
        })?;
    if bytes.len() > 10 * 1024 * 1024 {
        return Err(ApiError::new(
            StatusCode::PAYLOAD_TOO_LARGE,
            "voice.tts_too_large",
        ));
    }
    if bytes.is_empty() {
        return Err(ApiError::new(StatusCode::BAD_GATEWAY, "voice.tts_no_audio"));
    }
    Ok((
        [
            (header::CONTENT_TYPE, "audio/mpeg"),
            (header::CACHE_CONTROL, "no-store"),
        ],
        bytes,
    )
        .into_response())
}

/// `msedge-tts` builds SSML by interpolation; escape text before sending.
fn escape_ssml(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

async fn synthesize_audio(
    text: &str,
    voice: &str,
    rate: i32,
) -> msedge_tts::error::Result<Vec<u8>> {
    let config = SpeechConfig {
        voice_name: voice.to_owned(),
        audio_format: "audio-24khz-48kbitrate-mono-mp3".to_owned(),
        pitch: 0,
        rate,
        volume: 0,
    };
    let mut client = connect_async().await?;
    Ok(client
        .synthesize(&escape_ssml(text), &config)
        .await?
        .audio_bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn voice_allowlist_has_unique_names_and_langs() {
        let mut seen = std::collections::HashSet::new();
        for (id, _name, lang) in VOICES {
            assert!(seen.insert(id));
            assert!(id.starts_with(lang));
        }
    }

    #[test]
    fn escapes_markup_before_sending_ssml() {
        assert_eq!(
            escape_ssml("Hola & <script> \"sí\""),
            "Hola &amp; &lt;script&gt; &quot;sí&quot;"
        );
    }

    #[tokio::test]
    #[ignore = "calls the online Microsoft Edge speech service"]
    async fn synthesizes_real_voice_without_python() {
        let audio = tokio::time::timeout(
            Duration::from_secs(60),
            synthesize_audio("Hola.", DEFAULT_VOICE, 0),
        )
        .await
        .expect("Edge TTS request timeout")
        .expect("Rust Edge TTS client failed");
        assert!(
            audio.len() > 1000,
            "neural voice returned too little audio: {}",
            audio.len()
        );
    }
}
