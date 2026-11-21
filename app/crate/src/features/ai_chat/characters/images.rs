// Pictures in a chat, as SillyTavern's Image Generation and Captioning do
// them: a prompt written from the chat by the local model (the character's
// full portrait, its face, the person's persona, the whole story, the last
// message, the background; the last message as it is; or free), drawn by the
// person's engine — ComfyUI with vesper's workflow or the person's own (API
// format, with %placeholders%), Stable Diffusion WebUI / Forge / SD.Next, or
// Pollinations —, kept in the person's files and the character's gallery; and
// a picture described by the local model (it sees). Settings: the `images`
// object of the roleplay settings; a character's own prefixes: `image_prompt`
// (or a SillyTavern card's `extensions.sd_character_prompt`).
// Routes: POST /api/ai-chat/images/prompt, /images/generate, /images/caption,
// and /api/ai-chat/pi/picture (Pi's send_picture tool).

use std::time::{Duration, Instant};

use axum::extract::{Path, Query, State};
use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use serde::Deserialize;
use serde_json::{json, Value};

use super::binding;
use super::library::{self, Kind, Record};
use super::only_the_app;
use crate::api::ApiError;
use crate::core::auth::AuthError;
use crate::core::paths;
use crate::core::sessions::Caller;
use crate::features::scratchpad::files;
use crate::state::AppState;

pub const MODES: &[&str] = &[
    "you",
    "face",
    "me",
    "scene",
    "last",
    "raw_last",
    "background",
    "free",
];
const DRAW_TIMEOUT: Duration = Duration::from_secs(10 * 60);
const MAX_PICTURE: usize = 25 * 1024 * 1024;

pub fn defaults() -> Value {
    json!({
        // comfyui (vesper's workflow) | workflow (the person's, %placeholders%) | a1111 | pollinations
        "engine": "comfyui",
        "comfy_model": "Pony/ponyMadness_v30.safetensors",
        // Editing (outfits, expressions): Qwen Image Edit's three files, as in ComfyUI's example.
        "edit_unet": "qwen_image_2.1_nvfp4.safetensors",
        "edit_clip": "qwen3vl_8b_nvfp4.safetensors",
        "edit_vae": "qwen_image_2.1_vae_bf16.safetensors",
        "edit_steps": 25,
        "workflow": "",
        "custom": [],
        "a1111_url": "http://127.0.0.1:7860",
        "pollinations_key": "",
        "prefix": "best quality, masterpiece, {prompt}",
        "negative": "lowres, bad anatomy, bad hands, watermark, text, signature",
        "styles": [],
        "style": "",
        "steps": 25,
        "cfg": 7,
        "sampler": "euler_ancestral",
        "scheduler": "normal",
        "seed": -1,
        // How a picture in the chat reaches the model: as a line saying what it shows, or not at all.
        "in_prompt": "text",
        "edit_before": false,
        "interactive": true,
        "auto_scene": false,
        // Pictures as the chat goes on: one every N of the characters' replies (0: never), of this mode;
        // a selfie on a strong moment. Paused while the machine is under heavy load.
        "auto_every": 0,
        "auto_mode": "last",
        "auto_selfie": false,
        "auto_per_hour": 0,
        // Sexual pictures, of adults only: off until the person turns it on (the studio, and the chat's modes).
        "nsfw": false,
        // Sprites: after a picture is drawn/edited, run a local matte (rembg) to make it transparent.
        // CPU + isnet-anime is the safe default here: it does not fight llama.cpp for VRAM.
        "transparent_sprites": false,
        "bg_removal_model": "isnet-anime: anime illustrations",
        "bg_removal_provider": "CPU",
        "caption": {
            "prompt": "What is in this image? One short paragraph of plain text, no lists or headings: who, what they look like and do, the place, the light.",
            "template": "[{{user}} sends {{char}} a picture that contains: {{caption}}]",
            "auto": false,
            "edit": true,
            "replace": false,
            "model": "",
        },
    })
}

/// A mode's size (SillyTavern forces portraits and wide backgrounds); free pictures take the settings'.
pub fn size_of(mode: &str, s: &Value) -> (u32, u32) {
    match mode {
        "you" | "me" | "face" => (832, 1216),
        "scene" | "last" | "raw_last" => (1216, 832),
        "background" => (1216, 704),
        _ => (
            s["width"].as_u64().unwrap_or(1024) as u32,
            s["height"].as_u64().unwrap_or(1024) as u32,
        ),
    }
}

/// Where a mode's words begin.
pub fn lead(mode: &str) -> &'static str {
    match mode {
        "you" | "me" => "full body portrait, ",
        "face" => "close-up portrait, face focus, ",
        "background" => "scenery, landscape, no humans, ",
        _ => "",
    }
}

/// What the local model is asked to write a mode's prompt (keywords, never sentences).
pub fn instruction(mode: &str, char_name: &str, user: &str, lewd: bool) -> String {
    let keywords = if lewd {
        "Start with the picture's rating, as the moment really is: [safe], [suggestive] or [explicit]. Then one line of comma-separated keywords in English for an image generator, nothing else: only what a still picture shows, no personality, no sentences, no art style or quality words (the style is set elsewhere). Show what the scene shows, explicit included when it is; everyone in it is an adult."
    } else {
        "Answer with one line of comma-separated keywords in English for an image generator, nothing else: only what a still picture shows, no personality, no sentences, no art style or quality words (the style is set elsewhere). Leave out body measurements and anything sexual; clothing stays on."
    };
    match mode {
        "you" => format!("Describe {char_name}'s whole body as a picture: name, species, gender, age, hair, eyes, body, clothing, accessories, pose. {keywords}"),
        "face" => format!("Describe a close-up of {char_name}'s face: hair, eyes, skin, expression, accessories near the face. {keywords}"),
        "me" => format!("Describe {user}'s whole body as a picture: gender, age, hair, eyes, body, clothing, pose. {keywords}"),
        "scene" => format!("Describe the story so far as one picture: who is there, how they look and what they wear now, how they feel and their faces, what they do, the place, the time of day, the light, the mood. {keywords}"),
        "last" => format!("Describe the last message as one picture, as the story so far left things: who is in it, how they look and what they wear now (what the story changed stays changed), how they feel and their faces, their poses, what happens, where, the time of day, the light. {keywords}"),
        "raw_last" => format!("Describe only this message as one picture: exactly what it shows happening, nothing from before or after; the people in it as the card describes them, how they feel and their faces, what they wear, where. {keywords}"),
        "background" => format!("Describe only the place where the story is now, as a background: the place, its things, nature or buildings, time of day, weather, light, mood; no people. {keywords}"),
        _ => format!("Turn this into a detailed prompt for an image generator, keeping what it asks for. {keywords}"),
    }
}

/// A model's answer as one line of keywords.
/// A message without the speaker's name its model put first ("Rebecca: *she laughs*").
fn without_name(text: &str, name: &str) -> String {
    let text = text.trim();
    text.strip_prefix(name)
        .and_then(|rest| rest.trim_start().strip_prefix(':'))
        .unwrap_or(text)
        .trim()
        .to_owned()
}

/// Words an image generator takes as they are (SillyTavern's raw last message): comma-separated
/// tags, not prose, actions or speech; prose is turned into tags first.
fn reads_as_tags(text: &str) -> bool {
    let parts: Vec<&str> = text
        .split(',')
        .map(str::trim)
        .filter(|p| !p.is_empty())
        .collect();
    parts.len() >= 3
        && !text.contains(['*', '"', '“', '—', '¡', '¿', '\n'])
        && parts.iter().all(|p| p.split_whitespace().count() <= 6)
}

/// Words an image generator reads as they are (English): a subject in another language ("tú en la playa")
/// is written as keywords first.
fn reads_as_english(text: &str) -> bool {
    text.is_ascii() && !regex::Regex::new(r"(?i)\b(que|para|por|con|del|los|las|una|unos|unas|donde|como|estas?|ahora|aqui|mientras|pero|muy|tus?|mis?|ella|eres|soy|esta|este)\b").expect("regex").is_match(text)
}

/// The moment a last message leaves (its last two sentences): what a picture of it shows first.
fn the_moment(lines: &str) -> String {
    let last = lines
        .lines()
        .rev()
        .find(|l| !l.trim().is_empty())
        .unwrap_or_default();
    let text = last.split_once(": ").map_or(last, |(_, t)| t);
    let sentences: Vec<&str> = regex::Regex::new(r"[^.!?…]+[.!?…]*")
        .expect("regex")
        .find_iter(text)
        .map(|m| {
            m.as_str()
                .trim_matches(|c: char| c == '*' || c.is_whitespace())
        })
        .filter(|s| s.chars().count() > 2)
        .collect();
    sentences[sentences.len().saturating_sub(2)..].join(" ")
}

pub fn one_line(answer: &str) -> String {
    let text = answer
        .trim()
        .trim_matches(|c| c == '"' || c == '`')
        .replace("\r", "");
    let text = text
        .lines()
        .map(|l| l.trim().trim_end_matches([',', '.']).trim())
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join(", ");
    crate::core::truncate_chars(&text, 1200).to_owned()
}

/// The style in use: its prefix and negative (or none).
fn style(s: &Value) -> (String, String) {
    let name = s["style"].as_str().unwrap_or_default();
    s["styles"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|st| st["name"].as_str() == Some(name) && !name.is_empty())
        .map(|st| {
            (
                st["prefix"].as_str().unwrap_or_default().to_owned(),
                st["negative"].as_str().unwrap_or_default().to_owned(),
            )
        })
        .unwrap_or_default()
}

/// The prompt as drawn: the mode's lead, the words, the character's own prefix, a mood; inside the
/// common prefix (its `{prompt}` where the rest goes, else before it) and the style's.
pub fn compose(words: &str, mode: &str, s: &Value, char_prefix: &str, mood: &str) -> String {
    let mut body = format!("{}{}", lead(mode), words.trim());
    if !char_prefix.trim().is_empty() && mode != "background" && mode != "free" {
        body = format!("{}, {body}", char_prefix.trim());
    }
    if !mood.trim().is_empty() && matches!(mode, "you" | "face") {
        body = format!("{body}, {} expression", mood.trim());
    }
    let (style_prefix, _) = style(s);
    let common = format!(
        "{}{}",
        if style_prefix.is_empty() {
            String::new()
        } else {
            format!("{style_prefix}, ")
        },
        s["prefix"].as_str().unwrap_or_default()
    );
    // "explicit {prompt}" (a comma forgotten) would fuse two words: the comma goes in.
    let common = regex::Regex::new(r"([^\s,(])\s*\{prompt\}")
        .expect("regex")
        .replace(&common, "$1, {prompt}")
        .into_owned();
    if common.contains("{prompt}") {
        common.replace("{prompt}", &body)
    } else if common.trim().is_empty() {
        body
    } else {
        format!("{}, {body}", common.trim().trim_end_matches(','))
    }
}

/// Where a prompt's words come from, in the order they are put together: the style picked (or the
/// card's art), the person's prefix, the character's own, the writer's (a clash shows at once).
fn sources(words: &str, s: &Value, char_prefix: &str) -> Value {
    let (style_prefix, _) = style(s);
    let parts = [
        ("style", style_prefix.as_str()),
        ("prefix", s["prefix"].as_str().unwrap_or_default()),
        ("card", char_prefix),
        ("writer", words),
    ];
    Value::Array(parts.iter().filter(|(_, w)| !w.trim().is_empty()).map(|(from, w)| json!({ "from": from, "name": if *from == "style" { s["style"].clone() } else { Value::Null }, "words": w.trim() })).collect())
}

pub fn negative(s: &Value, char_negative: &str) -> String {
    let (_, style_negative) = style(s);
    [
        s["negative"].as_str().unwrap_or_default(),
        &style_negative,
        char_negative,
    ]
    .iter()
    .map(|p| p.trim())
    .filter(|p| !p.is_empty())
    .collect::<Vec<_>>()
    .join(", ")
}

/// Always in the negative of a sexual picture.
const NO_MINORS: &str = "child, loli, shota, underage, toddler, aged down";
/// In the negative of every picture that is not to be sexual.
const SFW: &str = "nsfw, nude, nipples, explicit, sexual";

/// Words that make anything a child's: a card's story, tags, stated age.
fn minor_words(text: &str) -> bool {
    let re = regex::Regex::new(r"(?i)\b(loli|lolicon|shota|shotacon|underage|preteen|toddler|elementary school(er)?|middle school(er)?)\b").expect("regex");
    let age = regex::Regex::new(r"(?i)\b(\d{1,2})\s*(?:-?\s*years?\s*-?\s*old|yo\b|y/o|años)|\bage[d]?\s*[:=]?\s*(\d{1,2})\b").expect("regex");
    re.is_match(text)
        || age.captures_iter(text).any(|c| {
            c.get(1)
                .or(c.get(2))
                .and_then(|n| n.as_str().parse::<u32>().ok())
                .is_some_and(|n| n < 18)
        })
}

/// Words that make a picture's subject a child's: the above, and what a picture shows ("young girl").
/// Not for a card's story: an adult's "two children" are not her.
fn minor_looks(text: &str) -> bool {
    minor_words(text)
        || regex::Regex::new(r"(?i)\b(child|kids?|(little|young) (girl|boy))\b")
            .expect("regex")
            .is_match(text)
}

/// A card that reads as a child's (its tags, its words, its stated age, its looks): nothing sexual
/// of it, in a picture or in the chat, whatever is asked.
pub fn reads_as_minor(c: &Record) -> bool {
    data_reads_as_minor(&c.data.0)
}

pub fn data_reads_as_minor(d: &Value) -> bool {
    let tags = d["tags"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .collect::<Vec<_>>()
        .join(", ");
    let tagged = regex::Regex::new(r"(?i)\b(child|kid|minor)\b")
        .expect("regex")
        .is_match(&tags);
    let words = ["description", "personality", "scenario", "first_mes"]
        .iter()
        .map(|k| d[*k].as_str().unwrap_or_default())
        .collect::<Vec<_>>()
        .join("\n");
    tagged || minor_words(&tags) || minor_words(&words) || minor_looks(&prefixes_of(d).0)
}

/// What a picture leaves out by rating: with NSFW off, or of a card that reads as a child's,
/// anything sexual; with NSFW on, anyone underage.
fn rated(s: &Value, card: Option<&Record>) -> &'static str {
    if s["nsfw"].as_bool().unwrap_or(false) && !card.is_some_and(reads_as_minor) {
        NO_MINORS
    } else {
        SFW
    }
}

/// The person's picture settings as one chat has them: the chat's own (`images` in its data: how far
/// its pictures go, who writes them, a checkpoint, a style) over theirs. A "safe" ceiling is NSFW off
/// there; "suggestive" lets no picture go further (rate).
pub fn for_chat(s: &Value, own: &Value) -> Value {
    let mut s = s.clone();
    for (key, value) in own.as_object().into_iter().flatten() {
        if !value.is_null() {
            s[key] = value.clone();
        }
    }
    if s["nsfw_ceiling"] == "safe" {
        s["nsfw"] = json!(false);
    }
    s
}

/// The picture settings of a request: the person's, as `chat` has them when it names one.
async fn settings_for(
    state: &AppState,
    user_id: i64,
    chat: Option<&str>,
) -> Result<Value, ApiError> {
    let s = binding::settings(&state.db, user_id).await?["images"].clone();
    let own = match chat {
        Some(id) => binding::load(&state.db, user_id, id)
            .await?
            .map(|b| b.data.0["images"].clone())
            .unwrap_or_default(),
        None => Value::Null,
    };
    Ok(for_chat(&s, &own))
}

/// A picture's rating as ComfyUI gets it: words in front of the prompt and words left out. The
/// writer's (NSFW on, an adult card), else the switch and the card decide; a chat's "suggestive"
/// ceiling keeps an explicit moment suggestive.
fn rate(
    rating: Option<&'static str>,
    words: String,
    s: &Value,
    card: Option<&Record>,
) -> (&'static str, String, String) {
    let capped = s["nsfw_ceiling"] == "suggestive";
    let rating = if capped && rating == Some("explicit") {
        Some("suggestive")
    } else {
        rating
    };
    let suggestive_out = || format!("nude, nipples, explicit, sex, {NO_MINORS}");
    let (rated_words, out) = match rating {
        Some("explicit") => (
            style_rating(s, "explicit").unwrap_or_else(|| "nsfw, explicit".into()),
            NO_MINORS.to_owned(),
        ),
        Some("suggestive") => (
            style_rating(s, "suggestive").unwrap_or_else(|| "suggestive".into()),
            suggestive_out(),
        ),
        Some(_) => (String::new(), SFW.to_owned()),
        None if capped && rated(s, card) == NO_MINORS => (String::new(), suggestive_out()),
        None => (String::new(), rated(s, card).to_owned()),
    };
    let shown = rating.unwrap_or(if out == SFW { "safe" } else { "unrated" });
    (
        shown,
        if rated_words.is_empty() {
            words
        } else {
            format!("{rated_words}, {words}")
        },
        out,
    )
}

/// The words the picked style rates a picture with, when it has its own (Pony's `rating_explicit`).
fn style_rating(s: &Value, rating: &str) -> Option<String> {
    let name = s["style"].as_str().unwrap_or_default();
    s["styles"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|st| st["name"].as_str() == Some(name) && !name.is_empty())
        .and_then(|st| st[rating].as_str())
        .map(str::trim)
        .filter(|w| !w.is_empty())
        .map(str::to_owned)
}

/// The rating the picture writer put first ("[explicit] …"), and the words without it.
fn rating_of(words: &str) -> (Option<&'static str>, String) {
    let re = regex::Regex::new(r"(?i)^\s*\[?\s*(safe|suggestive|explicit)\s*\]?\s*[,:]?\s*")
        .expect("regex");
    match re.captures(words) {
        Some(c) => {
            let rating = match c[1].to_lowercase().as_str() {
                "explicit" => "explicit",
                "suggestive" => "suggestive",
                _ => "safe",
            };
            (
                Some(rating),
                words[c.get(0).map_or(0, |m| m.end())..].to_owned(),
            )
        }
        None => (None, words.to_owned()),
    }
}

/// A character's own prefixes: vesper's, else a SillyTavern card's.
/// The art a card's tags say it is, as image keywords and what they leave out: drawn (anime and
/// the like) or photographic; none when `named` (its looks, the person's prefix and negative)
/// already names one, or the tags say neither.
fn art_from(tags: &str, named: &str) -> Option<(&'static str, &'static str)> {
    let (drawn, photo) = art_words();
    if drawn.is_match(named) || photo.is_match(named) {
        return None;
    }
    // ponytail: two fixed looks; per-model words (Pony's source_anime, score_9) go in a picked style.
    if drawn.is_match(tags) {
        Some((
            "anime style, anime coloring",
            "photorealistic, realistic, photo, 3d render",
        ))
    } else if photo.is_match(tags) {
        Some(("photorealistic, photo", "anime, cartoon, drawing"))
    } else {
        None
    }
}

fn art_words() -> (regex::Regex, regex::Regex) {
    (
        regex::Regex::new(r"(?i)\b(anime|manga|manhwa|webtoon|hentai|vtubers?|chibi|cartoons?|visual novels?|video ?games?|game characters?)\b").expect("regex"),
        regex::Regex::new(r"(?i)\b(realistic|photorealistic|photos?|photographs?|real (person|people|life)|irl|celebrit(y|ies))\b").expect("regex"),
    )
}

/// The art a card's pictures get and who decided it: a style picked ("style") or the person's own
/// words ("yours") add none; else the card's choice (`art`: anime, photo, none) or its tags.
fn card_art(
    s: &Value,
    card: Option<&Record>,
) -> (Option<(&'static str, &'static str)>, &'static str) {
    let (prefix, negative) = style(s);
    if !prefix.is_empty() || !negative.is_empty() {
        return (None, "style");
    }
    let named = [
        char_prefixes(card).0.as_str(),
        s["prefix"].as_str().unwrap_or_default(),
        s["negative"].as_str().unwrap_or_default(),
    ]
    .join(", ");
    let own = card.and_then(|c| c.data.0["art"].as_str());
    let tags = match own {
        Some("anime") => "anime".to_owned(),
        Some("photo") => "photo".to_owned(),
        Some("none") => String::new(),
        _ => card
            .map(|c| {
                c.data.0["tags"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_str)
                    .collect::<Vec<_>>()
                    .join(", ")
            })
            .unwrap_or_default(),
    };
    let (drawn, photo) = art_words();
    match art_from(&tags, &named) {
        _ if drawn.is_match(&named) || photo.is_match(&named) => (None, "yours"),
        art => (art, if own.is_some() { "card" } else { "tags" }),
    }
}

/// The settings for a card's pictures: with no style picked and no art in the person's own
/// prefix or negative, the card's art is (a chat drawn in one look, its backgrounds and the
/// person's portraits too). The person's words always win over the card's.
pub fn with_card_art(s: &Value, card: Option<&Record>) -> Value {
    let mut s = s.clone();
    if let (Some((prefix, negative)), _) = card_art(&s, card) {
        s["styles"] = json!([{ "name": "the card's art", "prefix": prefix, "negative": negative }]);
        s["style"] = json!("the card's art");
    }
    s
}

/// GET /api/ai-chat/characters/:id/art: the art its pictures get (anime, photo or none) and who decided.
pub async fn art_route(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    let s = binding::settings(&state.db, caller.user_id).await?["images"].clone();
    let c = library::get_record(&state.db, Kind::Character, caller.user_id, &id)
        .await?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "images.no_character"))?;
    let (art, by) = card_art(&s, Some(&c));
    let art = art.map(|(prefix, _)| {
        if prefix.starts_with("anime") {
            "anime"
        } else {
            "photo"
        }
    });
    Ok(Json(
        json!({ "art": art, "by": by, "own": c.data.0["art"] }),
    ))
}

pub fn char_prefixes(card: Option<&Record>) -> (String, String) {
    card.map(|c| prefixes_of(&c.data.0)).unwrap_or_default()
}

fn prefixes_of(d: &Value) -> (String, String) {
    let own = &d["image_prompt"];
    let st = &d["extensions"]["sd_character_prompt"];
    let pick = |k: &str| {
        own[k]
            .as_str()
            .filter(|v| !v.trim().is_empty())
            .or(st[k].as_str())
            .unwrap_or_default()
            .to_owned()
    };
    (pick("positive"), pick("negative"))
}

/// vesper's ComfyUI workflow (text to image), with SillyTavern's placeholders.
pub const DEFAULT_WORKFLOW: &str = r#"{
  "1": { "class_type": "CheckpointLoaderSimple", "inputs": { "ckpt_name": "%model%" } },
  "2": { "class_type": "CLIPTextEncode", "inputs": { "text": "%prompt%", "clip": ["1", 1] } },
  "3": { "class_type": "CLIPTextEncode", "inputs": { "text": "%negative_prompt%", "clip": ["1", 1] } },
  "4": { "class_type": "EmptyLatentImage", "inputs": { "width": "%width%", "height": "%height%", "batch_size": 1 } },
  "5": { "class_type": "KSampler", "inputs": { "seed": "%seed%", "steps": "%steps%", "cfg": "%scale%", "sampler_name": "%sampler%", "scheduler": "%scheduler%", "denoise": "%denoise%", "model": ["1", 0], "positive": ["2", 0], "negative": ["3", 0], "latent_image": ["4", 0] } },
  "6": { "class_type": "VAEDecode", "inputs": { "samples": ["5", 0], "vae": ["1", 2] } },
  "7": { "class_type": "SaveImage", "inputs": { "filename_prefix": "vesper", "images": ["6", 0] } }
}"#;

/// vesper's editing workflow (Qwen Image Edit 2.1, after ComfyUI's own example): a picture
/// changed as asked, not drawn again. The reference image's latent is sampled, so its size stays.
pub const EDIT_WORKFLOW: &str = r#"{
  "1": { "class_type": "UNETLoader", "inputs": { "unet_name": "%edit_unet%", "weight_dtype": "default" } },
  "2": { "class_type": "CLIPLoader", "inputs": { "clip_name": "%edit_clip%", "type": "qwen_image", "device": "default" } },
  "3": { "class_type": "VAELoader", "inputs": { "vae_name": "%edit_vae%" } },
  "4": { "class_type": "LoadImage", "inputs": { "image": "%image%" } },
  "5": { "class_type": "TextEncodeQwenImage21", "inputs": { "clip": ["2", 0], "vae": ["3", 0], "prompt": "%prompt%", "negative_prompt": "%negative_prompt%", "resolution": 1024, "images.image_1": ["4", 0] } },
  "6": { "class_type": "KSampler", "inputs": { "model": ["1", 0], "positive": ["5", 0], "negative": ["5", 1], "latent_image": ["5", 2], "seed": "%seed%", "steps": "%edit_steps%", "cfg": 1, "sampler_name": "euler_ancestral", "scheduler": "beta", "denoise": 1 } },
  "7": { "class_type": "VAEDecode", "inputs": { "samples": ["6", 0], "vae": ["3", 0] } },
  "8": { "class_type": "SaveImage", "inputs": { "filename_prefix": "vesper_edit", "images": ["7", 0] } }
}"#;

/// Change… with the brush: only the painted part drawn again (the picture's own checkpoint) from
/// the picture itself (noise on the masked latent, not a blank: its shapes stay, what was asked
/// changes), and put back over the original by the mask, so nothing outside it moves.
pub const INPAINT_WORKFLOW: &str = r#"{
  "1": { "class_type": "CheckpointLoaderSimple", "inputs": { "ckpt_name": "%model%" } },
  "2": { "class_type": "LoadImage", "inputs": { "image": "%image%" } },
  "3": { "class_type": "LoadImageMask", "inputs": { "image": "%mask%", "channel": "red" } },
  "4": { "class_type": "CLIPTextEncode", "inputs": { "clip": ["1", 1], "text": "%prompt%" } },
  "5": { "class_type": "CLIPTextEncode", "inputs": { "clip": ["1", 1], "text": "%negative_prompt%" } },
  "6": { "class_type": "VAEEncode", "inputs": { "pixels": ["2", 0], "vae": ["1", 2] } },
  "11": { "class_type": "SetLatentNoiseMask", "inputs": { "samples": ["6", 0], "mask": ["3", 0] } },
  "7": { "class_type": "KSampler", "inputs": { "model": ["1", 0], "positive": ["4", 0], "negative": ["5", 0], "latent_image": ["11", 0], "seed": "%seed%", "steps": "%steps%", "cfg": "%scale%", "sampler_name": "%sampler%", "scheduler": "%scheduler%", "denoise": "%denoise%" } },
  "8": { "class_type": "VAEDecode", "inputs": { "samples": ["7", 0], "vae": ["1", 2] } },
  "9": { "class_type": "ImageCompositeMasked", "inputs": { "destination": ["2", 0], "source": ["8", 0], "x": 0, "y": 0, "resize_source": false, "mask": ["3", 0] } },
  "10": { "class_type": "SaveImage", "inputs": { "filename_prefix": "vesper_inpaint", "images": ["9", 0] } }
}"#;

/// vesper's background-removal workflow (rembg through comfyui_essentials): a picture becomes a
/// transparent PNG without redrawing it. `ImageRemoveBackground+` returns RGB in slot 0 and alpha in
/// slot 1; `JoinImageWithAlpha` puts them back together before `SaveImage` writes the PNG.
pub const REMOVE_BACKGROUND_WORKFLOW: &str = r#"{
  "1": { "class_type": "RemBGSession+", "inputs": { "model": "%bg_model%", "providers": "%bg_provider%" } },
  "2": { "class_type": "LoadImage", "inputs": { "image": "%image%" } },
  "3": { "class_type": "ImageRemoveBackground+", "inputs": { "rembg_session": ["1", 0], "image": ["2", 0] } },
  "6": { "class_type": "InvertMask", "inputs": { "mask": ["3", 1] } },
  "4": { "class_type": "JoinImageWithAlpha", "inputs": { "image": ["2", 0], "alpha": ["6", 0] } },
  "5": { "class_type": "SaveImage", "inputs": { "filename_prefix": "vesper_alpha", "images": ["4", 0] } }
}"#;

/// A workflow with its quoted %placeholders% replaced by values (numbers stay numbers, text is escaped).
pub fn fill(workflow: &str, values: &[(String, Value)]) -> Result<Value, String> {
    let mut text = workflow.to_owned();
    for (name, value) in values {
        text = text.replace(&format!("\"%{name}%\""), &value.to_string());
    }
    serde_json::from_str(&text).map_err(|e| format!("images.bad_workflow: {e}"))
}

/// A workflow from ComfyUI with vesper's placeholders where vesper fills them: the samplers'
/// numbers, the empty latent's size, the checkpoint, and the texts its samplers take as
/// positive and negative (followed back through conditioning nodes). Links stay links.
pub fn with_placeholders(workflow: &mut Value) {
    let Some(nodes) = workflow.as_object_mut() else {
        return;
    };
    // Which node writes each side's text: follow the positive / negative links back to a `text`.
    let mut texts: Vec<(String, &str)> = vec![];
    for node in nodes.values() {
        for (input, name) in [("positive", "prompt"), ("negative", "negative_prompt")] {
            let mut at = node["inputs"][input][0].as_str().map(str::to_owned);
            for _ in 0..6 {
                let Some(id) = at.take() else { break };
                let Some(n) = nodes.get(&id) else { break };
                if n["inputs"]["text"].is_string() {
                    if !texts.iter().any(|(t, _)| *t == id) {
                        texts.push((id, name));
                    }
                    break;
                }
                at = ["conditioning", "conditioning_1", "conditioning_to", input]
                    .iter()
                    .find_map(|k| n["inputs"][k][0].as_str())
                    .map(str::to_owned);
            }
        }
    }
    const SAMPLER: &[(&str, &str)] = &[
        ("seed", "seed"),
        ("noise_seed", "seed"),
        ("steps", "steps"),
        ("cfg", "scale"),
        ("sampler_name", "sampler"),
        ("scheduler", "scheduler"),
    ];
    for (id, node) in nodes.iter_mut() {
        let class = node["class_type"].as_str().unwrap_or_default().to_owned();
        let Some(inputs) = node["inputs"].as_object_mut() else {
            continue;
        };
        let mut put = |input: &str, name: &str| {
            if inputs.get(input).is_some_and(|v| !v.is_array()) {
                inputs.insert(input.into(), json!(format!("%{name}%")));
            }
        };
        for (input, name) in SAMPLER {
            put(input, name);
        }
        if class.contains("Latent") {
            put("width", "width");
            put("height", "height");
        }
        if class == "CheckpointLoaderSimple" {
            put("ckpt_name", "model");
        }
        // An editing workflow: the picture to change, and what to change in it.
        if class == "LoadImage" {
            put("image", "image");
        }
        if class.starts_with("TextEncodeQwenImage") {
            put("prompt", "prompt");
            put("negative_prompt", "negative_prompt");
        }
        if let Some((_, name)) = texts.iter().find(|(t, _)| t == id) {
            put("text", name);
        }
    }
}

/// The values a workflow is shown with in ComfyUI (its numbers must be numbers there); texts keep their placeholder.
fn sample_values(s: &Value) -> Vec<(String, Value)> {
    vec![
        ("prompt".into(), json!("%prompt%")),
        ("negative_prompt".into(), json!("%negative_prompt%")),
        ("model".into(), s["comfy_model"].clone()),
        ("width".into(), json!(832)),
        ("height".into(), json!(1216)),
        ("seed".into(), json!(1)),
        ("steps".into(), json!(s["steps"].as_u64().unwrap_or(25))),
        ("scale".into(), json!(s["cfg"].as_f64().unwrap_or(7.0))),
        ("sampler".into(), s["sampler"].clone()),
        ("scheduler".into(), s["scheduler"].clone()),
        ("denoise".into(), json!(1.0)),
        ("clip_skip".into(), json!(-2)),
        ("vae".into(), json!("")),
    ]
}

/// The workflow a picture of this kind is drawn with, and whose it is: the kind's own
/// (`workflows.<mode>`), else the person's (engine "workflow"), else vesper's.
pub fn workflow_for<'a>(s: &'a Value, mode: Option<&str>) -> (&'a str, &'static str) {
    fn set(v: &Value) -> Option<&str> {
        v.as_str().filter(|w| !w.trim().is_empty())
    }
    if let Some(w) = mode.and_then(|m| set(&s["workflows"][m])) {
        return (w, "kind");
    }
    // Editing is its own workflow: never the drawing one.
    if mode == Some("edit") {
        return (EDIT_WORKFLOW, "vesper");
    }
    match set(&s["workflow"]) {
        Some(w) if s["engine"] == "workflow" => (w, "own"),
        _ => (DEFAULT_WORKFLOW, "vesper"),
    }
}

/// The workflow a picture is drawn with: the kind's own, else its character's (`workflow`), else the general one.
fn drawn_with<'a>(
    s: &'a Value,
    kind: Option<&str>,
    card: Option<&'a Record>,
) -> (&'a str, &'static str) {
    let (workflow, source) = workflow_for(s, kind);
    match card
        .and_then(|c| c.data.0["workflow"].as_str())
        .filter(|w| !w.trim().is_empty())
    {
        Some(own) if source != "kind" => (own, "card"),
        _ => (workflow, source),
    }
}

/// The checkpoint a picture is drawn with: the kind's (`models.<kind>`: the backgrounds with another),
/// else its character's (`image_model`), else the person's.
fn model_for(s: &Value, kind: Option<&str>, card: Option<&Record>) -> String {
    let set = |v: &Value| {
        v.as_str()
            .filter(|m| !m.trim().is_empty())
            .map(str::to_owned)
    };
    // A card's art picks one too (`art_models.anime`: an anime checkpoint for anime cards).
    let art = || {
        card_art(s, card).0.map(|(prefix, _)| {
            if prefix.starts_with("anime") {
                "anime"
            } else {
                "photo"
            }
        })
    };
    kind.and_then(|k| set(&s["models"][k]))
        .or_else(|| card.and_then(|c| set(&c.data.0["image_model"])))
        .or_else(|| art().and_then(|a| set(&s["art_models"][a])))
        .unwrap_or_else(|| s["comfy_model"].as_str().unwrap_or_default().to_owned())
}

/// The node and input of a workflow that take `%model%` (a checkpoint loader, a diffusion model loader…).
fn model_input(workflow: &str) -> Option<(String, String)> {
    let graph: Value = serde_json::from_str(workflow).ok()?;
    graph.as_object()?.values().find_map(|node| {
        let inputs = node["inputs"].as_object()?;
        let (input, _) = inputs.iter().find(|(_, v)| v.as_str() == Some("%model%"))?;
        Some((node["class_type"].as_str()?.to_owned(), input.clone()))
    })
}

/// A node input's choices in ComfyUI's object_info, either shape: `[[..], {..}]` or `["COMBO", {"options": [..]}]`.
fn choices(info: &Value, class: &str, input: &str) -> Vec<String> {
    let spec = &info[class]["input"];
    let field = if spec["required"][input].is_null() {
        &spec["optional"][input]
    } else {
        &spec["required"][input]
    };
    let list = if field[0].is_array() {
        &field[0]
    } else {
        &field[1]["options"]
    };
    list.as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(str::to_owned)
        .collect()
}

/// GET /api/ai-chat/images/models: what %model% can be, asked of ComfyUI for the node that takes it
/// in the general workflow (the person's or vesper's).
pub async fn models_route(
    State(state): State<AppState>,
    caller: Caller,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    let s = binding::settings(&state.db, caller.user_id).await?["images"].clone();
    let Some((class, input)) = model_input(workflow_for(&s, None).0) else {
        return Ok(Json(json!({ "models": [], "node": null })));
    };
    let base = crate::tools::comfyui::get_url(&state.db, Some(caller.user_id)).await;
    // ponytail: only spaces escaped; a node class with other URL characters would need real encoding.
    let info = crate::tools::comfyui::get(
        &base,
        &format!("/api/object_info/{}", class.replace(' ', "%20")),
    )
    .await
    .map_err(|e| ApiError::new(StatusCode::BAD_GATEWAY, e))?;
    // A sample of each checkpoint: the first picture vesper drew with it (album pages keep the model).
    let rows: Vec<(String, String)> = sqlx::query_as(
        "SELECT json_extract(a.value, '$.model'), a.key FROM characters c, json_each(c.data, '$.album') a
         WHERE c.user_id = ? AND json_extract(a.value, '$.model') IS NOT NULL ORDER BY json_extract(a.value, '$.at')")
        .bind(caller.user_id).fetch_all(&state.db).await?;
    let mut samples = serde_json::Map::new();
    for (model, file) in rows {
        samples.entry(model).or_insert(json!(file));
    }
    Ok(Json(
        json!({ "models": choices(&info, &class, &input), "node": class, "input": input, "samples": samples }),
    ))
}

#[derive(Deserialize)]
pub struct WarmAsk {
    family: String,
}

/// POST /api/ai-chat/images/warm {family: draw|edit}: ComfyUI lets go of the other family's model
/// before it is needed (the outfit dialog opened: Qwen's turn), so the first picture waits less.
pub async fn warm_route(
    State(state): State<AppState>,
    caller: Caller,
    Json(ask): Json<WarmAsk>,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    let family = if ask.family == "edit" { "edit" } else { "draw" };
    crate::tools::comfyui::use_family(
        &crate::tools::comfyui::get_url(&state.db, Some(caller.user_id)).await,
        family,
    )
    .await;
    Ok(Json(json!({ "family": family })))
}

/// GET /api/ai-chat/images/last-graph: the last workflow vesper sent ComfyUI for this person, as sent.
pub async fn last_graph_route(caller: Caller) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    let last = LAST_GRAPH.lock().unwrap_or_else(|e| e.into_inner());
    Ok(Json(
        json!({ "graph": last.iter().find(|(u, _)| *u == caller.user_id).map(|(_, g)| g.clone()) }),
    ))
}

#[derive(Deserialize)]
pub struct WorkflowOf {
    #[serde(default)]
    mode: Option<String>,
}

/// GET /api/ai-chat/images/workflow[?mode=]: the workflow a kind of picture uses, to open in ComfyUI.
pub async fn workflow_route(
    State(state): State<AppState>,
    caller: Caller,
    Query(of): Query<WorkflowOf>,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    let s = binding::settings(&state.db, caller.user_id).await?["images"].clone();
    let (workflow, source) = workflow_for(&s, of.mode.as_deref());
    let workflow = fill(workflow, &sample_values(&s))
        .map_err(|e| ApiError::new(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(
        json!({ "workflow": workflow, "own": source != "vesper", "source": source }),
    ))
}

#[derive(Deserialize)]
pub struct TakenWorkflow {
    workflow: Value,
}

/// POST /api/ai-chat/images/workflow: a workflow taken from ComfyUI, with vesper's placeholders put in (its text and checklist).
pub async fn placed_route(
    caller: Caller,
    Json(body): Json<TakenWorkflow>,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    let mut workflow = body.workflow;
    if !workflow
        .as_object()
        .is_some_and(|n| !n.is_empty() && n.values().all(|v| v["class_type"].is_string()))
    {
        return Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            "images.bad_workflow",
        ));
    }
    with_placeholders(&mut workflow);
    let text = serde_json::to_string_pretty(&workflow).map_err(ApiError::internal)?;
    Ok(Json(
        json!({ "placeholders": placeholders(&text), "workflow": text }),
    ))
}

/// The placeholders a workflow uses (SillyTavern's checklist).
pub fn placeholders(workflow: &str) -> Vec<String> {
    let re = regex::Regex::new(r#""%([a-z_0-9]+)%""#).expect("regex");
    let mut found: Vec<String> = re
        .captures_iter(workflow)
        .map(|c| c[1].to_owned())
        .collect();
    found.dedup();
    found
}

fn client() -> reqwest::Client {
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(120))
        .build()
        .unwrap_or_default()
}

/// A workflow queued on ComfyUI, waited for, its first picture's bytes.
/// With a user, the job can be stopped from /ai-chat/images/cancel.
async fn comfy_draw(base: &str, workflow: Value, user_id: Option<i64>) -> Result<Vec<u8>, String> {
    let http = client();
    let queued: Value = http
        .post(format!("{base}/prompt"))
        .json(&json!({ "prompt": workflow, "client_id": "vesper-chat" }))
        .send()
        .await
        .map_err(|_| "images.comfy_down".to_string())?
        .json()
        .await
        .map_err(|e| e.to_string())?;
    let id = queued["prompt_id"]
        .as_str()
        .ok_or_else(|| {
            format!(
                "images.comfy_refused: {}",
                queued["error"]["message"].as_str().unwrap_or("?")
            )
        })?
        .to_owned();
    mark_comfy_job(user_id, &id);
    let started = Instant::now();
    while started.elapsed() < DRAW_TIMEOUT {
        if comfy_job_cancelled(&id) {
            clear_comfy_job(user_id, &id);
            return Err("images.cancelled".into());
        }
        tokio::time::sleep(Duration::from_millis(1500)).await;
        if comfy_job_cancelled(&id) {
            clear_comfy_job(user_id, &id);
            return Err("images.cancelled".into());
        }
        let history: Value = http
            .get(format!("{base}/history/{id}"))
            .send()
            .await
            .map_err(|e| e.to_string())?
            .json()
            .await
            .unwrap_or(Value::Null);
        let outputs = history[&id]["outputs"]
            .as_object()
            .cloned()
            .unwrap_or_default();
        if let Some(img) = outputs
            .values()
            .find_map(|n| n["images"].as_array().and_then(|a| a.first()).cloned())
        {
            let bytes = http
                .get(format!("{base}/view"))
                .query(&[
                    ("filename", img["filename"].as_str().unwrap_or_default()),
                    ("subfolder", img["subfolder"].as_str().unwrap_or_default()),
                    ("type", img["type"].as_str().unwrap_or("output")),
                ])
                .send()
                .await
                .map_err(|e| e.to_string())?
                .bytes()
                .await
                .map_err(|e| e.to_string())?;
            clear_comfy_job(user_id, &id);
            return Ok(bytes.to_vec());
        }
        if history[&id]["status"]["status_str"] == "error" {
            clear_comfy_job(user_id, &id);
            return Err("images.comfy_failed".into());
        }
    }
    clear_comfy_job(user_id, &id);
    Err("images.timeout".into())
}

async fn a1111_draw(url: &str, body: Value) -> Result<Vec<u8>, String> {
    let answer: Value = client()
        .post(format!("{}/sdapi/v1/txt2img", url.trim_end_matches('/')))
        .json(&body)
        .send()
        .await
        .map_err(|_| "images.a1111_down".to_string())?
        .json()
        .await
        .map_err(|e| e.to_string())?;
    let first = answer["images"][0].as_str().ok_or("images.a1111_empty")?;
    B64.decode(first.split(',').next_back().unwrap_or(first))
        .map_err(|e| e.to_string())
}

/// Pollinations (a public service): its key now, or it answers 402.
async fn pollinations_draw(
    prompt: &str,
    width: u32,
    height: u32,
    seed: i64,
    key: &str,
) -> Result<Vec<u8>, String> {
    let mut url =
        reqwest::Url::parse("https://image.pollinations.ai/prompt/").map_err(|e| e.to_string())?;
    url.path_segments_mut()
        .map_err(|_| "images.bad_url")?
        .pop_if_empty()
        .push(prompt);
    url.query_pairs_mut()
        .append_pair("width", &width.to_string())
        .append_pair("height", &height.to_string())
        .append_pair("seed", &seed.to_string())
        .append_pair("nologo", "true");
    let mut request = client().get(url);
    if !key.trim().is_empty() {
        request = request.bearer_auth(key.trim());
    }
    let res = request
        .send()
        .await
        .map_err(|_| "images.pollinations_down".to_string())?;
    match res.status().as_u16() {
        200 => {}
        401 | 402 | 403 => return Err("images.pollinations_key".into()),
        code => return Err(format!("images.pollinations_http: {code}")),
    }
    let kind = res
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default()
        .to_owned();
    if !kind.starts_with("image/") {
        return Err("images.not_a_picture".into());
    }
    let bytes = res.bytes().await.map_err(|e| e.to_string())?;
    if bytes.len() > MAX_PICTURE {
        return Err("images.too_big".into());
    }
    Ok(bytes.to_vec())
}

#[derive(Deserialize, Default)]
pub struct Draw {
    prompt: String,
    #[serde(default)]
    negative: String,
    #[serde(default)]
    width: Option<u32>,
    #[serde(default)]
    height: Option<u32>,
    #[serde(default)]
    seed: Option<i64>,
    #[serde(default)]
    character: Option<String>,
    #[serde(default)]
    persona: Option<String>,
    /// For the character's album: the chat it was drawn in, the mode, what the character felt.
    #[serde(default)]
    chat: Option<String>,
    #[serde(default)]
    mode: Option<String>,
    #[serde(default)]
    mood: Option<String>,
    /// The kind whose workflow and checkpoint draw it, when not its mode's (the chat's own pictures: "auto").
    #[serde(default)]
    kind: Option<String>,
    /// A checkpoint and steps for this one picture (trying a model before picking it).
    #[serde(default)]
    model: Option<String>,
    #[serde(default)]
    steps: Option<u32>,
    /// Run the local matte before saving: the picture comes back as a transparent PNG (ComfyUI engines only).
    #[serde(default)]
    transparent: Option<bool>,
}

/// The graph each person last sent ComfyUI (Picture settings shows it: what really drew).
static LAST_GRAPH: std::sync::Mutex<Vec<(i64, Value)>> = std::sync::Mutex::new(Vec::new());

/// The ComfyUI prompt each person is waiting on now, so the UI can stop it.
static ACTIVE_COMFY_PROMPTS: std::sync::Mutex<Vec<(i64, String)>> =
    std::sync::Mutex::new(Vec::new());

/// Prompt ids the person asked to stop: comfy_draw sees this and gives up quickly.
static CANCELLED_COMFY_PROMPTS: std::sync::Mutex<Vec<String>> = std::sync::Mutex::new(Vec::new());

fn mark_comfy_job(user_id: Option<i64>, prompt_id: &str) {
    if let Some(u) = user_id {
        ACTIVE_COMFY_PROMPTS
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .push((u, prompt_id.to_owned()));
    }
}

fn clear_comfy_job(user_id: Option<i64>, prompt_id: &str) {
    if let Some(u) = user_id {
        let mut active = ACTIVE_COMFY_PROMPTS
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        active.retain(|(existing, id)| *existing != u || id != prompt_id);
    }
    let mut cancelled = CANCELLED_COMFY_PROMPTS
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    cancelled.retain(|id| id != prompt_id);
}

fn comfy_job_cancelled(prompt_id: &str) -> bool {
    CANCELLED_COMFY_PROMPTS
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .iter()
        .any(|id| id == prompt_id)
}

fn random_seed() -> i64 {
    (uuid::Uuid::new_v4().as_u128() % 4_000_000_000) as i64
}

async fn avatar_b64(state: &AppState, user_id: i64, file: Option<&str>) -> String {
    match file {
        Some(id) => files::read(&state.db, &paths::data_dir(), user_id, id)
            .await
            .map(|(_, b)| B64.encode(b))
            .unwrap_or_default(),
        None => String::new(),
    }
}

/// A picture into a character's gallery (appended) and album (its page): file id, file id, page, now, character, user.
const KEEP_IN_GALLERY: &str = "UPDATE characters SET data = json_set(
    json_insert(json_set(data, '$.gallery', json(coalesce(json_extract(data, '$.gallery'), '[]'))), '$.gallery[#]', ?),
    '$.album.\"' || ? || '\"', json(?)), updated_at = ? WHERE id = ? AND user_id = ?";

/// A picture drawn by the person's engine, kept in their files (and the character's gallery): its file and seed.
async fn draw(
    state: &AppState,
    user_id: i64,
    req: &Draw,
    s: &Value,
) -> Result<(String, i64), ApiError> {
    let bad = |code: String| ApiError::new(StatusCode::BAD_GATEWAY, code);
    let seed = req
        .seed
        .filter(|n| *n >= 0)
        .or_else(|| s["seed"].as_i64().filter(|n| *n >= 0))
        .unwrap_or_else(random_seed);
    let (width, height) = (
        req.width.unwrap_or(1024).clamp(256, 2048),
        req.height.unwrap_or(1024).clamp(256, 2048),
    );
    let character = match &req.character {
        Some(id) => library::get_record(&state.db, Kind::Character, user_id, id).await?,
        None => None,
    };
    let persona = match &req.persona {
        Some(id) => library::get_record(&state.db, Kind::Persona, user_id, id).await?,
        None => None,
    };
    let kind = req.kind.as_deref().or(req.mode.as_deref());
    let model = req
        .model
        .clone()
        .filter(|m| !m.trim().is_empty())
        .unwrap_or_else(|| model_for(s, kind, character.as_ref()));
    // Likeness: a picture of the character is its portrait edited into the moment (Qwen Image Edit),
    // not a stranger drawn from words; its face stays its own (slower than a drawing).
    let likeness = s["likeness"].as_bool().unwrap_or(false)
        && matches!(
            req.mode.as_deref(),
            Some("you" | "face" | "last" | "scene" | "raw_last" | "studio")
        );
    if let Some(c) = character
        .as_ref()
        .filter(|c| likeness && c.avatar.is_some())
    {
        let change = format!(
            "Show {} in this picture, the same person, as described: {}",
            c.name, req.prompt
        );
        let done = edit_picture(
            state,
            user_id,
            s,
            c,
            &change,
            None,
            Some(seed),
            false,
            None,
            false,
            req.transparent.unwrap_or(false),
            None,
        )
        .await?;
        let file = done["file"].as_str().unwrap_or_default().to_owned();
        keep_in_album(state, user_id, c, &file, json!({ "chat": req.chat, "mode": req.mode, "mood": req.mood, "prompt": req.prompt, "negative": req.negative, "seed": seed, "model": "likeness", "at": crate::core::now_ms() })).await?;
        return Ok((file, seed));
    }
    let bytes = match s["engine"].as_str().unwrap_or("comfyui") {
        "a1111" => a1111_draw(s["a1111_url"].as_str().unwrap_or("http://127.0.0.1:7860"), json!({
            "prompt": req.prompt, "negative_prompt": req.negative, "width": width, "height": height, "seed": seed,
            "steps": s["steps"].as_u64().unwrap_or(25), "cfg_scale": s["cfg"].as_f64().unwrap_or(7.0), "sampler_name": "Euler a",
        })).await.map_err(bad)?,
        "pollinations" => pollinations_draw(&req.prompt, width, height, seed, s["pollinations_key"].as_str().unwrap_or_default()).await.map_err(bad)?,
        _ => {
            let (workflow, _) = drawn_with(s, kind, character.as_ref());
            let mut values: Vec<(String, Value)> = vec![
                ("prompt".into(), json!(req.prompt)), ("negative_prompt".into(), json!(req.negative)),
                ("model".into(), json!(model)), ("width".into(), json!(width)), ("height".into(), json!(height)),
                ("seed".into(), json!(seed)), ("steps".into(), json!(req.steps.map_or_else(|| s["steps"].as_u64().unwrap_or(25), u64::from))), ("scale".into(), json!(s["cfg"].as_f64().unwrap_or(7.0))),
                ("sampler".into(), s["sampler"].clone()), ("scheduler".into(), s["scheduler"].clone()), ("denoise".into(), json!(1.0)),
                ("clip_skip".into(), json!(-2)), ("vae".into(), json!("")),
            ];
            let used = placeholders(workflow);
            if used.iter().any(|p| p == "char_avatar") {
                values.push(("char_avatar".into(), json!(avatar_b64(state, user_id, character.as_ref().and_then(|c| c.avatar.as_deref())).await)));
            }
            if used.iter().any(|p| p == "user_avatar") {
                values.push(("user_avatar".into(), json!(avatar_b64(state, user_id, persona.as_ref().and_then(|p| p.avatar.as_deref())).await)));
            }
            for c in s["custom"].as_array().into_iter().flatten() {
                if let (Some(find), Some(replace)) = (c["find"].as_str(), c["replace"].as_str()) {
                    values.push((find.to_owned(), json!(replace)));
                }
            }
            let base = crate::tools::comfyui::get_url(&state.db, Some(user_id)).await;
            crate::tools::comfyui::use_family(&base, "draw").await;
            let graph = fill(workflow, &values).map_err(bad)?;
            {
                let mut last = LAST_GRAPH.lock().unwrap_or_else(|e| e.into_inner());
                last.retain(|(u, _)| *u != user_id);
                last.push((user_id, graph.clone()));
            }
            comfy_draw(&base, graph, Some(user_id)).await.map_err(bad)?
        }
    };
    let bytes = if req.transparent.unwrap_or(false)
        && matches!(
            s["engine"].as_str().unwrap_or("comfyui"),
            "comfyui" | "workflow"
        ) {
        remove_background_bytes(state, user_id, bytes, s).await?
    } else {
        bytes
    };
    let file = files::save(&state.db, &paths::data_dir(), user_id, None, &bytes).await?;
    // Every picture of a character also goes in its gallery (SillyTavern's "show gallery") and its
    // album (when, in which chat, how it felt), appended in one statement: two drawings at once keep both.
    if let Some(c) = &character {
        keep_in_album(state, user_id, c, &file.id, json!({ "chat": req.chat, "mode": req.mode, "mood": req.mood, "prompt": req.prompt, "negative": req.negative, "width": width, "height": height, "seed": seed, "model": model, "at": crate::core::now_ms() })).await?;
    }
    Ok((file.id, seed))
}

/// A picture into a character's gallery and album, its page with it; every open chat hears of it.
async fn keep_in_album(
    state: &AppState,
    user_id: i64,
    c: &Record,
    file: &str,
    page: Value,
) -> Result<(), ApiError> {
    let now = crate::core::now_ms();
    sqlx::query(KEEP_IN_GALLERY)
        .bind(file)
        .bind(file)
        .bind(page.to_string())
        .bind(now)
        .bind(&c.id)
        .bind(user_id)
        .execute(&state.db)
        .await?;
    state.hub.publish(
        user_id,
        json!({ "type": "characters_changed", "kind": "character", "id": c.id }),
    );
    Ok(())
}

pub async fn generate_route(
    State(state): State<AppState>,
    caller: Caller,
    Json(req): Json<Draw>,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    if req.prompt.trim().is_empty() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "images.empty"));
    }
    let s = settings_for(&state, caller.user_id, req.chat.as_deref()).await?;
    let (file, seed) = draw(&state, caller.user_id, &req, &s).await?;
    Ok(Json(
        json!({ "file": file, "seed": seed, "prompt": req.prompt, "negative": req.negative }),
    ))
}

#[derive(Deserialize)]
pub struct PromptAsk {
    mode: String,
    #[serde(default)]
    character: Option<String>,
    #[serde(default)]
    persona: Option<String>,
    /// The chat's last lines ("Name: text"), for the story, the last message, the background.
    #[serde(default)]
    lines: String,
    /// Free mode's subject; the last message's text for raw_last.
    #[serde(default)]
    subject: String,
    #[serde(default)]
    mood: String,
    #[serde(default)]
    user: String,
    /// The chat it is for (its own picture settings).
    #[serde(default)]
    chat: Option<String>,
}

/// A mode's prompt: written by the local model from what the mode looks at (or the words as they are).
async fn prompt_for(
    state: &AppState,
    user_id: i64,
    ask: &PromptAsk,
    s: &Value,
) -> Result<Value, ApiError> {
    if !MODES.contains(&ask.mode.as_str()) {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "images.bad_mode"));
    }
    let character = match &ask.character {
        Some(id) => library::get_record(&state.db, Kind::Character, user_id, id).await?,
        None => None,
    };
    let s = &with_card_art(s, character.as_ref());
    let persona = match &ask.persona {
        Some(id) => library::get_record(&state.db, Kind::Persona, user_id, id).await?,
        None => None,
    };
    let name = character
        .as_ref()
        .map(|c| c.name.clone())
        .unwrap_or_else(|| "the character".into());
    let user = persona
        .as_ref()
        .map(|p| p.name.clone())
        .filter(|n| !n.is_empty())
        .unwrap_or_else(|| {
            if ask.user.is_empty() {
                "the person".into()
            } else {
                ask.user.clone()
            }
        });
    let card = |c: &Record| {
        format!(
            "{}: {}",
            c.name,
            c.data.0["description"].as_str().unwrap_or_default()
        )
    };
    // The scene as the chat keeps it (the director's reading): the time of day, what the character wears now.
    let kept = match &ask.chat {
        Some(id) => binding::load(&state.db, user_id, id)
            .await?
            .map(|b| b.data.0),
        None => None,
    }
    .unwrap_or_default();
    let scene_now = [
        kept["time"]
            .as_str()
            .map(|t| format!("It is {t} now."))
            .unwrap_or_default(),
        character
            .as_ref()
            .and_then(|c| {
                kept["wearing"][&c.id]
                    .as_str()
                    .map(|w| format!("{} wears {w}.", c.name))
            })
            .unwrap_or_default(),
    ]
    .into_iter()
    .filter(|l| !l.is_empty())
    .collect::<Vec<_>>()
    .join(" ");
    let words = match ask.mode.as_str() {
        "raw_last" if reads_as_tags(&without_name(&ask.subject, &name)) => {
            without_name(&ask.subject, &name)
        }
        "free"
            if !s["extend_free"].as_bool().unwrap_or(false) && reads_as_english(&ask.subject) =>
        {
            ask.subject.clone()
        }
        mode => {
            let context = match mode {
                "you" | "face" => [
                    character.as_ref().map(card).unwrap_or_default(),
                    scene_now.clone(),
                ]
                .join("\n\n"),
                "me" => persona
                    .as_ref()
                    .map(|p| {
                        format!(
                            "{}: {}",
                            p.name,
                            p.data.0["description"].as_str().unwrap_or_default()
                        )
                    })
                    .unwrap_or_else(|| user.clone()),
                "free" => ask.subject.clone(),
                "raw_last" => format!(
                    "{}\n\n{}",
                    character.as_ref().map(card).unwrap_or_default(),
                    without_name(&ask.subject, &name)
                ),
                // The moment as the story left it: both people's looks, the lines, how the character feels now.
                "last" | "scene" => [
                    character.as_ref().map(card).unwrap_or_default(),
                    persona.as_ref().map(card).unwrap_or_default(),
                    ask.lines.clone(),
                    if mode == "last" {
                        Some(the_moment(&ask.lines))
                            .filter(|m| !m.is_empty())
                            .map(|m| format!("The moment to draw: {m}"))
                            .unwrap_or_default()
                    } else {
                        String::new()
                    },
                    if ask.mood.trim().is_empty() {
                        String::new()
                    } else {
                        format!("{name} feels {} now.", ask.mood.trim())
                    },
                    scene_now.clone(),
                ]
                .into_iter()
                .filter(|p| !p.trim().is_empty())
                .collect::<Vec<_>>()
                .join("\n\n"),
                _ => format!(
                    "{}\n\n{}",
                    character.as_ref().map(card).unwrap_or_default(),
                    ask.lines
                ),
            };
            let lewd = s["nsfw"].as_bool().unwrap_or(false)
                && character.as_ref().is_some_and(|c| !reads_as_minor(c));
            let system = instruction(mode, &name, &user, lewd);
            let context = crate::core::truncate_chars(&context, 8000).to_owned();
            crate::llm::complete_local(
                &state.pi.agent_dir(),
                &system,
                &context,
                Duration::from_secs(90),
            )
            .await
            .map(|(answer, _)| one_line(&answer))
            .map_err(|e| ApiError::new(StatusCode::BAD_GATEWAY, format!("images.no_writer: {e}")))?
        }
    };
    let (char_positive, char_negative) = char_prefixes(character.as_ref());
    let (width, height) = size_of(&ask.mode, s);
    // With NSFW on the story decides: the writer rated the moment, and ComfyUI is told so
    // (a quiet scene keeps everyone dressed, an intimate one goes explicit; never anyone underage).
    let lewd = s["nsfw"].as_bool().unwrap_or(false)
        && character.as_ref().is_some_and(|c| !reads_as_minor(c));
    let (rating, words) = if lewd {
        rating_of(&words)
    } else {
        (None, words)
    };
    let (rating, words, rated_out) = rate(rating, words, s, character.as_ref());
    let left_out = [negative(s, &char_negative), rated_out]
        .into_iter()
        .filter(|n| !n.is_empty())
        .collect::<Vec<_>>()
        .join(", ");
    Ok(json!({
        "mode": ask.mode,
        "rating": rating,
        "sources": sources(&words, s, &char_positive),
        "prompt": compose(&words, &ask.mode, s, &char_positive, &ask.mood),
        "negative": left_out,
        "width": width, "height": height,
    }))
}

#[derive(Deserialize)]
pub struct StudioAsk {
    character: String,
    #[serde(default)]
    persona: Option<String>,
    #[serde(default)]
    chat: Option<String>,
    /// The picture's parts in order (framing, angle, pose, action, outfit, place…): image-generator keywords.
    #[serde(default)]
    parts: Vec<String>,
    /// safe | suggestive | explicit
    #[serde(default)]
    rating: String,
    #[serde(default)]
    negative: String,
    #[serde(default)]
    width: Option<u32>,
    #[serde(default)]
    height: Option<u32>,
    #[serde(default)]
    seed: Option<i64>,
    #[serde(default)]
    count: Option<u32>,
    /// Only the prompt (to read it before drawing).
    #[serde(default)]
    dry: bool,
}

/// The character's studio: a picture of it as the person dresses, poses and places it (not the chat's scene),
/// its prompt put together here (the rating's rules are the server's). Sexual pictures: the person's switch,
/// adults only (a card that reads as a child's, or an ask that does, is refused).
pub async fn studio_route(
    State(state): State<AppState>,
    caller: Caller,
    Json(ask): Json<StudioAsk>,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    let s = settings_for(&state, caller.user_id, ask.chat.as_deref()).await?;
    let character = library::get_record(&state.db, Kind::Character, caller.user_id, &ask.character)
        .await?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "images.no_character"))?;
    let persona = match &ask.persona {
        Some(id) => library::get_record(&state.db, Kind::Persona, caller.user_id, id).await?,
        None => None,
    };
    let user = persona
        .as_ref()
        .map(|p| p.name.clone())
        .filter(|n| !n.is_empty())
        .unwrap_or_else(|| "the person".into());
    let words: Vec<String> = ask
        .parts
        .iter()
        .map(|p| {
            one_line(p)
                .replace("{{char}}", &character.name)
                .replace("{{user}}", &user)
        })
        .filter(|p| !p.is_empty())
        .collect();
    let rating = match ask.rating.as_str() {
        "suggestive" | "explicit" => ask.rating.as_str(),
        _ => "safe",
    };
    if rating != "safe" {
        if !s["nsfw"].as_bool().unwrap_or(false) {
            return Err(ApiError::new(StatusCode::FORBIDDEN, "images.nsfw_off"));
        }
        if rating == "explicit" && s["nsfw_ceiling"] == "suggestive" {
            return Err(ApiError::new(StatusCode::FORBIDDEN, "images.nsfw_ceiling"));
        }
        // The negative is not asked for: "loli" there keeps one out.
        if reads_as_minor(&character) || words.iter().any(|w| minor_looks(w)) {
            return Err(ApiError::new(StatusCode::FORBIDDEN, "images.nsfw_minor"));
        }
    }
    let (rated, unrated) = match rating {
        "explicit" => (
            format!(
                "{}, adult",
                style_rating(&s, "explicit").unwrap_or_else(|| "nsfw, explicit".into())
            ),
            NO_MINORS,
        ),
        "suggestive" => (
            format!(
                "{}, adult",
                style_rating(&s, "suggestive").unwrap_or_else(|| "suggestive".into())
            ),
            NO_MINORS,
        ),
        _ => (String::new(), "nsfw, nude, explicit"),
    };
    let body = words
        .into_iter()
        .chain([rated])
        .filter(|w| !w.is_empty())
        .collect::<Vec<_>>()
        .join(", ");
    let (char_positive, char_negative) = char_prefixes(Some(&character));
    let s = with_card_art(&s, Some(&character));
    let prompt = compose(&body, "studio", &s, &char_positive, "");
    let negative = [
        negative(&s, &char_negative),
        unrated.to_owned(),
        one_line(&ask.negative),
    ]
    .into_iter()
    .filter(|n| !n.is_empty())
    .collect::<Vec<_>>()
    .join(", ");
    if ask.dry {
        return Ok(Json(json!({ "prompt": prompt, "negative": negative })));
    }
    let mut pictures = vec![];
    for i in 0..ask.count.unwrap_or(1).clamp(1, 4) {
        let req = Draw {
            prompt: prompt.clone(),
            negative: negative.clone(),
            width: ask.width,
            height: ask.height,
            seed: ask.seed.filter(|n| *n >= 0).map(|n| n + i as i64),
            character: Some(character.id.clone()),
            persona: ask.persona.clone(),
            chat: ask.chat.clone(),
            mode: Some("studio".into()),
            ..Default::default()
        };
        let (file, seed) = draw(&state, caller.user_id, &req, &s).await?;
        pictures.push(json!({ "file": file, "seed": seed }));
    }
    Ok(Json(
        json!({ "prompt": prompt, "negative": negative, "pictures": pictures }),
    ))
}

/// A picture into ComfyUI's input folder (what LoadImage reads): the name it got there.
async fn comfy_upload(base: &str, bytes: Vec<u8>, name: &str) -> Result<String, String> {
    let part = reqwest::multipart::Part::bytes(bytes)
        .file_name(name.to_owned())
        .mime_str("image/png")
        .map_err(|e| e.to_string())?;
    let form = reqwest::multipart::Form::new()
        .part("image", part)
        .text("overwrite", "true");
    let answer: Value = client()
        .post(format!("{base}/upload/image"))
        .multipart(form)
        .send()
        .await
        .map_err(|_| "images.comfy_down".to_string())?
        .json()
        .await
        .map_err(|e| e.to_string())?;
    answer["name"]
        .as_str()
        .map(str::to_owned)
        .ok_or_else(|| "images.comfy_refused: upload".into())
}

/// A picture through vesper's background-removal workflow: the same character, now as a transparent
/// PNG. The matte is local and does not redraw the picture; CPU is the default because BiRefNet on
/// this machine fights llama.cpp for VRAM.
async fn remove_background_bytes(
    state: &AppState,
    user_id: i64,
    bytes: Vec<u8>,
    s: &Value,
) -> Result<Vec<u8>, ApiError> {
    let bad = |code: String| ApiError::new(StatusCode::BAD_GATEWAY, code);
    let base = crate::tools::comfyui::get_url(&state.db, Some(user_id)).await;
    let image = comfy_upload(
        &base,
        bytes,
        &format!("vesper_bg_{}.png", crate::core::now_ms()),
    )
    .await
    .map_err(bad)?;
    let model = s["bg_removal_model"]
        .as_str()
        .filter(|m| !m.trim().is_empty())
        .unwrap_or("isnet-anime: anime illustrations");
    let provider = match s["bg_removal_provider"].as_str() {
        Some(
            p @ ("CPU" | "CUDA" | "ROCM" | "DirectML" | "OpenVINO" | "CoreML" | "Tensorrt"
            | "Azure"),
        ) => p,
        _ => "CPU",
    };
    let values = vec![
        ("image".into(), json!(image)),
        ("bg_model".into(), json!(model)),
        ("bg_provider".into(), json!(provider)),
    ];
    comfy_draw(
        &base,
        fill(REMOVE_BACKGROUND_WORKFLOW, &values).map_err(bad)?,
        Some(user_id),
    )
    .await
    .map_err(bad)
}

#[derive(Deserialize)]
pub struct RemoveBackgroundAsk {
    /// The picture (a file of the person's).
    file: String,
    /// Keep the result in this character's gallery/album too.
    #[serde(default)]
    character: Option<String>,
    #[serde(default)]
    keep: bool,
    #[serde(default)]
    chat: Option<String>,
}

/// POST /api/ai-chat/images/remove-background: one picture through the local matte (rembg), saved
/// as a new transparent PNG. It never redraws the character: only the background becomes alpha.
pub async fn remove_background_route(
    State(state): State<AppState>,
    caller: Caller,
    Json(ask): Json<RemoveBackgroundAsk>,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    let s = settings_for(&state, caller.user_id, ask.chat.as_deref()).await?;
    let (_, bytes) = files::read(&state.db, &paths::data_dir(), caller.user_id, &ask.file)
        .await
        .map_err(|_| ApiError::new(StatusCode::NOT_FOUND, "images.no_picture"))?;
    let out = remove_background_bytes(&state, caller.user_id, bytes, &s).await?;
    let file = files::save(&state.db, &paths::data_dir(), caller.user_id, None, &out).await?;
    if ask.keep {
        let id = ask
            .character
            .as_deref()
            .ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "images.no_character"))?;
        let character = library::get_record(&state.db, Kind::Character, caller.user_id, id)
            .await?
            .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "images.no_character"))?;
        keep_in_album(
            &state,
            caller.user_id,
            &character,
            &file.id,
            json!({ "mode": "remove_background", "from": ask.file, "at": crate::core::now_ms() }),
        )
        .await?;
    }
    Ok(Json(json!({ "file": file.id })))
}

#[derive(Deserialize)]
pub struct CancelAsk {
    /// Kept for the same shape as the other picture routes; cancel is per person, not per chat.
    #[serde(default)]
    chat: Option<String>,
    /// A ComfyUI prompt id the UI knows about (for jobs queued outside the normal image routes).
    #[serde(default)]
    prompt_id: Option<String>,
}

/// POST /api/ai-chat/images/cancel: stop the picture this person is waiting on now.
/// It marks the active ComfyUI prompt cancelled, asks ComfyUI to interrupt, and tries to delete it
/// from the queue if it had not started yet.
pub async fn cancel_route(
    State(state): State<AppState>,
    caller: Caller,
    Json(ask): Json<CancelAsk>,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    let CancelAsk { chat, prompt_id } = ask;
    let _ = chat;
    let base = crate::tools::comfyui::get_url(&state.db, Some(caller.user_id)).await;
    let active_ids: Vec<String> = {
        let active = ACTIVE_COMFY_PROMPTS
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        active
            .iter()
            .filter(|(user, _)| *user == caller.user_id)
            .map(|(_, id)| id.clone())
            .collect()
    };
    // The UI may know a ComfyUI prompt id from Atelier (which polls from the browser). Ask ComfyUI
    // to delete/interrupt it too, but only mark Vesper's own waiting jobs as cancelled: that avoids
    // keeping unknown ids forever in the cancelled set.
    let mut queue_ids = active_ids.clone();
    if let Some(raw) = prompt_id {
        let clean: String = raw
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
            .collect();
        if !clean.is_empty() && !queue_ids.iter().any(|id| id == &clean) {
            queue_ids.push(clean);
        }
    }
    let http = client();
    if !active_ids.is_empty() {
        let mut cancelled = CANCELLED_COMFY_PROMPTS
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        for id in &active_ids {
            if !cancelled.iter().any(|existing| existing == id) {
                cancelled.push(id.clone());
            }
        }
    }
    if !queue_ids.is_empty() || active_ids.is_empty() {
        let _ = http
            .post(format!("{base}/interrupt"))
            .json(&json!({}))
            .send()
            .await;
    }
    if !queue_ids.is_empty() {
        let _ = http
            .post(format!("{base}/queue"))
            .json(&json!({ "delete": queue_ids }))
            .send()
            .await;
    }
    Ok(Json(
        json!({ "cancelled": !active_ids.is_empty(), "prompt_ids": queue_ids }),
    ))
}

/// Words asking a picture to undress someone: adults with NSFW on only.
fn undressing(text: &str) -> bool {
    regex::Regex::new(r"(?i)\b(nude|naked|undress\w*|topless|bottomless|lingerie|underwear|panties|bra|nipples?|strip(s|ping|ped)?|desnud\w*|sin ropa|lencer[ií]a|ropa interior)\b").expect("regex").is_match(text)
}

#[derive(Deserialize)]
pub struct EditAsk {
    character: String,
    /// What to change, in plain words ("a red kimono", "her expression: joyful, big smile").
    #[serde(default)]
    change: String,
    /// A custom prompt for the image editor. When present it is the main instruction; `change`,
    /// if also sent, is appended as an extra note.
    #[serde(default)]
    prompt: Option<String>,
    /// The picture to change (a file of the character's): its portrait when none.
    #[serde(default)]
    from: Option<String>,
    #[serde(default)]
    seed: Option<i64>,
    /// Kept in the character's gallery (an outfit); expressions are kept by the sheet instead.
    #[serde(default = "yes")]
    keep: bool,
    #[serde(default)]
    chat: Option<String>,
    /// Run the local matte before saving: the edited picture comes back as a transparent PNG.
    #[serde(default)]
    transparent: Option<bool>,
    /// Extra negative prompt for the image editor, joined with Vesper's safety negative.
    #[serde(default)]
    negative: Option<String>,
}

fn yes() -> bool {
    true
}

/// POST /api/ai-chat/images/edit: one of the character's pictures changed as asked by an image
/// editor (Qwen Image Edit: same face, body, style; not drawn again), into a new file.
pub async fn edit_route(
    State(state): State<AppState>,
    caller: Caller,
    Json(ask): Json<EditAsk>,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    let change = one_line(&ask.change);
    let custom = ask
        .prompt
        .as_deref()
        .map(one_line)
        .filter(|p| !p.is_empty());
    let has_custom = custom.is_some();
    let instruction = match custom {
        Some(prompt) if !change.is_empty() => format!("{prompt}. {change}"),
        Some(prompt) => prompt,
        None => change.clone(),
    };
    if instruction.trim().is_empty() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "images.empty"));
    }
    let s = settings_for(&state, caller.user_id, ask.chat.as_deref()).await?;
    let character = library::get_record(&state.db, Kind::Character, caller.user_id, &ask.character)
        .await?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "images.no_character"))?;
    Ok(Json(
        edit_picture(
            &state,
            caller.user_id,
            &s,
            &character,
            &instruction,
            ask.from.clone(),
            ask.seed,
            ask.keep,
            None,
            has_custom,
            ask.transparent.unwrap_or(false),
            ask.negative.clone(),
        )
        .await?,
    ))
}

/// An edit kept to a painted part: the editor's picture sized back to the original's and put over
/// it through the mask (outside it nothing moves). Any edit workflow: its LoadImage and SaveImage.
fn masked(graph: &mut Value, mask: &str) -> Option<()> {
    let nodes = graph.as_object_mut()?;
    let load = nodes
        .iter()
        .find(|(_, n)| n["class_type"] == "LoadImage")?
        .0
        .clone();
    let save = nodes
        .iter()
        .find(|(_, n)| n["class_type"] == "SaveImage")?
        .0
        .clone();
    let edited = nodes[&save]["inputs"]["images"].clone();
    nodes.insert(
        "901".into(),
        json!({ "class_type": "LoadImageMask", "inputs": { "image": mask, "channel": "red" } }),
    );
    nodes.insert(
        "902".into(),
        json!({ "class_type": "GetImageSize", "inputs": { "image": [load, 0] } }),
    );
    nodes.insert("903".into(), json!({ "class_type": "ImageScale", "inputs": { "image": edited, "upscale_method": "lanczos", "width": ["902", 0], "height": ["902", 1], "crop": "disabled" } }));
    nodes.insert("904".into(), json!({ "class_type": "ImageCompositeMasked", "inputs": { "destination": [load, 0], "source": ["903", 0], "x": 0, "y": 0, "resize_source": false, "mask": ["901", 0] } }));
    nodes.get_mut(&save)?["inputs"]["images"] = json!(["904", 0]);
    Some(())
}

/// One of a character's pictures (its portrait when none) changed as asked by the image editor:
/// the new file, its seed and what the editor was told; with a mask, only the painted part.
/// Undressing asks for NSFW and an adult card.
#[allow(clippy::too_many_arguments)]
async fn edit_picture(
    state: &AppState,
    user_id: i64,
    s: &Value,
    character: &Record,
    change: &str,
    from: Option<String>,
    seed: Option<i64>,
    keep: bool,
    mask: Option<Vec<u8>>,
    custom: bool,
    transparent: bool,
    negative: Option<String>,
) -> Result<Value, ApiError> {
    let minor = reads_as_minor(character) || minor_looks(change);
    let lewd = s["nsfw"].as_bool().unwrap_or(false) && !minor;
    if undressing(change) && !lewd {
        return Err(ApiError::new(
            StatusCode::FORBIDDEN,
            if minor {
                "images.nsfw_minor"
            } else {
                "images.nsfw_off"
            },
        ));
    }
    let from = from
        .or_else(|| character.avatar.clone())
        .ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "images.no_portrait"))?;
    let (_, bytes) = files::read(&state.db, &paths::data_dir(), user_id, &from)
        .await
        .map_err(|_| ApiError::new(StatusCode::NOT_FOUND, "images.no_portrait"))?;
    let bad = |code: String| ApiError::new(StatusCode::BAD_GATEWAY, code);
    let base = crate::tools::comfyui::get_url(&state.db, Some(user_id)).await;
    let image = comfy_upload(
        &base,
        bytes,
        &format!("vesper_edit_{}.png", crate::core::now_ms()),
    )
    .await
    .map_err(bad)?;
    // A custom prompt is the person's own instruction: it is not wrapped with Vesper's identity note.
    let prompt = if custom {
        change.to_owned()
    } else {
        format!("{change}. Change only what is asked: keep {}'s identity, body, art style, framing and everything else as it is.", character.name)
    };
    let seed = seed.filter(|n| *n >= 0).unwrap_or_else(random_seed);
    let safety_negative: &str = if lewd { NO_MINORS } else { SFW };
    let negative_prompt = match negative
        .as_deref()
        .map(one_line)
        .filter(|n| !n.trim().is_empty())
    {
        Some(extra) => format!("{safety_negative}, {extra}"),
        None => safety_negative.to_owned(),
    };
    let values: Vec<(String, Value)> = vec![
        ("image".into(), json!(image)),
        ("prompt".into(), json!(prompt)),
        ("negative_prompt".into(), json!(negative_prompt)),
        ("seed".into(), json!(seed)),
        (
            "edit_steps".into(),
            json!(s["edit_steps"].as_u64().unwrap_or(25)),
        ),
        ("edit_unet".into(), s["edit_unet"].clone()),
        ("edit_clip".into(), s["edit_clip"].clone()),
        ("edit_vae".into(), s["edit_vae"].clone()),
    ];
    let (workflow, _) = workflow_for(s, Some("edit"));
    let mut graph = fill(workflow, &values).map_err(bad)?;
    if let Some(mask) = mask {
        let name = comfy_upload(
            &base,
            mask,
            &format!("vesper_mask_{}.png", crate::core::now_ms()),
        )
        .await
        .map_err(bad)?;
        masked(&mut graph, &name)
            .ok_or_else(|| bad("images.bad_workflow: no LoadImage / SaveImage".into()))?;
    }
    crate::tools::comfyui::use_family(&base, "edit").await;
    let out = comfy_draw(&base, graph, Some(user_id)).await.map_err(bad)?;
    let out = if transparent {
        remove_background_bytes(state, user_id, out, s).await?
    } else {
        out
    };
    let file = files::save(&state.db, &paths::data_dir(), user_id, None, &out).await?;
    if keep {
        keep_in_album(state, user_id, character, &file.id, json!({ "mode": "edit", "prompt": change, "from": from, "seed": seed, "at": crate::core::now_ms() })).await?;
    }
    Ok(json!({ "file": file.id, "seed": seed, "prompt": prompt, "negative": negative_prompt }))
}

#[derive(Deserialize)]
pub struct InpaintAsk {
    /// The picture (a file of the person's) and the painted part: a PNG, white where it changes.
    file: String,
    mask: String,
    prompt: String,
    #[serde(default)]
    negative: String,
    #[serde(default)]
    character: Option<String>,
    #[serde(default)]
    chat: Option<String>,
    #[serde(default)]
    seed: Option<i64>,
    /// How much the painted part may move from what it was: low keeps its lines (a color), 1 draws it anew.
    #[serde(default)]
    denoise: Option<f64>,
    /// The change in words for the image editor (Qwen): the part changed as asked, its lines kept
    /// (a color, the clothes); none: the part drawn again from `prompt`.
    #[serde(default)]
    change: Option<String>,
    /// Run the local matte before saving: the inpainted picture comes back as a transparent PNG.
    #[serde(default)]
    transparent: Option<bool>,
}

/// POST /api/ai-chat/images/inpaint: the painted part of a picture drawn again with its prompt (the
/// change already written into it by revise), the rest left as it was; a new file (and album page).
pub async fn inpaint_route(
    State(state): State<AppState>,
    caller: Caller,
    Json(ask): Json<InpaintAsk>,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    if ask.prompt.trim().is_empty() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "images.empty"));
    }
    let user_id = caller.user_id;
    let s = settings_for(&state, user_id, ask.chat.as_deref()).await?;
    let character = match &ask.character {
        Some(id) => library::get_record(&state.db, Kind::Character, user_id, id).await?,
        None => None,
    };
    let bad = |code: String| ApiError::new(StatusCode::BAD_GATEWAY, code);
    let (_, picture) = files::read(&state.db, &paths::data_dir(), user_id, &ask.file)
        .await
        .map_err(|_| ApiError::new(StatusCode::NOT_FOUND, "images.no_picture"))?;
    let mask = ask
        .mask
        .split_once("base64,")
        .and_then(|(_, b)| B64.decode(b).ok())
        .ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "images.no_mask"))?;
    // The editor's way: Qwen changes the whole picture as asked, the mask keeps only its part.
    if let (Some(change), Some(c)) = (
        ask.change
            .as_deref()
            .map(one_line)
            .filter(|c| !c.is_empty()),
        character.as_ref(),
    ) {
        let extra_negative = if ask.negative.trim().is_empty() {
            None
        } else {
            Some(ask.negative.clone())
        };
        return Ok(Json(
            edit_picture(
                &state,
                user_id,
                &s,
                c,
                &change,
                Some(ask.file.clone()),
                ask.seed,
                true,
                Some(mask),
                false,
                ask.transparent.unwrap_or(false),
                extra_negative,
            )
            .await?,
        ));
    }
    let base = crate::tools::comfyui::get_url(&state.db, Some(user_id)).await;
    let now = crate::core::now_ms();
    let image = comfy_upload(&base, picture, &format!("vesper_inpaint_{now}.png"))
        .await
        .map_err(bad)?;
    let mask = comfy_upload(&base, mask, &format!("vesper_mask_{now}.png"))
        .await
        .map_err(bad)?;
    let seed = ask.seed.filter(|n| *n >= 0).unwrap_or_else(random_seed);
    let values: Vec<(String, Value)> = vec![
        ("image".into(), json!(image)),
        ("mask".into(), json!(mask)),
        ("prompt".into(), json!(ask.prompt)),
        ("negative_prompt".into(), json!(ask.negative)),
        (
            "model".into(),
            json!(model_for(&s, Some("inpaint"), character.as_ref())),
        ),
        ("seed".into(), json!(seed)),
        ("steps".into(), json!(s["steps"].as_u64().unwrap_or(25))),
        ("scale".into(), json!(s["cfg"].as_f64().unwrap_or(7.0))),
        ("sampler".into(), s["sampler"].clone()),
        ("scheduler".into(), s["scheduler"].clone()),
        // How much the painted part may move from what it was (1: drawn anew there).
        (
            "denoise".into(),
            json!(ask
                .denoise
                .or(s["inpaint_denoise"].as_f64())
                .unwrap_or(0.75)
                .clamp(0.2, 1.0)),
        ),
    ];
    let workflow = s["workflows"]["inpaint"]
        .as_str()
        .filter(|w| !w.trim().is_empty())
        .unwrap_or(INPAINT_WORKFLOW);
    crate::tools::comfyui::use_family(&base, "draw").await;
    let out = comfy_draw(&base, fill(workflow, &values).map_err(bad)?, Some(user_id))
        .await
        .map_err(bad)?;
    let out = if ask.transparent.unwrap_or(false) {
        remove_background_bytes(&state, user_id, out, &s).await?
    } else {
        out
    };
    let file = files::save(&state.db, &paths::data_dir(), user_id, None, &out).await?;
    if let Some(c) = &character {
        keep_in_album(&state, user_id, c, &file.id, json!({ "chat": ask.chat, "mode": "inpaint", "prompt": ask.prompt, "negative": ask.negative, "from": ask.file, "seed": seed, "at": now })).await?;
    }
    Ok(Json(
        json!({ "file": file.id, "seed": seed, "prompt": ask.prompt }),
    ))
}

#[derive(Deserialize)]
pub struct ReviseAsk {
    prompt: String,
    change: String,
    #[serde(default)]
    character: Option<String>,
    #[serde(default)]
    chat: Option<String>,
}

/// POST /api/ai-chat/images/revise: a picture's prompt again with the change the person asks for
/// ("at night, smiling"), the rest kept; rated again like any picture (asking for more than the
/// switch or the card allows gets a safe one).
pub async fn revise_route(
    State(state): State<AppState>,
    caller: Caller,
    Json(ask): Json<ReviseAsk>,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    if ask.change.trim().is_empty() || ask.prompt.trim().is_empty() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "images.empty"));
    }
    let s = settings_for(&state, caller.user_id, ask.chat.as_deref()).await?;
    let character = match &ask.character {
        Some(id) => library::get_record(&state.db, Kind::Character, caller.user_id, id).await?,
        None => None,
    };
    let s = with_card_art(&s, character.as_ref());
    let lewd = s["nsfw"].as_bool().unwrap_or(false)
        && character.as_ref().is_some_and(|c| !reads_as_minor(c))
        && !minor_looks(&ask.change);
    let answer = if lewd {
        "Start with the picture's rating as it will be: [safe], [suggestive] or [explicit]. Then the prompt: one line of comma-separated keywords, nothing else; everyone in it is an adult."
    } else {
        "Answer with the prompt only: one line of comma-separated keywords, nothing else. Nothing sexual; clothing stays on."
    };
    let system = format!("Rewrite an image generator's prompt with the one change the person asks for. Keep every keyword the change does not touch, in the same order; change, add or remove only what it asks. {answer}");
    let context = format!(
        "Prompt: {}\n\nChange: {}",
        one_line(&ask.prompt),
        one_line(&ask.change)
    );
    let words = crate::llm::complete_local(
        &state.pi.agent_dir(),
        &system,
        &context,
        Duration::from_secs(90),
    )
    .await
    .map(|(answer, _)| one_line(&answer))
    .map_err(|e| ApiError::new(StatusCode::BAD_GATEWAY, format!("images.no_writer: {e}")))?;
    let (rating, words) = if lewd {
        rating_of(&words)
    } else {
        (None, words)
    };
    let (rating, prompt, rated_out) = rate(rating, words, &s, character.as_ref());
    let (_, char_negative) = char_prefixes(character.as_ref());
    let left_out = [negative(&s, &char_negative), rated_out]
        .into_iter()
        .filter(|n| !n.is_empty())
        .collect::<Vec<_>>()
        .join(", ");
    Ok(Json(
        json!({ "prompt": prompt, "negative": left_out, "rating": rating }),
    ))
}

#[derive(Deserialize)]
pub struct LooksAsk {
    character: String,
    /// Written again as plainly adult (its looks read as young).
    #[serde(default)]
    adult: bool,
}

/// A character's looks as image keywords, written by the local model from its card (the studio keeps them
/// as the card's picture prefix: every picture of it then looks like it).
pub async fn looks_route(
    State(state): State<AppState>,
    caller: Caller,
    Json(ask): Json<LooksAsk>,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    let c = library::get_record(&state.db, Kind::Character, caller.user_id, &ask.character)
        .await?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "images.no_character"))?;
    let card = ["description", "personality", "scenario"]
        .iter()
        .map(|k| c.data.0[*k].as_str().unwrap_or_default())
        .collect::<Vec<_>>()
        .join("\n");
    // An adult card's looks say so in plain words ("adult woman, 25 years old"): a vague "young girl"
    // draws a child, and a sexual picture of it is refused.
    let adult = if ask.adult || !reads_as_minor(&c) {
        " The character is an adult: write the apparent age as an adult's (for example: adult woman, 25 years old), never young girl, little or petite as an age."
    } else {
        ""
    };
    let system = format!("Describe how {} looks, as image-generator keywords in English: species, gender, apparent age, hair (color, length, style), eyes, skin, body, usual clothing, accessories. One line of comma-separated keywords, nothing else: no names of other people, no personality, no sentences.{adult}", c.name);
    let (answer, _) = crate::llm::complete_local(
        &state.pi.agent_dir(),
        &system,
        crate::core::truncate_chars(&card, 8000),
        Duration::from_secs(90),
    )
    .await
    .map_err(|e| ApiError::new(StatusCode::BAD_GATEWAY, format!("images.no_writer: {e}")))?;
    let looks = one_line(&answer);
    Ok(Json(
        json!({ "ambiguous": minor_looks(&looks), "looks": looks }),
    ))
}

pub async fn prompt_route(
    State(state): State<AppState>,
    caller: Caller,
    Json(ask): Json<PromptAsk>,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    let s = settings_for(&state, caller.user_id, ask.chat.as_deref()).await?;
    Ok(Json(prompt_for(&state, caller.user_id, &ask, &s).await?))
}

#[derive(Deserialize)]
pub struct CaptionAsk {
    #[serde(default)]
    file: Option<String>,
    /// A picture not kept yet: a data URL.
    #[serde(default)]
    data: Option<String>,
    #[serde(default)]
    question: String,
}

/// A picture described by the local model (it sees): SillyTavern's captioning, multimodal source.
pub async fn caption_route(
    State(state): State<AppState>,
    caller: Caller,
    Json(ask): Json<CaptionAsk>,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    let url = match (&ask.file, &ask.data) {
        (Some(id), _) => {
            let (kind, bytes) =
                files::read(&state.db, &paths::data_dir(), caller.user_id, id).await?;
            format!(
                "data:{};base64,{}",
                if kind.starts_with("image/") {
                    kind.as_str()
                } else {
                    "image/png"
                },
                B64.encode(bytes)
            )
        }
        (None, Some(data)) if data.starts_with("data:image/") => data.clone(),
        _ => return Err(ApiError::new(StatusCode::BAD_REQUEST, "images.no_picture")),
    };
    let s = binding::settings(&state.db, caller.user_id).await?["images"].clone();
    let question = if ask.question.trim().is_empty() {
        s["caption"]["prompt"]
            .as_str()
            .unwrap_or("What is in this image?")
            .to_owned()
    } else {
        ask.question.clone()
    };
    Ok(Json(
        json!({ "caption": caption_url(&state, &s, url, &question).await? }),
    ))
}

/// What the local vision model sees in a picture (a data URL), asked `question`.
async fn caption_url(
    state: &AppState,
    s: &Value,
    url: String,
    question: &str,
) -> Result<String, ApiError> {
    let messages = json!([{ "role": "user", "content": [{ "type": "text", "text": question }, { "type": "image_url", "image_url": { "url": url } }] }]);
    let prefer = s["caption"]["model"].as_str().unwrap_or_default();
    let (caption, _) = crate::llm::complete_local_with(
        &state.pi.agent_dir(),
        messages,
        json!({ "temperature": 0.2, "max_tokens": 500 }),
        prefer,
        Duration::from_secs(120),
    )
    .await
    .map_err(|e| {
        ApiError::new(
            StatusCode::BAD_GATEWAY,
            if e == "llm.no_local_model" {
                e
            } else {
                format!("images.no_caption: {e}")
            },
        )
    })?;
    Ok(caption.trim().to_owned())
}

/// What a picture the character sent really shows, for it to read next turn (its own photo
/// "seen", not the words it asked with); none without a vision model.
async fn seen(state: &AppState, user_id: i64, s: &Value, file: &str) -> Option<String> {
    let (kind, bytes) = files::read(&state.db, &paths::data_dir(), user_id, file)
        .await
        .ok()?;
    let url = format!(
        "data:{};base64,{}",
        if kind.starts_with("image/") {
            kind.as_str()
        } else {
            "image/png"
        },
        B64.encode(bytes)
    );
    caption_url(
        state,
        s,
        url,
        "In one short sentence: who is in this picture, what they wear and do, and where.",
    )
    .await
    .ok()
    .map(|c| one_line(&c))
    .filter(|c| !c.is_empty())
}

#[derive(Deserialize)]
pub struct PiAsk {
    #[serde(default)]
    mode: String,
    /// What the character wants to show, in its own words (the prompt's body).
    #[serde(default)]
    description: String,
    #[serde(default)]
    speaker: Option<String>,
    /// How the moment is, as the character rates it: safe, suggestive, explicit (NSFW and an adult card only).
    #[serde(default)]
    rating: Option<String>,
    /// Its own picture changed (an outfit, a look) by the image editor, not a new one drawn.
    #[serde(default)]
    edit: bool,
}

/// Pi's send_picture: the chat's character sends a picture — its own description, its look, its mood.
pub async fn pi_picture(
    State(state): State<AppState>,
    caller: Caller,
    Json(ask): Json<PiAsk>,
) -> Result<Json<Value>, ApiError> {
    if caller.client != "pi" {
        return Err(AuthError::Forbidden.into());
    }
    let Some(chat_id) = crate::api::permissions::lane_chat(&state, &caller.session_id).await?
    else {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "images.no_chat"));
    };
    let db = &state.db;
    let user_id = caller.user_id;
    let bound = binding::load(db, user_id, &chat_id)
        .await?
        .ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "images.no_character"))?;
    let character_id = ask
        .speaker
        .clone()
        .or(bound.character_id.clone())
        .ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "images.no_character"))?;
    let s = for_chat(
        &binding::settings(db, user_id).await?["images"],
        &bound.data.0["images"],
    );
    let mode = if MODES.contains(&ask.mode.as_str()) {
        ask.mode.clone()
    } else {
        "you".into()
    };
    let character = library::get_record(db, Kind::Character, user_id, &character_id).await?;
    let (char_positive, char_negative) = char_prefixes(character.as_ref());
    let s = with_card_art(&s, character.as_ref());
    let mood = bound.data.0["mood"].as_str().unwrap_or_default().to_owned();
    // Its own look changed (an outfit, its hair…): the image editor over its portrait, not a new picture.
    if ask.edit {
        let character = character
            .as_ref()
            .ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "images.no_character"))?;
        let change = one_line(&ask.description);
        if change.is_empty() {
            return Err(ApiError::new(StatusCode::BAD_REQUEST, "images.empty"));
        }
        let done = edit_picture(
            &state, user_id, &s, character, &change, None, None, true, None, false, false, None,
        )
        .await?;
        let shows = seen(
            &state,
            user_id,
            &s,
            done["file"].as_str().unwrap_or_default(),
        )
        .await;
        return Ok(Json(
            json!({ "file": done["file"], "seed": done["seed"], "prompt": change, "negative": "", "name": character.name, "hidden": s["in_prompt"] == "hidden", "edit": true, "seen": shows }),
        ));
    }
    let (width, height) = size_of(&mode, &s);
    // Pi's own words: rated by the character itself (NSFW on, an adult card), else the switch and the card decide.
    let (prompt, negative) = if ask.description.trim().is_empty() {
        let ask = PromptAsk {
            mode: mode.clone(),
            character: Some(character_id.clone()),
            persona: bound.persona_id.clone(),
            lines: String::new(),
            subject: String::new(),
            mood: mood.clone(),
            user: String::new(),
            chat: Some(chat_id.clone()),
        };
        let written = prompt_for(&state, user_id, &ask, &s).await?;
        (
            written["prompt"].as_str().unwrap_or_default().to_owned(),
            written["negative"].as_str().unwrap_or_default().to_owned(),
        )
    } else {
        let lewd = s["nsfw"].as_bool().unwrap_or(false)
            && character.as_ref().is_some_and(|c| !reads_as_minor(c));
        let rating = if minor_looks(&ask.description) {
            Some("safe")
        } else if lewd {
            ask.rating
                .as_deref()
                .and_then(|r| rating_of(&format!("[{r}]")).0)
        } else {
            None
        };
        let (_, words, out) = rate(rating, one_line(&ask.description), &s, character.as_ref());
        (
            compose(&words, &mode, &s, &char_positive, &mood),
            [negative(&s, &char_negative), out]
                .into_iter()
                .filter(|n| !n.is_empty())
                .collect::<Vec<_>>()
                .join(", "),
        )
    };
    let req = Draw {
        prompt: prompt.clone(),
        negative,
        width: Some(width),
        height: Some(height),
        character: Some(character_id),
        persona: bound.persona_id.clone(),
        chat: Some(chat_id.clone()),
        mode: Some(mode.clone()),
        mood: Some(mood.clone()).filter(|m| !m.is_empty()),
        ..Default::default()
    };
    let (file, seed) = draw(&state, user_id, &req, &s).await?;
    let shows = seen(&state, user_id, &s, &file).await;
    Ok(Json(
        json!({ "file": file, "seed": seed, "prompt": prompt, "negative": req.negative, "name": character.map(|c| c.name).unwrap_or_default(), "hidden": s["in_prompt"] == "hidden", "seen": shows }),
    ))
}

fn crc32_zip(data: &[u8]) -> u32 {
    let mut crc = 0xFFFFFFFFu32;
    for &b in data {
        crc ^= b as u32;
        for _ in 0..8 {
            if crc & 1 != 0 {
                crc = (crc >> 1) ^ 0xEDB88320;
            } else {
                crc >>= 1;
            }
        }
    }
    !crc
}

fn push_u16(out: &mut Vec<u8>, v: u16) {
    out.extend_from_slice(&v.to_le_bytes());
}

fn push_u32(out: &mut Vec<u8>, v: u32) {
    out.extend_from_slice(&v.to_le_bytes());
}

fn safe_zip_name(s: &str) -> String {
    let mut out = String::new();
    for ch in s.chars() {
        if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' {
            out.push(ch);
        } else {
            out.push('_');
        }
    }
    if out.is_empty() {
        "sprite".to_owned()
    } else {
        out
    }
}

fn mime_ext(mime: &str) -> &'static str {
    match mime {
        "image/png" => "png",
        "image/jpeg" | "image/jpg" => "jpg",
        "image/webp" => "webp",
        _ => "png",
    }
}

/// A minimal stored (uncompressed) .zip: enough for a sprite pack, no extra crate.
fn zip_store(files: Vec<(String, Vec<u8>)>) -> Vec<u8> {
    let mut out = Vec::new();
    let mut central = Vec::new();

    for (name, data) in &files {
        let offset = out.len() as u32;
        let crc = crc32_zip(data);
        let size = data.len() as u32;
        let name_bytes = name.as_bytes();

        push_u32(&mut out, 0x04034b50); // local file header
        push_u16(&mut out, 20); // version needed
        push_u16(&mut out, 0); // flags
        push_u16(&mut out, 0); // compression: store
        push_u16(&mut out, 0); // mod time
        push_u16(&mut out, 0); // mod date
        push_u32(&mut out, crc);
        push_u32(&mut out, size); // compressed size
        push_u32(&mut out, size); // uncompressed size
        push_u16(&mut out, name_bytes.len() as u16);
        push_u16(&mut out, 0); // extra len
        out.extend_from_slice(name_bytes);
        out.extend_from_slice(data);

        push_u32(&mut central, 0x02014b50); // central directory header
        push_u16(&mut central, 20); // version made by
        push_u16(&mut central, 20); // version needed
        push_u16(&mut central, 0); // flags
        push_u16(&mut central, 0); // compression
        push_u16(&mut central, 0); // mod time
        push_u16(&mut central, 0); // mod date
        push_u32(&mut central, crc);
        push_u32(&mut central, size);
        push_u32(&mut central, size);
        push_u16(&mut central, name_bytes.len() as u16);
        push_u16(&mut central, 0); // extra len
        push_u16(&mut central, 0); // comment len
        push_u16(&mut central, 0); // disk number start
        push_u16(&mut central, 0); // internal attrs
        push_u32(&mut central, 0); // external attrs
        push_u32(&mut central, offset);
        central.extend_from_slice(name_bytes);
    }

    let cd_offset = out.len() as u32;
    out.extend_from_slice(&central);
    let cd_size = central.len() as u32;
    let entries = files.len() as u16;

    push_u32(&mut out, 0x06054b50); // end of central directory
    push_u16(&mut out, 0); // disk number
    push_u16(&mut out, 0); // central directory disk
    push_u16(&mut out, entries); // entries this disk
    push_u16(&mut out, entries); // total entries
    push_u32(&mut out, cd_size);
    push_u32(&mut out, cd_offset);
    push_u16(&mut out, 0); // comment len

    out
}

/// GET /api/ai-chat/characters/:id/sprites/export: the current expression pack as a .zip
/// plus a manifest.json with the sprite studio metadata.
pub async fn export_sprites_route(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<Response, ApiError> {
    only_the_app(&caller)?;
    let character = library::get_record(&state.db, Kind::Character, caller.user_id, &id)
        .await?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "images.no_character"))?;
    let data = &character.data.0;
    let expressions = data["expressions"].as_object();
    let mut entries: Vec<(String, Vec<u8>)> = Vec::new();
    let mut manifest = json!({
        "name": character.name,
        "character_id": character.id,
        "exported_at": crate::core::now_ms(),
        "sprites": {},
        "settings": data["sprite_settings"],
        "base_variations": data["base_variations"],
        "sprite_meta": data["sprite_meta"],
        "favorites": data["sprite_favorites"],
        "presets": data["sprite_presets"],
    });

    if let Some(map) = expressions {
        for (label, file) in map {
            let file = match file.as_str() {
                Some(f) => f,
                None => continue,
            };
            let (mime, bytes) = files::read(&state.db, &paths::data_dir(), caller.user_id, file)
                .await
                .map_err(|_| ApiError::new(StatusCode::NOT_FOUND, "images.no_picture"))?;
            let ext = mime_ext(&mime);
            let name = format!("{}.{}", safe_zip_name(label), ext);
            manifest["sprites"][label] = json!(name);
            entries.push((name, bytes));
        }
    }

    if entries.is_empty() {
        return Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            "chars.sprites_export_none",
        ));
    }

    entries.push((
        "manifest.json".into(),
        serde_json::to_vec_pretty(&manifest).map_err(|_| ApiError::internal("sprite manifest"))?,
    ));
    let zip = zip_store(entries);
    let filename = format!("{}_sprites.zip", safe_zip_name(&character.name));
    Ok((
        [
            (header::CONTENT_TYPE, "application/zip".to_owned()),
            (
                header::CONTENT_DISPOSITION,
                format!("attachment; filename={}", filename),
            ),
        ],
        zip,
    )
        .into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn pictures_append_to_the_gallery_and_album() {
        let db = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();
        sqlx::query(
            "CREATE TABLE characters (id TEXT, user_id INTEGER, data TEXT, updated_at INTEGER)",
        )
        .execute(&db)
        .await
        .unwrap();
        sqlx::query("INSERT INTO characters VALUES ('c', 1, '{\"name\":\"Nep\"}', 0)")
            .execute(&db)
            .await
            .unwrap();
        for id in ["f-1", "f-2"] {
            sqlx::query(KEEP_IN_GALLERY)
                .bind(id)
                .bind(id)
                .bind(json!({ "mood": "joy" }).to_string())
                .bind(1)
                .bind("c")
                .bind(1)
                .execute(&db)
                .await
                .unwrap();
        }
        let (data,): (String,) = sqlx::query_as("SELECT data FROM characters")
            .fetch_one(&db)
            .await
            .unwrap();
        let data: Value = serde_json::from_str(&data).unwrap();
        assert_eq!(
            data["gallery"],
            json!(["f-1", "f-2"]),
            "a gallery made, then appended"
        );
        assert_eq!(
            data["album"]["f-2"]["mood"], "joy",
            "a page by file id (dashes and all)"
        );
        assert_eq!(data["name"], "Nep");
    }

    #[test]
    fn minor_card_or_ask_gets_no_sexual_picture() {
        assert!(
            minor_words("a 15-year-old girl")
                && minor_words("loli, cute")
                && minor_words("age: 12")
                && minor_words("she is 9 yo")
        );
        assert!(
            !minor_words("a 25-year-old knight")
                && !minor_words("her childhood friend")
                && !minor_words("Ages ago")
        );
        assert!(!minor_words("aged 19"), "an adult's age");
        assert!(
            minor_looks("human female, young girl, short lilac hair")
                && minor_looks("a little boy")
                && minor_looks("child"),
            "looks keywords"
        );
        assert!(!minor_looks("young woman, tall") && !minor_looks("kidding aside"));
        assert!(
            !minor_words("a loving mother of two children, her kids are at school"),
            "an adult's children are not her"
        );
        assert!(minor_words("loli") && minor_looks("loli"));
    }

    #[test]
    fn nsfw_on_the_story_rates_each_picture() {
        assert_eq!(
            rating_of("[explicit] nude, bed"),
            (Some("explicit"), "nude, bed".to_owned())
        );
        assert_eq!(
            rating_of("Suggestive, lingerie, smile"),
            (Some("suggestive"), "lingerie, smile".to_owned())
        );
        assert_eq!(
            rating_of("[safe]: park, smile"),
            (Some("safe"), "park, smile".to_owned())
        );
        assert_eq!(
            rating_of("park, smile"),
            (None, "park, smile".to_owned()),
            "unrated: the switch decides"
        );
        let on = json!({ "nsfw": true });
        assert_eq!(rated(&on, None), NO_MINORS);
        assert_eq!(
            rated(&json!({ "nsfw": false }), None),
            SFW,
            "off: nothing sexual"
        );
        assert_eq!(
            rate(Some("explicit"), "bed".into(), &on, None),
            ("explicit", "nsfw, explicit, bed".into(), NO_MINORS.into())
        );
        assert_eq!(
            rate(Some("safe"), "park".into(), &on, None),
            ("safe", "park".into(), SFW.into()),
            "a quiet scene stays dressed"
        );
        assert_eq!(
            rate(None, "park".into(), &json!({ "nsfw": false }), None).0,
            "safe"
        );
    }

    fn card(data: Value) -> Record {
        Record {
            id: "c".into(),
            name: "Rebecca".into(),
            favorite: false,
            avatar: None,
            data: sqlx::types::Json(data),
            created_at: 0,
            updated_at: 0,
            last_used_at: None,
            uses: 0,
            tags: sqlx::types::Json(json!([])),
        }
    }

    #[test]
    fn nsfw_ceiling_of_a_chat_caps_its_pictures() {
        let on = json!({ "nsfw": true, "writer": "writer", "comfy_model": "pony" });
        let chat = for_chat(
            &on,
            &json!({ "nsfw_ceiling": "suggestive", "writer": "tool", "comfy_model": null }),
        );
        assert_eq!(
            (chat["writer"].as_str(), chat["comfy_model"].as_str()),
            (Some("tool"), Some("pony")),
            "the chat's own over the person's; null keeps theirs"
        );
        assert_eq!(
            rate(Some("explicit"), "bed".into(), &chat, None).0,
            "suggestive",
            "never past the ceiling"
        );
        assert!(
            rate(None, "bed".into(), &chat, None).2.contains("nude"),
            "unrated: still no nudity"
        );
        assert_eq!(
            rate(Some("explicit"), "bed".into(), &on, None).0,
            "explicit",
            "no ceiling: the story decides"
        );
        let pony = json!({ "nsfw": true, "style": "Pony", "styles": [{ "name": "Pony", "prefix": "score_9", "explicit": "rating_explicit" }] });
        assert_eq!(
            rate(Some("explicit"), "bed".into(), &pony, None).1,
            "rating_explicit, bed",
            "the style's own rating words"
        );
        assert_eq!(
            rate(Some("suggestive"), "bed".into(), &pony, None).1,
            "suggestive, bed",
            "none of its own: the common ones"
        );
        assert_eq!(
            for_chat(&on, &json!({ "nsfw_ceiling": "safe" }))["nsfw"],
            false,
            "safe: NSFW off in that chat"
        );
        assert_eq!(for_chat(&on, &Value::Null), on);
    }

    #[test]
    fn a_cards_art_is_its_choice_else_its_tags_and_your_words_win() {
        let s = defaults();
        let tagged = card(json!({ "tags": ["anime"] }));
        assert_eq!(card_art(&s, Some(&tagged)).1, "tags");
        assert!(card_art(&s, Some(&tagged))
            .0
            .is_some_and(|(p, _)| p.starts_with("anime")));
        let chose = card(json!({ "tags": ["anime"], "art": "photo" }));
        assert!(
            card_art(&s, Some(&chose))
                .0
                .is_some_and(|(p, _)| p.starts_with("photo")),
            "the card's choice over its tags"
        );
        assert_eq!(
            card_art(&s, Some(&card(json!({ "tags": ["anime"], "art": "none" })))),
            (None, "card")
        );
        let mut yours = s.clone();
        yours["prefix"] = json!("anime, {prompt}");
        assert_eq!(
            card_art(&yours, Some(&chose)),
            (None, "yours"),
            "your words first"
        );
    }

    #[test]
    fn a_picture_draws_with_its_kinds_model_and_workflow_else_its_cards() {
        let s = json!({ "comfy_model": "pony", "models": { "background": "scenery-xl" }, "workflows": { "auto": "FAST" } });
        let rebecca = card(json!({ "image_model": "illustrious", "workflow": "HERS" }));
        assert_eq!(
            model_for(&s, Some("background"), Some(&rebecca)),
            "scenery-xl",
            "the kind's first"
        );
        assert_eq!(
            model_for(&s, Some("face"), Some(&rebecca)),
            "illustrious",
            "then the card's"
        );
        assert_eq!(model_for(&s, Some("face"), None), "pony");
        let by_art = json!({ "comfy_model": "pony", "art_models": { "photo": "realvis" } });
        assert_eq!(
            model_for(
                &by_art,
                Some("face"),
                Some(&card(json!({ "tags": ["realistic"] })))
            ),
            "realvis",
            "a photo card: the photo checkpoint"
        );
        assert_eq!(
            model_for(
                &by_art,
                Some("face"),
                Some(&card(json!({ "tags": ["anime"] })))
            ),
            "pony",
            "no anime one set: the person's"
        );
        assert_eq!(
            drawn_with(&s, Some("auto"), Some(&rebecca)),
            ("FAST", "kind")
        );
        assert_eq!(
            drawn_with(&s, Some("face"), Some(&rebecca)),
            ("HERS", "card")
        );
        assert_eq!(drawn_with(&s, Some("face"), None).1, "vesper");
    }

    #[test]
    fn a_subject_in_another_language_is_written_first_and_the_moment_is_the_last_lines() {
        assert!(reads_as_english("a cat on a red sofa") && reads_as_english("Eiffel tower"));
        assert!(
            !reads_as_english("tú en la playa")
                && !reads_as_english("para que vea donde estas ahora")
        );
        assert_eq!(the_moment("Jodie: Hi.\nRebecca: *She laughs.* She throws the ball! Then she runs to the door."), "She throws the ball! Then she runs to the door.");
        assert_eq!(the_moment(""), "");
        let mut s = defaults();
        s["styles"] = json!([{ "name": "Pony", "prefix": "score_9", "negative": "" }]);
        s["style"] = json!("Pony");
        let from: Vec<String> = sources("park", &s, "1girl")
            .as_array()
            .unwrap()
            .iter()
            .map(|p| p["from"].as_str().unwrap().to_owned())
            .collect();
        assert_eq!(from, ["style", "prefix", "card", "writer"]);
    }

    #[test]
    fn each_kind_of_picture_draws_with_its_own_workflow_else_the_general_one() {
        let s = json!({ "engine": "workflow", "workflow": "MINE", "workflows": { "face": "FACE", "me": "  " } });
        assert_eq!(workflow_for(&s, Some("face")), ("FACE", "kind"));
        assert_eq!(
            workflow_for(&s, Some("me")),
            ("MINE", "own"),
            "an empty one is no workflow"
        );
        assert_eq!(workflow_for(&s, None), ("MINE", "own"));
        let vesper =
            json!({ "engine": "comfyui", "workflow": "MINE", "workflows": { "face": "FACE" } });
        assert_eq!(
            workflow_for(&vesper, Some("face")),
            ("FACE", "kind"),
            "a kind's own, whatever the engine"
        );
        assert_eq!(workflow_for(&vesper, Some("you")).1, "vesper");
    }

    #[test]
    fn the_models_offered_are_those_of_the_node_that_takes_model() {
        assert_eq!(
            model_input(DEFAULT_WORKFLOW),
            Some(("CheckpointLoaderSimple".into(), "ckpt_name".into()))
        );
        let unet = r#"{ "7": { "class_type": "UNETLoader", "inputs": { "unet_name": "%model%", "weight_dtype": "default" } } }"#;
        assert_eq!(
            model_input(unet),
            Some(("UNETLoader".into(), "unet_name".into()))
        );
        assert_eq!(
            model_input(
                r#"{ "1": { "class_type": "CheckpointLoaderSimple", "inputs": { "ckpt_name": "a.safetensors" } } }"#
            ),
            None
        );
        let old = json!({ "CheckpointLoaderSimple": { "input": { "required": { "ckpt_name": [["Pony/a.safetensors", "b.safetensors"], {}] } } } });
        assert_eq!(
            choices(&old, "CheckpointLoaderSimple", "ckpt_name"),
            ["Pony/a.safetensors", "b.safetensors"]
        );
        let combo = json!({ "UNETLoader": { "input": { "required": { "unet_name": ["COMBO", { "options": ["flux.safetensors"] }] } } } });
        assert_eq!(
            choices(&combo, "UNETLoader", "unet_name"),
            ["flux.safetensors"]
        );
    }

    #[test]
    fn nsfw_undressing_needs_consent_and_an_edit_has_its_own_workflow() {
        let s = defaults();
        assert_eq!(
            workflow_for(&s, Some("edit")),
            (EDIT_WORKFLOW, "vesper"),
            "never the drawing workflow"
        );
        let values: Vec<(String, Value)> = [
            "image",
            "prompt",
            "negative_prompt",
            "edit_unet",
            "edit_clip",
            "edit_vae",
        ]
        .iter()
        .map(|k| (k.to_string(), json!("x")))
        .chain([
            ("seed".to_string(), json!(7)),
            ("edit_steps".to_string(), json!(25)),
        ])
        .collect();
        let w = fill(EDIT_WORKFLOW, &values).expect("fills");
        assert_eq!(
            (
                w["6"]["inputs"]["latent_image"][0].as_str(),
                w["5"]["inputs"]["images.image_1"][0].as_str()
            ),
            (Some("5"), Some("4")),
            "the picture's own latent is changed"
        );
        assert!(
            undressing("take off her clothes, naked")
                && undressing("en lencería roja")
                && undressing("desnuda")
        );
        assert!(
            !undressing("a red kimono, smiling")
                && !undressing("brave and strong")
                && !undressing("striped shirt")
        );
    }

    #[test]
    fn a_brushed_change_keeps_everything_outside_the_mask() {
        let values: Vec<(String, Value)> = [
            "image",
            "mask",
            "prompt",
            "negative_prompt",
            "model",
            "sampler",
            "scheduler",
        ]
        .iter()
        .map(|k| (k.to_string(), json!("x")))
        .chain([
            ("seed".to_string(), json!(1)),
            ("steps".to_string(), json!(20)),
            ("scale".to_string(), json!(7.0)),
            ("denoise".to_string(), json!(0.75)),
        ])
        .collect();
        let w = fill(INPAINT_WORKFLOW, &values).expect("fills");
        assert_eq!(
            w["9"]["inputs"]["destination"][0], "2",
            "drawn over the original"
        );
        assert_eq!(
            (
                w["9"]["inputs"]["mask"][0].as_str(),
                w["11"]["inputs"]["mask"][0].as_str()
            ),
            (Some("3"), Some("3")),
            "one mask for what is drawn and what is kept"
        );
        assert_eq!(
            w["7"]["inputs"]["latent_image"][0], "11",
            "from the picture itself, noised where painted"
        );
        assert!(
            placeholders(INPAINT_WORKFLOW)
                .iter()
                .all(|p| values.iter().any(|(k, _)| k == p)),
            "every placeholder filled"
        );
    }

    #[test]
    fn a_masked_edit_puts_only_the_painted_part_back() {
        let values: Vec<(String, Value)> = [
            "image",
            "prompt",
            "negative_prompt",
            "edit_unet",
            "edit_clip",
            "edit_vae",
        ]
        .iter()
        .map(|k| (k.to_string(), json!("x")))
        .chain([
            ("seed".to_string(), json!(1)),
            ("edit_steps".to_string(), json!(4)),
        ])
        .collect();
        let mut g = fill(EDIT_WORKFLOW, &values).unwrap();
        masked(&mut g, "m.png").expect("its LoadImage and SaveImage");
        assert_eq!(
            g["8"]["inputs"]["images"],
            json!(["904", 0]),
            "what is saved: the original with the part"
        );
        assert_eq!(
            (
                g["904"]["inputs"]["destination"][0].as_str(),
                g["903"]["inputs"]["image"][0].as_str()
            ),
            (Some("4"), Some("7")),
            "the editor's picture over the original"
        );
        assert_eq!(
            g["903"]["inputs"]["width"],
            json!(["902", 0]),
            "sized back to the original's"
        );
    }

    #[test]
    fn a_workflow_from_comfyui_gets_its_placeholders_back() {
        let shown = fill(DEFAULT_WORKFLOW, &sample_values(&json!({ "comfy_model": "pony.safetensors", "sampler": "euler", "scheduler": "normal" }))).unwrap();
        assert_eq!(
            shown["5"]["inputs"]["seed"], 1,
            "numbers are numbers in ComfyUI"
        );
        let mut back = shown.clone();
        back["5"]["inputs"]["steps"] = json!(40);
        with_placeholders(&mut back);
        let text = back.to_string();
        for p in [
            "seed",
            "steps",
            "scale",
            "sampler",
            "scheduler",
            "width",
            "height",
            "model",
            "prompt",
            "negative_prompt",
        ] {
            assert!(placeholders(&text).contains(&p.to_owned()), "{p} in {text}");
        }
        assert_eq!(
            back["5"]["inputs"]["model"],
            json!(["1", 0]),
            "links stay links"
        );
        assert_eq!(back["7"]["inputs"]["filename_prefix"], "vesper");
        // Through a conditioning node: the text behind it is still the prompt.
        let mut wired = json!({
            "1": { "class_type": "CLIPTextEncode", "inputs": { "text": "a cat", "clip": ["9", 1] } },
            "2": { "class_type": "ConditioningCombine", "inputs": { "conditioning_1": ["1", 0], "conditioning_2": ["1", 0] } },
            "3": { "class_type": "KSampler", "inputs": { "positive": ["2", 0], "negative": ["1", 0], "seed": 5 } },
        });
        with_placeholders(&mut wired);
        assert_eq!(wired["1"]["inputs"]["text"], "%prompt%");
        assert_eq!(wired["3"]["inputs"]["seed"], "%seed%");
    }

    #[test]
    fn placeholders_are_filled_as_values() {
        let wf = fill(
            DEFAULT_WORKFLOW,
            &[
                ("prompt".into(), json!("a \"red\" fox")),
                ("width".into(), json!(832)),
                ("seed".into(), json!(7)),
            ],
        )
        .unwrap();
        assert_eq!(wf["2"]["inputs"]["text"], "a \"red\" fox", "text escaped");
        assert_eq!(wf["4"]["inputs"]["width"], 832, "a number stays a number");
        assert_eq!(wf["5"]["inputs"]["seed"], 7);
        assert_eq!(
            wf["4"]["inputs"]["height"], "%height%",
            "one not given stays"
        );
        assert!(placeholders(DEFAULT_WORKFLOW).contains(&"negative_prompt".to_owned()));
        assert!(fill("{ broken", &[]).is_err());
    }

    #[test]
    fn the_background_removal_workflow_keeps_the_original_rgb_and_adds_the_matte_alpha() {
        let values = vec![
            ("image".into(), json!("a.png")),
            ("bg_model".into(), json!("isnet-anime: anime illustrations")),
            ("bg_provider".into(), json!("CPU")),
        ];
        let w = fill(REMOVE_BACKGROUND_WORKFLOW, &values).expect("fills");
        assert_eq!(
            w["3"]["inputs"]["image"],
            json!(["2", 0]),
            "the picture is the one loaded"
        );
        assert_eq!(
            w["4"]["inputs"]["image"],
            json!(["2", 0]),
            "the RGB comes from the original picture, not from the matte"
        );
        assert_eq!(
            w["6"]["inputs"]["mask"],
            json!(["3", 1]),
            "ImageRemoveBackground+'s mask is the background, so it is inverted"
        );
        assert_eq!(
            w["4"]["inputs"]["alpha"],
            json!(["6", 0]),
            "the alpha comes from the inverted mask"
        );
        assert_eq!(
            w["5"]["inputs"]["images"],
            json!(["4", 0]),
            "what is saved is the joined RGBA"
        );
        assert!(
            placeholders(REMOVE_BACKGROUND_WORKFLOW)
                .iter()
                .all(|p| values.iter().any(|(k, _)| k == p)),
            "every placeholder filled"
        );
    }

    #[test]
    fn sprite_pack_zip_is_a_valid_store_archive() {
        let zip = zip_store(vec![
            ("joy.png".into(), vec![1, 2, 3]),
            ("manifest.json".into(), b"{}".to_vec()),
        ]);
        assert!(zip.starts_with(&[0x50, 0x4b]));
        assert!(zip.windows(4).any(|w| w == &[0x50, 0x4b, 0x05, 0x06]));
    }

    #[test]
    fn picture_routes_accept_the_transparent_flag() {
        let draw: Draw =
            serde_json::from_value(json!({ "prompt": "x", "transparent": true })).expect("draw");
        assert_eq!(draw.transparent, Some(true));

        let edit: EditAsk =
            serde_json::from_value(json!({ "character": "c", "change": "x", "transparent": true }))
                .expect("edit");
        assert_eq!(edit.transparent, Some(true));

        let inpaint: InpaintAsk = serde_json::from_value(
            json!({ "file": "f", "mask": "m", "prompt": "p", "transparent": true }),
        )
        .expect("inpaint");
        assert_eq!(inpaint.transparent, Some(true));
    }

    #[test]
    fn a_prompt_is_composed_like_sillytavern() {
        let mut s = defaults();
        s["prefix"] = json!("best quality, {prompt}");
        assert_eq!(
            compose("pink hair", "you", &s, "1girl, purple eyes", "joy"),
            "best quality, 1girl, purple eyes, full body portrait, pink hair, joy expression"
        );
        assert_eq!(
            compose("a forest", "background", &s, "1girl", "joy"),
            "best quality, scenery, landscape, no humans, a forest",
            "no character in a background"
        );
        s["styles"] = json!([{ "name": "anime", "prefix": "anime lineart", "negative": "photo" }]);
        s["style"] = json!("anime");
        assert!(compose("cat", "free", &s, "", "").starts_with("anime lineart, best quality, cat"));
        assert_eq!(
            negative(&s, "extra arms"),
            "lowres, bad anatomy, bad hands, watermark, text, signature, photo, extra arms"
        );
        assert_eq!(
            art_from("Female, Anime, Neptunia", "lilac hair").map(|a| a.0),
            Some("anime style, anime coloring")
        );
        assert_eq!(
            art_from("Celebrity, Realistic", "").map(|a| a.0),
            Some("photorealistic, photo")
        );
        assert_eq!(
            art_from("Anime", "anime screencap, pink hair"),
            None,
            "its looks say it already"
        );
        assert_eq!(art_from("Fantasy, OC", ""), None);
        assert!(
            compose("cat", "free", &with_card_art(&s, None), "", "").starts_with("anime lineart"),
            "a picked style wins"
        );
        assert!(
            instruction("last", "Ann", "Kaz", false)
                .contains("what they wear now (what the story changed stays changed)"),
            "the reply drawn as the story left it"
        );
        assert_eq!(
            art_from(
                "Realistic, MILF",
                "lilac hair, best quality, masterpiece, anime, {prompt}, lowres"
            ),
            None,
            "the person's own prefix wins over the card"
        );
        assert_eq!(size_of("face", &s), (832, 1216));
        assert_eq!(size_of("background", &s), (1216, 704));
        assert_eq!(
            one_line("\"pink hair,\nblue eyes\"\n"),
            "pink hair, blue eyes"
        );
        assert_eq!(one_line("sunset, golden hour."), "sunset, golden hour");
        let mut forgot = defaults();
        forgot["prefix"] = json!("best quality, explicit {prompt}");
        assert_eq!(
            compose("cat", "free", &forgot, "", ""),
            "best quality, explicit, cat",
            "a forgotten comma before {{prompt}}"
        );
        forgot["prefix"] = json!("(masterpiece:1.2), {prompt}, 4k");
        assert_eq!(
            compose("cat", "free", &forgot, "", ""),
            "(masterpiece:1.2), cat, 4k"
        );
        assert_eq!(
            without_name("Rebecca: *she laughs*", "Rebecca"),
            "*she laughs*"
        );
        assert_eq!(without_name("Rebeccas laugh", "Rebecca"), "Rebeccas laugh");
        assert!(
            reads_as_tags("1girl, green hair, red bikini, beach, sunset"),
            "tags go as they are"
        );
        assert!(!reads_as_tags("*se queda mirando tu respuesta en silencio, parpadeando con incredulidad* —\"¡Perdón otra vez?!\""), "roleplay prose is turned into tags");
        assert!(!reads_as_tags("She walks to the door, opens it slowly and looks outside at the rain falling on the empty street"));
    }
}
