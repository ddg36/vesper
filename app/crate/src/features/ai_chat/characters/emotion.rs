// The visual novel's director, read by a local model (the one the person
// listed for Pi, no thinking): what a character's reply feels (the sprite),
// and the scene around it (weather, place, a jump in time, the music); three
// replies the person could choose next; and each chat's last mood (the chat
// list's dots). Nothing here is needed to chat: without a local model the
// page reads the words itself.
// Routes: POST /api/ai-chat/emotion { text, labels } → { emotion },
// POST /api/ai-chat/scene { text, labels } → { emotion, weather, place, time_skip, music, time, wearing },
// POST /api/ai-chat/choices { text, name, user } → { choices: [3] },
// GET /api/ai-chat/moods → { chat id: mood }.

use std::collections::HashMap;
use std::time::Duration;

use axum::extract::State;
use axum::http::StatusCode;
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};

use super::only_the_app;
use crate::api::ApiError;
use crate::core::sessions::Caller;
use crate::state::AppState;

const PROMPT: &str = "You label the emotion a character shows in one reply of a role-play. Answer with exactly one word from this list, nothing else: ";
pub const WEATHERS: &[&str] = &["none", "rain", "snow", "petals", "sparks", "fog", "storm"];
pub const MUSICS: &[&str] = &[
    "calm", "happy", "sad", "tense", "romantic", "mystery", "epic",
];
pub const TIMES: &[&str] = &["dawn", "morning", "noon", "afternoon", "evening", "night"];
const TIMEOUT: Duration = Duration::from_secs(45);

#[derive(Deserialize)]
pub struct Ask {
    text: String,
    labels: Vec<String>,
}

/// The first of `labels` the answer names as a word.
pub fn pick<'a>(answer: &str, labels: &'a [String]) -> Option<&'a String> {
    let words: Vec<String> = answer
        .to_lowercase()
        .split(|c: char| !c.is_alphanumeric() && c != '_' && c != '-')
        .map(str::to_owned)
        .collect();
    words
        .iter()
        .find_map(|w| labels.iter().find(|l| l.to_lowercase() == *w))
}

fn asked(ask: Ask) -> Result<(String, Vec<String>), ApiError> {
    let labels: Vec<String> = ask
        .labels
        .into_iter()
        .filter(|l| !l.is_empty() && l.len() <= 40)
        .take(60)
        .collect();
    if labels.is_empty() || ask.text.trim().is_empty() {
        return Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            "emotion.bad_request",
        ));
    }
    Ok((
        crate::core::truncate_chars(ask.text.trim(), 4000).to_owned(),
        labels,
    ))
}

pub async fn read(
    State(state): State<AppState>,
    caller: Caller,
    Json(ask): Json<Ask>,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    let (text, labels) = asked(ask)?;
    let system = format!("{PROMPT}{}.", labels.join(", "));
    let emotion =
        match crate::llm::complete_local(&state.pi.agent_dir(), &system, &text, TIMEOUT).await {
            Ok((answer, _)) => pick(&answer, &labels).cloned(),
            Err(_) => None,
        };
    Ok(Json(json!({ "emotion": emotion })))
}

/// The director's answer, each field checked: an unknown value is left out.
pub fn scene_of(answer: &str, labels: &[String]) -> Value {
    let body = match (answer.find('{'), answer.rfind('}')) {
        (Some(a), Some(b)) if a < b => {
            serde_json::from_str::<Value>(&answer[a..=b]).unwrap_or(Value::Null)
        }
        _ => Value::Null,
    };
    let one_of = |key: &str, list: &[&str]| {
        body[key]
            .as_str()
            .map(str::to_lowercase)
            .filter(|v| list.contains(&v.as_str()))
    };
    let emotion = body["emotion"]
        .as_str()
        .and_then(|e| pick(e, labels))
        .or_else(|| pick(answer, labels));
    let place = body["place"]
        .as_str()
        .map(|p| crate::core::truncate_chars(p.trim(), 80).to_owned())
        .filter(|p| !p.is_empty());
    json!({
        "emotion": emotion,
        "weather": one_of("weather", WEATHERS),
        "place": place,
        "time_skip": body["time_skip"].as_bool().unwrap_or(false),
        "music": one_of("music", MUSICS),
        // The scene kept with the chat: the time of day, what the character wears now (pictures read it).
        "time": one_of("time", TIMES),
        "wearing": body["wearing"].as_str().map(|w| crate::core::truncate_chars(w.trim(), 60).to_owned()).filter(|w| !w.is_empty()),
    })
}

pub async fn scene(
    State(state): State<AppState>,
    caller: Caller,
    Json(ask): Json<Ask>,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    let (text, labels) = asked(ask)?;
    let system = format!(
        "You direct the scene of a role-play. Read one reply and answer with JSON only, no other text: \
         {{\"emotion\": the character's emotion, one of [{}], \"weather\": one of [{}], \
         \"place\": where it happens now in 2-5 words in the reply's language, or \"\", \
         \"time_skip\": true when the reply jumps ahead in time, \"music\": one of [{}], \
         \"time\": the time of day if the reply says or shows it, one of [{}], or \"\", \
         \"wearing\": what the character wears now if the reply says it, 2-8 English words, or \"\"}}",
        labels.join(", "), WEATHERS.join(", "), MUSICS.join(", "), TIMES.join(", "),
    );
    Ok(Json(
        match crate::llm::complete_local(&state.pi.agent_dir(), &system, &text, TIMEOUT).await {
            Ok((answer, _)) => scene_of(&answer, &labels),
            Err(_) => json!({ "emotion": null }),
        },
    ))
}

#[derive(Deserialize)]
pub struct ChoicesAsk {
    text: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    user: String,
}

/// Up to three lines of an answer, without numbers, bullets or quotes.
pub fn choices_of(answer: &str) -> Vec<String> {
    answer
        .lines()
        .map(|l| {
            let l = l
                .trim()
                .trim_start_matches(|c: char| c.is_ascii_digit())
                .trim_start_matches(['.', ')'])
                .trim_start();
            // A bullet, never an action's asterisk (`*bows*`).
            let l = l
                .strip_prefix("- ")
                .or_else(|| l.strip_prefix("• "))
                .or_else(|| l.strip_prefix("* "))
                .unwrap_or(l);
            l.trim().trim_matches('"').trim()
        })
        .filter(|l| !l.is_empty() && l.chars().count() <= 200)
        .take(3)
        .map(str::to_owned)
        .collect()
}

pub async fn choices(
    State(state): State<AppState>,
    caller: Caller,
    Json(ask): Json<ChoicesAsk>,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    if ask.text.trim().is_empty() {
        return Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            "emotion.bad_request",
        ));
    }
    let user = if ask.user.trim().is_empty() {
        "the person"
    } else {
        ask.user.trim()
    };
    let name = if ask.name.trim().is_empty() {
        "the character"
    } else {
        ask.name.trim()
    };
    let system = format!(
        "You suggest what {user} could say or do next in a role-play, answering {name}'s last message. \
         Write exactly three different short replies: a kind one, a bold one, a funny one. \
         One per line, no numbers, no quotes, at most 20 words each, written as {user} in the message's language. \
         Actions go between *asterisks*."
    );
    let text = crate::core::truncate_chars(ask.text.trim(), 4000);
    let list = match crate::llm::complete_local(&state.pi.agent_dir(), &system, text, TIMEOUT).await
    {
        Ok((answer, _)) => choices_of(&answer),
        Err(_) => vec![],
    };
    Ok(Json(json!({ "choices": list })))
}

/// Impersonate (SillyTavern's): the person's next message, written by the local model from the last lines.
pub async fn impersonate(
    State(state): State<AppState>,
    caller: Caller,
    Json(ask): Json<ChoicesAsk>,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    if ask.text.trim().is_empty() {
        return Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            "emotion.bad_request",
        ));
    }
    let user = if ask.user.trim().is_empty() {
        "the person"
    } else {
        ask.user.trim()
    };
    let system = format!(
        "Write {user}'s next message in this conversation, as {user} would, in the language they write in. \
         Only the message itself: no name tag, no quotes around it, no options. Actions go between *asterisks*."
    );
    let text = crate::core::truncate_chars(ask.text.trim(), 6000);
    let answer = crate::llm::complete_local(&state.pi.agent_dir(), &system, text, TIMEOUT)
        .await
        .map(|(a, _)| a)
        .unwrap_or_default();
    Ok(Json(
        json!({ "text": super::minds::untagged(&answer, user) }),
    ))
}

/// Each character chat's last mood (the visual novel keeps it in the chat's binding).
pub async fn moods(
    State(state): State<AppState>,
    caller: Caller,
) -> Result<Json<HashMap<String, String>>, ApiError> {
    only_the_app(&caller)?;
    let rows: Vec<(String, String)> = sqlx::query_as(
        "SELECT chat_id, json_extract(data, '$.mood') FROM chat_characters WHERE user_id = ? AND json_extract(data, '$.mood') IS NOT NULL",
    )
    .bind(caller.user_id)
    .fetch_all(&state.db)
    .await?;
    Ok(Json(rows.into_iter().collect()))
}

/// The local models the director, captions and picture prompts use: each one's state, which goes first.
pub async fn local_models(
    State(state): State<AppState>,
    caller: Caller,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    Ok(Json(
        json!({ "models": crate::llm::status(&state.pi.agent_dir()).await }),
    ))
}

#[derive(Deserialize)]
pub struct Pick {
    #[serde(default)]
    id: String,
}

/// The person's pick among them (empty: none, the first that answers).
pub async fn pick_local_model(
    State(state): State<AppState>,
    caller: Caller,
    Json(pick): Json<Pick>,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    let home = state.pi.agent_dir();
    if !pick.id.is_empty()
        && !crate::llm::local_models(&home)
            .iter()
            .any(|(_, id)| *id == pick.id)
    {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "llm.unknown_model"));
    }
    crate::llm::set_preferred(&home, &pick.id)
        .map_err(|e| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    Ok(Json(json!({ "models": crate::llm::status(&home).await })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_answer_names_one_of_the_labels() {
        let labels = vec![
            "joy".to_owned(),
            "annoyance".to_owned(),
            "surprise".to_owned(),
        ];
        assert_eq!(
            pick("Surprise", &labels).map(String::as_str),
            Some("surprise")
        );
        assert_eq!(
            pick("**annoyance**.", &labels).map(String::as_str),
            Some("annoyance")
        );
        assert_eq!(
            pick("She feels joyful", &labels),
            None,
            "a word of the list, not a part of one"
        );
        assert_eq!(pick("", &labels), None);
    }

    #[test]
    fn the_scene_keeps_only_known_values() {
        let labels = vec!["joy".to_owned(), "fear".to_owned()];
        let s = scene_of("Sure!\n```json\n{\"emotion\": \"Fear\", \"weather\": \"rain\", \"place\": \" El bosque \", \"time_skip\": true, \"music\": \"dubstep\"}\n```", &labels);
        assert_eq!(
            s,
            json!({ "emotion": "fear", "weather": "rain", "place": "El bosque", "time_skip": true, "music": null, "time": null, "wearing": null })
        );
        let dressed = scene_of(
            "{\"emotion\": \"joy\", \"time\": \"Night\", \"wearing\": \" a red kimono \"}",
            &labels,
        );
        assert_eq!(
            (dressed["time"].as_str(), dressed["wearing"].as_str()),
            (Some("night"), Some("a red kimono"))
        );
        let broken = scene_of("joy, I think", &labels);
        assert_eq!(
            (
                broken["emotion"].as_str(),
                broken["weather"].is_null(),
                broken["time_skip"].as_bool()
            ),
            (Some("joy"), true, Some(false)),
            "no JSON: the emotion still"
        );
    }

    #[test]
    fn three_clean_choices() {
        let list =
            choices_of("1. \"Hello there!\"\n- *bows* My lady.\n\n• Got any pudding?\n4. One more");
        assert_eq!(
            list,
            vec!["Hello there!", "*bows* My lady.", "Got any pudding?"]
        );
    }
}
