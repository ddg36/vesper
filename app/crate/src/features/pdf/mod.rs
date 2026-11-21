// PDF tab (Aurora's aurora-pdf): read a PDF (or any text) with its key
// phrases in bold, marked by a model — a local one first (the document does
// not leave the machine), else the person's Pi. The model may only add `**`:
// an answer whose text differs from the page's is refused, never shown.
// Mirror of ui/src/modules/pdf/. Route: /api/pdf/mark.

use std::time::Duration;

use axum::extract::State;
use axum::http::StatusCode;
use axum::routing::post;
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::api::ApiError;
use crate::core::auth::{AuthError, LOGIN_CLIENTS};
use crate::core::sessions::Caller;
use crate::features::Feature;
use crate::state::AppState;

pub struct PdfFeature;

impl Feature for PdfFeature {
    fn id(&self) -> &'static str {
        "pdf"
    }

    fn routes(&self) -> Router<AppState> {
        Router::new().route("/pdf/mark", post(mark))
    }
}

const MAX_CHARS: usize = 24_000;
const TIMEOUT: Duration = Duration::from_secs(180);

const DENSITY: [(f64, &str); 5] = [
    (
        0.20,
        "3 to 8 marks per 1000 words: ONLY what is core and undisputed",
    ),
    (0.40, "10 to 30 marks per 1000 words: the central concepts"),
    (
        0.60,
        "30 to 80 marks per 1000 words: concepts, technical terms, key data and names",
    ),
    (
        0.80,
        "80 to 140 marks per 1000 words: add nuances and argumentative connectors",
    ),
    (
        1.01,
        "140 to 200 marks per 1000 words, but NEVER more than 40% of the text",
    ),
];

fn kind_hint(kind: &str) -> &'static str {
    match kind {
        "scientific" => {
            "Favor concepts, hypotheses, methods, results, conclusions and quantitative data."
        }
        "argumentative" => {
            "Favor theses, premises, conclusions, counterarguments and logical connectors."
        }
        "narrative" => "Favor characters, places, key events and turns.",
        "legal" => "Favor legal terms, deadlines, obligations, rights, parties and cited articles.",
        _ => "Use standard criteria, with no bias for a kind of document.",
    }
}

pub fn instructions(intensity: f64, kind: &str) -> String {
    let density = DENSITY
        .iter()
        .find(|(top, _)| intensity < *top)
        .map_or(DENSITY[4].1, |(_, d)| d);
    format!(
        "You are a semantic highlighter. You get the text of ONE page.\n\n\
         Return EXACTLY the same text, character by character: no summary, no rewording, no translation, no fixes, no word added or removed. \
         The ONLY thing you may do is wrap phrases with real semantic weight in double asterisks (**like this**).\n\n\
         Marking density: {density}.\nDocument kind: {}\n\n\
         Rules:\n- Each mark is SHORT: 1 to 4 words. Never a whole sentence or a long clause.\n- Never more than 40% of the text marked.\n\
         - Never mark lone articles, prepositions or connectors.\n- Mark a key idea the same way each time it appears.\n\
         - Do not mark inside formulas or bare numbers.\n- No explanations, headings or comments: only the marked text.\n\n\
         Right: The **neuroplasticity** lets the brain form **new connections** during **REM sleep**.\n\
         Wrong (too long, no contrast): **The neuroplasticity lets the brain form new connections during REM sleep**.",
        kind_hint(kind)
    )
}

/// Both texts without the marks and with whitespace collapsed.
fn plain(text: &str) -> String {
    text.replace("**", "")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// The model's answer, cleaned, if it only added marks to the original.
pub fn verify(original: &str, answer: &str) -> Option<String> {
    let mut text = answer.trim();
    if let Some(rest) = text.strip_prefix("```") {
        text = rest
            .split_once('\n')
            .map_or("", |(_, body)| body)
            .trim_end()
            .trim_end_matches("```")
            .trim();
    }
    (plain(text) == plain(original)).then(|| text.to_owned())
}

/// Pi as the fallback: a fresh session in the person's chat-less lane, the
/// answer's text collected; a tool call ends it (marking needs none).
async fn mark_with_pi(state: &AppState, user_id: i64, prompt: String) -> Result<String, String> {
    let lane = state
        .pi
        .lane(user_id, None)
        .await
        .map_err(|e| e.to_string())?;
    lane.process
        .request(json!({ "type": "new_session" }), crate::pi::DEFAULT_TIMEOUT)
        .await
        .map_err(|e| e.to_string())?;
    let mut events = lane.process.subscribe();
    lane.process
        .request(
            json!({ "type": "prompt", "message": prompt }),
            crate::pi::DEFAULT_TIMEOUT,
        )
        .await
        .map_err(|e| e.to_string())?;
    let collect = async {
        let mut text = String::new();
        loop {
            let event = match events.recv().await {
                Ok(event) => event,
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                Err(_) => return Err("pdf.pi_stopped".to_owned()),
            };
            match event["type"].as_str() {
                Some("message_update")
                    if event["assistantMessageEvent"]["type"] == "text_delta" =>
                {
                    text.push_str(
                        event["assistantMessageEvent"]["delta"]
                            .as_str()
                            .unwrap_or_default(),
                    );
                }
                Some("tool_execution_start") => return Err("pdf.pi_used_a_tool".to_owned()),
                Some("agent_settled") => return Ok(text),
                _ => {}
            }
        }
    };
    match tokio::time::timeout(TIMEOUT, collect).await {
        Ok(outcome) => {
            if outcome.is_err() {
                let _ = lane
                    .process
                    .request(json!({ "type": "abort" }), crate::pi::DEFAULT_TIMEOUT)
                    .await;
            }
            outcome
        }
        Err(_) => {
            let _ = lane
                .process
                .request(json!({ "type": "abort" }), crate::pi::DEFAULT_TIMEOUT)
                .await;
            Err("pdf.timeout".into())
        }
    }
}

#[derive(Deserialize)]
struct MarkBody {
    text: String,
    #[serde(default = "half")]
    intensity: f64,
    #[serde(default)]
    kind: String,
    /// auto (local, then Pi), local, pi
    #[serde(default)]
    engine: String,
}

fn half() -> f64 {
    0.5
}

async fn mark(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<MarkBody>,
) -> Result<Json<Value>, ApiError> {
    if !LOGIN_CLIENTS.contains(&caller.client.as_str()) {
        return Err(AuthError::Forbidden.into());
    }
    let original = body.text;
    if original.trim().is_empty() || original.chars().count() > MAX_CHARS {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "pdf.bad_page"));
    }
    let system = instructions(body.intensity.clamp(0.0, 1.0), &body.kind);
    let engine = if body.engine.is_empty() {
        "auto"
    } else {
        body.engine.as_str()
    };
    let mut why = String::new();
    if engine != "pi" {
        match crate::llm::complete_local(&state.pi.agent_dir(), &system, &original, TIMEOUT).await {
            Ok((answer, model)) => match verify(&original, &answer) {
                Some(text) => {
                    return Ok(Json(
                        json!({ "text": text, "engine": "local", "model": model }),
                    ))
                }
                None => why = "pdf.model_rewrote".into(),
            },
            Err(err) => why = err,
        }
        if engine == "local" {
            return Err(ApiError::new(StatusCode::BAD_GATEWAY, why));
        }
    }
    let prompt = format!("{system}\n\n<PAGE>\n{original}\n</PAGE>");
    let answer = mark_with_pi(&state, caller.user_id, prompt)
        .await
        .map_err(|e| ApiError::new(StatusCode::BAD_GATEWAY, e))?;
    let text = verify(&original, &answer)
        .ok_or_else(|| ApiError::new(StatusCode::BAD_GATEWAY, "pdf.model_rewrote"))?;
    Ok(Json(
        json!({ "text": text, "engine": "pi", "local_failed": why }),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_marks_may_be_added() {
        let page = "The neuroplasticity lets the brain\nform new connections.";
        assert_eq!(
            verify(
                page,
                "The **neuroplasticity** lets the brain form **new connections**."
            ),
            Some("The **neuroplasticity** lets the brain form **new connections**.".into())
        );
        assert_eq!(
            verify(
                page,
                "```\nThe **neuroplasticity** lets the brain form new connections.\n```"
            )
            .as_deref(),
            Some("The **neuroplasticity** lets the brain form new connections.")
        );
        assert_eq!(verify(page, "The **brain** changes."), None, "rewritten");
        assert!(instructions(0.1, "legal").contains("3 to 8 marks"));
        assert!(instructions(1.0, "x").contains("140 to 200"));
    }
}
