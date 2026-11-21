// Separate minds: a group whose members each have their own Pi. Every member
// plays in a chat of its own — hidden from the list, bound to that character
// alone, so its Pi has the card's prompt and its own memory — and the
// group's chat is the stage: what each one says (and what the person says)
// is written there by vesper's extension, the stage's own Pi never answers.
// A member's turn: what was said since it last spoke goes to its Pi as one
// message; its reply streams to the page and is written on the stage.
// Routes: POST /api/ai-chat/chats/:id/minds/say { role, id?, name, text },
// POST /api/ai-chat/chats/:id/minds/turn { speaker, prompt } (events
// `mind_live` { chat_id, speaker, text, thinking }, `mind_done` { chat_id,
// speaker, text }, `mind_failed`), GET /api/ai-chat/chats/:id/minds.

use std::time::{Duration, Instant};

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};

use super::binding::{self, BindingBody};
use super::library::{self, Kind};
use super::only_the_app;
use crate::api::ApiError;
use crate::core::chats;
use crate::core::sessions::Caller;
use crate::features::ai_chat::chat::bridge;
use crate::pi::{control, Lane};
use crate::state::AppState;

/// A reply may think for a long while on a local model.
const TURN_TIMEOUT: Duration = Duration::from_secs(20 * 60);

fn pi_error(e: impl std::fmt::Display) -> ApiError {
    ApiError::new(StatusCode::BAD_GATEWAY, format!("minds.pi: {e}"))
}

/// The text of a Pi message (its text blocks, or its thinking).
pub fn text_of(message: &Value, kind: &str) -> String {
    match &message["content"] {
        Value::String(s) if kind == "text" => s.clone(),
        Value::Array(blocks) => blocks
            .iter()
            .filter(|b| b["type"] == kind)
            .filter_map(|b| b[kind].as_str().or_else(|| b["text"].as_str()))
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    }
}

/// A reply without the name tag a model copies from the lines it heard ("[Aqua]: ", "Aqua: ", "**Aqua:**").
pub fn untagged(reply: &str, name: &str) -> String {
    let text = reply.trim();
    let lower = text.to_lowercase();
    let name = name.to_lowercase();
    for open in ["[", "**", ""] {
        let Some(rest) = lower
            .strip_prefix(open)
            .and_then(|r| r.strip_prefix(name.as_str()))
        else {
            continue;
        };
        let rest = rest.strip_prefix(" (you)").unwrap_or(rest);
        let close = ["]:", ":**", "**:", ":"]
            .iter()
            .find(|c| rest.starts_with(*c));
        if let Some(close) = close {
            let cut = text.len() - rest.len() + close.len();
            return text[cut..].trim().to_owned();
        }
    }
    text.to_owned()
}

/// The chat's Pi, running the chat's own session.
async fn lane_of(
    state: &AppState,
    user_id: i64,
    chat_id: &str,
) -> Result<std::sync::Arc<Lane>, ApiError> {
    let lane = state
        .pi
        .lane(user_id, Some(chat_id))
        .await
        .map_err(pi_error)?;
    bridge::ensure_session(&state.db, &lane, chat_id, &state.pi.agent_dir())
        .await
        .map_err(pi_error)?;
    Ok(lane)
}

/// A line written on the stage (the person's, or a member's reply).
async fn write(state: &AppState, user_id: i64, stage: &str, line: Value) -> Result<(), ApiError> {
    let lane = lane_of(state, user_id, stage).await?;
    control::run(&lane, "character-said", line, Duration::from_secs(30))
        .await
        .map_err(pi_error)?;
    Ok(())
}

#[derive(Deserialize)]
pub struct Say {
    #[serde(default)]
    role: String,
    #[serde(default)]
    id: Option<String>,
    #[serde(default)]
    name: String,
    text: String,
}

pub async fn say(
    State(state): State<AppState>,
    caller: Caller,
    Path(chat_id): Path<String>,
    Json(body): Json<Say>,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    if !chats::owned(&state.db, caller.user_id, &chat_id).await? {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "chat.not_found"));
    }
    if body.text.trim().is_empty() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "minds.empty"));
    }
    let role = match body.role.as_str() {
        "user" => "user",
        "narrator" => "narrator",
        _ => "assistant",
    };
    // `speaker`, not `id`: the control channel keeps `id` for itself.
    write(
        &state,
        caller.user_id,
        &chat_id,
        json!({ "role": role, "speaker": body.id, "name": body.name, "text": body.text }),
    )
    .await?;
    Ok(Json(json!({ "said": true })))
}

/// The member's own chat (made the first time): bound to it alone, with the
/// stage's persona, lorebook, language, scenario and note; hidden (`mind_of`).
/// The scene a member's own Pi plays in (its scenario, in place of the card's): the group's, who is
/// in it, and how the others' lines come — so it plays the group, never its card's scene alone.
pub fn group_scene(scenario: &str, member: &str, others: &[String], person: &str) -> String {
    let mut people = others.to_vec();
    people.push(person.to_owned());
    let last = people.pop().unwrap_or_default();
    let with = if people.is_empty() {
        last
    } else {
        format!("{} and {last}", people.join(", "))
    };
    let rules = format!(
        "A group chat: {member} is with {with}. What the others say comes as \"[Name]: text\" ({person} is the person; \"[Narrator]\" sets the scene). \
         Write only {member}'s next reply, in the language the chat is in, with no name tag; never write for the others."
    );
    if scenario.trim().is_empty() {
        rules
    } else {
        format!("{}\n\n{rules}", scenario.trim())
    }
}

async fn mind_chat(
    state: &AppState,
    user_id: i64,
    stage_id: &str,
    group: &library::Record,
    member_id: &str,
) -> Result<String, ApiError> {
    let db = &state.db;
    let group_name = &group.name;
    let stage = binding::load(db, user_id, stage_id)
        .await?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "chat.not_found"))?;
    let member = library::get_record(db, Kind::Character, user_id, member_id)
        .await?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "character.not_found"))?;
    let mut others = vec![];
    for m in group.data.0["members"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|m| m["id"].as_str())
        .filter(|id| *id != member_id)
    {
        if let Some(c) = library::get_record(db, Kind::Character, user_id, m).await? {
            others.push(c.name);
        }
    }
    let personas = library::list_records(db, Kind::Persona, user_id).await?;
    let person = match binding::persona_for(&personas, stage.persona_id.as_deref(), Some(&group.id))
    {
        Some(p) => p.name.clone(),
        None => {
            sqlx::query_as::<_, (String,)>("SELECT name FROM users WHERE id = ?")
                .bind(user_id)
                .fetch_one(db)
                .await?
                .0
        }
    };
    let base = stage.data.0["scenario"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .or(group.data.0["description"].as_str())
        .unwrap_or_default();
    let shared = json!({
        "mind_of": stage_id,
        "language": stage.data.0["language"],
        "scenario": group_scene(base, &member.name, &others, &person),
        "note": stage.data.0["note"],
    });
    let shared: Value = shared
        .as_object()
        .map(|o| {
            Value::Object(
                o.iter()
                    .filter(|(_, v)| !v.is_null())
                    .map(|(k, v)| (k.clone(), v.clone()))
                    .collect(),
            )
        })
        .unwrap_or_default();
    let body = BindingBody {
        character_id: Some(json!(member_id)),
        persona_id: Some(
            stage
                .persona_id
                .as_deref()
                .map_or(Value::Null, |p| json!(p)),
        ),
        world_id: Some(stage.world_id.as_deref().map_or(Value::Null, |w| json!(w))),
        data: Some(shared),
        ..Default::default()
    };
    if let Some(id) = stage.data.0["minds"][member_id].as_str() {
        if chats::owned(db, user_id, id).await? {
            binding::save(db, user_id, id, &body).await?;
            return Ok(id.to_owned());
        }
    }
    let chat = chats::create(db, user_id, &format!("{group_name} · {}", member.name)).await?;
    binding::save(db, user_id, &chat.id, &body).await?;
    let link = BindingBody {
        data: Some(json!({ "minds": { member_id: chat.id } })),
        ..Default::default()
    };
    binding::save(db, user_id, stage_id, &link).await?;
    Ok(chat.id)
}

#[derive(Deserialize)]
pub struct Turn {
    speaker: String,
    prompt: String,
}

pub async fn turn(
    State(state): State<AppState>,
    caller: Caller,
    Path(chat_id): Path<String>,
    Json(body): Json<Turn>,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    let user_id = caller.user_id;
    let stage = binding::load(&state.db, user_id, &chat_id)
        .await?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "chat.not_found"))?;
    let group_id = stage
        .group_id
        .clone()
        .ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "minds.not_a_group"))?;
    let group = library::get_record(&state.db, Kind::Group, user_id, &group_id)
        .await?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "group.not_found"))?;
    let member = group.data.0["members"]
        .as_array()
        .into_iter()
        .flatten()
        .any(|m| m["id"].as_str() == Some(body.speaker.as_str()));
    if !member || body.prompt.trim().is_empty() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "minds.bad_turn"));
    }
    let name = library::get_record(&state.db, Kind::Character, user_id, &body.speaker)
        .await?
        .map(|c| c.name)
        .unwrap_or_default();
    let mind = mind_chat(&state, user_id, &chat_id, &group, &body.speaker).await?;
    let lane = lane_of(&state, user_id, &mind).await?;
    let mut events = lane.process.subscribe();
    lane.process
        .request(
            json!({ "type": "prompt", "message": body.prompt }),
            crate::pi::DEFAULT_TIMEOUT,
        )
        .await
        .map_err(pi_error)?;

    // The reply is followed in the background: the page hears it live, then it goes on the stage.
    let speaker = body.speaker.clone();
    tokio::spawn(async move {
        let started = Instant::now();
        let mut last_live = Instant::now() - Duration::from_secs(1);
        let mut reply = String::new();
        loop {
            let left = TURN_TIMEOUT.saturating_sub(started.elapsed());
            let event = match tokio::time::timeout(left, events.recv()).await {
                Ok(Ok(e)) => e,
                Ok(Err(tokio::sync::broadcast::error::RecvError::Lagged(_))) => continue,
                _ => break,
            };
            lane.touch();
            match event["type"].as_str() {
                Some("message_update")
                    if event["message"]["role"] == "assistant"
                        && last_live.elapsed() > Duration::from_millis(150) =>
                {
                    last_live = Instant::now();
                    state.hub.publish(user_id, json!({ "type": "mind_live", "chat_id": chat_id, "speaker": speaker,
                        "text": text_of(&event["message"], "text"), "thinking": text_of(&event["message"], "thinking") }));
                }
                Some("message_end") if event["message"]["role"] == "assistant" => {
                    let text = text_of(&event["message"], "text");
                    if !text.trim().is_empty() {
                        reply = text;
                    }
                }
                Some("agent_end") => break,
                _ => {}
            }
        }
        let reply = untagged(&reply, &name);
        if reply.is_empty() {
            state.hub.publish(
                user_id,
                json!({ "type": "mind_failed", "chat_id": chat_id, "speaker": speaker }),
            );
            return;
        }
        let written = write(
            &state,
            user_id,
            &chat_id,
            json!({ "role": "assistant", "speaker": speaker, "name": name, "text": reply }),
        )
        .await;
        state.hub.publish(user_id, json!({ "type": if written.is_ok() { "mind_done" } else { "mind_failed" }, "chat_id": chat_id, "speaker": speaker, "text": reply }));
    });
    Ok(Json(json!({ "started": true, "mind": mind })))
}

/// The members' own chats: member id → chat id.
pub async fn list(
    State(state): State<AppState>,
    caller: Caller,
    Path(chat_id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    let stage = binding::load(&state.db, caller.user_id, &chat_id).await?;
    Ok(Json(
        stage
            .map(|b| b.data.0["minds"].clone())
            .filter(Value::is_object)
            .unwrap_or_else(|| json!({})),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_message_text_and_its_thinking() {
        let m = json!({ "role": "assistant", "content": [
            { "type": "thinking", "thinking": "She is scared." },
            { "type": "text", "text": "Eek!" },
            { "type": "text", "text": "A storm!" },
        ] });
        assert_eq!(text_of(&m, "text"), "Eek!\nA storm!");
        assert_eq!(text_of(&m, "thinking"), "She is scared.");
        assert_eq!(text_of(&json!({ "content": "plain" }), "text"), "plain");
    }

    #[test]
    fn a_mind_plays_the_group() {
        let scene = group_scene(
            "A rainy library.",
            "Aqua",
            &["Neptune".into(), "Raven".into()],
            "Kaz",
        );
        assert!(scene
            .starts_with("A rainy library.\n\nA group chat: Aqua is with Neptune, Raven and Kaz."));
        assert!(scene.contains("Write only Aqua's next reply"));
        assert!(
            group_scene("", "Aqua", &[], "Kaz").starts_with("A group chat: Aqua is with Kaz."),
            "no scenario, no others"
        );
    }

    #[test]
    fn the_name_tag_goes() {
        assert_eq!(untagged("[Neptune]: ¡Pudín!", "Neptune"), "¡Pudín!");
        assert_eq!(untagged("Raven: Fine.", "Raven"), "Fine.");
        assert_eq!(untagged("**Aqua:** Worship me!", "Aqua"), "Worship me!");
        assert_eq!(untagged("[Aqua (you)]: Hi", "Aqua"), "Hi");
        assert_eq!(
            untagged("*Raven sighs.* Fine.", "Raven"),
            "*Raven sighs.* Fine.",
            "an action stays"
        );
        assert_eq!(untagged("Ravenous wolves!", "Raven"), "Ravenous wolves!");
    }

    #[tokio::test]
    async fn a_member_gets_a_hidden_chat_of_its_own() {
        let db = crate::db::testing::TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0)")
            .await;
        db.ok("INSERT INTO characters (id, user_id, name, created_at, updated_at) VALUES ('c1', 1, 'Aqua', 0, 0)").await;
        let stage = chats::create(&db.pool, 1, "Party").await.unwrap();
        let mind = chats::create(&db.pool, 1, "Party · Aqua").await.unwrap();
        let body = BindingBody {
            character_id: Some(json!("c1")),
            data: Some(json!({ "mind_of": stage.id })),
            ..Default::default()
        };
        binding::save(&db.pool, 1, &mind.id, &body)
            .await
            .ok()
            .unwrap();
        let listed: Vec<String> = chats::list(&db.pool, 1, false)
            .await
            .unwrap()
            .into_iter()
            .map(|c| c.id)
            .collect();
        assert!(
            listed.contains(&stage.id) && !listed.contains(&mind.id),
            "a mind's chat stays out of the list"
        );
    }
}
