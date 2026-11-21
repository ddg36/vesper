// Notes and their blocks (0002). One row per block, so the person typing in
// one block and Pi appending others never collide (Aurora saved a page as
// one JSON blob and lost edits). Every change bumps the note's revision and
// wakes the user's other devices (`note_changed` on /api/events).

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::types::Json;
use sqlx::SqlitePool;

use crate::core::hub::Hub;
use crate::core::{now_ms, truncate_chars};

pub const BLOCK_TYPES: [&str; 17] = [
    "paragraph",
    "heading_1",
    "heading_2",
    "heading_3",
    "bullet",
    "todo",
    "quote",
    "code",
    "image",
    "bookmark",
    "divider",
    "callout",
    "toggle",
    "mini_table",
    "mini_kanban",
    "form_field",
    "drawing",
];
const MAX_TITLE_CHARS: usize = 200;
const MAX_TEXT_CHARS: usize = 100_000;

#[derive(Serialize, sqlx::FromRow)]
pub struct Note {
    pub id: String,
    pub title: String,
    pub icon: Option<String>,
    pub position: f64,
    pub revision: i64,
    pub archived_at: Option<i64>,
    pub updated_at: i64,
    /// The note's own chat (the dock beside it), once it has been opened.
    pub chat_id: Option<String>,
}

#[derive(Serialize, sqlx::FromRow, Clone)]
pub struct Block {
    pub id: String,
    pub note_id: String,
    pub position: f64,
    #[serde(rename = "type")]
    #[sqlx(rename = "type")]
    pub kind: String,
    pub text: String,
    pub data: Json<Value>,
    pub source_chat_id: Option<String>,
    pub edited_by_session_id: Option<String>,
    pub updated_at: i64,
}

#[derive(Deserialize)]
pub struct NewBlock {
    #[serde(rename = "type", default = "paragraph")]
    pub kind: String,
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    pub data: Option<Value>,
}

fn paragraph() -> String {
    "paragraph".into()
}

impl Default for NewBlock {
    fn default() -> Self {
        Self {
            kind: paragraph(),
            text: String::new(),
            data: None,
        }
    }
}

#[derive(Deserialize, Default)]
pub struct BlockPatch {
    #[serde(rename = "type")]
    pub kind: Option<String>,
    pub text: Option<String>,
    pub data: Option<Value>,
    /// Move right after this block (`""` = to the top).
    pub after: Option<String>,
}

#[derive(Deserialize, Default)]
pub struct NotePatch {
    pub title: Option<String>,
    pub icon: Option<String>,
    pub archived: Option<bool>,
}

#[derive(thiserror::Error, Debug)]
pub enum NoteError {
    #[error("scratchpad.not_found")]
    NotFound,
    #[error("scratchpad.invalid_block: {0}")]
    Invalid(String),
    #[error("scratchpad.bad_file: {0}")]
    BadFile(String),
    #[error(transparent)]
    Db(#[from] sqlx::Error),
}

/// Who made a change: the session (a `pi` one = the AI) and the hub to tell
/// the user's other devices.
pub struct By<'a> {
    pub user_id: i64,
    pub session_id: &'a str,
    pub hub: &'a Hub,
}

const NOTE_COLUMNS: &str = "id, title, icon, position, revision, archived_at, updated_at, chat_id";
const BLOCK_COLUMNS: &str =
    "id, note_id, position, type, text, data, source_chat_id, edited_by_session_id, updated_at";

pub async fn list_notes(
    db: &SqlitePool,
    user_id: i64,
    archived: bool,
) -> Result<Vec<Note>, sqlx::Error> {
    sqlx::query_as(&format!("SELECT {NOTE_COLUMNS} FROM notes WHERE user_id = ? AND (archived_at IS NOT NULL) = ? ORDER BY position"))
        .bind(user_id)
        .bind(archived)
        .fetch_all(db)
        .await
}

pub async fn create_note(db: &SqlitePool, user_id: i64, title: &str) -> Result<Note, sqlx::Error> {
    let now = now_ms();
    sqlx::query_as(&format!(
        "INSERT INTO notes (id, user_id, title, position, created_at, updated_at)
         VALUES (?, ?, ?, (SELECT coalesce(max(position), 0) + 1 FROM notes WHERE user_id = ?), ?, ?) RETURNING {NOTE_COLUMNS}"
    ))
    .bind(uuid::Uuid::new_v4().to_string())
    .bind(user_id)
    .bind(truncate_chars(title.trim(), MAX_TITLE_CHARS))
    .bind(user_id)
    .bind(now)
    .bind(now)
    .fetch_one(db)
    .await
}

pub async fn update_note(
    db: &SqlitePool,
    by: &By<'_>,
    note_id: &str,
    patch: &NotePatch,
) -> Result<Note, NoteError> {
    let now = now_ms();
    let note: Option<Note> = sqlx::query_as(&format!(
        "UPDATE notes SET title = coalesce(?, title), icon = coalesce(?, icon),
           archived_at = CASE WHEN ? IS NULL THEN archived_at WHEN ? THEN coalesce(archived_at, ?) ELSE NULL END,
           revision = revision + 1, updated_at = ?
         WHERE id = ? AND user_id = ? RETURNING {NOTE_COLUMNS}"
    ))
    .bind(patch.title.as_deref().map(|t| truncate_chars(t.trim(), MAX_TITLE_CHARS)))
    .bind(&patch.icon)
    .bind(patch.archived)
    .bind(patch.archived)
    .bind(now)
    .bind(now)
    .bind(note_id)
    .bind(by.user_id)
    .fetch_optional(db)
    .await?;
    let note = note.ok_or(NoteError::NotFound)?;
    announce(by, &note.id, note.revision);
    Ok(note)
}

/// Permanently deletes only archived notes, and only for their owner.
/// BEGIN IMMEDIATE serializes this destructive operation with concurrent writes.
pub async fn delete_archived_note(
    db: &SqlitePool,
    by: &By<'_>,
    note_id: &str,
) -> Result<(), NoteError> {
    let mut tx = db.begin_with("BEGIN IMMEDIATE").await?;
    let deleted: Option<(String,)> = sqlx::query_as(
        "DELETE FROM notes WHERE id = ? AND user_id = ? AND archived_at IS NOT NULL RETURNING id",
    )
    .bind(note_id)
    .bind(by.user_id)
    .fetch_optional(&mut *tx)
    .await?;
    if deleted.is_none() {
        return Err(NoteError::NotFound);
    }
    tx.commit().await?;
    by.hub.publish(
        by.user_id,
        json!({ "type": "note_deleted", "note_id": note_id, "by": by.session_id }),
    );
    Ok(())
}

pub async fn get_note(
    db: &SqlitePool,
    user_id: i64,
    note_id: &str,
) -> Result<(Note, Vec<Block>), NoteError> {
    let note: Note = sqlx::query_as(&format!(
        "SELECT {NOTE_COLUMNS} FROM notes WHERE id = ? AND user_id = ?"
    ))
    .bind(note_id)
    .bind(user_id)
    .fetch_optional(db)
    .await?
    .ok_or(NoteError::NotFound)?;
    let blocks = sqlx::query_as(&format!(
        "SELECT {BLOCK_COLUMNS} FROM note_blocks WHERE note_id = ? ORDER BY position"
    ))
    .bind(note_id)
    .fetch_all(db)
    .await?;
    Ok((note, blocks))
}

/// The note's own chat (the dock beside it): made the first time it is asked
/// for, then always the same one. Two devices asking at once keep one of them.
pub async fn note_chat(db: &SqlitePool, user_id: i64, note_id: &str) -> Result<String, NoteError> {
    let row: Option<(Option<String>, String)> =
        sqlx::query_as("SELECT chat_id, title FROM notes WHERE id = ? AND user_id = ?")
            .bind(note_id)
            .bind(user_id)
            .fetch_optional(db)
            .await?;
    let (chat_id, title) = row.ok_or(NoteError::NotFound)?;
    if let Some(ref cid) = chat_id {
        let exists: Option<(String,)> = sqlx::query_as(
            "SELECT id FROM chats WHERE id = ? AND user_id = ? AND archived_at IS NULL",
        )
        .bind(cid)
        .bind(user_id)
        .fetch_optional(db)
        .await?;
        if exists.is_some() {
            return Ok(cid.clone());
        }
    }
    // If no chat, or previous chat was deleted or archived, create a fresh one
    let chat = crate::core::chats::create(db, user_id, &title).await?;
    sqlx::query("UPDATE notes SET chat_id = ? WHERE id = ? AND user_id = ?")
        .bind(&chat.id)
        .bind(note_id)
        .bind(user_id)
        .execute(db)
        .await?;
    Ok(chat.id)
}

pub async fn get_block(db: &SqlitePool, user_id: i64, block_id: &str) -> Result<Block, NoteError> {
    sqlx::query_as(&format!("SELECT {} FROM note_blocks b JOIN notes n ON n.id = b.note_id WHERE b.id = ? AND n.user_id = ?", BLOCK_COLUMNS.split(", ").map(|c| format!("b.{c}")).collect::<Vec<_>>().join(", ")))
        .bind(block_id)
        .bind(user_id)
        .fetch_optional(db)
        .await?
        .ok_or(NoteError::NotFound)
}

/// A write transaction that takes the lock when it starts. These read the
/// note first; a deferred one that read and then wrote failed at once
/// (SQLITE_BUSY, which busy_timeout does not cover) when another write to the
/// note landed in between. Immediate ones wait for each other instead.
async fn write(db: &SqlitePool) -> Result<sqlx::Transaction<'static, sqlx::Sqlite>, sqlx::Error> {
    db.begin_with("BEGIN IMMEDIATE").await
}

/// Inserts after `after` (None = at the end, `""` = at the top), in order.
pub async fn insert_blocks(
    db: &SqlitePool,
    by: &By<'_>,
    note_id: &str,
    after: Option<&str>,
    blocks: Vec<NewBlock>,
    source: (Option<&str>, Option<&str>),
) -> Result<Vec<Block>, NoteError> {
    let (source_chat_id, source_entry_id) = source;
    for block in &blocks {
        check_type(&block.kind)?;
    }
    let mut tx = write(db).await?;
    owned_note(&mut tx, by.user_id, note_id).await?;
    let (mut low, high) = gap(&mut tx, note_id, after).await?;
    let step = (high - low) / (blocks.len() as f64 + 1.0);
    let now = now_ms();
    let group = new_group();
    let mut created = Vec::with_capacity(blocks.len());
    for block in blocks {
        low += step;
        let row: Block = sqlx::query_as(&format!(
            "INSERT INTO note_blocks (id, note_id, position, type, text, data, source_chat_id, source_entry_id, edited_by_session_id, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING {BLOCK_COLUMNS}"
        ))
        .bind(uuid::Uuid::new_v4().to_string())
        .bind(note_id)
        .bind(low)
        .bind(&block.kind)
        .bind(truncate_chars(&block.data.as_ref().and_then(|d| derived_text(&block.kind, d)).unwrap_or(block.text), MAX_TEXT_CHARS))
        .bind(block.data.unwrap_or_else(|| json!({})).to_string())
        .bind(source_chat_id)
        .bind(source_entry_id)
        .bind(by.session_id)
        .bind(now)
        .bind(now)
        .fetch_one(&mut *tx)
        .await?;
        let after = block_state(&mut tx, &row.id).await?;
        record(
            &mut tx,
            by,
            note_id,
            &group,
            &row.id,
            "create",
            None,
            Some(&after),
        )
        .await?;
        created.push(row);
    }
    let revision = bump(&mut tx, note_id).await?;
    tx.commit().await?;
    announce(by, note_id, revision);
    Ok(created)
}

pub async fn update_block(
    db: &SqlitePool,
    by: &By<'_>,
    block_id: &str,
    patch: &BlockPatch,
) -> Result<Block, NoteError> {
    if let Some(kind) = &patch.kind {
        check_type(kind)?;
    }
    let mut tx = write(db).await?;
    let note_id = block_note(&mut tx, by.user_id, block_id).await?;
    let position = match &patch.after {
        Some(after) if after == block_id => return Err(NoteError::Invalid("after itself".into())),
        Some(after) => {
            let (low, high) = gap(&mut tx, &note_id, Some(after)).await?;
            Some((low + high) / 2.0)
        }
        None => None,
    };
    let before = block_state(&mut tx, block_id).await?;
    // A table's or a board's text is its cells / cards (for search), derived here.
    let mut text = patch
        .text
        .as_deref()
        .map(|t| truncate_chars(t, MAX_TEXT_CHARS).to_owned());
    if let Some(data) = &patch.data {
        let kind = match &patch.kind {
            Some(kind) => kind.clone(),
            None => {
                sqlx::query_as::<_, (String,)>("SELECT type FROM note_blocks WHERE id = ?")
                    .bind(block_id)
                    .fetch_one(&mut *tx)
                    .await?
                    .0
            }
        };
        if let Some(derived) = derived_text(&kind, data) {
            text = Some(truncate_chars(&derived, MAX_TEXT_CHARS).to_owned());
        }
    }
    let block: Block = sqlx::query_as(&format!(
        "UPDATE note_blocks SET type = coalesce(?, type), text = coalesce(?, text), data = coalesce(?, data),
           position = coalesce(?, position), edited_by_session_id = ?, updated_at = ?
         WHERE id = ? RETURNING {BLOCK_COLUMNS}"
    ))
    .bind(&patch.kind)
    .bind(text)
    .bind(patch.data.as_ref().map(Value::to_string))
    .bind(position)
    .bind(by.session_id)
    .bind(now_ms())
    .bind(block_id)
    .fetch_one(&mut *tx)
    .await?;
    let after = block_state(&mut tx, block_id).await?;
    let only_moved = patch.kind.is_none()
        && patch.text.is_none()
        && patch.data.is_none()
        && patch.after.is_some();
    record(
        &mut tx,
        by,
        &note_id,
        &new_group(),
        block_id,
        if only_moved { "move" } else { "update" },
        Some(&before),
        Some(&after),
    )
    .await?;
    let revision = bump(&mut tx, &note_id).await?;
    tx.commit().await?;
    announce(by, &note_id, revision);
    Ok(block)
}

pub async fn delete_block(db: &SqlitePool, by: &By<'_>, block_id: &str) -> Result<(), NoteError> {
    let mut tx = write(db).await?;
    let note_id = block_note(&mut tx, by.user_id, block_id).await?;
    let before = block_state(&mut tx, block_id).await?;
    sqlx::query("DELETE FROM note_blocks WHERE id = ?")
        .bind(block_id)
        .execute(&mut *tx)
        .await?;
    record(
        &mut tx,
        by,
        &note_id,
        &new_group(),
        block_id,
        "delete",
        Some(&before),
        None,
    )
    .await?;
    let revision = bump(&mut tx, &note_id).await?;
    tx.commit().await?;
    announce(by, &note_id, revision);
    Ok(())
}

/// Undoes the note's last action (or redoes the last undone one), whoever
/// made it: the person on any device or Pi. One action = one group of rows
/// in `note_history`. False = nothing to undo / redo.
// ponytail: title / icon changes are not in the history (the title field
// has the browser's own undo); record them as action 'note' if that falls short.
pub async fn undo(
    db: &SqlitePool,
    by: &By<'_>,
    note_id: &str,
    redo: bool,
) -> Result<bool, NoteError> {
    let mut tx = write(db).await?;
    owned_note(&mut tx, by.user_id, note_id).await?;
    let group: Option<(String,)> = sqlx::query_as(if redo {
        "SELECT group_id FROM note_history WHERE note_id = ? AND undone_at IS NOT NULL ORDER BY id LIMIT 1"
    } else {
        "SELECT group_id FROM note_history WHERE note_id = ? AND undone_at IS NULL ORDER BY id DESC LIMIT 1"
    })
    .bind(note_id)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((group,)) = group else {
        return Ok(false);
    };
    let mut rows: Vec<(String, Option<String>, Option<String>)> =
        sqlx::query_as("SELECT block_id, before_state, after_state FROM note_history WHERE group_id = ? ORDER BY id").bind(&group).fetch_all(&mut *tx).await?;
    if !redo {
        rows.reverse();
    }
    for (block_id, before, after) in rows {
        match if redo { after } else { before } {
            Some(state) => restore_block(&mut tx, note_id, &state).await?,
            None => {
                sqlx::query("DELETE FROM note_blocks WHERE id = ?")
                    .bind(&block_id)
                    .execute(&mut *tx)
                    .await?;
            }
        }
    }
    sqlx::query("UPDATE note_history SET undone_at = ? WHERE group_id = ?")
        .bind((!redo).then(now_ms))
        .bind(&group)
        .execute(&mut *tx)
        .await?;
    let revision = bump(&mut tx, note_id).await?;
    tx.commit().await?;
    announce(by, note_id, revision);
    Ok(true)
}

const BLOCK_STATE: &str = "json_object('id', id, 'position', position, 'type', type, 'label', label, 'text', text, 'data', json(data),
  'source_chat_id', source_chat_id, 'source_entry_id', source_entry_id, 'edited_by_session_id', edited_by_session_id,
  'created_at', created_at, 'updated_at', updated_at)";

fn new_group() -> String {
    uuid::Uuid::new_v4().to_string()
}

async fn block_state(
    tx: &mut sqlx::SqliteConnection,
    block_id: &str,
) -> Result<String, sqlx::Error> {
    let (state,): (String,) = sqlx::query_as(&format!(
        "SELECT {BLOCK_STATE} FROM note_blocks WHERE id = ?"
    ))
    .bind(block_id)
    .fetch_one(tx)
    .await?;
    Ok(state)
}

/// One history row of an action; a new action drops what was undone (no redo past it).
#[allow(clippy::too_many_arguments)]
async fn record(
    tx: &mut sqlx::SqliteConnection,
    by: &By<'_>,
    note_id: &str,
    group: &str,
    block_id: &str,
    action: &str,
    before: Option<&str>,
    after: Option<&str>,
) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM note_history WHERE note_id = ? AND undone_at IS NOT NULL")
        .bind(note_id)
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "INSERT INTO note_history (note_id, group_id, block_id, action, before_state, after_state, session_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, (SELECT id FROM sessions WHERE id = ?), ?)",
    )
    .bind(note_id)
    .bind(group)
    .bind(block_id)
    .bind(action)
    .bind(before)
    .bind(after)
    .bind(by.session_id)
    .bind(now_ms())
    .execute(tx)
    .await?;
    Ok(())
}

/// Puts a block back exactly as `state` (a `BLOCK_STATE`), recreating it if
/// it was deleted. A chat or session gone since then becomes NULL.
async fn restore_block(
    tx: &mut sqlx::SqliteConnection,
    note_id: &str,
    state: &str,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO note_blocks (id, note_id, position, type, label, text, data, source_chat_id, source_entry_id, edited_by_session_id, created_at, updated_at)
         SELECT json_extract(j, '$.id'), ?, json_extract(j, '$.position'), json_extract(j, '$.type'), json_extract(j, '$.label'),
           json_extract(j, '$.text'), json_extract(j, '$.data'),
           (SELECT id FROM chats WHERE id = json_extract(j, '$.source_chat_id')), json_extract(j, '$.source_entry_id'),
           (SELECT id FROM sessions WHERE id = json_extract(j, '$.edited_by_session_id')),
           json_extract(j, '$.created_at'), json_extract(j, '$.updated_at')
         FROM (SELECT ? AS j) WHERE true
         ON CONFLICT(id) DO UPDATE SET position = excluded.position, type = excluded.type, label = excluded.label, text = excluded.text,
           data = excluded.data, source_chat_id = excluded.source_chat_id, source_entry_id = excluded.source_entry_id,
           edited_by_session_id = excluded.edited_by_session_id, updated_at = excluded.updated_at",
    )
    .bind(note_id)
    .bind(state)
    .execute(tx)
    .await?;
    Ok(())
}

/// The note the person has open (`user_context`, 0004), so Pi can act on
/// "this note".
// ponytail: only the scratchpad writes user_context; move it to a core
// continuity module when other tabs report where the person is.
pub async fn set_current(
    db: &SqlitePool,
    user_id: i64,
    session_id: &str,
    note_id: &str,
) -> Result<(), NoteError> {
    let done = sqlx::query(
        "INSERT INTO user_context (user_id, view, note_id, session_id, updated_at)
         SELECT ?, 'scratchpad', id, (SELECT id FROM sessions WHERE id = ?), ? FROM notes WHERE id = ? AND user_id = ?
         ON CONFLICT(user_id) DO UPDATE SET view = excluded.view, note_id = excluded.note_id, block_id = NULL,
           session_id = excluded.session_id, updated_at = excluded.updated_at",
    )
    .bind(user_id)
    .bind(session_id)
    .bind(now_ms())
    .bind(note_id)
    .bind(user_id)
    .execute(db)
    .await?;
    if done.rows_affected() == 0 {
        Err(NoteError::NotFound)
    } else {
        Ok(())
    }
}

pub async fn current(db: &SqlitePool, user_id: i64) -> Result<Option<String>, sqlx::Error> {
    let row: Option<(String,)> = sqlx::query_as(
        "SELECT n.id FROM user_context c JOIN notes n ON n.id = c.note_id WHERE c.user_id = ? AND n.archived_at IS NULL",
    )
    .bind(user_id)
    .fetch_optional(db)
    .await?;
    Ok(row.map(|(id,)| id))
}

#[derive(Serialize, sqlx::FromRow)]
pub struct Hit {
    pub note_id: String,
    pub note_title: String,
    pub block_id: String,
    pub snippet: String,
}

/// Accent-insensitive search over the user's blocks. The person's words are
/// quoted, so FTS operators in them are plain text.
pub async fn search(
    db: &SqlitePool,
    user_id: i64,
    query: &str,
    limit: i64,
) -> Result<Vec<Hit>, sqlx::Error> {
    let terms: Vec<String> = query
        .split_whitespace()
        .map(|w| format!("\"{}\"", w.replace('"', "\"\"")))
        .collect();
    if terms.is_empty() {
        return Ok(vec![]);
    }
    sqlx::query_as(
        "SELECT b.note_id, n.title AS note_title, b.id AS block_id, snippet(note_search, 0, '[', ']', '…', 12) AS snippet
         FROM note_search JOIN note_blocks b ON b.rowid = note_search.rowid JOIN notes n ON n.id = b.note_id
         WHERE note_search MATCH ? AND n.user_id = ? AND n.archived_at IS NULL ORDER BY rank LIMIT ?",
    )
    .bind(terms.join(" "))
    .bind(user_id)
    .bind(limit)
    .fetch_all(db)
    .await
}

fn check_type(kind: &str) -> Result<(), NoteError> {
    if BLOCK_TYPES.contains(&kind) {
        Ok(())
    } else {
        Err(NoteError::Invalid(format!("unknown type {kind}")))
    }
}

async fn owned_note(
    tx: &mut sqlx::SqliteConnection,
    user_id: i64,
    note_id: &str,
) -> Result<(), NoteError> {
    let found: Option<(i64,)> = sqlx::query_as("SELECT 1 FROM notes WHERE id = ? AND user_id = ?")
        .bind(note_id)
        .bind(user_id)
        .fetch_optional(tx)
        .await?;
    found.map(drop).ok_or(NoteError::NotFound)
}

async fn block_note(
    tx: &mut sqlx::SqliteConnection,
    user_id: i64,
    block_id: &str,
) -> Result<String, NoteError> {
    let found: Option<(String,)> =
        sqlx::query_as("SELECT b.note_id FROM note_blocks b JOIN notes n ON n.id = b.note_id WHERE b.id = ? AND n.user_id = ?")
            .bind(block_id)
            .bind(user_id)
            .fetch_optional(tx)
            .await?;
    found.map(|(id,)| id).ok_or(NoteError::NotFound)
}

/// The open interval of positions right after `after` (None = end, "" = top).
async fn gap(
    tx: &mut sqlx::SqliteConnection,
    note_id: &str,
    after: Option<&str>,
) -> Result<(f64, f64), NoteError> {
    let low = match after {
        None => {
            let (max,): (Option<f64>,) =
                sqlx::query_as("SELECT max(position) FROM note_blocks WHERE note_id = ?")
                    .bind(note_id)
                    .fetch_one(&mut *tx)
                    .await?;
            return Ok((max.unwrap_or(0.0), max.unwrap_or(0.0) + 1024.0));
        }
        Some("") => {
            let (min,): (Option<f64>,) =
                sqlx::query_as("SELECT min(position) FROM note_blocks WHERE note_id = ?")
                    .bind(note_id)
                    .fetch_one(&mut *tx)
                    .await?;
            let high = min.unwrap_or(1024.0);
            return Ok((high - 1024.0, high));
        }
        Some(id) => {
            let row: Option<(f64,)> =
                sqlx::query_as("SELECT position FROM note_blocks WHERE id = ? AND note_id = ?")
                    .bind(id)
                    .bind(note_id)
                    .fetch_optional(&mut *tx)
                    .await?;
            row.ok_or(NoteError::NotFound)?.0
        }
    };
    let (next,): (Option<f64>,) =
        sqlx::query_as("SELECT min(position) FROM note_blocks WHERE note_id = ? AND position > ?")
            .bind(note_id)
            .bind(low)
            .fetch_one(&mut *tx)
            .await?;
    // ponytail: halving positions runs out of precision after ~50 inserts in
    // the same gap; renumber the note's positions if that ever shows up.
    Ok((low, next.unwrap_or(low + 1024.0)))
}

async fn bump(tx: &mut sqlx::SqliteConnection, note_id: &str) -> Result<i64, sqlx::Error> {
    let (revision,): (i64,) = sqlx::query_as(
        "UPDATE notes SET revision = revision + 1, updated_at = ? WHERE id = ? RETURNING revision",
    )
    .bind(now_ms())
    .bind(note_id)
    .fetch_one(tx)
    .await?;
    Ok(revision)
}

fn announce(by: &By<'_>, note_id: &str, revision: i64) {
    by.hub.publish(by.user_id, json!({ "type": "note_changed", "note_id": note_id, "revision": revision, "by": by.session_id }));
}

/// Markdown (what Pi writes) as blocks: headings, bullets, todos, quotes,
/// fenced code, dividers; other lines join into paragraphs. Consecutive
/// items of one list, task list or quote are ONE block of rows (a task's
/// `checked` has one entry per row), as the Scratchpad draws them.
pub fn markdown_to_blocks(markdown: &str) -> Vec<NewBlock> {
    let mut blocks = Vec::new();
    let mut paragraph: Vec<&str> = Vec::new();
    let mut code: Option<(String, Vec<&str>)> = None;
    let block = |kind: &str, text: &str, data: Option<Value>| NewBlock {
        kind: kind.into(),
        text: text.into(),
        data,
    };
    let flush = |paragraph: &mut Vec<&str>, blocks: &mut Vec<NewBlock>| {
        if !paragraph.is_empty() {
            blocks.push(NewBlock {
                kind: "paragraph".into(),
                text: paragraph.join("\n"),
                data: None,
            });
            paragraph.clear();
        }
    };
    let mut table: Vec<Vec<String>> = Vec::new();
    // The kind of the list the previous line was an item of: a line of any
    // other kind (or a blank one) ends it.
    let mut list: Option<&'static str> = None;
    for line in markdown.lines() {
        let open_list = list.take();
        if code.is_none() {
            if let Some(row) = table_row(line) {
                flush(&mut paragraph, &mut blocks);
                if !row
                    .iter()
                    .all(|c| !c.is_empty() && c.chars().all(|ch| matches!(ch, '-' | ':' | ' ')))
                {
                    table.push(row);
                }
                continue;
            }
            flush_table(&mut table, &mut blocks);
        }
        if let Some((lang, lines)) = &mut code {
            if line.trim_start().starts_with("```") {
                blocks.push(block(
                    "code",
                    &lines.join("\n"),
                    Some(json!({ "lang": lang })),
                ));
                code = None;
            } else {
                lines.push(line);
            }
            continue;
        }
        let trimmed = line.trim();
        let kind_text: (&'static str, &str, Option<Value>) =
            if let Some(lang) = trimmed.strip_prefix("```") {
                flush(&mut paragraph, &mut blocks);
                code = Some((lang.trim().to_owned(), Vec::new()));
                continue;
            } else if trimmed.is_empty() {
                flush(&mut paragraph, &mut blocks);
                continue;
            } else if let Some(t) = trimmed.strip_prefix("### ") {
                ("heading_3", t, None)
            } else if let Some(t) = trimmed.strip_prefix("## ") {
                ("heading_2", t, None)
            } else if let Some(t) = trimmed.strip_prefix("# ") {
                ("heading_1", t, None)
            } else if let Some(t) = trimmed.strip_prefix("- [ ] ") {
                ("todo", t, Some(json!({ "checked": [false] })))
            } else if let Some(t) = trimmed
                .strip_prefix("- [x] ")
                .or_else(|| trimmed.strip_prefix("- [X] "))
            {
                ("todo", t, Some(json!({ "checked": [true] })))
            } else if let Some(t) = trimmed
                .strip_prefix("- ")
                .or_else(|| trimmed.strip_prefix("* "))
            {
                ("bullet", t, None)
            } else if let Some(t) = trimmed
                .strip_prefix("> ")
                .or_else(|| (trimmed == ">").then_some(""))
            {
                ("quote", t, None)
            } else if trimmed == "---" || trimmed == "***" {
                ("divider", "", None)
            } else {
                paragraph.push(line);
                continue;
            };
        flush(&mut paragraph, &mut blocks);
        let (kind, text, data) = kind_text;
        if matches!(kind, "bullet" | "todo" | "quote") {
            list = Some(kind);
            if let Some(last) = blocks
                .last_mut()
                .filter(|b| open_list == Some(kind) && b.kind == kind)
            {
                last.text.push('\n');
                last.text.push_str(text);
                let done = data.as_ref().map(|d| d["checked"][0].clone());
                if let (Some(done), Some(rows)) = (
                    done,
                    last.data.as_mut().and_then(|d| d["checked"].as_array_mut()),
                ) {
                    rows.push(done);
                }
                continue;
            }
        }
        blocks.push(block(kind, text, data));
    }
    if let Some((lang, lines)) = code {
        blocks.push(block(
            "code",
            &lines.join("\n"),
            Some(json!({ "lang": lang })),
        ));
    }
    flush_table(&mut table, &mut blocks);
    flush(&mut paragraph, &mut blocks);
    blocks
}

/// `| a | b |` → its cells.
// ponytail: an escaped `\|` inside a cell splits it; handle escapes if Pi writes them.
fn table_row(line: &str) -> Option<Vec<String>> {
    let inner = line.trim().strip_prefix('|')?.strip_suffix('|')?;
    Some(inner.split('|').map(|c| c.trim().to_owned()).collect())
}

fn flush_table(table: &mut Vec<Vec<String>>, blocks: &mut Vec<NewBlock>) {
    if table.is_empty() {
        return;
    }
    let columns = table.remove(0);
    let rows: Vec<Vec<String>> = table
        .drain(..)
        .map(|mut r| {
            r.resize(columns.len(), String::new());
            r
        })
        .collect();
    let data = json!({ "columns": columns, "rows": rows });
    blocks.push(NewBlock {
        kind: "mini_table".into(),
        text: table_text(&data),
        data: Some(data),
    });
}

/// The text search indexes for blocks whose content is in `data`.
fn derived_text(kind: &str, data: &Value) -> Option<String> {
    match kind {
        "mini_table" => Some(table_text(data)),
        "mini_kanban" => Some(
            data["columns"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|c| {
                    std::iter::once(&c["title"])
                        .chain(c["cards"].as_array().into_iter().flatten())
                        .filter_map(Value::as_str)
                        .collect::<Vec<_>>()
                        .join("\n")
                })
                .collect::<Vec<_>>()
                .join("\n"),
        ),
        _ => None,
    }
}

/// The cells of a mini table as plain text, so search finds them.
fn table_text(data: &Value) -> String {
    let row = |r: &Value| {
        r.as_array()
            .map(|cells| {
                cells
                    .iter()
                    .filter_map(Value::as_str)
                    .collect::<Vec<_>>()
                    .join(" | ")
            })
            .unwrap_or_default()
    };
    std::iter::once(row(&data["columns"]))
        .chain(data["rows"].as_array().into_iter().flatten().map(row))
        .collect::<Vec<_>>()
        .join("\n")
}

fn table_markdown(data: &Value) -> String {
    let cell = |c: &Value| {
        c.as_str()
            .unwrap_or_default()
            .replace('|', "\\|")
            .replace('\n', " ")
    };
    let row = |r: &Value| {
        format!(
            "| {} |",
            r.as_array()
                .map(|cells| cells.iter().map(cell).collect::<Vec<_>>().join(" | "))
                .unwrap_or_default()
        )
    };
    let width = data["columns"].as_array().map_or(0, Vec::len);
    let mut lines = vec![
        row(&data["columns"]),
        format!("|{}", " --- |".repeat(width)),
    ];
    lines.extend(data["rows"].as_array().into_iter().flatten().map(row));
    lines.join("\n")
}

/// A note as a plain markdown document (export): title, then its blocks
/// without the block-id comments.
pub fn note_markdown(title: &str, blocks: &[Block]) -> String {
    let markdown = blocks_to_markdown(blocks);
    let body: Vec<&str> = markdown
        .lines()
        .filter(|l| !l.starts_with("<!-- block "))
        .collect();
    format!("# {title}\n\n{}\n", body.join("\n").trim())
}

/// A file name from a note title: letters, digits, spaces, `-` and `_` only.
pub fn file_stem(title: &str, fallback: &str) -> String {
    let stem: String = title
        .chars()
        .filter(|c| c.is_alphanumeric() || matches!(c, ' ' | '-' | '_'))
        .collect();
    let stem = truncate_chars(stem.trim(), 80).trim().to_owned();
    if stem.is_empty() {
        fallback.to_owned()
    } else {
        stem
    }
}

/// Whether row `row` of a task block is done: `checked` is one entry per row
/// (a block written before rows existed has one boolean for its one row).
/// A dot grid of rows × columns, every cell empty (a space: the dots are only drawn behind it).
pub fn blank_grid(rows: usize, columns: usize) -> String {
    vec![" ".repeat(columns); rows].join("\n")
}

/// A drawing block's text grid: `cells`, or an older `grid` whose dots were its empty cells.
pub fn grid_of(data: &Value) -> String {
    data["cells"]
        .as_str()
        .map(str::to_owned)
        .or_else(|| data["grid"].as_str().map(|g| g.replace('.', " ")))
        .unwrap_or_else(|| blank_grid(12, 48))
}

pub fn row_checked(data: &Value, row: usize) -> bool {
    match &data["checked"] {
        Value::Array(rows) => rows.get(row) == Some(&Value::Bool(true)),
        Value::Bool(done) => *done && row == 0,
        _ => false,
    }
}

/// A block's rows with a markdown prefix each (`- `, `- [x] `, `> `).
fn rows_markdown(text: &str, prefix: impl Fn(usize) -> String) -> String {
    text.split('\n')
        .enumerate()
        .map(|(i, row)| format!("{}{row}", prefix(i)))
        .collect::<Vec<_>>()
        .join("\n")
}

/// Blocks as markdown (what Pi reads), each after a comment with its number
/// (the one the Scratchpad shows on the block, 1 first), its id (what the
/// tools take) and its title when it has one.
pub fn blocks_to_markdown(blocks: &[Block]) -> String {
    blocks
        .iter()
        .enumerate()
        .map(|(n, b)| {
            let text = &b.text;
            let body = match b.kind.as_str() {
                "heading_1" => format!("# {text}"),
                "heading_2" => format!("## {text}"),
                "heading_3" => format!("### {text}"),
                "bullet" => rows_markdown(text, |_| "- ".into()),
                "todo" => rows_markdown(text, |i| {
                    format!("- [{}] ", if row_checked(&b.data.0, i) { "x" } else { " " })
                }),
                "quote" | "callout" => rows_markdown(text, |_| "> ".into()),
                "code" => format!(
                    "```{}\n{text}\n```",
                    b.data.0["lang"].as_str().unwrap_or_default()
                ),
                "divider" => "---".into(),
                "mini_table" => table_markdown(&b.data.0),
                "toggle" => format!(
                    "<details><summary>{text}</summary>\n\n{}\n\n</details>",
                    b.data.0["body"].as_str().unwrap_or_default()
                ),
                "mini_kanban" => b.data.0["columns"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .map(|c| {
                        format!(
                            "- **{}**: {}",
                            c["title"].as_str().unwrap_or_default(),
                            c["cards"]
                                .as_array()
                                .into_iter()
                                .flatten()
                                .filter_map(Value::as_str)
                                .collect::<Vec<_>>()
                                .join(" · ")
                        )
                    })
                    .collect::<Vec<_>>()
                    .join("\n"),
                "form_field" => format!(
                    "- **{text}**: {}",
                    match &b.data.0["value"] {
                        Value::String(s) => s.clone(),
                        Value::Null => String::new(),
                        v => v.to_string(),
                    }
                ),
                "bookmark" => format!(
                    "[{}]({})",
                    if text.is_empty() {
                        b.data.0["url"].as_str().unwrap_or_default()
                    } else {
                        text
                    },
                    b.data.0["url"].as_str().unwrap_or_default()
                ),
                "drawing" if b.data.0["mode"] == "grid" => {
                    // The empty rows above the drawing are cut, so the comment says where it starts: a model
                    // drawing by coordinates needs the grid's own row numbers (notes.grid shows them).
                    let grid = grid_of(&b.data.0);
                    let lead = grid.lines().take_while(|l| l.trim().is_empty()).count();
                    let size = (grid.lines().count(), grid.lines().next().map_or(0, |l| l.chars().count()));
                    let regions = b.data.0["regions"].as_array().map_or_else(String::new, |list| {
                        list.iter()
                            .filter_map(|r| Some(format!("{}: row {}, column {}, {}×{}", r["name"].as_str()?, r["top"].as_u64()?, r["left"].as_u64()?, r["rows"].as_u64()?, r["cols"].as_u64()?)))
                            .collect::<Vec<_>>()
                            .join("; ")
                    });
                    format!(
                        "<!-- grid {} rows × {} columns; the first row shown is row {lead} (0 = the top){} -->\n```text\n{}\n```",
                        size.0,
                        size.1,
                        if regions.is_empty() { String::new() } else { format!("; regions — {regions}") },
                        grid.lines().map(str::trim_end).collect::<Vec<_>>().join("\n").trim_matches('\n')
                    )
                }
                // A board's pages of elements (older blocks: bare strokes).
                "drawing" => format!(
                    "(drawing, {} elements)",
                    b.data.0["pages"].as_array().map_or_else(
                        || b.data.0["strokes"].as_array().map_or(0, Vec::len),
                        |pages| pages
                            .iter()
                            .map(|p| p["els"].as_array().map_or(0, Vec::len))
                            .sum()
                    )
                ),
                "image" => format!(
                    "![{text}](/api/scratchpad/files/{})",
                    b.data.0["file_id"].as_str().unwrap_or_default()
                ),
                _ => text.clone(),
            };
            let label = b.data.0["label"]
                .as_str()
                .map(str::trim)
                .filter(|t| !t.is_empty());
            let title = label
                .map(|t| format!(" \"{}\"", t.replace("--", "—")))
                .unwrap_or_default();
            // A title is optional metadata of THIS block, not another block.
            // H2 by default keeps existing notes below the note's H1; Pi,
            // the exported Markdown and Reading use the same heading level.
            let display = if let Some(label) = label {
                let level = b.data.0["title_level"]
                    .as_u64()
                    .filter(|level| (1..=3).contains(level))
                    .unwrap_or(2) as usize;
                let label = label.split_whitespace().collect::<Vec<_>>().join(" ");
                let heading = format!("{} {label}", "#".repeat(level));
                if matches!(b.kind.as_str(), "heading_1" | "heading_2" | "heading_3")
                    && text.split_whitespace().collect::<Vec<_>>().join(" ") == label
                {
                    heading
                } else if body.is_empty() {
                    heading
                } else {
                    format!("{heading}\n\n{body}")
                }
            } else {
                body
            };
            format!("<!-- block {} {}{title} -->\n{display}", n + 1, b.id)
        })
        .collect::<Vec<_>>()
        .join("\n\n")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::testing::TestDb;

    #[test]
    fn optional_block_titles_are_headings_without_new_blocks() {
        let block = |kind: &str, text: &str, data: Value| Block {
            id: "test".into(),
            note_id: "n".into(),
            position: 0.0,
            kind: kind.into(),
            text: text.into(),
            data: Json(data),
            source_chat_id: None,
            edited_by_session_id: None,
            updated_at: 0,
        };
        let blocks = vec![
            block("paragraph", "Content", json!({"label":"Section", "title_level":3})),
            block("paragraph", "Only body", json!({})),
            block("paragraph", "Old body", json!({"label":"Old section"})),
            block("heading_2", "Repeated", json!({"label":"Repeated", "title_level":1})),
        ];
        let md = blocks_to_markdown(&blocks);
        assert!(md.contains("### Section\n\nContent"));
        assert!(md.contains("Only body\n\n<!-- block"));
        assert!(md.contains("## Old section\n\nOld body"));
        assert_eq!(md.matches("# Repeated").count(), 1);
        let export = note_markdown("Page", &blocks);
        assert!(export.starts_with("# Page\n\n### Section\n\nContent"));
        assert!(!export.contains("<!-- block"));
    }

    #[tokio::test]
    async fn a_note_has_one_chat_of_its_own() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0), (2, 'b', 0)")
            .await;
        let note = create_note(&db.pool, 1, "Plan").await.unwrap();
        let first = note_chat(&db.pool, 1, &note.id).await.unwrap();
        assert_eq!(
            note_chat(&db.pool, 1, &note.id).await.unwrap(),
            first,
            "the same chat every time"
        );
        assert!(
            matches!(
                note_chat(&db.pool, 2, &note.id).await,
                Err(NoteError::NotFound)
            ),
            "another person's note"
        );
        let other = create_note(&db.pool, 1, "Other").await.unwrap();
        assert_ne!(
            note_chat(&db.pool, 1, &other.id).await.unwrap(),
            first,
            "two notes never share a chat"
        );
    }

    #[test]
    fn markdown_becomes_blocks() {
        let blocks = markdown_to_blocks("# Plan\n\nfirst line\nsecond line\n- a\n- [x] done\n- [ ] todo\n> quote\n---\n```rust\nfn main() {}\n```\nend");
        let kinds: Vec<&str> = blocks.iter().map(|b| b.kind.as_str()).collect();
        assert_eq!(
            kinds,
            [
                "heading_1",
                "paragraph",
                "bullet",
                "todo",
                "quote",
                "divider",
                "code",
                "paragraph"
            ]
        );
        assert_eq!(blocks[1].text, "first line\nsecond line");
        assert_eq!(
            (blocks[3].text.as_str(), &blocks[3].data),
            ("done\ntodo", &Some(json!({ "checked": [true, false] }))),
            "two tasks, one block of rows"
        );
        assert_eq!(
            (blocks[6].text.as_str(), &blocks[6].data),
            ("fn main() {}", &Some(json!({ "lang": "rust" })))
        );
    }

    #[test]
    fn lists_are_rows_and_read_back_the_same() {
        let blocks =
            markdown_to_blocks("- a\n- b\n\n- c\n> one\n>\n> three\n- [ ] x\n- [x] y\n- z");
        let rows: Vec<(&str, &str)> = blocks
            .iter()
            .map(|b| (b.kind.as_str(), b.text.as_str()))
            .collect();
        assert_eq!(
            rows,
            [
                ("bullet", "a\nb"),
                ("bullet", "c"),
                ("quote", "one\n\nthree"),
                ("todo", "x\ny"),
                ("bullet", "z")
            ],
            "a blank line or another kind ends a list"
        );
        let back: Vec<Block> = blocks
            .into_iter()
            .map(|b| Block {
                id: "b".into(),
                note_id: "n".into(),
                position: 0.0,
                kind: b.kind,
                text: b.text,
                data: Json(b.data.unwrap_or(Value::Null)),
                source_chat_id: None,
                edited_by_session_id: None,
                updated_at: 0,
            })
            .collect();
        let markdown: Vec<String> = blocks_to_markdown(&back)
            .lines()
            .filter(|l| !l.starts_with("<!--") && !l.is_empty())
            .map(Into::into)
            .collect();
        assert_eq!(
            markdown,
            ["- a", "- b", "- c", "> one", "> ", "> three", "- [ ] x", "- [x] y", "- z"]
        );
        assert!(
            row_checked(&json!({ "checked": true }), 0)
                && !row_checked(&json!({ "checked": true }), 1),
            "a block from before rows"
        );
    }

    #[tokio::test]
    async fn writes_to_one_note_at_the_same_time_all_land() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0)")
            .await;
        db.ok("INSERT INTO sessions (id, user_id, client, token_hash, created_at, last_used_at) VALUES ('s', 1, 'app', 'h', 0, 0)").await;
        let hub = Hub::default();
        let by = By {
            user_id: 1,
            session_id: "s",
            hub: &hub,
        };
        let note = create_note(&db.pool, 1, "n").await.unwrap();
        let first = insert_blocks(
            &db.pool,
            &by,
            &note.id,
            None,
            vec![NewBlock::default()],
            (None, None),
        )
        .await
        .unwrap();
        let patch = BlockPatch {
            text: Some("typed".into()),
            ..Default::default()
        };
        let (a, b, c, d) = tokio::join!(
            update_block(&db.pool, &by, &first[0].id, &patch),
            insert_blocks(
                &db.pool,
                &by,
                &note.id,
                Some(&first[0].id),
                vec![NewBlock::default()],
                (None, None)
            ),
            update_block(&db.pool, &by, &first[0].id, &patch),
            insert_blocks(
                &db.pool,
                &by,
                &note.id,
                None,
                vec![NewBlock::default()],
                (None, None)
            ),
        );
        assert!(
            a.is_ok() && b.is_ok() && c.is_ok() && d.is_ok(),
            "{:?}",
            (a.err(), b.err(), c.err(), d.err())
        );
        assert_eq!(get_note(&db.pool, 1, &note.id).await.unwrap().1.len(), 3);
        db.close().await;
    }

    #[tokio::test]
    async fn data_blocks_read_as_markdown_and_boards_are_searchable() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0)")
            .await;
        db.ok("INSERT INTO sessions (id, user_id, client, token_hash, created_at, last_used_at) VALUES ('s', 1, 'app', 'h', 0, 0)").await;
        let hub = Hub::default();
        let by = By {
            user_id: 1,
            session_id: "s",
            hub: &hub,
        };
        let note = create_note(&db.pool, 1, "n").await.unwrap();
        let block = |kind: &str, text: &str, data: Value| NewBlock {
            kind: kind.into(),
            text: text.into(),
            data: Some(data),
        };
        let made = insert_blocks(&db.pool, &by, &note.id, None, vec![
            block("toggle", "More", json!({ "body": "inside" })),
            block("mini_kanban", "", json!({ "columns": [{ "title": "Todo", "cards": ["a", "b"] }, { "title": "Done", "cards": [] }] })),
            block("form_field", "Due", json!({ "field": "checkbox", "value": true })),
            block("bookmark", "Example", json!({ "url": "https://example.com/" })),
            block("drawing", "", json!({ "strokes": [[1, 2, 3, 4]] })),
        ], (None, None)).await.unwrap();
        assert_eq!(made[1].text, "Todo\na\nb\nDone");
        let markdown = blocks_to_markdown(&get_note(&db.pool, 1, &note.id).await.unwrap().1);
        let body: Vec<&str> = markdown
            .lines()
            .filter(|l| !l.starts_with("<!--") && !l.is_empty())
            .collect();
        assert_eq!(
            body,
            [
                "<details><summary>More</summary>",
                "inside",
                "</details>",
                "- **Todo**: a · b",
                "- **Done**: ",
                "- **Due**: true",
                "[Example](https://example.com/)",
                "(drawing, 1 elements)"
            ]
        );
        db.close().await;
    }

    #[test]
    fn export_names_are_safe() {
        assert_eq!(file_stem("../../etc/passwd", "id"), "etcpasswd");
        assert_eq!(file_stem("Plan: día 1 / v2", "id"), "Plan día 1  v2");
        assert_eq!(file_stem("///", "id"), "id");
        assert_eq!(
            file_stem("CON", "id"),
            "CON",
            "ponytail: Windows reserved names are not handled"
        );
    }

    #[test]
    fn markdown_tables_are_mini_tables_both_ways() {
        let blocks = markdown_to_blocks(
            "before\n| Name | Qty |\n|---|:--:|\n| apple | 3 |\n| pear |\nafter",
        );
        let kinds: Vec<&str> = blocks.iter().map(|b| b.kind.as_str()).collect();
        assert_eq!(kinds, ["paragraph", "mini_table", "paragraph"]);
        let data = blocks[1].data.clone().unwrap();
        assert_eq!(
            data,
            json!({ "columns": ["Name", "Qty"], "rows": [["apple", "3"], ["pear", ""]] }),
            "short rows padded"
        );
        assert_eq!(blocks[1].text, "Name | Qty\napple | 3\npear | ");
        assert_eq!(
            table_markdown(&json!({ "columns": ["a|b"], "rows": [["x\ny"]] })),
            "| a\\|b |\n| --- |\n| x y |"
        );
        assert_eq!(
            markdown_to_blocks(&table_markdown(&data))[0].data,
            Some(data)
        );
    }

    #[tokio::test]
    async fn blocks_keep_their_order_owner_and_search() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0), (2, 'b', 0)")
            .await;
        db.ok("INSERT INTO sessions (id, user_id, client, token_hash, created_at, last_used_at) VALUES ('s', 1, 'app', 'h', 0, 0)").await;
        let hub = Hub::default();
        let mut events = hub.subscribe(1);
        let by = By {
            user_id: 1,
            session_id: "s",
            hub: &hub,
        };
        let note = create_note(&db.pool, 1, "Ideas").await.unwrap();

        let first = insert_blocks(
            &db.pool,
            &by,
            &note.id,
            None,
            markdown_to_blocks("one\n\nthree"),
            (None, None),
        )
        .await
        .unwrap();
        insert_blocks(
            &db.pool,
            &by,
            &note.id,
            Some(&first[0].id),
            vec![NewBlock {
                text: "two".into(),
                ..Default::default()
            }],
            (None, None),
        )
        .await
        .unwrap();
        insert_blocks(
            &db.pool,
            &by,
            &note.id,
            Some(""),
            vec![NewBlock {
                text: "zero".into(),
                ..Default::default()
            }],
            (None, None),
        )
        .await
        .unwrap();
        let texts = |blocks: &[Block]| blocks.iter().map(|b| b.text.clone()).collect::<Vec<_>>();
        let (note_now, blocks) = get_note(&db.pool, 1, &note.id).await.unwrap();
        assert_eq!(texts(&blocks), ["zero", "one", "two", "three"]);
        assert_eq!(note_now.revision, 3);
        assert_eq!(events.recv().await.unwrap()["type"], "note_changed");

        update_block(
            &db.pool,
            &by,
            &blocks[0].id,
            &BlockPatch {
                after: Some(blocks[3].id.clone()),
                text: Some("zéro".into()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
        delete_block(&db.pool, &by, &blocks[2].id).await.unwrap();
        assert_eq!(
            texts(&get_note(&db.pool, 1, &note.id).await.unwrap().1),
            ["one", "three", "zéro"]
        );

        let hits = search(&db.pool, 1, "zero", 10).await.unwrap();
        assert_eq!(
            (hits.len(), hits[0].snippet.as_str()),
            (1, "[zéro]"),
            "accent-insensitive"
        );
        assert!(
            search(&db.pool, 1, "NEAR(one", 10)
                .await
                .unwrap()
                .is_empty(),
            "operators are plain text"
        );
        assert!(
            search(&db.pool, 2, "one", 10).await.unwrap().is_empty(),
            "another user's notes"
        );

        let other = By {
            user_id: 2,
            session_id: "s",
            hub: &hub,
        };
        assert!(matches!(
            delete_block(&db.pool, &other, &blocks[1].id).await,
            Err(NoteError::NotFound)
        ));
        assert!(matches!(
            get_note(&db.pool, 2, &note.id).await,
            Err(NoteError::NotFound)
        ));
        let bad = insert_blocks(
            &db.pool,
            &by,
            &note.id,
            None,
            vec![NewBlock {
                kind: "script".into(),
                ..Default::default()
            }],
            (None, None),
        )
        .await;
        assert!(matches!(bad, Err(NoteError::Invalid(_))));
        assert!(
            blocks_to_markdown(&get_note(&db.pool, 1, &note.id).await.unwrap().1).contains("zéro")
        );
        let table = json!({ "columns": ["fruit"], "rows": [["mango"]] });
        update_block(
            &db.pool,
            &by,
            &blocks[1].id,
            &BlockPatch {
                kind: Some("mini_table".into()),
                data: Some(table),
                ..Default::default()
            },
        )
        .await
        .unwrap();
        assert_eq!(
            search(&db.pool, 1, "mango", 10).await.unwrap()[0].block_id,
            blocks[1].id,
            "table cells are searchable"
        );
        db.close().await;
    }

    #[tokio::test]
    async fn undo_and_redo_whole_actions() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0), (2, 'b', 0)")
            .await;
        db.ok("INSERT INTO sessions (id, user_id, client, token_hash, created_at, last_used_at) VALUES ('app', 1, 'app', 'h1', 0, 0), ('pi', 1, 'pi', 'h2', 0, 0)").await;
        let hub = Hub::default();
        let me = By {
            user_id: 1,
            session_id: "app",
            hub: &hub,
        };
        let pi = By {
            user_id: 1,
            session_id: "pi",
            hub: &hub,
        };
        let note = create_note(&db.pool, 1, "n").await.unwrap();
        let texts = || async {
            get_note(&db.pool, 1, &note.id)
                .await
                .unwrap()
                .1
                .iter()
                .map(|b| b.text.clone())
                .collect::<Vec<_>>()
        };
        assert!(
            !undo(&db.pool, &me, &note.id, false).await.unwrap(),
            "nothing to undo"
        );

        let a = insert_blocks(
            &db.pool,
            &me,
            &note.id,
            None,
            markdown_to_blocks("a"),
            (None, None),
        )
        .await
        .unwrap()
        .remove(0);
        insert_blocks(
            &db.pool,
            &pi,
            &note.id,
            None,
            markdown_to_blocks("- [x] b\n\nc"),
            (None, None),
        )
        .await
        .unwrap();
        update_block(
            &db.pool,
            &me,
            &a.id,
            &BlockPatch {
                text: Some("A".into()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
        delete_block(&db.pool, &me, &a.id).await.unwrap();
        assert_eq!(texts().await, ["b", "c"]);

        assert!(undo(&db.pool, &me, &note.id, false).await.unwrap());
        let (_, blocks) = get_note(&db.pool, 1, &note.id).await.unwrap();
        assert_eq!(
            (blocks[0].id.as_str(), blocks[0].text.as_str()),
            (a.id.as_str(), "A"),
            "delete undone: same block, same place"
        );
        undo(&db.pool, &me, &note.id, false).await.unwrap();
        assert_eq!(texts().await, ["a", "b", "c"], "update undone");
        assert!(
            search(&db.pool, 1, "a", 10)
                .await
                .unwrap()
                .iter()
                .any(|h| h.block_id == a.id),
            "search follows"
        );
        undo(&db.pool, &pi, &note.id, false).await.unwrap();
        assert_eq!(texts().await, ["a"], "Pi's two blocks were one action");

        assert!(undo(&db.pool, &me, &note.id, true).await.unwrap());
        let (_, blocks) = get_note(&db.pool, 1, &note.id).await.unwrap();
        assert_eq!(
            blocks[1].data.0,
            json!({ "checked": [true] }),
            "redo restores data"
        );
        undo(&db.pool, &me, &note.id, true).await.unwrap();
        assert_eq!(texts().await, ["A", "b", "c"]);

        insert_blocks(
            &db.pool,
            &me,
            &note.id,
            None,
            markdown_to_blocks("d"),
            (None, None),
        )
        .await
        .unwrap();
        assert!(
            !undo(&db.pool, &me, &note.id, true).await.unwrap(),
            "a new edit drops redo"
        );
        assert_eq!(texts().await, ["A", "b", "c", "d"]);

        let other = By {
            user_id: 2,
            session_id: "app",
            hub: &hub,
        };
        assert!(matches!(
            undo(&db.pool, &other, &note.id, false).await,
            Err(NoteError::NotFound)
        ));
        db.close().await;
    }
}
