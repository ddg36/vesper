// Scratchpad tab: personal notes made of blocks that the person and Pi edit
// together (Pi through the notes.* tools). Mirror of ui/src/modules/scratchpad/.
// Routes under /api/scratchpad/; storage and live sync in store.rs.

pub mod files;
pub mod runs;
pub mod store;

use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, Path, Query, State};
use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, patch, post, put};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::api::ApiError;
use crate::core::auth::{AuthError, LOGIN_CLIENTS};
use crate::core::sessions::Caller;
use crate::core::{chats, paths, permissions, truncate_chars};
use crate::features::Feature;
use crate::state::AppState;
use crate::tools::web;
use store::{BlockPatch, By, NewBlock, NoteError, NotePatch};

pub struct ScratchpadFeature;

impl Feature for ScratchpadFeature {
    fn id(&self) -> &'static str {
        "scratchpad"
    }

    fn routes(&self) -> Router<AppState> {
        Router::new()
            .route("/scratchpad/notes", get(list).post(create))
            .route(
                "/scratchpad/notes/:id",
                get(open).patch(update_note).delete(delete_note),
            )
            .route("/scratchpad/notes/:id/blocks", post(add_blocks))
            .route("/scratchpad/notes/:id/undo", post(undo))
            .route("/scratchpad/notes/:id/redo", post(redo))
            .route(
                "/scratchpad/blocks/:id",
                patch(update_block).delete(delete_block),
            )
            .route("/scratchpad/blocks/:id/bookmark", post(bookmark))
            .route("/scratchpad/blocks/:id/run", post(run_block))
            .route("/scratchpad/notes/:id/runs", get(latest_runs))
            .route("/scratchpad/notes/:id/export", post(export))
            .route("/scratchpad/search", get(search))
            .route("/scratchpad/current", put(set_current))
            .route(
                "/scratchpad/notes/:id/files",
                post(upload).layer(DefaultBodyLimit::max(files::MAX_BYTES + 1024)),
            )
            .route("/scratchpad/files/:id", get(download))
            .route("/scratchpad/notes/:id/chat", post(note_chat))
    }
}

impl From<NoteError> for ApiError {
    fn from(err: NoteError) -> Self {
        let status = match err {
            NoteError::Db(err) => return ApiError::from(err),
            NoteError::NotFound => StatusCode::NOT_FOUND,
            NoteError::Invalid(_) | NoteError::BadFile(_) => StatusCode::BAD_REQUEST,
        };
        ApiError::new(status, err.to_string())
    }
}

fn by<'a>(state: &'a AppState, caller: &'a Caller) -> By<'a> {
    By {
        user_id: caller.user_id,
        session_id: &caller.session_id,
        hub: &state.hub,
    }
}

#[derive(Deserialize)]
struct ListQuery {
    #[serde(default)]
    archived: bool,
}

async fn list(
    State(state): State<AppState>,
    caller: Caller,
    Query(q): Query<ListQuery>,
) -> Result<Json<Vec<store::Note>>, ApiError> {
    Ok(Json(
        store::list_notes(&state.db, caller.user_id, q.archived).await?,
    ))
}

#[derive(Deserialize)]
struct NewNote {
    #[serde(default)]
    title: String,
}

async fn create(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<NewNote>,
) -> Result<Json<store::Note>, ApiError> {
    let note = store::create_note(&state.db, caller.user_id, &body.title).await?;
    state.hub.publish(caller.user_id, json!({ "type": "note_changed", "note_id": note.id, "revision": 0, "by": caller.session_id }));
    Ok(Json(note))
}

async fn open(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let (note, blocks) = store::get_note(&state.db, caller.user_id, &id).await?;
    Ok(Json(json!({ "note": note, "blocks": blocks })))
}

async fn update_note(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
    Json(patch): Json<NotePatch>,
) -> Result<Json<store::Note>, ApiError> {
    Ok(Json(
        store::update_note(&state.db, &by(&state, &caller), &id, &patch).await?,
    ))
}

/// Permanently deletes an archived note owned by the signed-in person.
/// Its blocks and history cascade; the separate chat and stored media are preserved.
async fn delete_note(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
    if !LOGIN_CLIENTS.contains(&caller.client.as_str()) {
        return Err(AuthError::Forbidden.into());
    }
    store::delete_archived_note(&state.db, &by(&state, &caller), &id).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct AddBlocks {
    /// Insert after this block; absent = at the end, "" = at the top.
    after: Option<String>,
    #[serde(default)]
    blocks: Vec<NewBlock>,
    /// Instead of `blocks`: markdown, split into blocks here ("send to scratchpad").
    markdown: Option<String>,
    /// The chat the content came from, and its Pi entry (message) id.
    source_chat_id: Option<String>,
    source_entry_id: Option<String>,
}

async fn add_blocks(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
    Json(body): Json<AddBlocks>,
) -> Result<Json<Vec<store::Block>>, ApiError> {
    let blocks = match body.markdown {
        Some(markdown) => store::markdown_to_blocks(&markdown),
        None => body.blocks,
    };
    if blocks.is_empty() {
        return Err(NoteError::Invalid("no blocks".into()).into());
    }
    if let Some(chat_id) = &body.source_chat_id {
        if !chats::owned(&state.db, caller.user_id, chat_id).await? {
            return Err(ApiError::new(StatusCode::NOT_FOUND, "chat.not_found"));
        }
    }
    let entry = body
        .source_entry_id
        .as_deref()
        .filter(|_| body.source_chat_id.is_some());
    Ok(Json(
        store::insert_blocks(
            &state.db,
            &by(&state, &caller),
            &id,
            body.after.as_deref(),
            blocks,
            (body.source_chat_id.as_deref(), entry),
        )
        .await?,
    ))
}

async fn update_block(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
    Json(patch): Json<BlockPatch>,
) -> Result<Json<store::Block>, ApiError> {
    Ok(Json(
        store::update_block(&state.db, &by(&state, &caller), &id, &patch).await?,
    ))
}

#[derive(Deserialize)]
struct Bookmark {
    url: String,
}

/// Turns a block into a bookmark: the page's title and first words, fetched
/// like web.fetch (public addresses only). A page that cannot be read still
/// saves its link.
async fn bookmark(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
    Json(body): Json<Bookmark>,
) -> Result<Json<store::Block>, ApiError> {
    let url = reqwest::Url::parse(body.url.trim())
        .ok()
        .filter(|u| matches!(u.scheme(), "http" | "https"))
        .ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "web.invalid_url"))?;
    store::get_block(&state.db, caller.user_id, &id).await?;
    let page = web::page_summary(url.as_str()).await.unwrap_or_default();
    let patch = BlockPatch {
        kind: Some("bookmark".into()),
        text: Some(page["title"].as_str().unwrap_or_default().to_owned()),
        data: Some(
            json!({ "url": url.as_str(), "description": page["text"].as_str().unwrap_or_default() }),
        ),
        after: None,
    };
    Ok(Json(
        store::update_block(&state.db, &by(&state, &caller), &id, &patch).await?,
    ))
}

/// Runs a code block. Medium risk even though the person clicked Run: the
/// code may have been written by Pi. The approval shows the code's start.
async fn run_block(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<Json<runs::Run>, ApiError> {
    let block = store::get_block(&state.db, caller.user_id, &id).await?;
    if block.kind != "code" {
        return Err(NoteError::Invalid("not a code block".into()).into());
    }
    let lang = block.data.0["lang"].as_str().unwrap_or_default().to_owned();
    let (program, args) = runs::interpreter(&lang)
        .ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "notes.run_unsupported"))?;
    let req = permissions::Request {
        user_id: caller.user_id,
        scope: "tool".into(),
        target: "notes.run".into(),
        resource: format!("{lang}: {}", truncate_chars(&block.text, 300)),
        client: caller.client.clone(),
        chat_id: None,
        risk: "medium".into(),
    };
    if !permissions::check_and_wait(&state.db, &state.hub, &req, &caller.session_id).await? {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "permission.denied"));
    }
    let cwd = paths::user_workspace(&state.db, &paths::data_dir(), caller.user_id)
        .await
        .map_err(|e| {
            ApiError::new(
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("notes.run_failed: {e}"),
            )
        })?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "scratchpad.not_found"))?;
    let started = std::time::Instant::now();
    let result = runs::execute(&program, args, &block.text, &cwd).await;
    Ok(Json(
        runs::record(
            &state.db,
            &block.id,
            &caller.session_id,
            block.updated_at,
            result,
            started,
        )
        .await?,
    ))
}

/// Writes the note to `<workspace>/scratchpad/<title>.md`, where Pi and the
/// terminal see it. A one-way copy: the DB stays the truth.
// ponytail: images stay links to vesper (`/api/scratchpad/files/...`); copy
// the files next to the export if it must work outside vesper.
async fn export(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let (note, blocks) = store::get_note(&state.db, caller.user_id, &id).await?;
    let io = |e: std::io::Error| {
        ApiError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("scratchpad.export_failed: {e}"),
        )
    };
    let dir = paths::user_workspace(&state.db, &paths::data_dir(), caller.user_id)
        .await
        .map_err(io)?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "scratchpad.not_found"))?
        .join("scratchpad");
    tokio::fs::create_dir_all(&dir).await.map_err(io)?;
    let path = dir.join(format!("{}.md", store::file_stem(&note.title, &note.id)));
    tokio::fs::write(&path, store::note_markdown(&note.title, &blocks))
        .await
        .map_err(io)?;
    Ok(Json(json!({ "path": path.display().to_string() })))
}

async fn latest_runs(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<Json<Vec<runs::Run>>, ApiError> {
    Ok(Json(runs::latest(&state.db, caller.user_id, &id).await?))
}

async fn delete_block(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    store::delete_block(&state.db, &by(&state, &caller), &id).await?;
    Ok(Json(json!({ "ok": true })))
}

async fn undo(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    Ok(Json(
        json!({ "done": store::undo(&state.db, &by(&state, &caller), &id, false).await? }),
    ))
}

async fn redo(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    Ok(Json(
        json!({ "done": store::undo(&state.db, &by(&state, &caller), &id, true).await? }),
    ))
}

#[derive(Deserialize)]
struct Current {
    note_id: String,
}

async fn set_current(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<Current>,
) -> Result<Json<Value>, ApiError> {
    store::set_current(&state.db, caller.user_id, &caller.session_id, &body.note_id).await?;
    Ok(Json(json!({ "ok": true })))
}

/// The body is the image itself; its type comes from its bytes.
async fn upload(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
    body: Bytes,
) -> Result<Json<files::NoteFile>, ApiError> {
    Ok(Json(
        files::save(
            &state.db,
            &paths::data_dir(),
            caller.user_id,
            Some(&id),
            &body,
        )
        .await?,
    ))
}

/// The note's own chat for the dock beside it: `{ chat_id }`, made on first use.
async fn note_chat(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, ApiError> {
    Ok(Json(
        serde_json::json!({ "chat_id": store::note_chat(&state.db, caller.user_id, &id).await? }),
    ))
}

async fn download(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<Response, ApiError> {
    let (mime, bytes) = files::read(&state.db, &paths::data_dir(), caller.user_id, &id).await?;
    let headers = [
        (header::CONTENT_TYPE, mime),
        (header::X_CONTENT_TYPE_OPTIONS, "nosniff".into()),
        (
            header::CACHE_CONTROL,
            "private, max-age=31536000, immutable".into(),
        ),
    ];
    Ok((headers, bytes).into_response())
}

#[derive(Deserialize)]
struct SearchQuery {
    q: String,
}

async fn search(
    State(state): State<AppState>,
    caller: Caller,
    Query(q): Query<SearchQuery>,
) -> Result<Json<Vec<store::Hit>>, ApiError> {
    Ok(Json(
        store::search(&state.db, caller.user_id, &q.q, 50).await?,
    ))
}
