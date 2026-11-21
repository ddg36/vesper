use std::io::Cursor;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, LazyLock,
};
use std::time::{Duration, Instant};

use anyhow::{ensure, Result};
use axum::http::StatusCode;
use tokio::sync::Mutex;

use crate::api::ApiError;

use super::models::{self, Model};
use super::moonshine::{Moonshine, SAMPLE_RATE};

static ENGINE: LazyLock<Arc<Mutex<Option<Loaded>>>> = LazyLock::new(|| Arc::new(Mutex::new(None)));
const INFERENCE_TIMEOUT: Duration = Duration::from_secs(90);
const MODEL_TIMEOUT: Duration = Duration::from_secs(13 * 60);
const CLIP_SAMPLES: usize = 20 * SAMPLE_RATE;

struct Loaded {
    name: &'static str,
    model: Moonshine,
    prepared: bool,
}

enum Request {
    Prepare,
    Dictate(Vec<f32>),
}

struct StopInference(Arc<AtomicBool>);

impl Drop for StopInference {
    fn drop(&mut self) {
        self.0.store(true, Ordering::Relaxed);
    }
}

pub(super) async fn prepare(language: &str, profile: &str) -> Result<&'static str, ApiError> {
    let model = selected(language, profile)?;
    run(model, Request::Prepare).await?;
    Ok(model.name)
}

pub(super) async fn transcribe(audio: &[u8], language: &str, profile: &str) -> Result<String, ApiError> {
    let samples = decode_wav(audio).map_err(|error| {
        tracing::debug!(%error, "invalid dictation WAV");
        ApiError::new(StatusCode::BAD_REQUEST, "voice.bad_audio_format")
    })?;
    run(selected(language, profile)?, Request::Dictate(samples)).await
}

fn selected(language: &str, profile: &str) -> Result<&'static Model, ApiError> {
    models::select(language, profile).map_err(|error| {
        tracing::warn!(%error, "invalid Moonshine model choice");
        ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "voice.engine_missing")
    })
}

async fn run(selected: &'static Model, request: Request) -> Result<String, ApiError> {
    let mut slot = tokio::time::timeout(MODEL_TIMEOUT, Arc::clone(&ENGINE).lock_owned())
        .await
        .map_err(|_| ApiError::new(StatusCode::GATEWAY_TIMEOUT, "voice.worker_start_timeout"))?;
    let directory = if slot.as_ref().is_some_and(|engine| engine.name == selected.name) {
        None
    } else {
        *slot = None;
        let result = tokio::time::timeout(MODEL_TIMEOUT, selected.ensure_cached())
            .await
            .map_err(|_| ApiError::new(StatusCode::GATEWAY_TIMEOUT, "voice.worker_start_timeout"))?;
        Some(result.map_err(|error| {
            tracing::warn!(model = selected.name, %error, "could not prepare Moonshine assets");
            ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "voice.model_download_failed")
        })?)
    };
    let stop = StopInference(Arc::new(AtomicBool::new(false)));
    let cancelled = Arc::clone(&stop.0);
    let preparing = matches!(request, Request::Prepare);
    let job = tokio::task::spawn_blocking(move || {
        let deadline = Instant::now() + INFERENCE_TIMEOUT;
        let check = || {
            ensure!(
                !cancelled.load(Ordering::Relaxed) && Instant::now() < deadline,
                "Moonshine inference cancelled or expired"
            );
            Ok(())
        };
        if let Some(directory) = directory {
            let started = Instant::now();
            let model = Moonshine::load(&directory)?;
            check()?;
            *slot = Some(Loaded { name: selected.name, model, prepared: false });
            tracing::info!(model = selected.name, elapsed_ms = started.elapsed().as_millis(), "Moonshine loaded");
        }
        let engine = slot.as_mut().expect("model loaded");
        match request {
            Request::Prepare => {
                if !engine.prepared {
                    engine.model.transcribe(&vec![0.0; 2 * SAMPLE_RATE], &check)?;
                    engine.prepared = true;
                }
                Ok(String::new())
            }
            Request::Dictate(samples) => dictate(&engine.model, &samples, &check),
        }
    });
    let outcome = tokio::time::timeout(INFERENCE_TIMEOUT, job)
        .await
        .map_err(|_| ApiError::new(StatusCode::GATEWAY_TIMEOUT, "voice.transcribe_timeout"))?
        .map_err(ApiError::internal)?;
    outcome.map_err(|error| {
        tracing::warn!(model = selected.name, %error, "Moonshine inference failed");
        if preparing {
            ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "voice.engine_missing")
        } else {
            ApiError::new(StatusCode::BAD_GATEWAY, "voice.transcribe_failed")
        }
    })
}

fn decode_wav(audio: &[u8]) -> Result<Vec<f32>> {
    let mut wav = hound::WavReader::new(Cursor::new(audio))?;
    let spec = wav.spec();
    ensure!(
        spec.channels == 1
            && spec.sample_rate as usize == SAMPLE_RATE
            && spec.bits_per_sample == 16
            && spec.sample_format == hound::SampleFormat::Int
            && wav.duration() > 0,
        "expected 16 kHz mono PCM WAV"
    );
    Ok(wav.samples::<i16>()
        .map(|sample| sample.map(|value| f32::from(value) / 32768.0))
        .collect::<Result<Vec<_>, _>>()?)
}

fn dictate(model: &Moonshine, mut samples: &[f32], check: &impl Fn() -> Result<()>) -> Result<String> {
    let mut text = Vec::new();
    while !samples.is_empty() {
        check()?;
        let cutoff = if samples.len() > CLIP_SAMPLES {
            quiet_cutoff(&samples[..CLIP_SAMPLES])
        } else {
            samples.len()
        };
        let (clip, tail) = samples.split_at(cutoff);
        if clip.iter().any(|value| value.abs() >= 0.002) {
            let line = model.transcribe(clip, check)?;
            if !line.trim().is_empty() {
                text.push(line.trim().to_owned());
            }
        }
        samples = tail;
    }
    Ok(text.join(" "))
}

fn quiet_cutoff(clip: &[f32]) -> usize {
    // Split close to the chunk limit at the least energetic 20 ms window.
    let from = clip.len() - 2 * SAMPLE_RATE;
    let window = SAMPLE_RATE / 50;
    let energy = |samples: &[f32]| samples.iter().map(|value| value * value).sum::<f32>();
    let index = clip[from..].chunks_exact(window).enumerate()
        .min_by(|(_, first), (_, second)| energy(first).total_cmp(&energy(second)))
        .map_or(0, |(index, _)| index);
    from + index * window + window / 2
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_the_recorders_pcm_format() {
        let mut wav = Cursor::new(Vec::new());
        let spec = hound::WavSpec {
            channels: 1, sample_rate: SAMPLE_RATE as u32, bits_per_sample: 16,
            sample_format: hound::SampleFormat::Int,
        };
        let mut writer = hound::WavWriter::new(&mut wav, spec).unwrap();
        writer.write_sample(-32768i16).unwrap();
        writer.write_sample(16384i16).unwrap();
        writer.finalize().unwrap();
        assert_eq!(decode_wav(wav.get_ref()).unwrap(), [-1.0, 0.5]);
        assert!(decode_wav(b"not audio").is_err());
    }
}
