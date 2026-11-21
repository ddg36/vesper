// Chats: vesper's layer over a Pi session (title, pinned, draft...). The
// conversation itself stays in Pi's .jsonl; `pi_resources` points at it.

use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::Serialize;
use sqlx::SqlitePool;

use crate::core::now_ms;

pub const MAX_TITLE_CHARS: usize = 200;
pub const MAX_DRAFT_CHARS: usize = 100_000;

#[derive(Serialize, sqlx::FromRow, Debug)]
pub struct Chat {
    pub id: String,
    pub title: String,
    pub model: Option<String>,
    pub parent_chat_id: Option<String>,
    pub pinned: bool,
    pub draft: String,
    pub archived_at: Option<i64>,
    /// How much Pi may do without asking here; None = the person's default.
    pub mode: Option<String>,
    /// The folder its Pi works in; None = the person's default.
    pub workspace: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

const COLUMNS: &str = "id, title, model, parent_chat_id, pinned, draft, archived_at, mode, workspace, created_at, updated_at";

pub const MODES: [&str; 4] = ["manual", "edit", "auto", "bypass"];

pub async fn create(db: &SqlitePool, user_id: i64, title: &str) -> Result<Chat, sqlx::Error> {
    let now = now_ms();
    sqlx::query_as(&format!(
        "INSERT INTO chats (id, user_id, title, workspace, created_at, updated_at)
         VALUES (?, ?, ?, (SELECT workspace FROM chats WHERE user_id = ? ORDER BY created_at DESC LIMIT 1), ?, ?) RETURNING {COLUMNS}"
    ))
    .bind(uuid::Uuid::new_v4().to_string())
    .bind(user_id)
    .bind(crate::core::truncate_chars(title.trim(), MAX_TITLE_CHARS))
    .bind(user_id)
    .bind(now)
    .bind(now)
    .fetch_one(db)
    .await
}

/// Open chats, or the archived ones.
pub async fn list(db: &SqlitePool, user_id: i64, archived: bool) -> Result<Vec<Chat>, sqlx::Error> {
    sqlx::query_as(&format!(
        // A group member's own chat (characters/minds.rs) lives behind its group's.
        "SELECT {COLUMNS} FROM chats WHERE user_id = ? AND (archived_at IS NOT NULL) = ?
           AND id NOT IN (SELECT chat_id FROM chat_characters WHERE json_extract(data, '$.mind_of') IS NOT NULL)
         ORDER BY pinned DESC, updated_at DESC"
    ))
    .bind(user_id)
    .bind(archived)
    .fetch_all(db)
    .await
}

/// What a person can change on a chat; absent fields stay.
#[derive(serde::Deserialize, Default)]
pub struct ChatPatch {
    pub title: Option<String>,
    pub pinned: Option<bool>,
    pub draft: Option<String>,
    pub archived: Option<bool>,
    /// One of `MODES`, or "" = back to the person's default.
    pub mode: Option<String>,
    /// An absolute folder, or "" = the person's default. Checked by the route.
    pub workspace: Option<String>,
}

/// A message was sent in the chat: it is the last one used, so it goes up the list.
pub async fn touch(db: &SqlitePool, user_id: i64, chat_id: &str) -> Result<(), sqlx::Error> {
    sqlx::query("UPDATE chats SET updated_at = ? WHERE id = ? AND user_id = ?")
        .bind(now_ms())
        .bind(chat_id)
        .bind(user_id)
        .execute(db)
        .await?;
    Ok(())
}

/// None = not this user's chat. The list is by last use (`touch`): typing a
/// draft, renaming or pinning does not move a chat in it; archiving (and
/// bringing it back) does.
pub async fn update(
    db: &SqlitePool,
    user_id: i64,
    chat_id: &str,
    patch: &ChatPatch,
) -> Result<Option<Chat>, sqlx::Error> {
    let now = now_ms();
    let moves = patch.archived.is_some();
    sqlx::query_as(&format!(
        "UPDATE chats SET
           title = coalesce(?, title),
           pinned = coalesce(?, pinned),
           draft = coalesce(?, draft),
           archived_at = CASE WHEN ? IS NULL THEN archived_at WHEN ? THEN coalesce(archived_at, ?) ELSE NULL END,
           mode = CASE WHEN ? IS NULL THEN mode ELSE nullif(?, '') END,
           workspace = CASE WHEN ? IS NULL THEN workspace ELSE nullif(?, '') END,
           updated_at = CASE WHEN ? THEN ? ELSE updated_at END
         WHERE id = ? AND user_id = ? RETURNING {COLUMNS}"
    ))
    .bind(patch.title.as_deref().map(|t| crate::core::truncate_chars(t.trim(), MAX_TITLE_CHARS)))
    .bind(patch.pinned)
    .bind(patch.draft.as_deref().map(|d| crate::core::truncate_chars(d, MAX_DRAFT_CHARS)))
    .bind(patch.archived)
    .bind(patch.archived)
    .bind(now)
    .bind(&patch.mode)
    .bind(&patch.mode)
    .bind(&patch.workspace)
    .bind(&patch.workspace)
    .bind(moves)
    .bind(now)
    .bind(chat_id)
    .bind(user_id)
    .fetch_optional(db)
    .await
}

/// Deletes an archived chat (from the chat list, archiving is the step
/// before) and forgets its Pi session. None = not this user's archived chat;
/// Some(path) = the session file it pointed at, for the caller to remove.
pub async fn delete_archived(
    db: &SqlitePool,
    user_id: i64,
    chat_id: &str,
    agent_dir: &Path,
) -> Result<Option<Option<PathBuf>>, sqlx::Error> {
    delete(db, user_id, chat_id, agent_dir, true).await
}

/// Deletes a chat, archived or not, and forgets its Pi session (Pi
/// Sessions deletes the file first, so the chat would be empty).
pub async fn delete(
    db: &SqlitePool,
    user_id: i64,
    chat_id: &str,
    agent_dir: &Path,
    archived_only: bool,
) -> Result<Option<Option<PathBuf>>, sqlx::Error> {
    // Write first: a transaction that reads and then writes fails at once
    // (SQLITE_BUSY, no busy_timeout) when another one wrote in between —
    // what "delete all archived" did, one request per chat at the same time.
    // IMMEDIATE takes the write lock at once, where the busy timeout can wait for it.
    let mut tx = db.begin_with("BEGIN IMMEDIATE").await?;
    let Some((session_id,)): Option<(Option<String>,)> = sqlx::query_as(
        "DELETE FROM chats WHERE id = ? AND user_id = ? AND (archived_at IS NOT NULL OR NOT ?) RETURNING pi_session_id",
    )
    .bind(chat_id)
    .bind(user_id)
    .bind(archived_only)
    .fetch_optional(&mut *tx)
    .await?
    else {
        return Ok(None);
    };
    let path: Option<(String,)> =
        sqlx::query_as("DELETE FROM pi_resources WHERE id = ? RETURNING path")
            .bind(session_id)
            .fetch_optional(&mut *tx)
            .await?;
    tx.commit().await?;
    Ok(Some(path.map(|(p,)| agent_dir.join(p))))
}

/// Recently used folders of the person's chats, newest first.
pub async fn recent_workspaces(
    db: &SqlitePool,
    user_id: i64,
    limit: i64,
) -> Result<Vec<String>, sqlx::Error> {
    let rows: Vec<(String,)> = sqlx::query_as(
        "SELECT workspace FROM chats WHERE user_id = ? AND workspace IS NOT NULL GROUP BY workspace ORDER BY max(updated_at) DESC LIMIT ?",
    )
    .bind(user_id)
    .bind(limit)
    .fetch_all(db)
    .await?;
    Ok(rows.into_iter().map(|(w,)| w).collect())
}

pub async fn owned(db: &SqlitePool, user_id: i64, chat_id: &str) -> Result<bool, sqlx::Error> {
    let row: Option<(i64,)> = sqlx::query_as("SELECT 1 FROM chats WHERE id = ? AND user_id = ?")
        .bind(chat_id)
        .bind(user_id)
        .fetch_optional(db)
        .await?;
    Ok(row.is_some())
}

// A concurrent SQLite writer can briefly hold the WAL lock. Only transient
// busy/locked errors are retried; unrelated failures still surface normally.
fn transient_session_lock(error: &sqlx::Error) -> bool {
    matches!(error, sqlx::Error::Database(db)
        if db.message().contains("database is locked")
            || db.message().contains("database table is locked"))
}

/// Absolute path of the Pi session file bound to the chat, if any.
pub async fn session_path(
    db: &SqlitePool,
    user_id: i64,
    chat_id: &str,
    agent_dir: &Path,
) -> Result<Option<PathBuf>, sqlx::Error> {
    let mut retries = 0u64;
    let row: Option<(String,)> = loop {
        match sqlx::query_as(
            "SELECT r.path FROM chats c JOIN pi_resources r ON r.id = c.pi_session_id WHERE c.id = ? AND c.user_id = ?",
        )
        .bind(chat_id)
        .bind(user_id)
        .fetch_optional(db)
        .await
        {
            Ok(row) => break row,
            Err(error) if retries < 2 && transient_session_lock(&error) => {
                retries += 1;
                tokio::time::sleep(Duration::from_millis(175 * retries)).await;
            }
            Err(error) => return Err(error),
        }
    };
    // join() keeps an absolute path as is (a session outside the agent dir).
    Ok(row.map(|(path,)| agent_dir.join(path)))
}

/// Points the chat at a Pi session file, registering the file in
/// `pi_resources`. A session belongs to one chat: binding it here unbinds it
/// from any other chat of the user.
pub async fn bind_session(
    db: &SqlitePool,
    user_id: i64,
    chat_id: &str,
    agent_dir: &Path,
    session_file: &Path,
) -> Result<(), sqlx::Error> {
    let path = session_file
        .strip_prefix(agent_dir)
        .unwrap_or(session_file)
        .display()
        .to_string();
    let name = session_file
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    let now = now_ms();
    let mut tx = db.begin().await?;
    let (resource_id,): (String,) = sqlx::query_as(
        "INSERT INTO pi_resources (id, user_id, type, scope, name, path, seen_at)
         VALUES (?, ?, 'session', 'agent', ?, ?, ?)
         ON CONFLICT (user_id, scope, project_path, path) DO UPDATE SET seen_at = excluded.seen_at
         RETURNING id",
    )
    .bind(uuid::Uuid::new_v4().to_string())
    .bind(user_id)
    .bind(name)
    .bind(path)
    .bind(now)
    .fetch_one(&mut *tx)
    .await?;
    sqlx::query("UPDATE chats SET pi_session_id = NULL WHERE pi_session_id = ? AND id != ?")
        .bind(&resource_id)
        .bind(chat_id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("UPDATE chats SET pi_session_id = ?, updated_at = ? WHERE id = ? AND user_id = ?")
        .bind(&resource_id)
        .bind(now)
        .bind(chat_id)
        .bind(user_id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::testing::TestDb;

    #[tokio::test]
    async fn a_chat_works_in_its_folder_and_new_chats_follow_the_last_one() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0)")
            .await;
        let data = std::env::temp_dir().join(format!("vesper-ws-{}", uuid::Uuid::new_v4()));
        let music = data.join("music");
        std::fs::create_dir_all(&music).unwrap();
        let ws = |chat: Option<String>| {
            let (pool, data) = (db.pool.clone(), data.clone());
            async move { crate::core::paths::workspace(&pool, &data, 1, chat.as_deref()).await }
        };

        let first = create(&db.pool, 1, "a").await.unwrap();
        assert_eq!(first.workspace, None);
        assert_eq!(
            ws(Some(first.id.clone())).await.unwrap().unwrap(),
            data.join("workspaces").join("1"),
            "the person's default"
        );
        let patch = ChatPatch {
            workspace: Some(music.display().to_string()),
            ..Default::default()
        };
        update(&db.pool, 1, &first.id, &patch).await.unwrap();
        assert_eq!(ws(Some(first.id.clone())).await.unwrap().unwrap(), music);

        let second = create(&db.pool, 1, "b").await.unwrap();
        assert_eq!(
            second.workspace.as_deref(),
            Some(music.to_str().unwrap()),
            "a new chat starts where the last one works"
        );
        assert_eq!(
            recent_workspaces(&db.pool, 1, 8).await.unwrap(),
            [music.display().to_string()]
        );

        std::fs::remove_dir_all(&music).unwrap();
        assert_eq!(
            ws(Some(second.id)).await.unwrap_err().kind(),
            std::io::ErrorKind::NotFound,
            "a missing folder is not recreated"
        );
        let _ = std::fs::remove_dir_all(&data);
        db.close().await;
    }

    #[tokio::test]
    async fn a_person_renames_pins_drafts_and_archives_their_chats() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0), (2, 'b', 0)")
            .await;
        let chat = create(&db.pool, 1, "old").await.unwrap();
        db.ok(&format!(
            "UPDATE chats SET updated_at = 5 WHERE id = '{}'",
            chat.id
        ))
        .await;

        let drafted = update(
            &db.pool,
            1,
            &chat.id,
            &ChatPatch {
                draft: Some("half a thought".into()),
                ..Default::default()
            },
        )
        .await
        .unwrap()
        .unwrap();
        assert_eq!(
            (
                drafted.draft.as_str(),
                drafted.updated_at,
                drafted.title.as_str()
            ),
            ("half a thought", 5, "old"),
            "a draft does not reorder"
        );
        let renamed = update(
            &db.pool,
            1,
            &chat.id,
            &ChatPatch {
                title: Some("  new  ".into()),
                pinned: Some(true),
                ..Default::default()
            },
        )
        .await
        .unwrap()
        .unwrap();
        assert!(
            renamed.title == "new"
                && renamed.pinned
                && renamed.updated_at == 5
                && renamed.draft == "half a thought",
            "renaming and pinning do not reorder"
        );
        touch(&db.pool, 1, &chat.id).await.unwrap();
        touch(&db.pool, 2, &chat.id).await.unwrap();
        let used = list(&db.pool, 1, false).await.unwrap().remove(0);
        assert!(
            used.updated_at > 5,
            "using a chat moves it up; another user's touch does nothing"
        );
        assert!(
            update(
                &db.pool,
                2,
                &chat.id,
                &ChatPatch {
                    title: Some("x".into()),
                    ..Default::default()
                }
            )
            .await
            .unwrap()
            .is_none(),
            "another user's"
        );

        let archived = update(
            &db.pool,
            1,
            &chat.id,
            &ChatPatch {
                archived: Some(true),
                ..Default::default()
            },
        )
        .await
        .unwrap()
        .unwrap();
        assert!(archived.archived_at.is_some());
        assert!(list(&db.pool, 1, false).await.unwrap().is_empty());
        assert_eq!(list(&db.pool, 1, true).await.unwrap().len(), 1);
        let again = update(
            &db.pool,
            1,
            &chat.id,
            &ChatPatch {
                archived: Some(true),
                ..Default::default()
            },
        )
        .await
        .unwrap()
        .unwrap();
        assert_eq!(
            again.archived_at, archived.archived_at,
            "archiving twice keeps the first date"
        );
        update(
            &db.pool,
            1,
            &chat.id,
            &ChatPatch {
                archived: Some(false),
                ..Default::default()
            },
        )
        .await
        .unwrap();
        assert_eq!(list(&db.pool, 1, false).await.unwrap().len(), 1);
        db.close().await;
    }

    #[tokio::test]
    async fn only_an_archived_chat_is_deleted_with_its_session() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0), (2, 'b', 0)")
            .await;
        let chat = create(&db.pool, 1, "gone").await.unwrap();
        let agent = Path::new("/data/pi/agent");
        let file = agent.join("sessions").join("s1.jsonl");
        bind_session(&db.pool, 1, &chat.id, agent, &file)
            .await
            .unwrap();

        assert_eq!(
            delete_archived(&db.pool, 1, &chat.id, agent).await.unwrap(),
            None,
            "an open chat stays"
        );
        update(
            &db.pool,
            1,
            &chat.id,
            &ChatPatch {
                archived: Some(true),
                ..Default::default()
            },
        )
        .await
        .unwrap();
        assert_eq!(
            delete_archived(&db.pool, 2, &chat.id, agent).await.unwrap(),
            None,
            "another user's"
        );
        assert_eq!(
            delete_archived(&db.pool, 1, &chat.id, agent).await.unwrap(),
            Some(Some(file))
        );
        assert_eq!(
            db.int("SELECT count(*) FROM chats").await
                + db.int("SELECT count(*) FROM pi_resources").await,
            0
        );

        let empty = create(&db.pool, 1, "never used").await.unwrap();
        update(
            &db.pool,
            1,
            &empty.id,
            &ChatPatch {
                archived: Some(true),
                ..Default::default()
            },
        )
        .await
        .unwrap();
        assert_eq!(
            delete_archived(&db.pool, 1, &empty.id, agent)
                .await
                .unwrap(),
            Some(None),
            "no session to remove"
        );
        db.close().await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn deleting_every_archived_chat_at_once_deletes_them_all() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0)")
            .await;
        let agent = Path::new("/data/pi/agent");
        let mut ids = vec![];
        for i in 0..12 {
            let chat = create(&db.pool, 1, "x").await.unwrap();
            bind_session(
                &db.pool,
                1,
                &chat.id,
                agent,
                &agent.join(format!("s{i}.jsonl")),
            )
            .await
            .unwrap();
            update(
                &db.pool,
                1,
                &chat.id,
                &ChatPatch {
                    archived: Some(true),
                    ..Default::default()
                },
            )
            .await
            .unwrap();
            ids.push(chat.id);
        }
        let runs = ids.iter().map(|id| {
            let (pool, id) = (db.pool.clone(), id.clone());
            tokio::spawn(async move { delete_archived(&pool, 1, &id, agent).await })
        });
        for run in futures::future::join_all(runs).await {
            assert!(
                run.unwrap().unwrap().is_some(),
                "no request fails with database is locked"
            );
        }
        assert_eq!(
            db.int("SELECT count(*) FROM chats").await
                + db.int("SELECT count(*) FROM pi_resources").await,
            0
        );
        db.close().await;
    }

    #[tokio::test]
    async fn chats_bind_one_session_each() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0), (2, 'b', 0)")
            .await;
        let a = create(&db.pool, 1, " first ").await.unwrap();
        let b = create(&db.pool, 1, "second").await.unwrap();
        assert_eq!(a.title, "first");
        assert!(owned(&db.pool, 1, &a.id).await.unwrap());
        assert!(!owned(&db.pool, 2, &a.id).await.unwrap());
        assert_eq!(list(&db.pool, 2, false).await.unwrap().len(), 0);

        let agent = Path::new("/data/pi/1/agent");
        let file = agent.join("sessions").join("s1.jsonl");
        bind_session(&db.pool, 1, &a.id, agent, &file)
            .await
            .unwrap();
        assert_eq!(
            session_path(&db.pool, 1, &a.id, agent).await.unwrap(),
            Some(file.clone())
        );
        assert_eq!(session_path(&db.pool, 2, &a.id, agent).await.unwrap(), None);
        assert_eq!(
            db.opt("SELECT path FROM pi_resources").await,
            Some(Path::new("sessions").join("s1.jsonl").display().to_string())
        );

        bind_session(&db.pool, 1, &b.id, agent, &file)
            .await
            .unwrap();
        assert_eq!(session_path(&db.pool, 1, &a.id, agent).await.unwrap(), None);
        assert_eq!(
            session_path(&db.pool, 1, &b.id, agent).await.unwrap(),
            Some(file)
        );
        assert_eq!(db.int("SELECT count(*) FROM pi_resources").await, 1);
        db.close().await;
    }
}
