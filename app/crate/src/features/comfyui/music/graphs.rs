// Graph builders in ComfyUI's API format. The shapes were read from ComfyUI's
// own workflow templates and checked against this machine; the reasoning, the
// parameters that are not interchangeable between engines and the measured
// numbers are in docs/musics/YUE2_ENGINE.md.
//
// A song is always rendered in stages: the same thirty-two steps, cut into
// pieces, so the person hears the whole piece rough within seconds and it
// sharpens while they listen. Staging is always on, because a split run and a
// single run do not land on exactly the same song (dpm_2 is second order and
// its correction restarts at each cut), and one way of doing it keeps
// seed + style + score reproducible.

use serde_json::{json, Map, Value};

/// What the person asked for. `abc` empty means "no score": the engine invents
/// the melody from the style alone.
pub struct Song {
    pub style: String,
    pub lyrics: String,
    pub abc: String,
    pub seed: u64,
    pub seconds: f64,
    pub steps: u32,
    /// How the engine reads the score: "melody" plays it note for note,
    /// "full" lets it rewrite the chords underneath.
    pub mode: String,
    /// Which of `FORMATS` the finished song is written as.
    pub out: String,
    /// The quality level that format offers, by its own name.
    pub quality: String,
    pub dials: Dials,
}

/// The four sampling knobs `YuE2GenerateMusic` really exposes, with the
/// ranges it declares. The panel shows the two that change what a person
/// hears; the other two are here because the node asks for them and the
/// defaults are its own. A knob that moves nothing is worse than no knob.
#[derive(Clone, Copy, Debug)]
pub struct Dials {
    /// 0 to 5. How far the engine wanders from the obvious choice.
    pub temperature: f64,
    /// 0.01 to 1. How much of the tail of possibilities stays in play.
    pub top_p: f64,
    pub top_k: u32,
    pub repetition_penalty: f64,
    /// How hard the engine is pushed towards the style and the lyrics. The
    /// node calls it autoregressive guidance and 1.0 switches it off, which is
    /// what the ABC workflow uses; higher follows the words more literally.
    pub cfg_scale: f64,
}

impl Default for Dials {
    fn default() -> Self {
        Self {
            temperature: 1.0,
            top_p: 0.95,
            top_k: 100,
            repetition_penalty: 1.2,
            cfg_scale: 1.0,
        }
    }
}

impl Dials {
    /// Clamped to what the node accepts, so a bad number can never reach the
    /// engine as a refused graph.
    pub fn new(
        temperature: Option<f64>,
        top_p: Option<f64>,
        top_k: Option<u32>,
        repetition_penalty: Option<f64>,
        cfg_scale: Option<f64>,
    ) -> Self {
        let d = Dials::default();
        Self {
            temperature: temperature.unwrap_or(d.temperature).clamp(0.0, 5.0),
            top_p: top_p.unwrap_or(d.top_p).clamp(0.01, 1.0),
            top_k: top_k.unwrap_or(d.top_k).clamp(1, 32768),
            repetition_penalty: repetition_penalty
                .unwrap_or(d.repetition_penalty)
                .clamp(0.01, 10.0),
            cfg_scale: cfg_scale.unwrap_or(d.cfg_scale).clamp(1.0, 10.0),
        }
    }

    /// Style influence as the panel shows it: 0 leaves guidance off, which is
    /// what the engine does by itself, and 100 pushes it as far as is useful.
    pub fn guidance(percent: Option<f64>) -> Option<f64> {
        percent
            .map(|p| 1.0 + p.clamp(0.0, 100.0) / 100.0 * 2.0)
            .filter(|g| *g > 1.0)
    }
}

/// What a finished song is written as. The engine writes three of these
/// itself; the other two it cannot, so they are converted here from the
/// lossless one — which costs milliseconds and keeps the render identical.
pub struct Audio {
    pub id: &'static str,
    pub ext: &'static str,
    /// The engine's save node. The converted formats render lossless first.
    pub node: &'static str,
    /// What the node calls its quality levels, best first. Empty is lossless.
    pub quality: &'static [&'static str],
    /// ffmpeg's arguments, when the engine has no node for this format.
    pub convert: &'static [&'static str],
}

/// Lossless first, because it is the only one a later repaint or splice can be
/// exact on. The rest are what a person needs to put a song somewhere else.
pub const FORMATS: &[Audio] = &[
    Audio {
        id: "flac",
        ext: "flac",
        node: "SaveAudio",
        quality: &[],
        convert: &[],
    },
    Audio {
        id: "wav",
        ext: "wav",
        node: "SaveAudio",
        quality: &[],
        convert: &["-c:a", "pcm_s16le", "-f", "wav"],
    },
    Audio {
        id: "mp3",
        ext: "mp3",
        node: "SaveAudioMP3",
        quality: &["V0", "320k", "128k"],
        convert: &[],
    },
    Audio {
        id: "opus",
        ext: "opus",
        node: "SaveAudioOpus",
        quality: &["192k", "320k", "128k", "96k", "64k"],
        convert: &[],
    },
    Audio {
        id: "ogg",
        ext: "ogg",
        node: "SaveAudio",
        quality: &["6", "8", "4"],
        convert: &["-c:a", "libvorbis", "-f", "ogg"],
    },
];

pub fn format(id: &str) -> &'static Audio {
    FORMATS.iter().find(|f| f.id == id).unwrap_or(&FORMATS[0])
}

/// How many latent frames YuE2 holds for one second of audio. Measured by
/// reading the header of a saved `.latent`: 750 frames for 30.00 seconds.
/// Everything about repainting a time range depends on this number.
pub const LATENTS_PER_SECOND: f64 = 25.0;

/// Where the thirty-two steps are cut. Three pieces: a rough whole song, a
/// clearer one, the final.
pub const CUTS: &[u32] = &[8, 16, 32];

pub struct Stage {
    pub start: u32,
    pub end: u32,
    /// The latent left by the previous stage, already in ComfyUI's input
    /// folder. None on the first stage: it starts from the score's own latent.
    pub from: Option<String>,
    pub last: bool,
}

/// The source of a cover: the audio encoder and the file to read the melody
/// from. None renders from the style (and the score, if there is one).
pub struct Cover<'a> {
    pub encoder: &'a str,
    pub audio: &'a str,
    /// "melody" keeps the original melody, "full" lets the chords be rewritten.
    pub mode: &'a str,
}

/// One stage of a render. Nodes 1 to 7 stay identical across the stages of a
/// song, so ComfyUI serves them from its cache and only the sampling runs again.
pub fn stage(
    song: &Song,
    checkpoint: &str,
    cover: Option<&Cover>,
    st: &Stage,
    prefix: &str,
    out: &Audio,
    quality: &str,
    draft: bool,
) -> Value {
    let mut g = Map::new();
    g.insert(
        "1".into(),
        json!({ "class_type": "CheckpointLoaderSimple", "inputs": { "ckpt_name": checkpoint } }),
    );

    // A cover reads its melody out of the source and hands the score straight
    // to the generator; node 12 gives it back so it can be saved with the song.
    let (abc, mode): (Value, &str) = match cover {
        Some(c) => {
            g.insert("2".into(), json!({ "class_type": "AudioEncoderLoader", "inputs": { "audio_encoder_name": c.encoder } }));
            g.insert(
                "3".into(),
                json!({ "class_type": "LoadAudio", "inputs": { "audio": c.audio } }),
            );
            g.insert("4".into(), json!({ "class_type": "SheetSage2AudioToABC", "inputs": { "audio_encoder": ["2", 0], "audio": ["3", 0], "mode": c.mode } }));
            g.insert(
                "12".into(),
                json!({ "class_type": "PreviewAny", "inputs": { "source": ["4", 0] } }),
            );
            (json!(["4", 0]), c.mode)
        }
        None => (json!(song.abc), song.mode.as_str()),
    };

    g.insert(
        "5".into(),
        json!({ "class_type": "YuE2GenerateMusic", "inputs": {
        "clip": ["1", 1], "style": song.style, "lyrics": song.lyrics, "abc": abc,
        "seed": song.seed, "mode": mode, "max_duration": song.seconds,
        "temperature": song.dials.temperature, "top_p": song.dials.top_p,
        "top_k": song.dials.top_k, "repetition_penalty": song.dials.repetition_penalty,
        "cfg_scale": song.dials.cfg_scale } }),
    );
    g.insert(
        "6".into(),
        json!({ "class_type": "ConditioningZeroOut", "inputs": { "conditioning": ["5", 0] } }),
    );

    match &st.from {
        None => g.insert("7".into(), json!({ "class_type": "EmptyYuE2LatentAudio", "inputs": { "seconds": ["5", 1], "batch_size": 1 } })),
        Some(latent) => g.insert("7".into(), json!({ "class_type": "LoadLatent", "inputs": { "latent": latent } })),
    };

    g.insert(
        "8".into(),
        json!({ "class_type": "KSamplerAdvanced", "inputs": {
        "model": ["1", 0],
        // Noise belongs to the first stage only; the others continue the trajectory.
        "add_noise": if st.from.is_none() { "enable" } else { "disable" },
        "noise_seed": song.seed, "steps": song.steps, "cfg": 1.0,
        "sampler_name": "dpm_2", "scheduler": "sgm_uniform",
        "positive": ["5", 0], "negative": ["6", 0], "latent_image": ["7", 0],
        "start_at_step": st.start, "end_at_step": st.end,
        "return_with_leftover_noise": if st.last { "disable" } else { "enable" } } }),
    );

    g.insert("9".into(), json!({ "class_type": "VAEDecodeAudio", "inputs": { "samples": ["8", 0], "vae": ["1", 2] } }));
    // The save node is the format. A format the engine cannot write renders
    // lossless here and is converted once the bytes are back.
    //
    // A draft stage writes into ComfyUI's temp folder instead of its output,
    // because ComfyUI empties temp by itself. Every song used to leave three
    // full renders behind in the output folder and only one of them was ever
    // wanted; on a lossless song that is forty megabytes of rubbish each time.
    if draft {
        g.insert(
            "10".into(),
            json!({ "class_type": "PreviewAudio", "inputs": { "audio": ["9", 0] } }),
        );
    } else {
        let mut save = Map::new();
        save.insert("audio".into(), json!(["9", 0]));
        save.insert("filename_prefix".into(), json!(prefix));
        if !out.quality.is_empty() && out.convert.is_empty() {
            save.insert(
                "quality".into(),
                json!(if out.quality.contains(&quality) {
                    quality
                } else {
                    out.quality[0]
                }),
            );
        }
        g.insert(
            "10".into(),
            json!({ "class_type": out.node, "inputs": Value::Object(save) }),
        );
    }
    // Every stage keeps its latent. The ones in between are how the next stage
    // continues; the last one is what a repaint needs months later, and a song
    // whose latent was thrown away can never have a bar of it redone.
    g.insert("11".into(), json!({ "class_type": "SaveLatent", "inputs": { "samples": ["8", 0], "filename_prefix": format!("{prefix}_s{}", st.end) } }));
    Value::Object(g)
}

/// One time range of a song, sampled again while the rest of it is held still.
/// The mask is the whole trick: `noise_mask` on the latent tells the sampler
/// which frames it may touch, so both sides of the region come back bit for
/// bit and only the middle is new.
pub fn repaint(
    song: &Song,
    checkpoint: &str,
    latent: &str,
    start: f64,
    end: f64,
    feather: f64,
    prefix: &str,
    out: &Audio,
    quality: &str,
) -> Value {
    let mut g = Map::new();
    g.insert(
        "1".into(),
        json!({ "class_type": "CheckpointLoaderSimple", "inputs": { "ckpt_name": checkpoint } }),
    );
    g.insert(
        "5".into(),
        json!({ "class_type": "YuE2GenerateMusic", "inputs": {
        "clip": ["1", 1], "style": song.style, "lyrics": song.lyrics, "abc": song.abc,
        "seed": song.seed, "mode": song.mode, "max_duration": song.seconds,
        "temperature": song.dials.temperature, "top_p": song.dials.top_p,
        "top_k": song.dials.top_k, "repetition_penalty": song.dials.repetition_penalty,
        "cfg_scale": song.dials.cfg_scale } }),
    );
    g.insert(
        "6".into(),
        json!({ "class_type": "ConditioningZeroOut", "inputs": { "conditioning": ["5", 0] } }),
    );
    g.insert(
        "7".into(),
        json!({ "class_type": "LoadLatent", "inputs": { "latent": latent } }),
    );
    g.insert(
        "20".into(),
        json!({ "class_type": "VesperAudioTimeMask", "inputs": {
        "samples": ["7", 0], "start_seconds": start, "end_seconds": end,
        "feather_seconds": feather, "latents_per_second": LATENTS_PER_SECOND, "invert": false } }),
    );
    g.insert("8".into(), json!({ "class_type": "KSamplerAdvanced", "inputs": {
        "model": ["1", 0], "add_noise": "enable", "noise_seed": song.seed, "steps": song.steps, "cfg": 1.0,
        "sampler_name": "dpm_2", "scheduler": "sgm_uniform",
        "positive": ["5", 0], "negative": ["6", 0], "latent_image": ["20", 0],
        "start_at_step": 0, "end_at_step": song.steps, "return_with_leftover_noise": "disable" } }));
    g.insert("9".into(), json!({ "class_type": "VAEDecodeAudio", "inputs": { "samples": ["8", 0], "vae": ["1", 2] } }));
    let mut save = Map::new();
    save.insert("audio".into(), json!(["9", 0]));
    save.insert("filename_prefix".into(), json!(prefix));
    if !out.quality.is_empty() && out.convert.is_empty() {
        save.insert(
            "quality".into(),
            json!(if out.quality.contains(&quality) {
                quality
            } else {
                out.quality[0]
            }),
        );
    }
    g.insert(
        "10".into(),
        json!({ "class_type": out.node, "inputs": Value::Object(save) }),
    );
    g.insert("11".into(), json!({ "class_type": "SaveLatent", "inputs": { "samples": ["8", 0], "filename_prefix": format!("{prefix}_done") } }));
    Value::Object(g)
}

/// Audio in, score out, nothing rendered. The cheap half of a cover, on its
/// own: the person gets the tempo, the key and the sections of their own
/// track and can mix or edit it before spending the card.
pub fn transcribe(encoder: &str, audio: &str, mode: &str) -> Value {
    json!({
        "2": { "class_type": "AudioEncoderLoader", "inputs": { "audio_encoder_name": encoder } },
        "3": { "class_type": "LoadAudio", "inputs": { "audio": audio } },
        "4": { "class_type": "SheetSage2AudioToABC", "inputs": { "audio_encoder": ["2", 0], "audio": ["3", 0], "mode": mode } },
        "12": { "class_type": "PreviewAny", "inputs": { "source": ["4", 0] } }
    })
}

/// Text in, score out, nothing rendered. The cheap half of an instrumental
/// create: YuE2 writes the plan, Rust moves any vocal lane to an instrumental
/// lane, and only then does the sampler spend the card.
pub fn plan(checkpoint: &str, song: &Song) -> Value {
    let mut g = Map::new();
    g.insert(
        "1".into(),
        json!({ "class_type": "CheckpointLoaderSimple", "inputs": { "ckpt_name": checkpoint } }),
    );
    g.insert(
        "5".into(),
        json!({ "class_type": "YuE2GenerateABC", "inputs": {
        "clip": ["1", 1], "style": song.style, "lyrics": song.lyrics,
        "seed": song.seed, "mode": song.mode, "max_abc_tokens": 8192,
        "temperature": 0.7, "top_p": 0.9, "top_k": 30,
        "repetition_penalty": 1.005, "penalty_window": 100 } }),
    );
    g.insert(
        "12".into(),
        json!({ "class_type": "PreviewAny", "inputs": { "source": ["5", 0] } }),
    );
    Value::Object(g)
}

/// Audio in, stems out. This graph never touches YuE2: it asks Demucs for the
/// separated outputs and saves only the stems the person chose.
pub fn demucs(
    audio: &str,
    model: &str,
    stems: &[String],
    shifts: u32,
    overlap: f64,
    segment: u32,
    device: &str,
    prefix: &str,
) -> Value {
    let mut g = Map::new();
    g.insert(
        "1".into(),
        json!({ "class_type": "LoadAudio", "inputs": { "audio": audio } }),
    );
    g.insert(
        "2".into(),
        json!({ "class_type": "AudioSeparateDemucs", "inputs": {
            "input_sound": ["1", 0], "model": model, "shifts": shifts, "overlap": overlap,
            "custom_segment": false, "segment": segment, "target_device": device
        } }),
    );
    let outs: [(&str, u32, &str); 6] = [
        ("vocals", 0, "20"),
        ("drums", 1, "21"),
        ("bass", 2, "22"),
        ("other", 3, "23"),
        ("guitar", 4, "24"),
        ("piano", 5, "25"),
    ];
    for (name, index, node) in outs {
        if stems.iter().any(|s| s.as_str() == name) {
            g.insert(
                node.into(),
                json!({ "class_type": "SaveAudio", "inputs": {
                    "audio": ["2", index],
                    "filename_prefix": format!("{prefix}_{name}")
                } }),
            );
        }
    }
    Value::Object(g)
}

/// Audio in, vocals/instruments out with Mel-Band RoFormer. This is the clean
/// karaoke separator: it does not pretend to split drums or bass, but it is
/// usually better than Demucs for voice against instrumental.
pub fn melband(audio: &str, model: &str, stems: &[String], prefix: &str) -> Value {
    let mut g = Map::new();
    g.insert(
        "1".into(),
        json!({ "class_type": "LoadAudio", "inputs": { "audio": audio } }),
    );
    g.insert(
        "2".into(),
        json!({ "class_type": "MelBandRoFormerModelLoader", "inputs": { "model_name": model } }),
    );
    g.insert(
        "3".into(),
        json!({ "class_type": "MelBandRoFormerSampler", "inputs": { "model": ["2", 0], "audio": ["1", 0] } }),
    );
    if stems.iter().any(|s| s.as_str() == "vocals") {
        g.insert(
            "20".into(),
            json!({ "class_type": "SaveAudio", "inputs": {
                "audio": ["3", 0],
                "filename_prefix": format!("{prefix}_vocals")
            } }),
        );
    }
    if stems.iter().any(|s| s.as_str() == "instrumental") {
        g.insert(
            "21".into(),
            json!({ "class_type": "SaveAudio", "inputs": {
                "audio": ["3", 1],
                "filename_prefix": format!("{prefix}_instruments")
            } }),
        );
    }
    Value::Object(g)
}

/// The cuts as stages, each one continuing the latent the previous left.
pub fn stages(total: u32) -> Vec<(u32, u32, bool)> {
    let cuts: Vec<u32> = CUTS.iter().map(|c| (c * total / 32).max(1)).collect();
    let mut out = Vec::with_capacity(cuts.len());
    let mut start = 0;
    for (i, &end) in cuts.iter().enumerate() {
        let end = if i + 1 == cuts.len() {
            total
        } else {
            end.min(total)
        };
        if end > start {
            out.push((start, end, i + 1 == cuts.len() || end >= total));
            start = end;
        }
    }
    if let Some(last) = out.last_mut() {
        last.2 = true;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::stages;

    #[test]
    fn stages_cover_every_step_once_and_end_exactly() {
        for total in [8_u32, 12, 20, 32, 64] {
            let list = stages(total);
            assert_eq!(list.first().unwrap().0, 0, "the first stage starts at zero");
            assert_eq!(
                list.last().unwrap().1,
                total,
                "the last stage ends on the last step"
            );
            assert!(
                list.last().unwrap().2,
                "only the last stage drops the leftover noise"
            );
            for pair in list.windows(2) {
                assert_eq!(pair[0].1, pair[1].0, "no step is skipped or sampled twice");
            }
            assert!(list.iter().take(list.len() - 1).all(|s| !s.2));
        }
    }

    #[test]
    fn a_tiny_render_still_makes_one_stage() {
        assert_eq!(stages(1), vec![(0, 1, true)]);
    }
}
