// Home tab (Aurora's inicio): one search over everything the person has
// (chats and Pi sessions, notes, wiki pages), their links, reminders (a due
// one notifies once) and launchers (launchers.rs). Mirror of ui/src/modules/home/.
// Routes under /api/home/.

pub mod control_center;
pub mod launchers;

use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::routing::{get, patch, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::SqlitePool;

use crate::api::ApiError;
use crate::core::auth::{AuthError, LOGIN_CLIENTS};
use crate::core::hub::Hub;
use crate::core::notifications::{self, NewNotification};
use crate::core::sessions::Caller;
use crate::core::{now_ms, paths};
use crate::features::Feature;
use crate::state::AppState;

pub struct HomeFeature;

impl Feature for HomeFeature {
    fn id(&self) -> &'static str {
        "home"
    }

    fn routes(&self) -> Router<AppState> {
        Router::new()
            .route("/home", get(snapshot))
            .route("/home/search", get(search))
            .route("/home/links", post(add_link))
            .route("/home/links/:id", axum::routing::delete(remove_link))
            .route("/home/reminders", post(add_reminder))
            .route(
                "/home/reminders/:id",
                patch(set_reminder).delete(remove_reminder),
            )
            .route("/home/launchers", post(add_launcher))
            .route(
                "/home/launchers/:id",
                axum::routing::delete(remove_launcher),
            )
            .route("/home/launchers/:id/start", post(start_launcher))
            .route("/home/launchers/:id/stop", post(stop_launcher))
            .route("/home/launchers/:id/log", get(launcher_log))
    }
}

fn person(caller: &Caller) -> Result<(), ApiError> {
    if LOGIN_CLIENTS.contains(&caller.client.as_str()) {
        Ok(())
    } else {
        Err(AuthError::Forbidden.into())
    }
}

fn bad(code: &str) -> ApiError {
    ApiError::new(StatusCode::BAD_REQUEST, code.to_owned())
}

fn changed(state: &AppState, user_id: i64) {
    state
        .hub
        .publish(user_id, json!({ "type": "home_changed" }));
}

async fn snapshot(State(state): State<AppState>, caller: Caller) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let links: Vec<(String, String, String)> =
        sqlx::query_as("SELECT id, title, url FROM home_links WHERE user_id = ? ORDER BY position")
            .bind(caller.user_id)
            .fetch_all(&state.db)
            .await?;
    let reminders: Vec<(String, String, Option<i64>, Option<i64>)> = sqlx::query_as(
        "SELECT id, text, due_at, done_at FROM home_reminders WHERE user_id = ? ORDER BY done_at IS NOT NULL, due_at IS NULL, due_at, created_at",
    )
    .bind(caller.user_id).fetch_all(&state.db).await?;
    let launchers: Vec<(String, String, String, String, String, Option<String>, Option<String>)> = sqlx::query_as(
        "SELECT id, name, description, command, args, cwd, url FROM home_launchers WHERE user_id = ? ORDER BY name",
    )
    .bind(caller.user_id).fetch_all(&state.db).await?;
    Ok(Json(json!({
        "links": links.into_iter().map(|(id, title, url)| json!({ "id": id, "title": title, "url": url })).collect::<Vec<_>>(),
        "reminders": reminders.into_iter().map(|(id, text, due_at, done_at)| json!({ "id": id, "text": text, "due_at": due_at, "done": done_at.is_some() })).collect::<Vec<_>>(),
        "launchers": launchers.into_iter().map(|(id, name, description, command, args, cwd, url)| json!({
            "id": id, "name": name, "description": description, "command": command,
            "args": serde_json::from_str::<Value>(&args).unwrap_or_default(), "cwd": cwd, "url": url,
            "running": launchers::is_running(&id),
        })).collect::<Vec<_>>(),
    })))
}

#[derive(Deserialize)]
struct SearchQuery {
    q: String,
}

/// Chats and Pi sessions, notes, wiki pages: one query, grouped.
async fn search(
    State(state): State<AppState>,
    caller: Caller,
    Query(q): Query<SearchQuery>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let query = q.q.trim().to_owned();
    if query.chars().count() < 2 {
        return Ok(Json(
            json!({ "chats": [], "sessions": [], "notes": [], "wiki": [] }),
        ));
    }
    let like = format!("%{}%", query.replace('%', "\\%").replace('_', "\\_"));
    let chats: Vec<(String, String)> = sqlx::query_as("SELECT id, title FROM chats WHERE user_id = ? AND title LIKE ? ESCAPE '\\' AND archived_at IS NULL ORDER BY updated_at DESC LIMIT 10")
        .bind(caller.user_id).bind(&like).fetch_all(&state.db).await?;
    let notes =
        crate::features::scratchpad::store::search(&state.db, caller.user_id, &query, 10).await?;
    let agent_dir = state.pi.agent_dir();
    let workspace = paths::user_workspace(&state.db, &paths::data_dir(), caller.user_id)
        .await
        .map_err(ApiError::internal)?;
    let (q1, q2) = (query.clone(), query.clone());
    let sessions = tokio::task::spawn_blocking(move || {
        crate::features::ai_chat::chat::pi_sessions::search_files(&agent_dir, &q1)
    })
    .await
    .map_err(ApiError::internal)?;
    let wiki = match workspace {
        Some(ws) if ws.join("wiki").is_dir() => {
            tokio::task::spawn_blocking(move || crate::features::wiki::grep(&ws.join("wiki"), &q2))
                .await
                .map_err(ApiError::internal)?
        }
        _ => vec![],
    };
    Ok(Json(json!({
        "chats": chats.into_iter().map(|(id, title)| json!({ "id": id, "title": title })).collect::<Vec<_>>(),
        "sessions": sessions.into_iter().take(10).collect::<Vec<_>>(),
        "notes": notes,
        "wiki": wiki.into_iter().take(10).collect::<Vec<_>>(),
    })))
}

#[derive(Deserialize)]
struct LinkBody {
    title: String,
    url: String,
}

async fn add_link(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<LinkBody>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let (title, url) = (body.title.trim(), body.url.trim());
    if title.is_empty() || title.chars().count() > 120 {
        return Err(bad("home.bad_title"));
    }
    if !(url.starts_with("http://") || url.starts_with("https://")) || url.len() > 2000 {
        return Err(bad("home.bad_url"));
    }
    let id = uuid::Uuid::new_v4().to_string();
    sqlx::query("INSERT INTO home_links (id, user_id, title, url, position, created_at) VALUES (?, ?, ?, ?, (SELECT coalesce(max(position), 0) + 1 FROM home_links WHERE user_id = ?), ?)")
        .bind(&id).bind(caller.user_id).bind(title).bind(url).bind(caller.user_id).bind(now_ms())
        .execute(&state.db).await?;
    changed(&state, caller.user_id);
    Ok(Json(json!({ "id": id })))
}

async fn remove_link(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
    person(&caller)?;
    sqlx::query("DELETE FROM home_links WHERE id = ? AND user_id = ?")
        .bind(&id)
        .bind(caller.user_id)
        .execute(&state.db)
        .await?;
    changed(&state, caller.user_id);
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct ReminderBody {
    text: Option<String>,
    /// unix ms; `null` clears it
    #[serde(default, deserialize_with = "some_or_null")]
    due_at: Option<Option<i64>>,
    done: Option<bool>,
}

fn some_or_null<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<Option<i64>>, D::Error> {
    Ok(Some(Option::<i64>::deserialize(d)?))
}

async fn add_reminder(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<ReminderBody>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let text = body.text.as_deref().map(str::trim).unwrap_or_default();
    if text.is_empty() || text.chars().count() > 500 {
        return Err(bad("home.bad_text"));
    }
    let id = uuid::Uuid::new_v4().to_string();
    let now = now_ms();
    sqlx::query("INSERT INTO home_reminders (id, user_id, text, due_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(&id).bind(caller.user_id).bind(text).bind(body.due_at.flatten()).bind(now).bind(now)
        .execute(&state.db).await?;
    changed(&state, caller.user_id);
    Ok(Json(json!({ "id": id })))
}

async fn set_reminder(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
    Json(body): Json<ReminderBody>,
) -> Result<StatusCode, ApiError> {
    person(&caller)?;
    if body
        .text
        .as_deref()
        .is_some_and(|t| t.trim().is_empty() || t.chars().count() > 500)
    {
        return Err(bad("home.bad_text"));
    }
    let now = now_ms();
    // A new due time may notify again.
    let done = sqlx::query(
        "UPDATE home_reminders SET text = coalesce(?, text),
           due_at = CASE WHEN ? THEN ? ELSE due_at END,
           notified_at = CASE WHEN ? THEN NULL ELSE notified_at END,
           done_at = CASE WHEN ? IS NULL THEN done_at WHEN ? THEN coalesce(done_at, ?) ELSE NULL END,
           updated_at = ?
         WHERE id = ? AND user_id = ?",
    )
    .bind(body.text.as_deref().map(str::trim))
    .bind(body.due_at.is_some()).bind(body.due_at.flatten())
    .bind(body.due_at.is_some())
    .bind(body.done).bind(body.done).bind(now)
    .bind(now)
    .bind(&id).bind(caller.user_id)
    .execute(&state.db).await?;
    if done.rows_affected() == 0 {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "home.not_found"));
    }
    if body.done == Some(true) {
        let _ = notifications::resolve_key(
            &state.db,
            &state.hub,
            caller.user_id,
            &format!("reminder:{id}"),
        )
        .await;
    }
    changed(&state, caller.user_id);
    Ok(StatusCode::NO_CONTENT)
}

async fn remove_reminder(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
    person(&caller)?;
    sqlx::query("DELETE FROM home_reminders WHERE id = ? AND user_id = ?")
        .bind(&id)
        .bind(caller.user_id)
        .execute(&state.db)
        .await?;
    let _ = notifications::resolve_key(
        &state.db,
        &state.hub,
        caller.user_id,
        &format!("reminder:{id}"),
    )
    .await;
    changed(&state, caller.user_id);
    Ok(StatusCode::NO_CONTENT)
}

/// Every reminder whose time came: one notification each, once. Run every minute (main.rs).
pub async fn notify_due(db: &SqlitePool, hub: &Hub, now: i64) -> Result<usize, sqlx::Error> {
    let due: Vec<(String, i64, String)> = sqlx::query_as(
        "UPDATE home_reminders SET notified_at = ? WHERE due_at <= ? AND done_at IS NULL AND notified_at IS NULL RETURNING id, user_id, text",
    )
    .bind(now).bind(now).fetch_all(db).await?;
    for (id, user_id, text) in &due {
        let key = format!("reminder:{id}");
        notifications::notify(
            db,
            hub,
            NewNotification {
                user_id: *user_id,
                level: "info",
                kind: "reminder",
                message_key: "notification.reminder",
                params: json!({ "text": text }),
                fallback_text: text,
                approval_id: None,
                actions: json!([]),
                link: Some(json!({ "view": "home" })),
                dedup_key: Some(&key),
            },
        )
        .await?;
    }
    Ok(due.len())
}

#[derive(Deserialize)]
struct LauncherBody {
    name: String,
    #[serde(default)]
    description: String,
    command: String,
    #[serde(default)]
    args: Vec<String>,
    cwd: Option<String>,
    url: Option<String>,
}

/// Setting one up is running a command later: the person's app only.
async fn add_launcher(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<LauncherBody>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    let name = body.name.trim();
    if name.is_empty() || name.chars().count() > 80 {
        return Err(bad("home.bad_name"));
    }
    let command = body.command.trim();
    if command.is_empty() || command.len() > 1000 {
        return Err(bad("home.bad_command"));
    }
    let cwd = body.cwd.as_deref().map(str::trim).filter(|c| !c.is_empty());
    if cwd.is_some_and(|c| !std::path::Path::new(c).is_dir()) {
        return Err(bad("home.bad_folder"));
    }
    let url = body.url.as_deref().map(str::trim).filter(|u| !u.is_empty());
    if url.is_some_and(|u| !(u.starts_with("http://") || u.starts_with("https://"))) {
        return Err(bad("home.bad_url"));
    }
    let id = uuid::Uuid::new_v4().to_string();
    let now = now_ms();
    sqlx::query("INSERT INTO home_launchers (id, user_id, name, description, command, args, cwd, url, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(&id).bind(caller.user_id).bind(name).bind(body.description.trim().chars().take(240).collect::<String>())
        .bind(command).bind(serde_json::to_string(&body.args).unwrap_or_default()).bind(cwd).bind(url).bind(now).bind(now)
        .execute(&state.db).await
        .map_err(|e| if e.to_string().contains("UNIQUE") { bad("home.name_taken") } else { ApiError::internal(e) })?;
    changed(&state, caller.user_id);
    Ok(Json(json!({ "id": id })))
}

async fn launcher(
    state: &AppState,
    caller: &Caller,
    id: &str,
) -> Result<(String, Vec<String>, Option<String>), ApiError> {
    let row: Option<(String, String, Option<String>)> = sqlx::query_as(
        "SELECT command, args, cwd FROM home_launchers WHERE id = ? AND user_id = ?",
    )
    .bind(id)
    .bind(caller.user_id)
    .fetch_optional(&state.db)
    .await?;
    let (command, args, cwd) =
        row.ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "home.not_found"))?;
    Ok((
        command,
        serde_json::from_str(&args).unwrap_or_default(),
        cwd,
    ))
}

async fn remove_launcher(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
    person(&caller)?;
    launcher(&state, &caller, &id).await?;
    launchers::stop(&id);
    sqlx::query("DELETE FROM home_launchers WHERE id = ? AND user_id = ?")
        .bind(&id)
        .bind(caller.user_id)
        .execute(&state.db)
        .await?;
    changed(&state, caller.user_id);
    Ok(StatusCode::NO_CONTENT)
}

async fn start_launcher(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
    person(&caller)?;
    let (command, args, cwd) = launcher(&state, &caller, &id).await?;
    launchers::start(caller.user_id, &id, &command, &args, cwd.as_deref())
        .map_err(|e| ApiError::new(StatusCode::BAD_GATEWAY, e))?;
    crate::core::audit::record(
        &state.db,
        caller.user_id,
        Some(&caller.session_id),
        "home.launcher_start",
        &caller.client,
        &json!({ "command": command, "args": args }),
    )
    .await?;
    changed(&state, caller.user_id);
    Ok(StatusCode::NO_CONTENT)
}

async fn stop_launcher(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
    person(&caller)?;
    launcher(&state, &caller, &id).await?;
    launchers::stop(&id);
    changed(&state, caller.user_id);
    Ok(StatusCode::NO_CONTENT)
}

async fn launcher_log(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    person(&caller)?;
    launcher(&state, &caller, &id).await?;
    Ok(Json(
        json!({ "running": launchers::is_running(&id), "log": launchers::tail(caller.user_id, &id, 64 * 1024) }),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::testing::TestDb;

    #[tokio::test]
    async fn a_due_reminder_notifies_once() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0)")
            .await;
        db.ok("INSERT INTO home_reminders (id, user_id, text, due_at, created_at, updated_at) VALUES ('r1', 1, 'Call', 100, 0, 0), ('r2', 1, 'Later', 900, 0, 0)").await;
        db.ok("INSERT INTO home_reminders (id, user_id, text, due_at, done_at, created_at, updated_at) VALUES ('r3', 1, 'Done', 50, 60, 0, 0)").await;
        let hub = Hub::default();
        assert_eq!(notify_due(&db.pool, &hub, 500).await.unwrap(), 1);
        assert_eq!(notify_due(&db.pool, &hub, 600).await.unwrap(), 0, "once");
        assert_eq!(db.int("SELECT count(*) FROM notifications WHERE kind = 'reminder' AND dedup_key = 'reminder:r1'").await, 1);
        db.close().await;
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_launcher_runs_logs_and_stops() {
        let id = format!("t-{}", uuid::Uuid::new_v4());
        launchers::start(
            999,
            &id,
            "sh",
            &["-c".into(), "echo started; sleep 30".into()],
            None,
        )
        .unwrap();
        assert!(launchers::is_running(&id));
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
        assert!(launchers::tail(999, &id, 100).contains("started"));
        assert!(launchers::stop(&id));
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        assert!(!launchers::is_running(&id));
        let _ = std::fs::remove_file(launchers::log_file(999, &id));
    }
}
