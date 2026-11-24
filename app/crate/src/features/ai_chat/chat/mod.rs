// chat sub-feature of ai_chat: the Pi chat. Mirror of
// ui/src/modules/ai-chat/{scripts,view}/chat/. Built on the `pi` engine
// module (processes, lanes) the way the terminal tab is built on `terminal`.
// Routes: /api/ai-chat/chats (list, create), /api/ai-chat/chats/:id (rename,
// pin, draft, archive; delete once archived), /api/ai-chat/missions
// (missions.rs, the chat grid's Mission Control) and /api/ai-chat/ws (bridge.rs).

pub mod avatar;
pub mod bridge;
pub mod checkpoints;
mod codex_usage;
pub mod dataset;
pub mod duel;
pub mod ghost;
pub mod memory;
pub mod missions;
pub mod pi_sessions;
pub mod sessions;
pub mod trash;
pub mod visual_references;

use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::routing::{get, patch, post};
use axum::{Json, Router};
use serde::Deserialize;

use crate::api::ApiError;
use crate::core::auth::{AuthError, LOGIN_CLIENTS};
use crate::core::chats::{self, Chat, ChatPatch};
use crate::core::sessions::Caller;
use crate::core::{discovery, paths};
use crate::features::Feature;
use crate::state::AppState;

pub struct ChatFeature;

impl Feature for ChatFeature {
    fn id(&self) -> &'static str {
        "ai_chat.chat"
    }

    /// Without the Pi CLI there is no chat: the tab lands in BROKEN_FEATURES.
    fn init(&mut self) -> Result<(), String> {
        discovery::find_pi()
            .map(|_| ())
            .ok_or_else(|| "pi.not_installed".into())
    }

    fn routes(&self) -> Router<AppState> {
        Router::new()
            .route("/ai-chat/chats", get(list).post(create))
            .route("/ai-chat/chats/:id", patch(update).delete(remove))
            .route(
                "/ai-chat/chats/:id/visual-references",
                get(visual_references::get).put(visual_references::put)
                    .layer(axum::extract::DefaultBodyLimit::max(45 * 1024 * 1024)),
            )
            .route("/ai-chat/mode", get(default_mode).put(set_default_mode))
            .route("/ai-chat/workspaces", get(workspaces))
            .route("/ai-chat/folders", get(folders))
            .route("/ai-chat/chats/:id/name", post(rename))
            .route("/ai-chat/chats/:id/run", post(run_code))
            .route("/ai-chat/chats/:id/usage", get(usage))
            .route("/ai-chat/codex-usage", get(codex_usage::get))
            .route(
                "/ai-chat/chats/:id/checkpoints",
                get(checkpoints::list_route),
            )
            .route(
                "/ai-chat/chats/:id/checkpoints/:commit/changes",
                get(checkpoints::changes_route),
            )
            .route(
                "/ai-chat/chats/:id/checkpoints/:commit/diff",
                get(checkpoints::diff_route),
            )
            .route(
                "/ai-chat/chats/:id/checkpoints/:commit/turn",
                get(checkpoints::turn_route),
            )
            .route(
                "/ai-chat/chats/:id/checkpoints/:commit/review",
                post(checkpoints::review_route),
            )
            .route(
                "/ai-chat/chats/:id/checkpoints/:commit/restore",
                post(checkpoints::restore_route),
            )
            .route(
                "/ai-chat/chats/:id/checkpoints/:commit/remember",
                post(memory::remember_route),
            )
            .route("/ai-chat/chats/:id/tests", post(ghost::route))
            .route(
                "/ai-chat/chats/:id/duel",
                get(duel::compare_route).post(duel::start_route),
            )
            .route("/ai-chat/chats/:id/duel/finish", post(duel::finish_route))
            .route("/ai-chat/self", get(duel::self_route))
            .route("/ai-chat/dataset", post(dataset::build_route))
            .route("/ai-chat/pi/checkpoint", post(checkpoints::tool_route))
            .route("/ai-chat/pi/memory", get(memory::recall_route))
            .route("/ai-chat/chats/:id/entries", get(sessions::entries))
            .route("/ai-chat/commands", get(commands))
            .route("/ai-chat/sessions", get(sessions::sessions))
            .route("/ai-chat/changelog", get(sessions::changelog))
            .route(
                "/ai-chat/system-prompt",
                get(sessions::system_prompt).put(sessions::save_system_prompt),
            )
            .route(
                "/ai-chat/instructions-file",
                get(sessions::instruction_file).put(sessions::save_instruction_file),
            )
            .route("/ai-chat/chats/:id/import", post(sessions::import))
            .route("/ai-chat/chats/:id/share", post(sessions::share))
            .route(
                "/ai-chat/pi-sessions",
                get(pi_sessions::list).delete(pi_sessions::remove),
            )
            .route("/ai-chat/pi-sessions/entries", get(pi_sessions::entries))
            .route("/ai-chat/pi-sessions/search", get(pi_sessions::search))
            .route("/ai-chat/pi-sessions/open", post(pi_sessions::open))
            .route("/ai-chat/avatar", get(avatar::get).put(avatar::put))
            .route(
                "/ai-chat/avatar/files",
                post(avatar::upload).layer(axum::extract::DefaultBodyLimit::max(
                    crate::features::scratchpad::files::MAX_BYTES + 1024,
                )),
            )
            .route(
                "/ai-chat/missions",
                get(missions::list).post(missions::create),
            )
            .route(
                "/ai-chat/missions/:id",
                patch(missions::update).delete(missions::remove),
            )
            .route("/ai-chat/missions/:id/plan", post(missions::plan))
            .route("/ai-chat/missions/:id/auto-plan", post(missions::auto_plan))
            .route("/ai-chat/trash", get(trash::get))
            .route("/ai-chat/trash/:id/restore", post(trash::put_back))
            .route("/ai-chat/trash/:id", axum::routing::delete(trash::remove))
            .route("/ai-chat/ws", get(bridge::ws))
    }
}

#[derive(Deserialize)]
struct ListQuery {
    #[serde(default)]
    archived: bool,
}

#[derive(serde::Serialize)]
struct ChatItem {
    #[serde(flatten)]
    chat: Chat,
    /// Pi's name for the session (`/name`, else its first message), read from
    /// Pi's file: vesper keeps no name of its own. Empty = nothing sent yet.
    name: String,
}

async fn list(
    State(state): State<AppState>,
    caller: Caller,
    Query(q): Query<ListQuery>,
) -> Result<Json<Vec<ChatItem>>, ApiError> {
    let agent_dir = state.pi.agent_dir();
    let mut items = vec![];
    for chat in chats::list(&state.db, caller.user_id, q.archived).await? {
        items.push((
            chats::session_path(&state.db, caller.user_id, &chat.id, &agent_dir).await?,
            chat,
        ));
    }
    let items = tokio::task::spawn_blocking(move || {
        items
            .into_iter()
            .map(|(file, chat)| ChatItem {
                name: file.map(|f| sessions::label(&f)).unwrap_or_default(),
                chat,
            })
            .collect()
    });
    Ok(Json(items.await.map_err(ApiError::internal)?))
}

/// Every device refreshes its list (`chats_changed` on /api/events).
async fn update(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
    Json(mut patch): Json<ChatPatch>,
) -> Result<Json<Chat>, ApiError> {
    if let Some(mode) = &patch.mode {
        check_mode(&caller, mode, true)?;
    }
    if let Some(folder) = &patch.workspace {
        patch.workspace = Some(check_workspace(&state, &caller, &id, folder).await?);
    }
    let Some(chat) = chats::update(&state.db, caller.user_id, &id, &patch).await? else {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "chat.not_found"));
    };
    if patch.workspace.is_some() {
        // Pi fixes its cwd when it starts: the next attach spawns it in the new folder.
        state.pi.stop(caller.user_id, Some(&id)).await?;
    }
    state.hub.publish(caller.user_id, serde_json::json!({ "type": "chats_changed", "chat_id": chat.id, "draft_only": patch.title.is_none() && patch.pinned.is_none() && patch.archived.is_none() && patch.mode.is_none() && patch.workspace.is_none() }));
    Ok(Json(chat))
}

/// Deletes an archived chat; its Pi session file goes to the trash (the
/// terminal's `pi --resume` loses it too). Only the person's app deletes; the UI asks first.
async fn remove(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
    if !LOGIN_CLIENTS.contains(&caller.client.as_str()) {
        return Err(AuthError::Forbidden.into());
    }
    state.pi.stop(caller.user_id, Some(&id)).await?;
    let agent_dir = state.pi.agent_dir();
    let Some(file) = chats::delete_archived(&state.db, caller.user_id, &id, &agent_dir).await?
    else {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "chat.not_found"));
    };
    // Only a session file inside Pi's home, never whatever a row points at.
    let inside = |f: &std::path::Path| {
        f.extension().is_some_and(|e| e == "jsonl")
            && f.canonicalize()
                .ok()
                .zip(agent_dir.canonicalize().ok())
                .is_some_and(|(f, dir)| f.starts_with(dir))
    };
    if let Some(file) = file.filter(|f| inside(f)) {
        if let Err(e) = trash::put(&trash::user_dir(caller.user_id), &agent_dir, &file) {
            tracing::warn!("could not move {} to the trash: {e}", file.display());
        }
    }
    state.hub.publish(
        caller.user_id,
        serde_json::json!({ "type": "chats_changed", "chat_id": id, "draft_only": false }),
    );
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct Rename {
    name: String,
}

/// Names the chat's Pi session (Pi's `set_session_name`, the same as `/name`):
/// one name, in Pi's file, the same in `pi --resume`. Starts the chat's Pi
/// if it is asleep.
async fn rename(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
    Json(body): Json<Rename>,
) -> Result<StatusCode, ApiError> {
    if !chats::owned(&state.db, caller.user_id, &id).await? {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "chat.not_found"));
    }
    let name = crate::core::truncate_chars(body.name.trim(), chats::MAX_TITLE_CHARS).to_owned();
    let lane = state
        .pi
        .lane(caller.user_id, Some(&id))
        .await
        .map_err(bridge::BridgeError::from)?;
    bridge::ensure_session(&state.db, &lane, &id, &state.pi.agent_dir()).await?;
    lane.process
        .request(
            serde_json::json!({ "type": "set_session_name", "name": name }),
            crate::pi::DEFAULT_TIMEOUT,
        )
        .await
        .map_err(bridge::BridgeError::from)?;
    state.hub.publish(
        caller.user_id,
        serde_json::json!({ "type": "chats_changed", "chat_id": id, "draft_only": false }),
    );
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct RunCode {
    lang: String,
    code: String,
}

#[derive(serde::Serialize)]
struct RunResult {
    ok: bool,
    stdout: String,
    stderr: String,
    error: Option<String>,
    duration_ms: u128,
}

/// Runs a code block of the chat (the Canvas' ▶) in the chat's folder with
/// the language's installed interpreter, the scratchpad's runner. Medium
/// risk, in the chat: its rules and mode decide whether the person is asked.
async fn run_code(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
    Json(body): Json<RunCode>,
) -> Result<Json<RunResult>, ApiError> {
    use crate::features::scratchpad::runs;
    if !LOGIN_CLIENTS.contains(&caller.client.as_str()) {
        return Err(AuthError::Forbidden.into());
    }
    if !chats::owned(&state.db, caller.user_id, &id).await? {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "chat.not_found"));
    }
    let (program, args) = runs::interpreter(&body.lang)
        .ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "notes.run_unsupported"))?;
    let req = crate::core::permissions::Request {
        user_id: caller.user_id,
        scope: "tool".into(),
        target: "chat.run".into(),
        resource: format!(
            "{}: {}",
            body.lang,
            crate::core::truncate_chars(&body.code, 300)
        ),
        client: caller.client.clone(),
        chat_id: Some(id.clone()),
        risk: "medium".into(),
    };
    if !crate::core::permissions::check_and_wait(&state.db, &state.hub, &req, &caller.session_id)
        .await?
    {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "permission.denied"));
    }
    let cwd = paths::workspace(&state.db, &paths::data_dir(), caller.user_id, Some(&id))
        .await
        .map_err(|_| ApiError::new(StatusCode::CONFLICT, "chat.workspace_missing"))?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "chat.not_found"))?;
    let started = std::time::Instant::now();
    let (ok, stdout, stderr, error) = runs::execute(&program, args, &body.code, &cwd).await;
    Ok(Json(RunResult {
        ok,
        stdout,
        stderr,
        error,
        duration_ms: started.elapsed().as_millis(),
    }))
}

/// A mode loosens the permission gate, so only the person's own app changes
/// it: Pi (or a paired tool) never widens what it may do.
fn check_mode(caller: &Caller, mode: &str, may_clear: bool) -> Result<(), ApiError> {
    if !LOGIN_CLIENTS.contains(&caller.client.as_str()) {
        return Err(AuthError::Forbidden.into());
    }
    if chats::MODES.contains(&mode) || (may_clear && mode.is_empty()) {
        Ok(())
    } else {
        Err(ApiError::new(StatusCode::BAD_REQUEST, "chat.invalid_mode"))
    }
}

/// A folder is chosen while the chat is empty (Pi writes the session file
/// on the first message): after that the conversation belongs to its
/// project. Choosing it is the person's call (files inside are low risk),
/// so only their app does it. Returns the path to store ("" = default).
async fn check_workspace(
    state: &AppState,
    caller: &Caller,
    chat_id: &str,
    folder: &str,
) -> Result<String, ApiError> {
    if !LOGIN_CLIENTS.contains(&caller.client.as_str()) {
        return Err(AuthError::Forbidden.into());
    }
    let agent_dir = state.pi.agent_dir();
    if chats::session_path(&state.db, caller.user_id, chat_id, &agent_dir)
        .await?
        .is_some_and(|p| p.is_file())
    {
        return Err(ApiError::new(StatusCode::CONFLICT, "chat.workspace_locked"));
    }
    if folder.is_empty() {
        return Ok(String::new());
    }
    let path = std::path::Path::new(folder);
    match path.canonicalize() {
        Ok(dir) if path.is_absolute() && dir.is_dir() => Ok(dir.display().to_string()),
        _ => Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            "chat.workspace_invalid",
        )),
    }
}

#[derive(serde::Serialize)]
struct Workspaces {
    default: String,
    recent: Vec<String>,
}

/// The person's default folder and the ones their chats used lately.
async fn workspaces(
    State(state): State<AppState>,
    caller: Caller,
) -> Result<Json<Workspaces>, ApiError> {
    let default = paths::user_workspace(&state.db, &paths::data_dir(), caller.user_id)
        .await
        .map_err(ApiError::internal)?
        .map(|d| d.display().to_string())
        .unwrap_or_default();
    Ok(Json(Workspaces {
        default,
        recent: chats::recent_workspaces(&state.db, caller.user_id, 8).await?,
    }))
}

#[derive(Deserialize)]
struct FolderQuery {
    path: Option<String>,
}

#[derive(serde::Serialize)]
struct Folder {
    name: String,
    path: String,
}

#[derive(serde::Serialize)]
struct Folders {
    path: String,
    parent: Option<String>,
    folders: Vec<Folder>,
}

/// The folders inside one folder (home when none is given), to pick a
/// workspace from the browser, which cannot see real paths. Hidden ones
/// are left out. Only the person's app browses.
async fn folders(caller: Caller, Query(q): Query<FolderQuery>) -> Result<Json<Folders>, ApiError> {
    if !LOGIN_CLIENTS.contains(&caller.client.as_str()) {
        return Err(AuthError::Forbidden.into());
    }
    let start = q
        .path
        .filter(|p| !p.is_empty())
        .map(std::path::PathBuf::from)
        .or_else(paths::home_dir)
        .unwrap_or_else(|| "/".into());
    let dir = start
        .canonicalize()
        .map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "chat.workspace_invalid"))?;
    let entries = std::fs::read_dir(&dir)
        .map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "chat.workspace_invalid"))?;
    let mut folders: Vec<Folder> = entries
        .flatten()
        .filter(|e| e.path().is_dir())
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            (!name.starts_with('.')).then(|| Folder {
                path: e.path().display().to_string(),
                name,
            })
        })
        .collect();
    folders.sort_by_key(|f| f.name.to_lowercase());
    Ok(Json(Folders {
        parent: dir.parent().map(|p| p.display().to_string()),
        path: dir.display().to_string(),
        folders,
    }))
}

#[derive(serde::Serialize, Deserialize)]
struct DefaultMode {
    mode: String,
}

/// The person's default chat mode (chats with no mode of their own follow it).
async fn default_mode(
    State(state): State<AppState>,
    caller: Caller,
) -> Result<Json<DefaultMode>, ApiError> {
    let (mode,): (String,) = sqlx::query_as("SELECT chat_mode FROM users WHERE id = ?")
        .bind(caller.user_id)
        .fetch_one(&state.db)
        .await?;
    Ok(Json(DefaultMode { mode }))
}

async fn set_default_mode(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<DefaultMode>,
) -> Result<Json<DefaultMode>, ApiError> {
    check_mode(&caller, &body.mode, false)?;
    sqlx::query("UPDATE users SET chat_mode = ? WHERE id = ?")
        .bind(&body.mode)
        .bind(caller.user_id)
        .execute(&state.db)
        .await?;
    state.hub.publish(
        caller.user_id,
        serde_json::json!({ "type": "chats_changed", "draft_only": false }),
    );
    Ok(Json(body))
}

#[derive(serde::Serialize, sqlx::FromRow)]
struct Command {
    command: String,
    channel: String,
    method: String,
    usage: String,
    description: String,
}

/// Pi's slash commands as vesper offers them (`pi_operations` with a
/// command); the description is the English fallback, the UI localizes by command.
async fn commands(
    State(state): State<AppState>,
    _caller: Caller,
) -> Result<Json<Vec<Command>>, ApiError> {
    Ok(Json(
        sqlx::query_as("SELECT command, channel, method, usage, description FROM pi_operations WHERE command IS NOT NULL ORDER BY command")
            .fetch_all(&state.db)
            .await?,
    ))
}

#[derive(serde::Serialize, sqlx::FromRow)]
struct Usage {
    runs: i64,
    input_tokens: i64,
    output_tokens: i64,
    cache_read_tokens: i64,
    cache_write_tokens: i64,
    cost_usd: f64,
    tool_calls: i64,
    duration_ms: i64,
}

/// What this chat has used over all its runs (`pi_usage`).
async fn usage(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<Json<Usage>, ApiError> {
    if !chats::owned(&state.db, caller.user_id, &id).await? {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "chat.not_found"));
    }
    Ok(Json(
        sqlx::query_as(
            "SELECT count(*) AS runs, coalesce(sum(input_tokens), 0) AS input_tokens, coalesce(sum(output_tokens), 0) AS output_tokens,
               coalesce(sum(cache_read_tokens), 0) AS cache_read_tokens, coalesce(sum(cache_write_tokens), 0) AS cache_write_tokens,
               coalesce(sum(cost_usd), 0.0) AS cost_usd, coalesce(sum(tool_calls), 0) AS tool_calls, coalesce(sum(duration_ms), 0) AS duration_ms
             FROM pi_usage WHERE chat_id = ? AND user_id = ?",
        )
        .bind(&id)
        .bind(caller.user_id)
        .fetch_one(&state.db)
        .await?,
    ))
}

#[derive(Deserialize)]
struct NewChat {
    #[serde(default)]
    title: String,
}

async fn create(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<NewChat>,
) -> Result<Json<Chat>, ApiError> {
    Ok(Json(
        chats::create(&state.db, caller.user_id, &body.title).await?,
    ))
}
