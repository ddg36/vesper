//! A character's routines (a chat's `routines`: id → { at: "HH:MM", text, last }): at their hour,
//! this machine's local time, vesper tells the chat's character what to do, in a line the person
//! wrote ("[Routine at 09:00: check my downloads and tell me what is new]"), once a day. And its
//! goal (life mode): reached, the local model gives it the next one.

use std::time::Duration;

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};

use super::binding::{self, BindingBody};
use super::library::{self, Kind};
use crate::api::ApiError;
use crate::core::sessions::Caller;
use crate::features::ai_chat::chat::bridge;
use crate::state::AppState;

/// How late a routine may still run (vesper was busy or just started): later, it waits for tomorrow.
const LATE_MINUTES: i64 = 10;

/// Every chat's routines due now, each sent once (marked first: a slow turn never runs it twice).
pub async fn tick(state: &AppState) {
    let now = chrono::Local::now();
    let (hm, today) = (
        now.format("%H:%M").to_string(),
        now.format("%Y-%m-%d").to_string(),
    );
    let rows: Vec<(String, i64, String, Option<String>)> = sqlx::query_as("SELECT chat_id, user_id, data, character_id FROM chat_characters WHERE json_type(data, '$.routines') = 'object'")
        .fetch_all(&state.db).await.unwrap_or_default();
    for (chat_id, user_id, data, character_id) in rows {
        let Ok(d) = serde_json::from_str::<Value>(&data) else {
            continue;
        };
        for (id, routine) in d["routines"].as_object().into_iter().flatten() {
            if !due(routine, &hm, &today) {
                continue;
            }
            let marked = sqlx::query("UPDATE chat_characters SET data = json_set(data, '$.routines.\"' || ? || '\".last', ?) WHERE chat_id = ? AND user_id = ?")
                .bind(id).bind(&today).bind(&chat_id).bind(user_id).execute(&state.db).await;
            if marked.is_err() {
                continue;
            }
            let line = format!(
                "[Routine at {}: {}]",
                routine["at"].as_str().unwrap_or_default(),
                routine["text"].as_str().unwrap_or_default().trim()
            );
            let (state, chat_id, character_id) =
                (state.clone(), chat_id.clone(), character_id.clone());
            tokio::spawn(async move {
                let failed = send(&state, user_id, &chat_id, &line)
                    .await
                    .inspect_err(
                        |e| tracing::warn!(%chat_id, error = %e, "a routine could not run"),
                    )
                    .is_err();
                // Kept with the character's activity, run or failed.
                if let Some(c) = character_id {
                    let _ = super::activity::record(
                        &state.db,
                        user_id,
                        &c,
                        Some(&chat_id),
                        "routine",
                        &line,
                        failed,
                    )
                    .await;
                }
            });
        }
    }
}

/// Due now: its hour has come (up to LATE_MINUTES late), not run today, with something to do.
fn due(routine: &Value, hm: &str, today: &str) -> bool {
    let minutes = |t: &str| {
        t.split_once(':')
            .and_then(|(h, m)| Some(h.parse::<i64>().ok()? * 60 + m.parse::<i64>().ok()?))
    };
    let (Some(at), Some(now)) = (routine["at"].as_str().and_then(minutes), minutes(hm)) else {
        return false;
    };
    (0..=LATE_MINUTES).contains(&(now - at))
        && routine["last"].as_str() != Some(today)
        && routine["off"] != json!(true)
        && !routine["text"]
            .as_str()
            .unwrap_or_default()
            .trim()
            .is_empty()
}

/// The line into the chat's Pi, as a turn (its Pi started when it was asleep).
async fn send(state: &AppState, user_id: i64, chat_id: &str, line: &str) -> Result<(), String> {
    let lane = state
        .pi
        .lane(user_id, Some(chat_id))
        .await
        .map_err(|e| e.to_string())?;
    bridge::ensure_session(&state.db, &lane, chat_id, &state.pi.agent_dir())
        .await
        .map_err(|e| e.to_string())?;
    bridge::run_command(
        &state.db,
        &lane,
        chat_id,
        &state.pi.agent_dir(),
        json!({ "type": "prompt", "message": line }),
    )
    .await
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[derive(Deserialize)]
pub struct GoalAsk {
    /// The latest lines of the story ("Name: text").
    #[serde(default)]
    text: String,
}

/// The local model's answer on a goal: reached, and the next one (when it is).
fn goal_of(answer: &str) -> (bool, Option<String>) {
    let body = match (answer.find('{'), answer.rfind('}')) {
        (Some(a), Some(b)) if a < b => {
            serde_json::from_str::<Value>(&answer[a..=b]).unwrap_or(Value::Null)
        }
        _ => Value::Null,
    };
    let next = body["next"]
        .as_str()
        .map(|n| crate::core::truncate_chars(n.trim(), 400).to_owned())
        .filter(|n| !n.is_empty());
    (
        body["achieved"].as_bool().unwrap_or(false) && next.is_some(),
        next,
    )
}

/// POST /api/ai-chat/chats/:id/goal-check {text}: whether the character reached what it was after
/// (its goal, life mode); then the local model gives it what it is after next, kept in the chat.
pub async fn goal_route(
    State(state): State<AppState>,
    caller: Caller,
    Path(chat_id): Path<String>,
    Json(ask): Json<GoalAsk>,
) -> Result<Json<Value>, ApiError> {
    super::only_the_app(&caller)?;
    let bound = binding::load(&state.db, caller.user_id, &chat_id)
        .await?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "chat.not_found"))?;
    let goal = bound.data.0["goal"]
        .as_str()
        .unwrap_or_default()
        .trim()
        .to_owned();
    if goal.is_empty() || ask.text.trim().is_empty() {
        return Ok(Json(json!({ "achieved": false, "goal": goal })));
    }
    let name = match &bound.character_id {
        Some(id) => library::get_record(&state.db, Kind::Character, caller.user_id, id)
            .await?
            .map(|c| c.name)
            .unwrap_or_default(),
        None => String::new(),
    };
    let name = if name.is_empty() {
        "The character".to_owned()
    } else {
        name
    };
    let system = format!("{name} is after this in a role-play: \"{goal}\". Read the latest lines and answer with JSON only, no other text: {{\"achieved\": true only if {name} has clearly reached it, \"next\": if so, what {name} is after next (one sentence, the goal's language, in the same spirit), else \"\"}}");
    let (answer, _) = crate::llm::complete_local(
        &state.pi.agent_dir(),
        &system,
        crate::core::truncate_chars(&ask.text, 6000),
        Duration::from_secs(60),
    )
    .await
    .map_err(|e| ApiError::new(StatusCode::BAD_GATEWAY, format!("chars.no_writer: {e}")))?;
    match goal_of(&answer) {
        (true, Some(next)) => {
            binding::save(
                &state.db,
                caller.user_id,
                &chat_id,
                &BindingBody {
                    data: Some(json!({ "goal": next })),
                    ..Default::default()
                },
            )
            .await?;
            state.hub.publish(
                caller.user_id,
                json!({ "type": "characters_changed", "kind": "binding", "id": chat_id }),
            );
            Ok(Json(json!({ "achieved": true, "goal": next, "was": goal })))
        }
        _ => Ok(Json(json!({ "achieved": false, "goal": goal }))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_routine_runs_once_a_day_at_its_hour() {
        let r = json!({ "at": "09:00", "text": "Check my downloads" });
        assert!(
            due(&r, "09:00", "2026-10-04") && due(&r, "09:07", "2026-10-04"),
            "on time, or a little late"
        );
        assert!(
            !due(&r, "08:59", "2026-10-04") && !due(&r, "09:30", "2026-10-04"),
            "not before, not long after"
        );
        assert!(
            !due(
                &json!({ "at": "09:00", "text": "x", "last": "2026-10-04" }),
                "09:01",
                "2026-10-04"
            ),
            "once a day"
        );
        assert!(!due(
            &json!({ "at": "09:00", "text": "x", "off": true }),
            "09:00",
            "2026-10-04"
        ));
        assert!(
            !due(
                &json!({ "at": "09:00", "text": " " }),
                "09:00",
                "2026-10-04"
            ),
            "nothing to do"
        );
    }

    #[test]
    fn a_goal_reached_brings_the_next() {
        assert_eq!(
            goal_of("{\"achieved\": true, \"next\": \" Open a second bakery \"}"),
            (true, Some("Open a second bakery".into()))
        );
        assert_eq!(
            goal_of("{\"achieved\": true, \"next\": \"\"}").0,
            false,
            "reached with nothing next: kept"
        );
        assert_eq!(goal_of("no").0, false);
    }
}
