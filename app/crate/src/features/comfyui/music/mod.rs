// ComfyUI Music / Audio (the music forge): songs from a prompt, covers of the
// person's own tracks, score-level mashups and region repaint. The engines run
// inside the person's ComfyUI, the way llama.cpp runs beside vesper; this
// feature only drives them and writes the result into the music folder, where
// the Music tab already plays it. Mirror of ui/src/modules/comfyui/view/music/.
// Routes under /api/comfyui/music/; /api/suno-integration/ is a legacy alias.

pub mod engine;
pub mod graphs;
pub mod jobs;
pub mod score;

use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, Query, State};
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::api::ApiError;
use crate::core::auth::{AuthError, LOGIN_CLIENTS};
use crate::core::sessions::Caller;
use crate::features::music;
use crate::state::AppState;
use graphs::{Dials, Song};

/// A dropped track: generous enough for a lossless album cut, small enough
/// that a wrong file never becomes a memory problem.
const SOURCE_MAX: usize = 96 * 1024 * 1024;

pub fn routes() -> Router<AppState> {
    let endpoints = Router::new()
            .route("/engines", get(engines))
            .route("/generate", post(generate))
            .route(
                "/source",
                post(source).layer(DefaultBodyLimit::max(SOURCE_MAX)),
            )
            .route("/cover", post(cover))
            .route("/stems", post(stems))
            .route("/lyrics", post(lyrics))
            .route("/style", post(style))
            .route("/score", post(read_score))
            .route("/mix", post(mix))
            .route("/fit", post(fit))
            .route("/morph", post(morph))
            .route("/roll", post(roll))
            .route("/songs/delete", post(delete_song))
            .route("/songs/export", post(export_song))
            .route("/songs/peaks", post(song_peaks))
            .route("/repaint", post(repaint))
            .route("/jobs", get(job_list))
            .route("/songs", get(song_list))
            .route(
                "/workspaces",
                get(workspace_list).post(workspace_create),
            );
    Router::new()
        .nest("/comfyui/music", endpoints.clone())
        .nest("/suno-integration", endpoints)
}

/// Mirror the music forge's real ComfyUI graph builders, with editable fields.
pub(super) async fn workflow_preview(base: &str, mode: &str) -> Result<Value, ApiError> {
    let song = Song {
        style: "%style%".into(),
        lyrics: "%lyrics%".into(),
        abc: "%score%".into(),
        seed: 42,
        seconds: 30.0,
        steps: 32,
        mode: "full".into(),
        out: "flac".into(),
        quality: String::new(),
        dials: Dials::default(),
    };
    if mode == "stems" {
        let model = engine::model_named(
            base,
            "AudioSeparateDemucs",
            "model",
            "htdemucs",
        ).await.unwrap_or_else(|| "htdemucs".into());
        return Ok(graphs::demucs(
            "%audio%", &model,
            &["vocals".into(), "drums".into(), "bass".into(), "other".into()],
            1, 0.25, 10, "cuda", "vesper_music",
        ));
    }
    let checkpoint = engine::model_named(base, "CheckpointLoaderSimple", "ckpt_name", "yue2")
        .await.ok_or_else(|| ApiError::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "comfyui.music_checkpoint_missing",
        ))?;
    let graph = match mode {
        "compose" => graphs::plan(&checkpoint, &song),
        // Mixing scores happens directly in Rust; the resulting score is
        // rendered through the same YuE2 stage graph as a created song.
        "mix" => graphs::stage(
            &song, &checkpoint, None,
            &graphs::Stage { start: 0, end: 32, from: None, last: true },
            "vesper_music", graphs::format("flac"), "", false,
        ),
        "remix" => {
            let encoder = engine::model_named(
                base, "AudioEncoderLoader", "audio_encoder_name", "sheetsage",
            ).await.ok_or_else(|| ApiError::new(
                StatusCode::SERVICE_UNAVAILABLE,
                "comfyui.music_encoder_missing",
            ))?;
            let cover = graphs::Cover {
                encoder: &encoder, audio: "%audio%", mode: "full",
            };
            graphs::stage(
                &song, &checkpoint, Some(&cover),
                &graphs::Stage { start: 0, end: 32, from: None, last: true },
                "vesper_music", graphs::format("flac"), "", false,
            )
        }
        "create" => graphs::stage(
            &song, &checkpoint, None,
            &graphs::Stage { start: 0, end: 32, from: None, last: true },
            "vesper_music", graphs::format("flac"), "", false,
        ),
        _ => return Err(ApiError::new(
            StatusCode::BAD_REQUEST, "comfyui.workflow_shortcut_unavailable",
        )),
    };
    Ok(graph)
}

fn person(caller: &Caller) -> Result<(), ApiError> {
    if LOGIN_CLIENTS.contains(&caller.client.as_str()) {
        Ok(())
    } else {
        Err(AuthError::Forbidden.into())
    }
}

/// Which engines this machine can actually run, and what is missing from the
/// ones it cannot. Stays useful while ComfyUI is down.
async fn engines(State(state): State<AppState>, caller: Caller) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    Ok(Json(engine::status(&state, caller.user_id).await))
}

#[derive(Deserialize)]
struct GenerateBody {
    title: Option<String>,
    style: String,
    #[serde(default)]
    lyrics: String,
    /// A score to render. Empty means the engine invents the melody.
    #[serde(default)]
    abc: String,
    seconds: Option<f64>,
    seed: Option<u64>,
    steps: Option<u32>,
    #[serde(default)]
    workspace: String,
    /// How far the engine wanders. The node's own range is 0 to 5.
    temperature: Option<f64>,
    /// How much of the tail of possibilities stays in play, 0.01 to 1.
    top_p: Option<f64>,
    top_k: Option<u32>,
    repetition_penalty: Option<f64>,
    /// 0 to 100: how hard the engine is pushed towards the style and words.
    style_influence: Option<f64>,
    /// Which of `graphs::FORMATS` to write: flac, wav, mp3, opus or ogg.
    out: Option<String>,
    /// That format's own quality level, by its own name.
    quality: Option<String>,
    /// Render without a singer. Clears lyrics and neutralizes any vocal lane
    /// in a supplied score.
    instrumental: Option<bool>,
}

/// Queues a song and answers at once with its job.
async fn generate(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<GenerateBody>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let style = body.style.trim().to_owned();
    if style.is_empty() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "forge.no_style"));
    }
    let title = match body
        .title
        .map(|t| t.trim().to_owned())
        .filter(|t| !t.is_empty())
    {
        Some(title) => title,
        None => first_words(&style),
    };
    let instrumental = body.instrumental.unwrap_or(false);
    let lyrics = if instrumental {
        String::new()
    } else {
        body.lyrics
    };
    let abc = if instrumental && !body.abc.trim().is_empty() {
        score::emit(&score::to_instrumental(&score::parse(&body.abc)))
    } else {
        body.abc
    };
    let song = Song {
        style,
        lyrics,
        abc,
        seed: body.seed.unwrap_or_else(seed_now),
        seconds: body.seconds.unwrap_or(120.0).clamp(10.0, 360.0),
        steps: body.steps.unwrap_or(32).clamp(8, 64),
        mode: "full".to_owned(),
        out: picked_format(body.out.as_deref()),
        quality: body.quality.unwrap_or_default(),
        dials: Dials::new(
            body.temperature,
            body.top_p,
            body.top_k,
            body.repetition_penalty,
            Dials::guidance(body.style_influence),
        ),
    };
    Ok(Json(json!(jobs::start(
        &state,
        caller.user_id,
        title,
        song,
        jobs::Kind::Text { instrumental },
        body.workspace
    ))))
}

#[derive(Deserialize)]
struct StemsBody {
    track: Option<String>,
    source: Option<String>,
    engine: Option<String>,
    stems: Option<Vec<String>>,
    shifts: Option<u32>,
    overlap: Option<f64>,
    segment: Option<u32>,
    device: Option<String>,
    workspace: Option<String>,
}

/// Separate an existing track into stems. The heavy work is Demucs in ComfyUI;
/// Vesper only uploads the source, queues the graph and brings the files back
/// beside the original song.
async fn stems(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<StemsBody>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let base = engine::base_url(&state, caller.user_id).await;
    let track = body.track.clone().filter(|t| !t.trim().is_empty());
    let uploaded = body.source.clone().filter(|s| !s.trim().is_empty());
    let (source, from) = match (track.as_deref(), uploaded.as_deref()) {
        (Some(track), _) => {
            let (name, bytes) = library_track(&state, caller.user_id, track).await?;
            let stored = engine::upload(&base, &name, bytes)
                .await
                .map_err(bad_engine)?;
            (stored, name)
        }
        (None, Some(source)) => (source.to_owned(), source.to_owned()),
        (None, None) => return Err(ApiError::new(StatusCode::BAD_REQUEST, "forge.no_source")),
    };
    let title = from
        .rsplit('/')
        .next()
        .unwrap_or(&from)
        .rsplit_once('.')
        .map(|(stem, _)| stem.to_owned())
        .unwrap_or(from);
    let engine_id = match body.engine.as_deref() {
        Some("melband") => "melband",
        Some("demucs6") => "demucs6",
        _ => "demucs4",
    }
    .to_owned();
    let stems = body.stems.unwrap_or_default();
    let song = Song {
        style: title.clone(),
        lyrics: String::new(),
        abc: String::new(),
        seed: 0,
        seconds: 0.0,
        steps: 0,
        mode: "full".to_owned(),
        out: "flac".to_owned(),
        quality: String::new(),
        dials: Dials::default(),
    };
    let kind = jobs::Kind::Stems {
        source,
        engine: engine_id,
        stems,
        shifts: body.shifts.unwrap_or(0).min(16),
        overlap: body.overlap.unwrap_or(0.25).clamp(0.0, 0.99),
        segment: body.segment.unwrap_or(44).clamp(10, 120),
        device: match body.device.as_deref() {
            Some("cpu") => "cpu".to_owned(),
            _ => "cuda".to_owned(),
        },
    };
    Ok(Json(json!(jobs::start(
        &state,
        caller.user_id,
        title,
        song,
        kind,
        body.workspace.unwrap_or_default()
    ))))
}

#[derive(Deserialize)]
struct NameQuery {
    name: Option<String>,
}

/// A file the person dropped on the panel, handed straight to the engines.
/// The answer is the name the graph must use: ComfyUI renames on collision.
async fn source(
    State(state): State<AppState>,
    caller: Caller,
    Query(q): Query<NameQuery>,
    body: Bytes,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    if body.is_empty() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "forge.empty_file"));
    }
    let name = clean_name(q.name.as_deref().unwrap_or("dropped.mp3"));
    let base = engine::base_url(&state, caller.user_id).await;
    let stored = engine::upload(&base, &name, body.to_vec())
        .await
        .map_err(bad_engine)?;
    Ok(Json(json!({ "source": stored })))
}

#[derive(Deserialize)]
struct CoverBody {
    /// A track of the person's library, the way the Music tab names it.
    track: Option<String>,
    /// A file already handed over through /source.
    source: Option<String>,
    title: Option<String>,
    style: String,
    #[serde(default)]
    lyrics: String,
    /// "melody" keeps the original melody, "full" lets the engine rewrite the chords too.
    mode: Option<String>,
    seconds: Option<f64>,
    seed: Option<u64>,
    steps: Option<u32>,
    #[serde(default)]
    workspace: String,
    /// How far the engine wanders. The node's own range is 0 to 5.
    temperature: Option<f64>,
    /// How much of the tail of possibilities stays in play, 0.01 to 1.
    top_p: Option<f64>,
    top_k: Option<u32>,
    repetition_penalty: Option<f64>,
    style_influence: Option<f64>,
    out: Option<String>,
    quality: Option<String>,
    /// 0 to 100: how much of the source survives. 100 is note for note, 0 is
    /// the style alone. The levels in between are real: see `score::shape`.
    audio_influence: Option<u8>,
    /// Render without a singer. Forces the score through the instrumental
    /// transform even when the source would otherwise be untouched.
    instrumental: Option<bool>,
    /// A tempo the music is really retimed to, not a number in a prompt.
    bpm: Option<f64>,
}

/// The same song played by another band: the source is read into a score and
/// rendered again in the style the person asked for.
async fn cover(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<CoverBody>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let style = body.style.trim().to_owned();
    if style.is_empty() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "forge.no_style"));
    }

    let base = engine::base_url(&state, caller.user_id).await;
    let (source, from) = match (body.track.as_deref(), body.source.as_deref()) {
        (Some(track), _) => {
            let (name, bytes) = library_track(&state, caller.user_id, track).await?;
            let stored = engine::upload(&base, &name, bytes)
                .await
                .map_err(bad_engine)?;
            (stored, name)
        }
        (None, Some(source)) => (source.to_owned(), source.to_owned()),
        (None, None) => return Err(ApiError::new(StatusCode::BAD_REQUEST, "forge.no_source")),
    };

    let title = match body
        .title
        .map(|t| t.trim().to_owned())
        .filter(|t| !t.is_empty())
    {
        Some(title) => title,
        None => from
            .rsplit('/')
            .next()
            .unwrap_or(&from)
            .rsplit_once('.')
            .map(|(stem, _)| stem.to_owned())
            .unwrap_or(from),
    };
    let mode = match body.mode.as_deref() {
        Some("full") => "full",
        _ => "melody",
    };
    // A length asked for on a remix is reached in the score, not by cutting the
    // audio: bars repeat and the tempo solves the rest, both before the render.
    let instrumental = body.instrumental.unwrap_or(false);
    let shape = jobs::Shape {
        audio: body.audio_influence.unwrap_or(100).min(100),
        bpm: body.bpm.filter(|b| (20.0..=300.0).contains(b)),
        seconds: body.seconds.filter(|s| (10.0..=900.0).contains(s)),
        instrumental,
    };
    let song = Song {
        style,
        lyrics: if instrumental {
            String::new()
        } else {
            body.lyrics
        },
        abc: String::new(),
        seed: body.seed.unwrap_or_else(seed_now),
        seconds: body.seconds.unwrap_or(360.0).clamp(10.0, 900.0),
        steps: body.steps.unwrap_or(32).clamp(8, 64),
        mode: mode.to_owned(),
        out: picked_format(body.out.as_deref()),
        quality: body.quality.unwrap_or_default(),
        dials: Dials::new(
            body.temperature,
            body.top_p,
            body.top_k,
            body.repetition_penalty,
            Dials::guidance(body.style_influence),
        ),
    };
    let kind = jobs::Kind::Cover {
        source,
        mode: mode.to_owned(),
        shape,
    };
    Ok(Json(json!(jobs::start(
        &state,
        caller.user_id,
        title,
        song,
        kind,
        body.workspace
    ))))
}

/// One of the person's own tracks, read only from inside their music folder.
async fn library_track(
    state: &AppState,
    user_id: i64,
    rel: &str,
) -> Result<(String, Vec<u8>), ApiError> {
    let missing = || ApiError::new(StatusCode::NOT_FOUND, "music.not_found");
    let root = music::root(state, user_id).await?.ok_or_else(missing)?;
    let path = root.join(rel).canonicalize().map_err(|_| missing())?;
    if !path.starts_with(&root) || !path.is_file() {
        return Err(missing());
    }
    let name = clean_name(
        path.file_name()
            .and_then(|f| f.to_str())
            .unwrap_or("source.mp3"),
    );
    let bytes = std::fs::read(&path).map_err(|_| missing())?;
    Ok((name, bytes))
}

// ---------------------------------------------------------------- the score layer
//
// Everything below answers from `score.rs`: text operations over ABC. Reading
// a score out of audio is the only one that touches the engine, and even then
// it is the cheap half of a cover — no sampler, no VAE. Merging, morphing and
// ranking cost nothing at all, so they answer inline and the person can look
// at the result before deciding to spend the card on it.

#[derive(Deserialize)]
struct ScoreBody {
    /// A track of the person's library, the way the Music tab names it.
    track: Option<String>,
    /// A file already handed over through /source.
    source: Option<String>,
    /// "melody" reads the tune alone, "full" reads the chords too.
    mode: Option<String>,
}

/// One of the person's tracks as a score: tempo, key, sections and notes.
/// This is what makes a mix possible without rendering anything first.
async fn read_score(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<ScoreBody>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let base = engine::base_url(&state, caller.user_id).await;
    let source = match (body.track.as_deref(), body.source.as_deref()) {
        (Some(track), _) => {
            let (name, bytes) = library_track(&state, caller.user_id, track).await?;
            engine::upload(&base, &name, bytes)
                .await
                .map_err(bad_engine)?
        }
        (None, Some(source)) => clean_name(source),
        (None, None) => return Err(ApiError::new(StatusCode::BAD_REQUEST, "forge.no_source")),
    };
    let encoder = engine::model_named(
        &base,
        "AudioEncoderLoader",
        "audio_encoder_name",
        "sheetsage",
    )
    .await
    .ok_or_else(|| bad_engine("no sheetsage2 audio encoder is installed".to_owned()))?;
    let mode = if body.mode.as_deref() == Some("full") {
        "full"
    } else {
        "melody"
    };

    let prompt_id = engine::submit(&base, graphs::transcribe(&encoder, &source, mode))
        .await
        .map_err(bad_engine)?;
    // ponytail: reading a score is one short run, so it is awaited here rather
    // than given a job. Move it to jobs.rs if an album ever gets read at once.
    let run = jobs::wait(&base, &prompt_id).await.map_err(bad_engine)?;
    let abc = engine::output_text(&run)
        .ok_or_else(|| bad_engine("the engine returned no score".to_owned()))?;
    Ok(Json(json!(described(&abc))))
}

/// A score with the measurements the panel shows beside it.
fn described(abc: &str) -> Value {
    let s = score::parse(abc);
    json!({
        "abc": score::emit(&s),
        "title": s.field('T').unwrap_or_default(),
        "key": s.key(),
        "bpm": s.bpm(),
        "bars": s.bars(),
        "seconds": s.seconds(),
        "sections": s.sections().into_iter().map(|(tag, bar)| json!({ "tag": tag, "bar": bar })).collect::<Vec<_>>(),
        "voices": s.voices.iter().map(|v| json!({ "id": v.id, "name": v.name })).collect::<Vec<_>>(),
    })
}

#[derive(Deserialize)]
struct PartBody {
    abc: String,
    /// melody, harmony, rhythm or bass.
    role: Option<String>,
    #[serde(default)]
    title: String,
    /// 0 to 100: how much of this part survives into the arrangement. A mix is
    /// where this makes the most sense per track — one song note for note under
    /// nothing but another's chords.
    audio: Option<u8>,
}

#[derive(Deserialize)]
struct MixBody {
    parts: Vec<PartBody>,
    /// counterpoint, harmony or medley.
    mode: Option<String>,
    /// The key to put everything in. The first part's key when absent.
    key: Option<String>,
    /// Make it last exactly this long, by solving the tempo.
    seconds: Option<f64>,
    /// A tempo the whole arrangement is really retimed to.
    bpm: Option<f64>,
    /// Or make it longer by repeating bars, which keeps the energy instead.
    bars: Option<usize>,
    /// Which parts to use, by position. Empty means all of them: the fifteen
    /// combinations of four parts are fifteen calls with no engine involved.
    #[serde(default)]
    pick: Vec<usize>,
}

/// Two to four scores become one arrangement. Pure text: instant, no GPU, and
/// the answer goes to /generate as its `abc` when the person likes it.
async fn mix(caller: Caller, Json(body): Json<MixBody>) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    if body.parts.is_empty() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "forge.no_parts"));
    }
    // Each part can give as much or as little of itself as the person asked.
    let parsed: Vec<score::Score> = body
        .parts
        .iter()
        .map(|p| {
            let read = score::parse(&p.abc);
            match p.audio {
                Some(audio) if audio < 100 => score::shape(&read, audio).0,
                _ => read,
            }
        })
        .collect();
    let keep: Vec<usize> = if body.pick.is_empty() {
        (0..parsed.len()).collect()
    } else {
        body.pick
            .iter()
            .copied()
            .filter(|i| *i < parsed.len())
            .collect()
    };
    if keep.is_empty() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "forge.no_parts"));
    }
    let parts: Vec<score::Part<'_>> = keep
        .iter()
        .map(|&i| {
            let asked = body.parts[i].role.as_deref().and_then(score::Role::parse);
            score::Part {
                score: &parsed[i],
                // With no role given, the parts take them in the plan's order.
                role: asked.unwrap_or(score::Role::ALL[i.min(3)]),
                title: if body.parts[i].title.is_empty() {
                    parsed[i].field('T').unwrap_or("part").to_owned()
                } else {
                    body.parts[i].title.clone()
                },
            }
        })
        .collect();

    let mut merged = score::merge(
        &parts,
        score::Merge::parse(body.mode.as_deref().unwrap_or("counterpoint")),
        body.key.as_deref(),
    );
    // A tempo asked for is the arrangement's tempo, whatever the parts played at.
    if let Some(bpm) = body.bpm.filter(|b| (20.0..=300.0).contains(b)) {
        merged.set_bpm(bpm);
    }
    // Length first by repeating bars, then by tempo: a repeat keeps the energy
    // a tempo drop takes away, so it is offered first.
    if let Some(bars) = body.bars {
        merged = score::repeat_to(
            &merged,
            bars,
            merged.sections().get(1).map(|(_, bar)| *bar).unwrap_or(0),
        );
    }
    if let Some(seconds) = body.seconds.filter(|s| *s > 0.0) {
        merged = score::stretch(&merged, seconds);
    }
    Ok(Json(described(&score::emit(&merged))))
}

#[derive(Deserialize)]
struct PairBody {
    a: String,
    b: String,
    /// Where between the two the morph sits, 0 to 1.
    at: Option<f64>,
}

/// How well two scores would go together, and what to do with them. No GPU,
/// so a whole library can be ranked before a second of rendering is spent.
async fn fit(caller: Caller, Json(body): Json<PairBody>) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let f = score::fit(&score::parse(&body.a), &score::parse(&body.b));
    Ok(Json(json!({
        "score": f.score,
        "key_distance": f.key_distance,
        "tempo_ratio": f.tempo_ratio,
        "shared_sections": f.shared_sections,
        "suggest": f.suggest,
    })))
}

/// One score becoming another, bar by bar.
async fn morph(caller: Caller, Json(body): Json<PairBody>) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let out = score::morph(
        &score::parse(&body.a),
        &score::parse(&body.b),
        body.at.unwrap_or(0.5),
    );
    Ok(Json(described(&score::emit(&out))))
}

#[derive(Deserialize)]
struct RollNote {
    midi: u8,
    at: u32,
    len: u32,
}

#[derive(Deserialize)]
struct RollBody {
    /// A score to open in the Composer, or the header to write notes back into.
    #[serde(default)]
    abc: String,
    /// Notes drawn by hand. Present means "write these into a score".
    notes: Option<Vec<RollNote>>,
}

/// The Composer's bridge, both ways. With `notes` it writes them into a score,
/// keeping the key, tempo and metre of `abc`; without them it reads `abc` out
/// as notes to draw. Pure text in Rust either way: the Composer never waits for
/// an engine, and what it hands back is exactly what /generate renders.
async fn roll(caller: Caller, Json(body): Json<RollBody>) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let like = score::parse(&body.abc);
    let (sheet, notes) = match body.notes {
        Some(drawn) => {
            let roll: Vec<score::Note> = drawn
                .into_iter()
                .map(|n| score::Note {
                    midi: n.midi,
                    at: n.at,
                    len: n.len,
                })
                .collect();
            let made = score::from_notes(&roll, &like);
            let notes = score::notes(&made);
            (made, notes)
        }
        None => {
            let notes = score::notes(&like);
            (like, notes)
        }
    };
    let mut answer = described(&score::emit(&sheet));
    answer["ticks"] = json!(score::TICKS);
    answer["bar_ticks"] = json!(sheet.bar_ticks());
    answer["beat_ticks"] = json!(sheet.beat_ticks());
    answer["notes"] = json!(notes
        .iter()
        .map(|n| json!({ "midi": n.midi, "at": n.at, "len": n.len }))
        .collect::<Vec<_>>());
    Ok(Json(answer))
}

#[derive(Deserialize)]
struct SongBody {
    /// The song's path inside the music folder, as `GET /songs` names it.
    path: String,
    /// For an export: which of `graphs::FORMATS` to write it as.
    out: Option<String>,
    quality: Option<String>,
}

/// One song of the forge, as a real file inside the person's music folder.
/// The score beside it shares its stem, which is what makes a song one thing
/// to delete rather than two files to remember.
async fn song_files(
    state: &AppState,
    user_id: i64,
    rel: &str,
) -> Result<(std::path::PathBuf, std::path::PathBuf), ApiError> {
    let missing = || ApiError::new(StatusCode::NOT_FOUND, "forge.no_song");
    let root = music::root(state, user_id).await?.ok_or_else(missing)?;
    let path = root.join(rel).canonicalize().map_err(|_| missing())?;
    if !path.starts_with(&root) || !path.is_file() {
        return Err(missing());
    }
    // Only the forge's own folder: this route must never reach the person's
    // own music, which the Music tab already deletes with its own rules.
    if !path.starts_with(root.join(jobs::FOLDER)) {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "forge.not_ours"));
    }
    let score = path.with_extension("abc");
    Ok((path, score))
}

/// A song to vesper's trash, score and all — the same trash the Music tab
/// uses, so nothing is ever gone at once and both halves travel together.
async fn delete_song(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<SongBody>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let (audio, score) = song_files(&state, caller.user_id, &body.path).await?;
    let gone = music::to_trash(caller.user_id, &audio)?;
    if score.is_file() {
        let _ = music::to_trash(caller.user_id, &score);
    }
    state
        .hub
        .publish(caller.user_id, json!({ "type": "music_changed" }));
    Ok(Json(json!({ "trash": gone })))
}

/// The same song in another format, written beside it. No engine and no
/// render: the audio already exists, so this is ffmpeg and a few milliseconds.
async fn export_song(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<SongBody>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let (audio, _) = song_files(&state, caller.user_id, &body.path).await?;
    let want = picked_format(body.out.as_deref());
    let out = graphs::format(&want);
    if audio
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case(out.ext))
    {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "forge.same_format"));
    }
    let made = tokio::task::spawn_blocking({
        let quality = body.quality.unwrap_or_default();
        move || jobs::export(&audio, out, &quality)
    })
    .await
    .map_err(ApiError::internal)?
    .map_err(|why| ApiError::new(StatusCode::BAD_GATEWAY, format!("forge.convert: {why}")))?;
    state
        .hub
        .publish(caller.user_id, json!({ "type": "music_changed" }));
    Ok(Json(json!({ "path": made })))
}

#[derive(Deserialize)]
struct PeaksBody {
    path: String,
    /// How many points to draw. The panel asks for about one per pixel.
    count: Option<usize>,
}

/// The shape of a song, to draw and to point at. No engine: ffmpeg reads the
/// file that is already on disk.
async fn song_peaks(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<PeaksBody>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let (audio, score) = song_files(&state, caller.user_id, &body.path).await?;
    let want = body.count.unwrap_or(600);
    let (peaks, seconds) = tokio::task::spawn_blocking(move || jobs::peaks(&audio, want))
        .await
        .map_err(ApiError::internal)?
        .map_err(|why| ApiError::new(StatusCode::BAD_GATEWAY, format!("forge.peaks: {why}")))?;

    // The sections come from the score, in bars; seconds is what a waveform
    // can be marked in, so they are turned here rather than in the panel.
    let sheet = score::parse(&std::fs::read_to_string(&score).unwrap_or_default());
    let per_bar = sheet
        .seconds()
        .filter(|s| *s > 0.0)
        .map(|whole| whole / sheet.bars().max(1) as f64);
    let marks: Vec<Value> = sheet
        .sections()
        .into_iter()
        .filter_map(|(tag, bar)| {
            per_bar.map(
                |each| json!({ "tag": tag, "at": (bar as f64 * each * 100.0).round() / 100.0 }),
            )
        })
        .filter(|m| m["at"].as_f64().is_some_and(|at| at < seconds))
        .collect();
    Ok(Json(
        json!({ "peaks": peaks, "seconds": seconds, "sections": marks, "latent": score.with_extension("latent").is_file() }),
    ))
}

#[derive(Deserialize)]
struct RepaintBody {
    path: String,
    /// The range to redo, in seconds.
    start: f64,
    end: f64,
    /// How long the seam takes to cross over. Half a second is inaudible.
    feather: Option<f64>,
    /// What to play there. Empty keeps the song's own recipe.
    #[serde(default)]
    style: String,
    #[serde(default)]
    lyrics: String,
    seed: Option<u64>,
    steps: Option<u32>,
    temperature: Option<f64>,
    top_p: Option<f64>,
    style_influence: Option<f64>,
}

/// One part of a song, played again. Everything outside the range comes back
/// bit for bit: the mask on the latent is what holds it still.
async fn repaint(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<RepaintBody>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let (audio, score) = song_files(&state, caller.user_id, &body.path).await?;
    let latent = score.with_extension("latent");
    if !latent.is_file() {
        return Err(ApiError::new(StatusCode::CONFLICT, "forge.no_latent"));
    }
    let (start, end) = (body.start.max(0.0), body.end);
    if end <= start + 0.2 {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "forge.tiny_region"));
    }

    // The song's own recipe is the default: a repaint is meant to sound like
    // the song it is inside unless the person says otherwise.
    let text = std::fs::read_to_string(&score).unwrap_or_default();
    let sheet = score::parse(&text);
    let was = recipe_of(&text);
    let style = match body.style.trim() {
        "" => was.get("style").cloned().unwrap_or_default(),
        said => said.to_owned(),
    };
    if style.is_empty() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "forge.no_style"));
    }
    let title = audio
        .file_stem()
        .and_then(|f| f.to_str())
        .unwrap_or("song")
        .to_owned();
    let song = Song {
        style,
        lyrics: match body.lyrics.trim() {
            "" => was
                .get("lyrics")
                .cloned()
                .unwrap_or_default()
                .replace(" / ", "\n"),
            said => said.to_owned(),
        },
        abc: score::emit(&sheet),
        seed: body.seed.unwrap_or_else(seed_now),
        // The latent's own length, not the score's: the engine refuses a
        // repaint whose conditioning disagrees with the latent by a frame, and
        // what was rendered is rarely what the score alone would last.
        seconds: jobs::latent_seconds(&latent)
            .unwrap_or_else(|| sheet.seconds().unwrap_or(end).max(end)),
        steps: body.steps.unwrap_or(32).clamp(8, 64),
        mode: "full".to_owned(),
        out: audio
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| picked_format(Some(e)))
            .unwrap_or_else(|| "flac".to_owned()),
        quality: String::new(),
        dials: Dials::new(
            body.temperature,
            body.top_p,
            None,
            None,
            Dials::guidance(body.style_influence),
        ),
    };
    let workspace = score
        .parent()
        .and_then(|p| p.file_name())
        .and_then(|f| f.to_str())
        .filter(|f| *f != jobs::FOLDER)
        .unwrap_or("")
        .to_owned();
    let kind = jobs::Kind::Repaint {
        latent,
        start,
        end,
        feather: body.feather.unwrap_or(0.5).clamp(0.0, 5.0),
    };
    Ok(Json(json!(jobs::start(
        &state,
        caller.user_id,
        title,
        song,
        kind,
        workspace
    ))))
}

/// The `% vesper-*` lines of a score, as a map.
fn recipe_of(text: &str) -> std::collections::HashMap<String, String> {
    text.lines()
        .take_while(|l| l.starts_with('%'))
        .filter_map(|l| {
            l.trim_start_matches('%')
                .trim()
                .strip_prefix("vesper-")?
                .split_once(':')
                .map(|(k, v)| (k.trim().to_owned(), v.trim().to_owned()))
        })
        .collect()
}

/// The forge never asks a cloud to write words: the person's own model does,
/// so nothing is refused and nothing leaves the machine.
const LYRICS_SYSTEM: &str = "You write song lyrics. Answer with the lyrics only: no title, no commentary, \
no quotes, no markdown. Put section tags on their own lines, lowercase and in square brackets: \
[intro] [verse] [chorus] [bridge] [outro]. Bring the chorus back at least twice with the same words. \
Keep every line short enough to sing in one breath.";

const LYRICS_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(120);

#[derive(Deserialize)]
struct LyricsBody {
    theme: String,
    #[serde(default)]
    style: String,
    language: Option<String>,
    sections: Option<u32>,
}

/// Words for a song, written by the model that already runs beside vesper.
async fn lyrics(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<LyricsBody>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let theme = body.theme.trim();
    if theme.is_empty() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "forge.no_theme"));
    }
    let style = body.style.trim();
    let ask = format!(
        "Theme: {theme}\nStyle: {}\nLanguage: {}\nAbout {} sections.",
        if style.is_empty() { "any" } else { style },
        body.language
            .as_deref()
            .unwrap_or("the language the theme is written in"),
        body.sections.unwrap_or(5).clamp(2, 12),
    );
    let (answer, model) =
        crate::llm::complete_local(&state.pi.agent_dir(), LYRICS_SYSTEM, &ask, LYRICS_TIMEOUT)
            .await
            .map_err(|why| {
                ApiError::new(StatusCode::BAD_GATEWAY, format!("forge.no_model: {why}"))
            })?;
    Ok(Json(
        json!({ "lyrics": only_lyrics(&answer), "model": model }),
    ))
}

/// YuE2 was trained on English style descriptions and follows them far more
/// closely; its singing is another matter, so lyrics stay in whatever language
/// the person writes. This turns a description in any language into the line
/// the engine reads best, with the person's own model.
const STYLE_SYSTEM: &str = "You rewrite music descriptions as a single line of English tags separated by commas. \
Answer with that line only: no quotes, no explanation, no markdown, no line breaks. \
Keep every musical fact the input gives (genre, tempo in BPM, key, instruments, mood, production) and add nothing new. \
Never mention vocals or lyrics.";

#[derive(Deserialize)]
struct StyleBody {
    text: String,
}

/// The person's words, turned into the line the engine reads best.
async fn style(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<StyleBody>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let text = body.text.trim();
    if text.is_empty() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "forge.no_style"));
    }
    let (answer, model) =
        crate::llm::complete_local(&state.pi.agent_dir(), STYLE_SYSTEM, text, LYRICS_TIMEOUT)
            .await
            .map_err(|why| {
                ApiError::new(StatusCode::BAD_GATEWAY, format!("forge.no_model: {why}"))
            })?;
    Ok(Json(json!({ "style": one_line(&answer), "model": model })))
}

/// Models wander. Keep the first real line and drop any framing around it.
fn one_line(answer: &str) -> String {
    answer
        .replace("```", "")
        .lines()
        .map(str::trim)
        .find(|line| line.contains(',') || line.len() > 20)
        .unwrap_or("")
        .trim_matches(['"', '\'', '.'])
        .to_owned()
}

/// Small models like to wrap an answer in a fence or announce it first. Keep
/// the song: everything from the first section tag on.
fn only_lyrics(answer: &str) -> String {
    let body = answer.replace("```", "");
    let start = body.find('[').unwrap_or(0);
    body[start..].trim().to_owned()
}

/// A file name ComfyUI can keep: no separators, no surprises, keeps its suffix.
fn clean_name(name: &str) -> String {
    let base: String = name
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(name)
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == '.' || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let base = base.trim_matches('.').to_owned();
    if base.is_empty() {
        "source.mp3".to_owned()
    } else {
        base.chars().take(120).collect()
    }
}

/// The engines are a separate process, so their words go in the detail the
/// repo's `code: detail` convention carries to the person.
fn bad_engine(why: String) -> ApiError {
    ApiError::new(StatusCode::BAD_GATEWAY, format!("forge.engine: {why}"))
}

async fn job_list(caller: Caller) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    Ok(Json(json!({ "jobs": jobs::all() })))
}

#[derive(Deserialize)]
struct WorkspaceQuery {
    workspace: Option<String>,
}

async fn song_list(
    State(state): State<AppState>,
    caller: Caller,
    Query(q): Query<WorkspaceQuery>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let workspace = q.workspace.unwrap_or_default();
    Ok(Json(
        json!({ "folder": jobs::FOLDER, "workspace": workspace, "songs": jobs::songs(&state, caller.user_id, &workspace).await }),
    ))
}

/// The folders inside the forge's folder: a workspace is a folder, so the
/// Music tab browses them already and a backup is a copy.
async fn workspace_list(
    State(state): State<AppState>,
    caller: Caller,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    Ok(Json(
        json!({ "workspaces": jobs::workspaces(&state, caller.user_id).await }),
    ))
}

#[derive(Deserialize)]
struct CreateWorkspaceBody {
    name: String,
}

async fn workspace_create(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<CreateWorkspaceBody>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let clean = jobs::clean_workspace(&body.name);
    if clean.is_empty() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "forge.invalid_workspace"));
    }
    let ws = jobs::create_workspace(&state, caller.user_id, &clean)
        .await
        .map_err(|e| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    state.hub.publish(caller.user_id, json!({ "type": "music_changed" }));
    Ok(Json(ws))
}

/// A title taken from the style when the person did not write one.
fn first_words(style: &str) -> String {
    let words: Vec<&str> = style.split_whitespace().take(5).collect();
    words.join(" ").trim_end_matches(',').to_owned()
}

/// A format the engine or this machine can really write. An unknown name is
/// not an error worth stopping a render for: it falls back to the lossless one.
fn picked_format(asked: Option<&str>) -> String {
    let want = asked.unwrap_or("flac").trim().to_lowercase();
    graphs::FORMATS
        .iter()
        .find(|f| {
            f.id == want
                && (f.convert.is_empty()
                    || crate::core::discovery::find_binary("ffmpeg", &[]).is_some())
        })
        .map(|f| f.id.to_owned())
        .unwrap_or_else(|| "flac".to_owned())
}

/// A seed with no new dependency: the clock is random enough for "surprise me".
fn seed_now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| u64::from(d.subsec_nanos()) ^ (d.as_secs() << 20))
        .unwrap_or(42)
}

#[cfg(test)]
mod tests {
    use super::{clean_name, first_words, one_line, only_lyrics, picked_format};

    #[test]
    fn an_unknown_format_falls_back_to_the_lossless_one() {
        assert_eq!(picked_format(Some("flac")), "flac");
        assert_eq!(
            picked_format(Some("MP3")),
            "mp3",
            "a name is a name whatever its case"
        );
        assert_eq!(
            picked_format(Some("aiff")),
            "flac",
            "a format nothing can write never stops a render"
        );
        assert_eq!(picked_format(None), "flac");
    }

    #[test]
    fn a_style_answer_keeps_only_its_line() {
        assert_eq!(
            one_line("Here you go:\n\nlo-fi hip hop, 78 BPM, warm Rhodes, vinyl crackle\n"),
            "lo-fi hip hop, 78 BPM, warm Rhodes, vinyl crackle"
        );
        assert_eq!(
            one_line("\"dark synthwave, 128 BPM, saw leads.\""),
            "dark synthwave, 128 BPM, saw leads"
        );
        assert_eq!(one_line(""), "");
    }

    #[test]
    fn a_model_that_chatters_still_gives_clean_lyrics() {
        let answer =
            "Sure! Here are the lyrics:\n```\n[intro]\nrain on the glass\n[chorus]\nhold on\n```";
        assert_eq!(
            only_lyrics(answer),
            "[intro]\nrain on the glass\n[chorus]\nhold on"
        );
        assert_eq!(
            only_lyrics("  [verse]\nonly words  "),
            "[verse]\nonly words"
        );
    }

    #[test]
    fn a_dropped_name_cannot_escape_the_input_folder() {
        // Only the last segment survives, so no path can point out of the folder.
        assert_eq!(clean_name("../../etc/passwd"), "passwd");
        assert_eq!(clean_name("C:\\Windows\\system32\\x.mp3"), "x.mp3");
        assert_eq!(
            clean_name("Bloody Tears (Stage 3b).mp3"),
            "Bloody_Tears__Stage_3b_.mp3"
        );
        assert_eq!(clean_name("..."), "source.mp3");
    }

    #[test]
    fn title_falls_back_to_the_first_words_of_the_style() {
        assert_eq!(
            first_words("dark synthwave, 112 BPM, A minor"),
            "dark synthwave, 112 BPM, A"
        );
        assert_eq!(first_words("lofi,"), "lofi");
    }
}
