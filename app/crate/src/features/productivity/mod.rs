// Productivity tab (Aurora's productividad): captured pages, tasks, clips.
// Mirror of ui/src/modules/productivity/. Storage in store.rs; the agents'
// side in tools/productivity.rs. Routes under /api/productivity/.

pub mod store;

use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::routing::{get, patch};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::api::ApiError;
use crate::core::auth::{AuthError, LOGIN_CLIENTS};
use crate::core::sessions::Caller;
use crate::features::Feature;
use crate::state::AppState;

pub struct ProductivityFeature;

impl Feature for ProductivityFeature {
    fn id(&self) -> &'static str {
        "productivity"
    }

    fn routes(&self) -> Router<AppState> {
        Router::new()
            .route(
                "/productivity/captures",
                get(list_captures).post(add_capture),
            )
            .route(
                "/productivity/captures/:id",
                get(read_capture).delete(remove_capture),
            )
            .route(
                "/productivity/captures/browser",
                axum::routing::post(browser_capture),
            )
            .route("/productivity/tasks", get(list_tasks).post(add_task))
            .route(
                "/productivity/tasks/:id",
                patch(set_task).delete(remove_task),
            )
            .route("/productivity/tasks/:id/coach", axum::routing::post(coach))
            .route(
                "/productivity/ideas/group",
                axum::routing::post(group_ideas),
            )
            .route("/productivity/report", axum::routing::post(weekly_report))
            .route("/productivity/clips", get(list_clips).post(add_clip))
            .route(
                "/productivity/clips/:id",
                axum::routing::delete(remove_clip),
            )
    }
}

fn person(caller: &Caller) -> Result<(), ApiError> {
    if LOGIN_CLIENTS.contains(&caller.client.as_str()) {
        Ok(())
    } else {
        Err(AuthError::Forbidden.into())
    }
}

fn found(ok: bool) -> Result<StatusCode, ApiError> {
    if ok {
        Ok(StatusCode::NO_CONTENT)
    } else {
        Err(ApiError::new(
            StatusCode::NOT_FOUND,
            "productivity.not_found",
        ))
    }
}

async fn list_captures(
    State(state): State<AppState>,
    caller: Caller,
) -> Result<Json<Vec<Value>>, ApiError> {
    person(&caller)?;
    Ok(Json(store::captures(&state.db, caller.user_id, 200).await?))
}

#[derive(Deserialize)]
struct CaptureBody {
    #[serde(default)]
    title: String,
    url: Option<String>,
    #[serde(default)]
    content: String,
}

/// A note written by hand as a capture (the browser's come through capture.save).
async fn add_capture(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<CaptureBody>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    if body.content.trim().is_empty() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "productivity.empty"));
    }
    let id = store::save_capture(
        &state.db,
        &state.hub,
        caller.user_id,
        "note",
        body.title.trim(),
        body.url.as_deref(),
        "",
        &body.content,
        &json!({}),
    )
    .await?;
    Ok(Json(json!({ "id": id })))
}

#[derive(Deserialize)]
struct BrowserCapture {
    #[serde(default)]
    tipo: String,
    #[serde(default)]
    content: String,
    #[serde(default)]
    tab: Value,
}

/// A page the person captured with the browser extension (its popup / side panel).
async fn browser_capture(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<BrowserCapture>,
) -> Result<Json<Value>, ApiError> {
    if caller.client != "extension" && !LOGIN_CLIENTS.contains(&caller.client.as_str()) {
        return Err(AuthError::Forbidden.into());
    }
    if body.content.trim().is_empty() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "productivity.empty"));
    }
    let kind = if body.tipo == "youtube" {
        "youtube"
    } else {
        "page"
    };
    let id = store::save_capture(
        &state.db,
        &state.hub,
        caller.user_id,
        kind,
        body.tab["title"].as_str().unwrap_or_default(),
        body.tab["url"].as_str(),
        "",
        &body.content,
        &json!({}),
    )
    .await?;
    Ok(Json(json!({ "id": id })))
}

async fn read_capture(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    store::read_capture(&state.db, caller.user_id, &id)
        .await?
        .map(Json)
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "productivity.not_found"))
}

async fn remove_capture(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
    person(&caller)?;
    found(store::delete_capture(&state.db, &state.hub, caller.user_id, &id).await?)
}

#[derive(Deserialize)]
struct StatusQuery {
    status: Option<String>,
}

async fn list_tasks(
    State(state): State<AppState>,
    caller: Caller,
    Query(q): Query<StatusQuery>,
) -> Result<Json<Vec<Value>>, ApiError> {
    person(&caller)?;
    Ok(Json(
        store::tasks(&state.db, caller.user_id, q.status.as_deref()).await?,
    ))
}

#[derive(Deserialize)]
struct TaskBody {
    title: String,
    #[serde(default)]
    description: String,
    url: Option<String>,
    priority: Option<String>,
    /// The capture it came from (the person's own, checked by the store).
    capture_id: Option<String>,
}

async fn add_task(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<TaskBody>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let title = body.title.trim();
    let priority = body.priority.as_deref().unwrap_or("normal");
    if title.is_empty() || title.chars().count() > 300 || !store::PRIORITIES.contains(&priority) {
        return Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            "productivity.bad_task",
        ));
    }
    let task = store::NewTask {
        title,
        description: body.description.trim(),
        url: body.url.as_deref(),
        priority,
        capture_id: body.capture_id.as_deref(),
    };
    Ok(Json(
        json!({ "id": store::add_task(&state.db, &state.hub, caller.user_id, task).await? }),
    ))
}

async fn set_task(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
    Json(patch): Json<Value>,
) -> Result<StatusCode, ApiError> {
    person(&caller)?;
    let bad_status = patch["status"]
        .as_str()
        .is_some_and(|s| !store::STATUSES.contains(&s));
    let bad_priority = patch["priority"]
        .as_str()
        .is_some_and(|p| !store::PRIORITIES.contains(&p));
    if bad_status || bad_priority {
        return Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            "productivity.bad_task",
        ));
    }
    found(store::update_task(&state.db, &state.hub, caller.user_id, &id, &patch).await?)
}

#[derive(Deserialize)]
struct CoachBody {
    /// `steps`: the task in small steps, each saved as a task; `first`: only its first step, said.
    kind: String,
}

const STEPS_PROMPT: &str = "Split the user's task into 3 to 7 small, concrete steps of about 10 minutes each, in the order to do them. \
Write in the task's own language. One step per line: no numbers, no bullets, no introduction, nothing else.";
const FIRST_PROMPT: &str = "Say the single first action that starts the user's task: doable in under two minutes and very concrete \
(open this, write that). Write in the task's own language. One short line, nothing else.";

/// A model's list as clean lines: numbering and bullets off, blank lines out, `max` at most.
fn steps_of(answer: &str, max: usize) -> Vec<String> {
    answer
        .lines()
        .map(|line| {
            line.trim()
                .trim_start_matches(|c: char| {
                    c.is_ascii_digit() || matches!(c, '.' | ')' | '-' | '*' | '•' | '–')
                })
                .trim()
        })
        .filter(|line| !line.is_empty())
        .map(|line| line.chars().take(300).collect())
        .take(max)
        .collect()
}

/// Focus's coach, on the local model (nothing leaves the machine): a task in
/// small steps (each becomes a task after it, `↳ <task>` in its description),
/// or just its first step.
async fn coach(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
    Json(body): Json<CoachBody>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let (system, max) = match body.kind.as_str() {
        "steps" => (STEPS_PROMPT, 7),
        "first" => (FIRST_PROMPT, 1),
        _ => {
            return Err(ApiError::new(
                StatusCode::BAD_REQUEST,
                "productivity.bad_coach",
            ))
        }
    };
    let tasks = store::tasks(&state.db, caller.user_id, None).await?;
    let Some(task) = tasks.iter().find(|t| t["id"] == id.as_str()) else {
        return Err(ApiError::new(
            StatusCode::NOT_FOUND,
            "productivity.not_found",
        ));
    };
    let (title, description) = (
        task["title"].as_str().unwrap_or_default(),
        task["description"].as_str().unwrap_or_default(),
    );
    let (answer, _) = crate::llm::complete_local(
        &state.pi.agent_dir(),
        system,
        &format!("{title}\n{description}"),
        std::time::Duration::from_secs(90),
    )
    .await
    .map_err(|code| ApiError::new(StatusCode::SERVICE_UNAVAILABLE, code))?;
    let steps = steps_of(&answer, max);
    if body.kind == "steps" {
        let priority = task["priority"].as_str().unwrap_or("normal");
        let parent = format!("↳ {title}");
        for step in &steps {
            store::add_task(
                &state.db,
                &state.hub,
                caller.user_id,
                store::NewTask {
                    title: step,
                    description: &parent,
                    url: None,
                    priority,
                    capture_id: None,
                },
            )
            .await?;
        }
    }
    Ok(Json(json!({ "steps": steps })))
}

const GROUP_PROMPT: &str = "Group the person's parked ideas by theme. Answer in Markdown: a `## Theme` heading per group, then its ideas as `- ` lines, \
each in its own words (shortened when long). End with one line that starts with `Next:` and says which group to act on first and why. \
Write in this language: ";
const REPORT_PROMPT: &str = "Write a warm, short weekly report (at most 8 lines of Markdown) of what the person achieved, from the tasks they finished. \
Group related tasks, name the real wins, end with one line of genuine encouragement. Never mention what was not done, never compare, no advice. \
Write in this language: ";
const WEEK_MS: i64 = 7 * 24 * 60 * 60 * 1000;

#[derive(Deserialize)]
struct Lang {
    #[serde(default)]
    lang: String,
}

/// The parked ideas (clips tagged `idea`), their words only.
fn ideas_of(clips: &[Value]) -> Vec<String> {
    clips
        .iter()
        .filter(|c| {
            c["tags"]
                .as_array()
                .is_some_and(|t| t.iter().any(|t| t == "idea"))
        })
        .filter_map(|c| c["content"].as_str().map(str::to_string))
        .collect()
}

/// The tasks finished in the last week, their titles.
fn week_done(tasks: &[Value], now: i64) -> Vec<String> {
    tasks
        .iter()
        .filter(|t| {
            t["status"] == "done"
                && t["updated_at"]
                    .as_i64()
                    .is_some_and(|at| now - at <= WEEK_MS)
        })
        .filter_map(|t| t["title"].as_str().map(str::to_string))
        .collect()
}

async fn local(
    state: &AppState,
    system: &str,
    lang: &str,
    items: &[String],
) -> Result<Json<Value>, ApiError> {
    let list = items
        .iter()
        .map(|i| format!("- {}", i.chars().take(400).collect::<String>()))
        .collect::<Vec<_>>()
        .join("\n");
    let (text, _) = crate::llm::complete_local(
        &state.pi.agent_dir(),
        &format!("{system}{}", crate::llm::language(lang)),
        &list,
        std::time::Duration::from_secs(120),
    )
    .await
    .map_err(|code| ApiError::new(StatusCode::SERVICE_UNAVAILABLE, code))?;
    Ok(Json(json!({ "text": text.trim(), "count": items.len() })))
}

/// Focus: the parked ideas grouped by theme by the local model, with where to start.
async fn group_ideas(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<Lang>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let ideas = ideas_of(&store::clips(&state.db, caller.user_id, 200).await?);
    if ideas.len() < 2 {
        return Ok(Json(json!({ "text": "", "count": ideas.len() })));
    }
    local(&state, GROUP_PROMPT, &body.lang, &ideas).await
}

/// Focus: a kind report of the week's finished tasks (what was achieved, never what was missed).
async fn weekly_report(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<Lang>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let done = week_done(
        &store::tasks(&state.db, caller.user_id, None).await?,
        crate::core::now_ms(),
    );
    if done.is_empty() {
        return Ok(Json(json!({ "text": "", "count": 0 })));
    }
    local(&state, REPORT_PROMPT, &body.lang, &done).await
}

async fn remove_task(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
    person(&caller)?;
    found(store::delete_task(&state.db, &state.hub, caller.user_id, &id).await?)
}

async fn list_clips(
    State(state): State<AppState>,
    caller: Caller,
) -> Result<Json<Vec<Value>>, ApiError> {
    person(&caller)?;
    Ok(Json(store::clips(&state.db, caller.user_id, 200).await?))
}

#[derive(Deserialize)]
struct ClipBody {
    content: String,
    #[serde(default)]
    tags: Vec<String>,
    url: Option<String>,
}

async fn add_clip(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<ClipBody>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    if body.content.trim().is_empty() || body.content.len() > 50_000 {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "productivity.empty"));
    }
    Ok(Json(
        json!({ "id": store::add_clip(&state.db, &state.hub, caller.user_id, &body.content, &body.tags, body.url.as_deref()).await? }),
    ))
}

async fn remove_clip(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
    person(&caller)?;
    found(store::delete_clip(&state.db, &state.hub, caller.user_id, &id).await?)
}

#[cfg(test)]
mod tests {
    use super::{ideas_of, steps_of, week_done, WEEK_MS};

    #[test]
    fn ideas_and_the_weeks_wins_are_picked() {
        use serde_json::json;
        let clips = vec![
            json!({ "content": "a", "tags": ["idea"] }),
            json!({ "content": "b", "tags": ["log"] }),
            json!({ "content": "c", "tags": ["x", "idea"] }),
        ];
        assert_eq!(ideas_of(&clips), vec!["a", "c"]);
        let now = 10 * WEEK_MS;
        let tasks = vec![
            json!({ "title": "shipped", "status": "done", "updated_at": now - 1000 }),
            json!({ "title": "old", "status": "done", "updated_at": now - WEEK_MS - 1 }),
            json!({ "title": "open", "status": "open", "updated_at": now }),
        ];
        assert_eq!(week_done(&tasks, now), vec!["shipped"]);
    }

    #[test]
    fn a_models_list_becomes_clean_steps() {
        let answer = "1. Open the repo\n2) Read the error\n\n- Write the test\n* Fix it\n• Run all tests\n– Commit\n7. Push\n8. Extra";
        assert_eq!(
            steps_of(answer, 7),
            [
                "Open the repo",
                "Read the error",
                "Write the test",
                "Fix it",
                "Run all tests",
                "Commit",
                "Push"
            ]
        );
        assert_eq!(
            steps_of("  Abre el archivo main.rs  \n", 1),
            ["Abre el archivo main.rs"]
        );
        assert!(steps_of("\n\n", 3).is_empty());
    }
}
