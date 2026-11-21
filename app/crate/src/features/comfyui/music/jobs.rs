// Renders, one at a time: the GPU is a single resource and two songs at once
// only make both slower. Jobs live in memory because the songs themselves are
// files in the person's music folder, which is the catalogue — the same way
// the Music tab treats the folder as the truth. Every finished song is a
// `.flac` next to a `.abc` holding its score and the recipe that made it.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use serde::Serialize;
use serde_json::json;

use crate::core::now_ms;
use crate::features::music;
use crate::state::AppState;

use super::engine;
use super::graphs::{self, Song};
use super::score;

/// Where generated songs land inside the person's music folder.
pub const FOLDER: &str = "Vesper Forge";

const POLL: Duration = Duration::from_secs(2);
const GIVE_UP: Duration = Duration::from_secs(900);

/// What a job is made of. A cover reads its melody from a file already in
/// ComfyUI's input folder; `mode` is "melody" for a faithful cover.
pub enum Kind {
    Text {
        instrumental: bool,
    },
    Cover {
        source: String,
        mode: String,
        shape: Shape,
    },
    /// One time range of a song, sampled again. `latent` is the `.latent`
    /// written beside it; without that file a song can never be repainted.
    Repaint {
        latent: PathBuf,
        start: f64,
        end: f64,
        feather: f64,
    },
    /// Separate an existing track into stems. `source` is a file already in
    /// ComfyUI's input folder.
    Stems {
        source: String,
        engine: String,
        stems: Vec<String>,
        shifts: u32,
        overlap: f64,
        segment: u32,
        device: String,
    },
}

/// What happens to the source's score before the engine plays it. Every field
/// here is a text operation in Rust, so none of it costs a second of GPU — and
/// a tempo asked for here really retimes the music, instead of being a number
/// written into a prompt and hoped for.
#[derive(Clone, Copy)]
pub struct Shape {
    /// 0 to 100: how much of the source survives. See `score::shape`.
    pub audio: u8,
    /// Retime the score to this tempo. None keeps the one it was played at.
    pub bpm: Option<f64>,
    /// Make it last exactly this long: bars are repeated first, because that
    /// keeps the energy a tempo drop takes away, and the tempo solves the rest.
    pub seconds: Option<f64>,
    /// Render without a singer: the score's vocal lane is neutralized and the
    /// lyrics are cleared before the engine sees them.
    pub instrumental: bool,
}

impl Default for Shape {
    fn default() -> Self {
        Self {
            audio: 100,
            bpm: None,
            seconds: None,
            instrumental: false,
        }
    }
}

impl Shape {
    /// Nothing to do to the score: the engine can read the source directly and
    /// the whole thing stays one run.
    pub fn untouched(&self) -> bool {
        self.audio >= 100 && self.bpm.is_none() && self.seconds.is_none() && !self.instrumental
    }
}

/// A workspace is a folder inside the forge's folder, nothing more. The Music
/// tab already browses folders, so a workspace is something the person can
/// copy to a stick, back up and open anywhere.
pub fn clean_workspace(name: &str) -> String {
    let trimmed = name.trim().trim_matches(|c| c == '/' || c == '\\' || c == '.');
    let one: String = trimmed
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(trimmed)
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == ' ' || c == '-' || c == '_' {
                c
            } else {
                ' '
            }
        })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    one.chars().take(60).collect()
}

#[derive(Clone, Serialize)]
pub struct Job {
    pub id: String,
    pub title: String,
    /// queued, running, done or error.
    pub status: &'static str,
    pub error: Option<String>,
    /// The track's path inside the music folder. It appears after the first
    /// stage, already playable, and is replaced as the song sharpens.
    pub path: Option<String>,
    /// Which stage of the render is running, out of how many.
    pub stage: u32,
    pub stages: u32,
    /// The folder inside the forge this song belongs to; empty is the root.
    pub workspace: String,
    pub started_ms: i64,
}

fn jobs() -> &'static Mutex<HashMap<String, Job>> {
    static JOBS: OnceLock<Mutex<HashMap<String, Job>>> = OnceLock::new();
    JOBS.get_or_init(Default::default)
}

/// Newest first, so the panel reads like a feed.
pub fn all() -> Vec<Job> {
    let mut out: Vec<Job> = jobs().lock().unwrap().values().cloned().collect();
    out.sort_by(|a, b| b.started_ms.cmp(&a.started_ms));
    out
}

fn set(id: &str, change: impl FnOnce(&mut Job)) {
    if let Some(job) = jobs().lock().unwrap().get_mut(id) {
        change(job);
    }
}

fn prune_old_jobs(jobs: &mut HashMap<String, Job>) {
    let mut done_ids: Vec<(String, i64)> = jobs
        .values()
        .filter(|j| j.status == "done" || j.status == "error")
        .map(|j| (j.id.clone(), j.started_ms))
        .collect();
    if done_ids.len() > 2 {
        done_ids.sort_by(|a, b| b.1.cmp(&a.1));
        for (old_id, _) in &done_ids[2..] {
            jobs.remove(old_id);
        }
    }
}

/// A file name the person can read, unique enough not to collide within a second.
fn slug(title: &str, id: &str) -> String {
    let base: String = title
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == ' ' || c == '-' {
                c
            } else {
                ' '
            }
        })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    let base = if base.is_empty() {
        "untitled".to_owned()
    } else {
        base
    };
    format!("{} {}", base.chars().take(60).collect::<String>(), id)
}

/// The score file: the recipe as ABC comments, then the score itself when
/// there was one. Without this file the song can never be covered or mixed.
fn score_of(title: &str, song: &Song, engine_id: &str, transcribed: Option<&str>) -> String {
    let mut out = format!(
        "% vesper-engine: {engine_id}\n% vesper-title: {title}\n% vesper-seed: {}\n% vesper-steps: {}\n% vesper-style: {}\n",
        song.seed,
        song.steps,
        song.style.replace('\n', " ")
    );
    out.push_str(&format!(
        "% vesper-seconds: {}\n",
        song.seconds.round() as i64
    ));
    if !song.lyrics.trim().is_empty() {
        out.push_str(&format!(
            "% vesper-lyrics: {}\n",
            song.lyrics.replace('\n', " / ")
        ));
    }
    let score = transcribed
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(song.abc.as_str());
    if score.trim().is_empty() {
        out.push_str(&format!("X:1\nT:{title}\nK:C\n"));
    } else {
        out.push_str(score.trim_start_matches('\n'));
        if !score.ends_with('\n') {
            out.push('\n');
        }
    }
    out
}

/// Queues a song and answers at once; the work goes on in the background and
/// shows up through `all()` and the person's event stream.
/// A format the engine cannot write, made from the lossless one it can. Two
/// temporary files rather than two pipes: a pipe in both directions deadlocks
/// the moment either side fills, and this runs in milliseconds either way.
fn convert(bytes: &[u8], args: &[&str], near: &Path, ext: &str) -> Result<Vec<u8>, String> {
    let ffmpeg = crate::core::discovery::find_binary("ffmpeg", &[])
        .ok_or("ffmpeg is not on this machine")?;
    let from = near.with_extension("convert.flac");
    // ffmpeg chooses the container from the name it is writing, so the
    // temporary file carries the real extension and no format needs an
    // explicit flag to say what it is.
    let to = near.with_extension(format!("convert.{ext}"));
    std::fs::write(&from, bytes).map_err(|e| e.to_string())?;
    let mut command = std::process::Command::new(ffmpeg);
    crate::core::process::hide_console_sync(&mut command);
    let run = command
        .args(["-hide_banner", "-loglevel", "error", "-y", "-i"])
        .arg(&from)
        .args(args)
        .arg(&to)
        .output();
    let _ = std::fs::remove_file(&from);
    let made = match run {
        Ok(done) if done.status.success() => std::fs::read(&to).map_err(|e| e.to_string()),
        Ok(done) => Err(format!(
            "ffmpeg refused the audio: {}",
            String::from_utf8_lossy(&done.stderr).trim()
        )),
        Err(e) => Err(e.to_string()),
    };
    let _ = std::fs::remove_file(&to);
    made
}

/// How long a saved latent is, read out of its own header. The engine refuses
/// a repaint whose latent does not last exactly as long as the conditioning
/// says the song does, and the latent is the only thing that knows for sure:
/// an `.abc` describes the score, not what was rendered from it.
///
/// A safetensors file is eight little-endian bytes of header length, then that
/// much JSON. The audio latent is `[1, channels, frames]`.
pub fn latent_seconds(path: &Path) -> Option<f64> {
    let mut file = std::fs::File::open(path).ok()?;
    let mut len = [0u8; 8];
    std::io::Read::read_exact(&mut file, &mut len).ok()?;
    let len = u64::from_le_bytes(len);
    if len == 0 || len > 1 << 22 {
        return None;
    }
    let mut head = vec![0u8; len as usize];
    std::io::Read::read_exact(&mut file, &mut head).ok()?;
    let head: serde_json::Value = serde_json::from_slice(&head).ok()?;
    let shape = head.get("latent_tensor")?.get("shape")?.as_array()?;
    let frames = shape.last()?.as_f64()?;
    Some(frames / graphs::LATENTS_PER_SECOND)
}

/// The shape of a song, as a line a person can point at. ffmpeg decodes it to
/// one low-rate mono channel and this keeps the loudest sample of each bucket,
/// which is an envelope rather than a resampling — a resampled wave looks flat
/// and tells you nothing about where the song is loud.
pub fn peaks(audio: &Path, want: usize) -> Result<(Vec<f32>, f64), String> {
    let ffmpeg = crate::core::discovery::find_binary("ffmpeg", &[])
        .ok_or("ffmpeg is not on this machine")?;
    let mut command = std::process::Command::new(ffmpeg);
    crate::core::process::hide_console_sync(&mut command);
    let run = command
        .args(["-hide_banner", "-loglevel", "error", "-i"])
        .arg(audio)
        .args(["-ac", "1", "-ar", "8000", "-f", "s16le", "-"])
        .output()
        .map_err(|e| e.to_string())?;
    if !run.status.success() {
        return Err(format!(
            "ffmpeg could not read it: {}",
            String::from_utf8_lossy(&run.stderr).trim()
        ));
    }
    let samples: Vec<i16> = run
        .stdout
        .chunks_exact(2)
        .map(|b| i16::from_le_bytes([b[0], b[1]]))
        .collect();
    let seconds = samples.len() as f64 / 8000.0;
    let want = want.clamp(16, 4000);
    let per = (samples.len() / want).max(1);
    let mut out: Vec<f32> = samples
        .chunks(per)
        .map(|bucket| {
            bucket
                .iter()
                .map(|s| s.unsigned_abs() as f32)
                .fold(0.0, f32::max)
                / 32768.0
        })
        .collect();
    // A quiet song should still fill its box: the line shows shape, not volume.
    let loudest = out.iter().copied().fold(0.0, f32::max);
    if loudest > 0.0 {
        for p in &mut out {
            *p = (*p / loudest * 1000.0).round() / 1000.0;
        }
    }
    Ok((out, seconds))
}

/// One range of a song, sampled again with the rest held still. A single pass:
/// a mask carried from one stage to the next is not something this engine has
/// been shown to survive, and a region is short enough not to need staging.
#[allow(clippy::too_many_arguments)]
async fn redo(
    state: &AppState,
    user_id: i64,
    id: &str,
    song: &Song,
    base: &str,
    checkpoint: &str,
    latent: &Path,
    start: f64,
    end: f64,
    feather: f64,
    audio: &Path,
    keep: &Path,
    out: &graphs::Audio,
    said: &str,
) -> Result<String, String> {
    let bytes = std::fs::read(latent)
        .map_err(|_| "this song has no latent beside it, so it cannot be repainted".to_owned())?;
    let name = latent
        .file_name()
        .and_then(|f| f.to_str())
        .unwrap_or("song.latent");
    let there = engine::upload(base, name, bytes).await?;

    set(id, |job| {
        job.status = "running";
        job.stage = 1;
        job.stages = 1;
    });
    state.hub.publish(user_id, json!({ "type": "forge_jobs" }));

    let prefix = format!("audio/vesper_{id}");
    let graph = graphs::repaint(
        song,
        checkpoint,
        &there,
        start,
        end,
        feather,
        &prefix,
        out,
        &song.quality,
    );
    let prompt_id = engine::submit(base, graph).await?;
    let run = wait(base, &prompt_id).await?;
    if run["status"]["status_str"].as_str() != Some("success") {
        return Err(failure(&run));
    }

    let file =
        engine::output_file(&run, "audio").ok_or_else(|| "the run produced no audio".to_owned())?;
    let made = engine::fetch(base, file)
        .await
        .ok_or_else(|| "could not read the audio back".to_owned())?;
    let made = if out.convert.is_empty() {
        made
    } else {
        let args: Vec<String> = out.convert.iter().map(|a| (*a).to_owned()).collect();
        let near = audio.to_path_buf();
        let ext = out.ext;
        tokio::task::spawn_blocking(move || {
            convert(
                &made,
                &args.iter().map(String::as_str).collect::<Vec<_>>(),
                &near,
                ext,
            )
        })
        .await
        .map_err(|e| e.to_string())??
    };
    swap_in(audio, &made)?;
    // The repainted song has a new latent, and the next repaint needs that one.
    if let Some(left) = engine::output_file(&run, "latents") {
        if let Some(bytes) = engine::fetch(base, left).await {
            let _ = std::fs::write(keep, bytes);
        }
    }
    set(id, |job| job.path = Some(said.to_owned()));
    state
        .hub
        .publish(user_id, json!({ "type": "music_changed" }));
    Ok(said.to_owned())
}

/// A song that already exists, written again in another format beside itself.
/// No engine, no render: the audio is on disk and this is a conversion.
pub fn export(audio: &Path, out: &graphs::Audio, quality: &str) -> Result<String, String> {
    let bytes = std::fs::read(audio).map_err(|e| e.to_string())?;
    let mut args: Vec<String> = if out.convert.is_empty() {
        // A format the engine writes with its own node still has to be made
        // here, because there is no render to hang a node on.
        match out.id {
            "mp3" => vec!["-c:a".into(), "libmp3lame".into()],
            "opus" => vec!["-c:a".into(), "libopus".into()],
            _ => vec!["-c:a".into(), "flac".into()],
        }
    } else {
        out.convert.iter().map(|a| (*a).to_owned()).collect()
    };
    if !out.quality.is_empty() {
        let q = if out.quality.contains(&quality) {
            quality
        } else {
            out.quality[0]
        };
        // Each encoder names quality its own way: a letter grade, a bitrate,
        // or a scale. Only the bitrates look like one to ffmpeg.
        match (out.id, q) {
            ("ogg", _) => args.extend(["-q:a".to_owned(), q.to_owned()]),
            ("mp3", "V0") => args.extend(["-q:a".to_owned(), "0".to_owned()]),
            _ => args.extend(["-b:a".to_owned(), q.to_owned()]),
        }
    }
    let made = audio.with_extension(out.ext);
    let bytes = convert(
        &bytes,
        &args.iter().map(String::as_str).collect::<Vec<_>>(),
        &made,
        out.ext,
    )?;
    std::fs::write(&made, bytes).map_err(|e| e.to_string())?;
    Ok(made
        .file_name()
        .and_then(|f| f.to_str())
        .unwrap_or_default()
        .to_owned())
}

pub fn start(
    state: &AppState,
    user_id: i64,
    title: String,
    song: Song,
    kind: Kind,
    workspace: String,
) -> Job {
    let id = format!("{}", now_ms());
    let workspace = clean_workspace(&workspace);
    let job = Job {
        id: id.clone(),
        title: title.clone(),
        status: "queued",
        error: None,
        path: None,
        stage: 0,
        stages: 0,
        workspace: workspace.clone(),
        started_ms: now_ms(),
    };
    jobs().lock().unwrap().insert(id.clone(), job.clone());

    let state = state.clone();
    tokio::spawn(async move {
        let outcome = render(&state, user_id, &id, &title, &song, &kind, &workspace).await;
        match outcome {
            Ok(path) => {
                set(&id, |j| {
                    j.status = "done";
                    j.path = Some(path.clone());
                });
                {
                    let mut lock = jobs().lock().unwrap();
                    prune_old_jobs(&mut lock);
                }
                let msg_key = if workspace.is_empty() {
                    "suno.song_ready_root"
                } else {
                    "suno.song_ready"
                };
                let fallback = if workspace.is_empty() {
                    format!("\"{title}\" is ready in Vesper Forge")
                } else {
                    format!("\"{title}\" is ready in {workspace}")
                };
                let _ = crate::core::notifications::notify(
                    &state.db,
                    &state.hub,
                    crate::core::notifications::NewNotification {
                        user_id,
                        level: "info",
                        kind: "music",
                        message_key: msg_key,
                        params: json!({
                            "title": title,
                            "workspace": workspace,
                            "path": path,
                        }),
                        fallback_text: &fallback,
                        approval_id: None,
                        actions: json!([]),
                        link: Some(json!({
                            "view": "music",
                            "id": "ai",
                            "data": {
                                "workspace": workspace,
                                "path": path,
                            }
                        })),
                        dedup_key: Some(&format!("suno_done_{id}")),
                    },
                )
                .await;

                state.hub.publish(
                    user_id,
                    json!({
                        "type": "forge_job_done",
                        "id": id,
                        "title": title,
                        "workspace": workspace,
                        "path": path,
                    }),
                );
            }
            Err(err) => {
                set(&id, |j| {
                    j.status = "error";
                    j.error = Some(err.clone());
                });
                {
                    let mut lock = jobs().lock().unwrap();
                    prune_old_jobs(&mut lock);
                }
                let _ = crate::core::notifications::notify(
                    &state.db,
                    &state.hub,
                    crate::core::notifications::NewNotification {
                        user_id,
                        level: "problem",
                        kind: "music",
                        message_key: "suno.song_error",
                        params: json!({
                            "title": title,
                            "error": err,
                        }),
                        fallback_text: &format!("Failed to generate \"{title}\""),
                        approval_id: None,
                        actions: json!([]),
                        link: Some(json!({
                            "view": "music",
                            "id": "ai",
                            "data": {
                                "workspace": workspace,
                            }
                        })),
                        dedup_key: Some(&format!("suno_err_{id}")),
                    },
                )
                .await;

                state.hub.publish(
                    user_id,
                    json!({
                        "type": "forge_job_error",
                        "id": id,
                        "title": title,
                        "error": err,
                    }),
                );
            }
        }
        state.hub.publish(user_id, json!({ "type": "forge_jobs" }));
        state
            .hub
            .publish(user_id, json!({ "type": "music_changed" }));
    });

    job
}

async fn render(
    state: &AppState,
    user_id: i64,
    id: &str,
    title: &str,
    song: &Song,
    kind: &Kind,
    workspace: &str,
) -> Result<String, String> {
    let dir = library_dir(state, user_id).await?;
    let dir = match workspace.is_empty() {
        true => dir,
        false => {
            let inside = dir.join(workspace);
            std::fs::create_dir_all(&inside).map_err(|e| e.to_string())?;
            inside
        }
    };
    let under = match workspace.is_empty() {
        true => FOLDER.to_owned(),
        false => format!("{FOLDER}/{workspace}"),
    };
    let base = engine::base_url(state, user_id).await;

    if let Kind::Stems {
        source,
        engine: stem_engine,
        stems,
        shifts,
        overlap,
        segment,
        device,
    } = kind
    {
        return render_stems(
            state,
            user_id,
            id,
            title,
            &dir,
            &under,
            source.clone(),
            stem_engine.clone(),
            stems.clone(),
            *shifts,
            *overlap,
            *segment,
            device.clone(),
        )
        .await;
    }

    let checkpoint = engine::model_named(&base, "CheckpointLoaderSimple", "ckpt_name", "yue2")
        .await
        .ok_or_else(|| "the YuE2 checkpoint is not in ComfyUI".to_owned())?;

    // A remix that only plays the source in another style hands the audio
    // straight to the engine: one run, the melody never leaves the graph.
    // The moment anything is asked of the score itself — a real tempo, less of
    // the source, an exact length — the score has to exist as text first, so
    // the melody is read out, reshaped in Rust, and then played. The reading is
    // the cheap half of a cover: no sampler, no decode.
    let mut shaped: Option<Song> = None;
    let cover = match kind {
        // Handled above: a repaint never reaches the staged render.
        Kind::Text { instrumental } => {
            if *instrumental && song.abc.trim().is_empty() {
                set(id, |job| {
                    job.status = "running";
                    job.stage = 1;
                    job.stages = graphs::stages(song.steps).len() as u32 + 1;
                });
                state.hub.publish(user_id, json!({ "type": "forge_jobs" }));
                let prompt_id = engine::submit(&base, graphs::plan(&checkpoint, song)).await?;
                let run = wait(&base, &prompt_id).await?;
                if run["status"]["status_str"].as_str() != Some("success") {
                    return Err(failure(&run));
                }
                let abc = engine::output_text(&run)
                    .ok_or_else(|| "the engine wrote no score".to_owned())?;
                let instrumental_score = score::emit(&score::to_instrumental(&score::parse(&abc)));
                shaped = Some(Song {
                    style: song.style.clone(),
                    lyrics: String::new(),
                    abc: instrumental_score,
                    seed: song.seed,
                    seconds: song.seconds,
                    steps: song.steps,
                    mode: "full".to_owned(),
                    out: song.out.clone(),
                    quality: song.quality.clone(),
                    dials: song.dials,
                });
            }
            None
        }
        Kind::Repaint { .. } | Kind::Stems { .. } => None,
        Kind::Cover {
            source,
            mode,
            shape,
        } => {
            let encoder = engine::model_named(
                &base,
                "AudioEncoderLoader",
                "audio_encoder_name",
                "sheetsage",
            )
            .await
            .ok_or_else(|| "the SheetSage2 audio encoder is not in ComfyUI".to_owned())?;
            if shape.untouched() {
                Some((encoder, source.clone(), mode.clone()))
            } else {
                set(id, |job| {
                    job.status = "running";
                    job.stage = 1;
                    job.stages = graphs::stages(song.steps).len() as u32 + 1;
                });
                state.hub.publish(user_id, json!({ "type": "forge_jobs" }));
                let read =
                    engine::submit(&base, graphs::transcribe(&encoder, source, mode)).await?;
                let run = wait(&base, &read).await?;
                if run["status"]["status_str"].as_str() != Some("success") {
                    return Err(failure(&run));
                }
                let abc = engine::output_text(&run)
                    .ok_or_else(|| "the engine read no score out of that track".to_owned())?;
                let (abc, mode) = reshape(&abc, shape);
                shaped = Some(Song {
                    style: song.style.clone(),
                    lyrics: song.lyrics.clone(),
                    abc,
                    seed: song.seed,
                    seconds: song.seconds,
                    steps: song.steps,
                    mode,
                    out: song.out.clone(),
                    quality: song.quality.clone(),
                    dials: song.dials,
                });
                None
            }
        }
    };
    let song = shaped.as_ref().unwrap_or(song);

    // A repaint is an edit of a song, not a copy of it: it keeps the stem it
    // already has, so the catalogue does not fill with near-identical clones
    // and the latent beside it stays the latent of the song you are hearing.
    let name = match kind {
        Kind::Repaint { latent, .. } => latent
            .file_stem()
            .and_then(|f| f.to_str())
            .unwrap_or(title)
            .to_owned(),
        _ => slug(title, id),
    };
    let out = graphs::format(&song.out);
    let audio = dir.join(format!("{name}.{}", out.ext));
    let keep = dir.join(format!("{name}.latent"));

    if let Kind::Repaint {
        latent,
        start,
        end,
        feather,
    } = kind
    {
        return redo(
            state,
            user_id,
            id,
            song,
            &base,
            &checkpoint,
            latent,
            *start,
            *end,
            *feather,
            &audio,
            &keep,
            out,
            &format!("{under}/{name}.{}", out.ext),
        )
        .await;
    }
    let prefix = format!("audio/vesper_{id}");
    let plan = graphs::stages(song.steps);
    // Reading the source's score is a stage of the job like any other.
    let read_first = shaped.is_some();
    let count = plan.len() as u32 + u32::from(read_first);

    let mut from: Option<String> = None;
    let mut transcribed: Option<String> = None;
    let mut last_latent: Option<serde_json::Value> = None;

    for (nth, (start, end, last)) in plan.into_iter().enumerate() {
        let cover_ref = cover.as_ref().map(|(encoder, audio, mode)| graphs::Cover {
            encoder,
            audio,
            mode,
        });
        let st = graphs::Stage {
            start,
            end,
            from: from.clone(),
            last,
        };
        // A draft lands in the engine's temp folder, which it empties itself.
        // Only a format whose drafts are already lossless, or already converted
        // here, can take that route; the engine's own mp3 and opus nodes have
        // to write the real file every time.
        let draft = !last && (out.id == "flac" || !out.convert.is_empty());
        let prompt_id = engine::submit(
            &base,
            graphs::stage(
                song,
                &checkpoint,
                cover_ref.as_ref(),
                &st,
                &prefix,
                out,
                &song.quality,
                draft,
            ),
        )
        .await?;
        set(id, |job| {
            job.status = "running";
            job.stage = nth as u32 + 1 + u32::from(read_first);
            job.stages = count;
        });
        state.hub.publish(user_id, json!({ "type": "forge_jobs" }));

        let run = wait(&base, &prompt_id).await?;
        if run["status"]["status_str"].as_str() != Some("success") {
            return Err(failure(&run));
        }

        // The whole song, as far as it has sharpened. It is swapped in, so a
        // device already playing the rough one is never handed half a file.
        let file = engine::output_file(&run, "audio")
            .ok_or_else(|| "the run produced no audio".to_owned())?;
        let bytes = engine::fetch(&base, file)
            .await
            .ok_or_else(|| "could not read the audio back".to_owned())?;
        let bytes = if out.convert.is_empty() {
            bytes
        } else {
            // Converting on every stage keeps the file's name the same from the
            // first rough version to the last, so a device already playing it
            // never has to find it under a different one.
            let mut args: Vec<String> = out.convert.iter().map(|a| (*a).to_owned()).collect();
            if !out.quality.is_empty() {
                args.push("-q:a".to_owned());
                args.push(if out.quality.contains(&song.quality.as_str()) {
                    song.quality.clone()
                } else {
                    out.quality[0].to_owned()
                });
            }
            let near = audio.clone();
            let ext = out.ext;
            tokio::task::spawn_blocking(move || {
                convert(
                    &bytes,
                    &args.iter().map(String::as_str).collect::<Vec<_>>(),
                    &near,
                    ext,
                )
            })
            .await
            .map_err(|e| e.to_string())??
        };
        swap_in(&audio, &bytes)?;
        transcribed = transcribed.or_else(|| engine::output_text(&run));
        set(id, |job| {
            job.path = Some(format!("{under}/{name}.{}", out.ext))
        });
        state
            .hub
            .publish(user_id, json!({ "type": "music_changed" }));
        state.hub.publish(user_id, json!({ "type": "forge_jobs" }));

        last_latent = engine::output_file(&run, "latents").cloned();
        from = match last {
            true => None,
            false => {
                let left = engine::output_file(&run, "latents")
                    .ok_or_else(|| "the stage left no latent".to_owned())?;
                let carried = engine::fetch(&base, left)
                    .await
                    .ok_or_else(|| "could not carry the latent over".to_owned())?;
                let named = left["filename"].as_str().unwrap_or("stage.latent");
                Some(engine::upload(&base, named, carried).await?)
            }
        };
    }

    // The latent of the finished song, kept beside it. It is what makes a bar
    // of this song changeable tomorrow instead of only while it is rendering.
    if let Some(file) = last_latent.as_ref() {
        if let Some(bytes) = engine::fetch(&base, file).await {
            let _ = std::fs::write(&keep, bytes);
        }
    }
    std::fs::write(
        dir.join(format!("{name}.abc")),
        score_of(title, song, "yue2", transcribed.as_deref()),
    )
    .map_err(|e| e.to_string())?;
    Ok(format!("{under}/{name}.{}", out.ext))
}

/// The source's score, turned into what the person asked for. Pure text: the
/// tempo is solved, the length is reached by repeating bars before slowing
/// anything down, and how much of the source survives is five real levels.
fn reshape(abc: &str, shape: &Shape) -> (String, String) {
    let read = score::parse(abc);
    let (mut out, mode) = score::shape(&read, shape.audio);
    if shape.instrumental {
        out = score::to_instrumental(&out);
    }
    let asked_tempo = shape.bpm.filter(|b| *b > 0.0);
    if let Some(bpm) = asked_tempo {
        out.set_bpm(bpm);
    }
    if let Some(want) = shape.seconds.filter(|s| *s > 0.0) {
        // Repeating bars first, because it keeps the energy that dropping the
        // tempo takes away.
        if let Some(now) = out.seconds().filter(|n| *n > 0.0) {
            if want > now {
                let bars = (out.bars() as f64 * want / now).ceil() as usize;
                let from = out.sections().get(1).map(|(_, bar)| *bar).unwrap_or(0);
                out = score::repeat_to(&out, bars, from);
            }
        }
        // A tempo the person asked for is not a suggestion: solving the length
        // by retiming would quietly overwrite it, so length then has to come
        // from bars alone and the piece lands near the time asked for instead
        // of exactly on it.
        if asked_tempo.is_none() {
            out = score::stretch(&out, want);
        }
    }
    // What the source actually contributed, written into the score itself, so
    // the recipe never claims more than the engine was given. The level asked
    // for is not always the level delivered: "only the chords" falls back when
    // the transcription names none, and the saved score has to say so.
    let level = match shape.audio {
        0 => "nothing",
        1..=24 => "key and tempo",
        25..=59 if out.bars() == 0 => "key and tempo (asked for the chords; the source names none)",
        25..=59 => "chords",
        60..=99 => "melody, chords free",
        _ => "note for note",
    };
    let mut text = format!("% vesper-source: {level}\n");
    if let Some(bpm) = asked_tempo {
        text.push_str(&format!("% vesper-retimed: {bpm} BPM\n"));
    }
    text.push_str(&score::emit(&out));
    (text, mode.to_owned())
}

#[cfg(test)]
mod reshape_tests {
    use super::{reshape, Shape};

    const WITH_CHORDS: &str =
        "X:1\nM:4/4\nL:1/8\nQ:1/4=150\nK:Dm\n\"Dm\"A2 B2 c2 d2 | \"Gm\"e8 |\n";
    const NO_CHORDS: &str = "X:1\nM:4/4\nL:1/8\nQ:1/4=150\nK:Dm\nA2 B2 c2 d2 | e8 |\n";

    #[test]
    fn a_tempo_that_was_asked_for_is_never_overwritten_by_a_length() {
        // Solving the length by retiming used to replace the tempo silently:
        // 85 BPM went in and 108 came out.
        let (abc, _) = reshape(
            WITH_CHORDS,
            &Shape {
                audio: 100,
                bpm: Some(85.0),
                seconds: Some(240.0),
                ..Default::default()
            },
        );
        assert!(
            abc.contains("Q:1/4=85"),
            "the tempo asked for survives:\n{abc}"
        );
        assert!(
            abc.contains("% vesper-retimed: 85 BPM"),
            "and the score says it was retimed:\n{abc}"
        );
        // With no tempo asked for the length is still reached by repeating
        // bars first, so the tempo barely has to move at all — which is the
        // whole point: a four-minute version that kept its energy.
        let (solved, _) = reshape(
            WITH_CHORDS,
            &Shape {
                audio: 100,
                bpm: None,
                seconds: Some(240.0),
                ..Default::default()
            },
        );
        let score = crate::features::comfyui::music::score::parse(&solved);
        assert!(
            (score.seconds().unwrap() - 240.0).abs() < 2.0,
            "lands on the length asked for: {:?}",
            score.seconds()
        );
        assert!(
            (score.bpm().unwrap() - 150.0).abs() < 8.0,
            "and the tempo hardly moved: {:?}",
            score.bpm()
        );
        assert!(
            score.bars() > 20,
            "because the bars did the work: {}",
            score.bars()
        );
    }

    #[test]
    fn the_score_records_what_the_source_really_gave() {
        let (exact, mode) = reshape(
            WITH_CHORDS,
            &Shape {
                audio: 100,
                ..Default::default()
            },
        );
        assert_eq!(mode, "melody");
        assert!(exact.contains("% vesper-source: note for note"), "{exact}");

        let (chords, _) = reshape(
            WITH_CHORDS,
            &Shape {
                audio: 40,
                ..Default::default()
            },
        );
        assert!(chords.contains("% vesper-source: chords"), "{chords}");

        // The honest part: asked for the chords, the source has none.
        let (fell_back, _) = reshape(
            NO_CHORDS,
            &Shape {
                audio: 40,
                ..Default::default()
            },
        );
        assert!(fell_back.contains("the source names none"), "{fell_back}");

        let (none, _) = reshape(
            WITH_CHORDS,
            &Shape {
                audio: 0,
                ..Default::default()
            },
        );
        assert!(none.contains("% vesper-source: nothing"), "{none}");
    }
}

/// Writes the song beside itself and renames it over the old one: a reader
/// streaming the previous stage keeps reading that one to the end.
fn swap_in(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let part = path.with_extension("part");
    std::fs::write(&part, bytes).map_err(|e| e.to_string())?;
    std::fs::rename(&part, path).map_err(|e| e.to_string())
}

/// The person's music folder with the forge's own folder inside it, made if missing.
async fn library_dir(state: &AppState, user_id: i64) -> Result<PathBuf, String> {
    let root = music::root(state, user_id)
        .await
        .map_err(|_| "could not read the music folder".to_owned())?
        .ok_or_else(|| "no music folder is set; choose one in the Music tab".to_owned())?;
    let dir = root.join(FOLDER);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

async fn render_stems(
    state: &AppState,
    user_id: i64,
    id: &str,
    title: &str,
    dir: &Path,
    under: &str,
    source: String,
    engine_id: String,
    stems: Vec<String>,
    shifts: u32,
    overlap: f64,
    segment: u32,
    device: String,
) -> Result<String, String> {
    let allowed: &[&str] = match engine_id.as_str() {
        "melband" => &["vocals", "instrumental"],
        "demucs6" => &["vocals", "drums", "bass", "other", "guitar", "piano"],
        _ => &["vocals", "drums", "bass", "other"],
    };
    let stems: Vec<String> = stems
        .into_iter()
        .filter(|s| allowed.iter().any(|a| *a == s.as_str()))
        .collect();
    if stems.is_empty() {
        return Err("no separable stems were asked for".to_owned());
    }
    set(id, |job| {
        job.status = "running";
        job.stage = 1;
        job.stages = 1;
    });
    state.hub.publish(user_id, json!({ "type": "forge_jobs" }));

    let base = engine::base_url(state, user_id).await;
    let name = slug(title, id);
    let stem_dir = dir.join(".stems").join(&name);
    std::fs::create_dir_all(&stem_dir).map_err(|e| e.to_string())?;
    let prefix = format!("audio/vesper_stems_{id}");

    let graph = if engine_id == "melband" {
        let needle = "melbandroformer_fp16";
        let model = engine::model_named(&base, "MelBandRoFormerModelLoader", "model_name", needle)
            .await
            .ok_or_else(|| format!("the Mel-Band model `{needle}` is not in ComfyUI"))?;
        graphs::melband(&source, &model, &stems, &prefix)
    } else {
        let needle = if engine_id == "demucs6" {
            "hybrid transformer 6 sources"
        } else {
            "hybrid transformer fine-tuned"
        };
        let model = engine::model_named(&base, "AudioSeparateDemucs", "model", needle)
            .await
            .ok_or_else(|| format!("the Demucs model `{needle}` is not in ComfyUI"))?;
        let shifts = shifts.min(16);
        let overlap = overlap.clamp(0.0, 0.99);
        let segment = segment.clamp(10, 120);
        let device = if device == "cpu" { "cpu" } else { "cuda" };
        graphs::demucs(
            &source, &model, &stems, shifts, overlap, segment, device, &prefix,
        )
    };
    let prompt_id = engine::submit(&base, graph).await?;
    let run = wait(&base, &prompt_id).await?;
    if run["status"]["status_str"].as_str() != Some("success") {
        return Err(failure(&run));
    }

    let node_for = |stem: &str| -> &'static str {
        if engine_id == "melband" {
            match stem {
                "vocals" => "20",
                "instrumental" => "21",
                _ => "",
            }
        } else {
            match stem {
                "vocals" => "20",
                "drums" => "21",
                "bass" => "22",
                "other" => "23",
                "guitar" => "24",
                "piano" => "25",
                _ => "",
            }
        }
    };

    let mut saved: Vec<String> = Vec::new();
    let mut first: Option<String> = None;
    for stem in &stems {
        let node = node_for(stem);
        if node.is_empty() {
            continue;
        }
        let file = run["outputs"]
            .get(node)
            .and_then(|n| n["audio"].as_array())
            .and_then(|a| a.first())
            .cloned();
        let Some(file) = file else {
            continue;
        };
        let Some(bytes) = engine::fetch(&base, &file).await else {
            return Err(format!("could not read the {stem} stem back"));
        };
        let ext = file["filename"]
            .as_str()
            .and_then(|f| f.rsplit('.').next())
            .unwrap_or("flac");
        let out_path = stem_dir.join(format!("{stem}.{ext}"));
        std::fs::write(&out_path, bytes).map_err(|e| e.to_string())?;
        let rel = format!("{under}/.stems/{name}/{stem}.{ext}");
        saved.push(rel.clone());
        if first.is_none() {
            first = Some(rel);
        }
    }

    if saved.is_empty() {
        return Err("the engine produced no stems".to_owned());
    }

    let manifest = json!({
        "source": source,
        "title": title,
        "engine": engine_id,
        "stems": saved,
    });
    let _ = std::fs::write(stem_dir.join("manifest.json"), manifest.to_string());

    let path = first.unwrap_or_default();
    set(id, |job| job.path = Some(path.clone()));
    state
        .hub
        .publish(user_id, json!({ "type": "music_changed" }));
    state.hub.publish(user_id, json!({ "type": "forge_jobs" }));
    Ok(path)
}

pub(super) async fn wait(base: &str, prompt_id: &str) -> Result<serde_json::Value, String> {
    let deadline = std::time::Instant::now() + GIVE_UP;
    while std::time::Instant::now() < deadline {
        tokio::time::sleep(POLL).await;
        if let Some(run) = engine::history(base, prompt_id).await {
            return Ok(run);
        }
    }
    Err("the engine took too long".to_owned())
}

/// ComfyUI reports a failed node inside the run's messages; this pulls out the
/// part a person can act on instead of the whole trace.
fn failure(run: &serde_json::Value) -> String {
    run["status"]["messages"]
        .as_array()
        .and_then(|messages| {
            messages.iter().rev().find_map(|m| {
                let detail = m.get(1)?;
                let node = detail["node_type"].as_str()?;
                let why = detail["exception_message"].as_str()?;
                Some(format!("{node}: {}", why.trim()))
            })
        })
        .unwrap_or_else(|| "the engine failed".to_owned())
}

/// The workspaces: the folders inside the forge's folder, with how many songs
/// each holds and when it last grew. The root counts as one too.
pub async fn workspaces(state: &AppState, user_id: i64) -> Vec<serde_json::Value> {
    let Ok(root) = library_dir(state, user_id).await else {
        return Vec::new();
    };
    let mut out = vec![count_of(&root, "")];
    if let Ok(entries) = std::fs::read_dir(&root) {
        for entry in entries.flatten() {
            if entry.path().is_dir() {
                let name = entry.file_name().to_string_lossy().into_owned();
                if !name.starts_with('.') {
                    out.push(count_of(&entry.path(), &name));
                }
            }
        }
    }
    out.sort_by(|a, b| b["newest_ms"].as_i64().cmp(&a["newest_ms"].as_i64()));
    out
}

pub async fn create_workspace(state: &AppState, user_id: i64, name: &str) -> Result<serde_json::Value, String> {
    let clean = clean_workspace(name);
    if clean.is_empty() {
        return Err("invalid workspace name".to_owned());
    }
    let root = library_dir(state, user_id).await?;
    let target = root.join(&clean);
    std::fs::create_dir_all(&target).map_err(|e| e.to_string())?;
    Ok(json!({
        "name": clean,
        "songs": 0,
        "newest_ms": chrono::Utc::now().timestamp_millis()
    }))
}

fn count_of(dir: &Path, name: &str) -> serde_json::Value {
    let mut stems: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut newest = 0;
    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            // The same rule as the catalogue: every format the forge writes
            // counts, or a workspace full of mp3s reads as empty.
            let path = entry.path();
            if !path
                .extension()
                .and_then(|e| e.to_str())
                .is_some_and(is_song)
            {
                continue;
            }
            // A stem, not a file: a song kept as flac and as mp3 is one song.
            if let Some(stem) = path.file_stem().and_then(|f| f.to_str()) {
                stems.insert(stem.to_owned());
            }
            newest = newest.max(modified_ms(&entry));
        }
    }
    json!({ "name": name, "songs": stems.len(), "newest_ms": newest })
}

fn modified_ms(entry: &std::fs::DirEntry) -> i64 {
    entry
        .metadata()
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or_default()
}

/// Every song of one workspace, newest first, with the recipe its score carries.
pub async fn songs(state: &AppState, user_id: i64, workspace: &str) -> Vec<serde_json::Value> {
    let Ok(root) = library_dir(state, user_id).await else {
        return Vec::new();
    };
    let workspace = clean_workspace(workspace);
    let dir = if workspace.is_empty() {
        root
    } else {
        root.join(&workspace)
    };
    let under = if workspace.is_empty() {
        FOLDER.to_owned()
    } else {
        format!("{FOLDER}/{workspace}")
    };
    let Ok(entries) = std::fs::read_dir(&dir) else {
        return Vec::new();
    };

    // A song is a stem, not a file: the same piece saved as flac and as mp3 is
    // one song in two formats, and the score beside them belongs to both.
    let mut found: HashMap<String, (i64, Vec<String>)> = HashMap::new();
    for entry in entries.flatten() {
        let path = entry.path();
        // Any format the forge can write counts. Listing only flac made every
        // mp3, wav, opus and ogg invisible the moment the format could be chosen.
        let Some(ext) = path
            .extension()
            .and_then(|e| e.to_str())
            .filter(|e| is_song(e))
        else {
            continue;
        };
        let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        let slot = found.entry(stem.to_owned()).or_insert((0, Vec::new()));
        slot.0 = slot.0.max(modified_ms(&entry));
        slot.1.push(ext.to_ascii_lowercase());
    }

    let mut out: Vec<(i64, serde_json::Value)> = Vec::new();
    for (stem, (when, mut formats)) in found {
        // The lossless one leads: it is the one a repaint or a splice needs.
        formats.sort_by_key(|f| graphs::FORMATS.iter().position(|a| a.ext == f).unwrap_or(9));
        let score = dir.join(format!("{stem}.abc"));
        out.push((
            when,
            json!({
                "name": stem,
                "path": format!("{under}/{stem}.{}", formats[0]),
                "workspace": workspace,
                "formats": formats,
                "recipe": recipe(&score),
                "score": std::fs::read_to_string(&score).unwrap_or_default(),
                "modified_ms": when,
            }),
        ));
    }
    out.sort_by(|a, b| b.0.cmp(&a.0));
    out.into_iter().map(|(_, song)| song).collect()
}

/// Whether a file extension is one of the forge's own audio formats.
fn is_song(ext: &str) -> bool {
    graphs::FORMATS
        .iter()
        .any(|f| f.ext.eq_ignore_ascii_case(ext))
}

/// The `% vesper-*` lines a score carries, as a flat object.
fn recipe(score: &Path) -> serde_json::Value {
    let Ok(text) = std::fs::read_to_string(score) else {
        return json!({});
    };
    let mut out = serde_json::Map::new();
    for line in text.lines() {
        let Some(rest) = line.strip_prefix("% vesper-") else {
            continue;
        };
        if let Some((key, value)) = rest.split_once(':') {
            out.insert(key.trim().to_owned(), json!(value.trim()));
        }
    }
    json!(out)
}

#[cfg(test)]
mod tests {
    use super::{is_song, score_of, slug};
    use crate::features::comfyui::music::graphs::Song;

    #[test]
    fn a_latent_says_how_long_it_is() {
        use std::io::Write;
        let head = br#"{"latent_format_version_0":{"shape":[0]},"latent_tensor":{"dtype":"F32","shape":[1,64,1000]}}"#;
        let dir = std::env::temp_dir().join(format!("vesper-latent-{}", crate::core::now_ms()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("one.latent");
        let mut file = std::fs::File::create(&path).unwrap();
        file.write_all(&(head.len() as u64).to_le_bytes()).unwrap();
        file.write_all(head).unwrap();
        file.write_all(&[0u8; 16]).unwrap();
        drop(file);
        // A thousand frames at twenty-five a second is forty seconds, which is
        // exactly what the engine will insist the conditioning agrees with.
        assert_eq!(super::latent_seconds(&path), Some(40.0));
        assert_eq!(super::latent_seconds(&dir.join("missing.latent")), None);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn every_format_the_forge_writes_is_a_song_in_the_catalogue() {
        for ext in ["flac", "wav", "mp3", "opus", "ogg", "FLAC", "Mp3"] {
            assert!(is_song(ext), "{ext} is one of ours");
        }
        for ext in ["abc", "latent", "part", "txt", "png"] {
            assert!(!is_song(ext), "{ext} is not audio and must not be listed");
        }
    }

    fn song() -> Song {
        Song {
            style: "dark synthwave".into(),
            lyrics: String::new(),
            abc: String::new(),
            seed: 7,
            seconds: 60.0,
            steps: 32,
            mode: "full".into(),
            out: "flac".into(),
            quality: String::new(),
            dials: Default::default(),
        }
    }

    #[test]
    fn slug_is_a_safe_file_name() {
        assert_eq!(slug("Bloody / Tears: live!", "42"), "Bloody Tears live 42");
        assert_eq!(slug("   ", "42"), "untitled 42");
    }

    #[test]
    fn score_holds_the_recipe_and_stays_valid_abc() {
        let text = score_of("Night", &song(), "yue2", None);
        assert!(text.contains("% vesper-engine: yue2"));
        assert!(text.contains("% vesper-seed: 7"));
        assert!(
            text.contains("X:1"),
            "a song with no score still gets a readable header"
        );
    }

    #[test]
    fn a_cover_saves_the_score_it_transcribed() {
        let text = score_of("Night", &song(), "yue2", Some("X:1\nK:Dm\nV: Ins\nGABc|"));
        assert!(
            text.contains("V: Ins\nGABc|"),
            "the transcription wins over an empty request"
        );
        assert!(text.contains("% vesper-engine: yue2"));
    }

    #[test]
    fn score_keeps_a_real_score_when_there_is_one() {
        let mut s = song();
        s.abc = "X:1\nK:Dm\nV: Ins\nabc|".into();
        let text = score_of("Night", &s, "yue2", None);
        assert!(text.contains("V: Ins"));
        assert!(text.ends_with('\n'));
    }
}
