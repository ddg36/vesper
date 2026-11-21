// Live terminal sessions of every user, on top of the PTY engine
// (crate/src/terminal), each with its record in `terminal_sessions` (0011).
// Sessions belong to the server, not to a socket: a client that reconnects
// (or another device) attaches again and gets the scrollback. The PTY ends
// with the vesper process; the record stays (history, restore).

use std::io::Read;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use dashmap::DashMap;
use serde::Serialize;
use serde_json::{json, Value};
use sqlx::SqlitePool;
use tokio::sync::broadcast;

use crate::core::{now_ms, truncate_chars};
use crate::terminal::{PtySession, Spawn, Utf8Stream};

pub const MAX_SESSIONS_PER_USER: usize = 8;
pub const SCROLLBACK_BYTES: usize = 256 * 1024;
pub const HISTORY_PER_USER: i64 = 200;
pub const MAX_TITLE_CHARS: usize = 120;
pub const MAX_TEXT_CHARS: usize = 1000;
const EVENT_BUFFER: usize = 4096;
const READ_CHUNK: usize = 8192;

#[derive(Clone, Debug)]
pub enum Event {
    Output(String),
    Exit(Option<u32>),
    Updated,
    Closed,
}

/// What a session is for; editable while it runs, copied on restore.
#[derive(Clone, Debug, Default)]
pub struct Meta {
    pub title: String,
    pub mission: String,
    pub next_action: String,
    pub parent_id: Option<String>,
}

impl Meta {
    /// Trims and caps user text so the table's CHECKs never trip.
    fn clean(mut self) -> Self {
        self.title = truncate_chars(self.title.trim(), MAX_TITLE_CHARS).to_owned();
        self.mission = truncate_chars(self.mission.trim(), MAX_TEXT_CHARS).to_owned();
        self.next_action = truncate_chars(self.next_action.trim(), MAX_TEXT_CHARS).to_owned();
        self
    }
}

pub struct TermSession {
    pub id: String,
    pub user_id: i64,
    shell: String,
    cwd: String,
    created_at: i64,
    meta: Mutex<Meta>,
    pty: Mutex<PtySession>,
    size: Mutex<(u16, u16)>,
    /// Scrollback. Its lock also orders "append + send" against "snapshot +
    /// subscribe", so an attaching client never misses or repeats output.
    output: Mutex<String>,
    exit: Mutex<Option<Option<u32>>>,
    closing: AtomicBool,
    events: broadcast::Sender<Event>,
}

impl TermSession {
    pub fn info(&self) -> Value {
        let (cols, rows) = *self.size.lock().unwrap();
        let exit = *self.exit.lock().unwrap();
        let meta = self.meta.lock().unwrap();
        json!({
            "id": self.id, "title": meta.title, "mission": meta.mission, "next_action": meta.next_action,
            "parent_id": meta.parent_id, "shell": self.shell, "cwd": self.cwd,
            "cols": cols, "rows": rows, "created_at": self.created_at,
            "state": if exit.is_some() { "exited" } else { "running" },
            "exit_code": exit.flatten(),
        })
    }

    /// Scrollback so far + a receiver for everything after it.
    pub fn attach(&self) -> (String, broadcast::Receiver<Event>) {
        let output = self.output.lock().unwrap();
        (output.clone(), self.events.subscribe())
    }

    /// The scrollback kept so far (raw, with terminal escapes).
    pub fn scrollback(&self) -> String {
        self.output.lock().unwrap().clone()
    }

    pub fn meta(&self) -> Meta {
        self.meta.lock().unwrap().clone()
    }

    pub fn write(&self, data: &str) -> Result<(), String> {
        self.pty.lock().unwrap().write(data.as_bytes())
    }

    pub fn resize(&self, cols: u16, rows: u16) -> Result<(), String> {
        *self.size.lock().unwrap() = (cols, rows);
        self.pty.lock().unwrap().resize(cols, rows)
    }

    fn append(&self, text: String) {
        let mut output = self.output.lock().unwrap();
        output.push_str(&text);
        if output.len() > SCROLLBACK_BYTES {
            let mut cut = output.len() - SCROLLBACK_BYTES;
            while !output.is_char_boundary(cut) {
                cut += 1;
            }
            output.drain(..cut);
        }
        let _ = self.events.send(Event::Output(text));
    }
}

#[derive(thiserror::Error, Debug)]
pub enum TerminalError {
    #[error("terminal.not_found")]
    NotFound,
    #[error("terminal.too_many")]
    TooMany,
    #[error("terminal.invalid: {0}")]
    Invalid(String),
    #[error("terminal.spawn_failed: {0}")]
    Spawn(String),
    #[error("terminal.io: {0}")]
    Io(String),
    #[error("permission.denied")]
    PermissionDenied,
    #[error(transparent)]
    Approval(#[from] crate::core::approvals::ApprovalError),
    #[error(transparent)]
    Db(#[from] sqlx::Error),
}

/// A `terminal_sessions` row as the history panel shows it.
#[derive(Serialize, sqlx::FromRow, Debug)]
pub struct Record {
    pub id: String,
    pub parent_id: Option<String>,
    pub title: String,
    pub shell: String,
    pub cwd: String,
    pub mission: String,
    pub next_action: String,
    pub status: String,
    pub exit_code: Option<i64>,
    pub created_at: i64,
    pub ended_at: Option<i64>,
}

const RECORD_COLUMNS: &str =
    "id, parent_id, title, shell, cwd, mission, next_action, status, exit_code, created_at, ended_at";

/// The live terminals of every person: one per process, reached by the
/// terminal tab's socket and by the `terminal.*` tools.
pub fn registry() -> &'static Arc<Registry> {
    static REGISTRY: std::sync::OnceLock<Arc<Registry>> = std::sync::OnceLock::new();
    REGISTRY.get_or_init(Default::default)
}

#[derive(Default)]
pub struct Registry {
    sessions: DashMap<String, Arc<TermSession>>,
}

impl Registry {
    pub fn list(&self, user_id: i64) -> Vec<Arc<TermSession>> {
        let mut list: Vec<_> = self
            .sessions
            .iter()
            .filter(|s| s.user_id == user_id)
            .map(|s| s.clone())
            .collect();
        list.sort_by_key(|s| s.created_at);
        list
    }

    /// Another user's session reads as not found.
    pub fn get(&self, user_id: i64, id: &str) -> Result<Arc<TermSession>, TerminalError> {
        self.sessions
            .get(id)
            .filter(|s| s.user_id == user_id)
            .map(|s| s.clone())
            .ok_or(TerminalError::NotFound)
    }

    /// Spawns the shell and records it. An empty title becomes "<shell> <n>".
    pub async fn create(
        &self,
        db: &SqlitePool,
        user_id: i64,
        spec: Spawn,
        meta: Meta,
    ) -> Result<Arc<TermSession>, TerminalError> {
        let count = self.list(user_id).len();
        if count >= MAX_SESSIONS_PER_USER {
            return Err(TerminalError::TooMany);
        }
        let mut meta = meta.clean();
        if meta.title.is_empty() {
            meta.title = format!("{} {}", shell_name(&spec.shell), count + 1);
        }
        let (pty, reader) = PtySession::spawn(&spec).map_err(TerminalError::Spawn)?;
        let session = Arc::new(TermSession {
            id: uuid::Uuid::new_v4().to_string(),
            user_id,
            shell: spec.shell,
            cwd: spec.cwd.display().to_string(),
            created_at: now_ms(),
            meta: Mutex::new(meta.clone()),
            pty: Mutex::new(pty),
            size: Mutex::new((spec.cols, spec.rows)),
            output: Mutex::new(String::new()),
            exit: Mutex::new(None),
            closing: AtomicBool::new(false),
            events: broadcast::channel(EVENT_BUFFER).0,
        });
        let inserted = sqlx::query(
            "INSERT INTO terminal_sessions (id, user_id, parent_id, title, shell, cwd, mission, next_action, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(&session.id)
        .bind(user_id)
        .bind(&meta.parent_id)
        .bind(&meta.title)
        .bind(&session.shell)
        .bind(&session.cwd)
        .bind(&meta.mission)
        .bind(&meta.next_action)
        .bind(session.created_at)
        .bind(session.created_at)
        .execute(db)
        .await;
        if let Err(err) = inserted {
            let _ = session.pty.lock().unwrap().kill();
            return Err(err.into());
        }
        prune(db, user_id).await?;
        read_output(session.clone(), reader, db.clone());
        self.sessions.insert(session.id.clone(), session.clone());
        Ok(session)
    }

    /// A new session with the title, mission and next action of a recorded
    /// one, in the same directory when it still exists.
    pub async fn restore(
        &self,
        db: &SqlitePool,
        user_id: i64,
        record_id: &str,
        fallback_cwd: &Path,
        cols: u16,
        rows: u16,
        shell: String,
    ) -> Result<Arc<TermSession>, TerminalError> {
        let record = record(db, user_id, record_id).await?;
        let cwd = Path::new(&record.cwd)
            .is_dir()
            .then(|| record.cwd.clone().into())
            .unwrap_or_else(|| fallback_cwd.to_path_buf());
        let meta = Meta {
            title: record.title,
            mission: record.mission,
            next_action: record.next_action,
            parent_id: Some(record.id),
        };
        self.create(
            db,
            user_id,
            Spawn {
                shell,
                cwd,
                cols,
                rows,
            },
            meta,
        )
        .await
    }

    pub async fn update(
        &self,
        db: &SqlitePool,
        user_id: i64,
        id: &str,
        patch: Meta,
    ) -> Result<Arc<TermSession>, TerminalError> {
        let session = self.get(user_id, id)?;
        let patch = patch.clean();
        if patch.title.is_empty() {
            return Err(TerminalError::Invalid("title must not be empty".into()));
        }
        sqlx::query("UPDATE terminal_sessions SET title = ?, mission = ?, next_action = ?, updated_at = ? WHERE id = ? AND user_id = ?")
            .bind(&patch.title)
            .bind(&patch.mission)
            .bind(&patch.next_action)
            .bind(now_ms())
            .bind(id)
            .bind(user_id)
            .execute(db)
            .await?;
        {
            let mut meta = session.meta.lock().unwrap();
            meta.title = patch.title;
            meta.mission = patch.mission;
            meta.next_action = patch.next_action;
        }
        let _ = session.events.send(Event::Updated);
        Ok(session)
    }

    /// Kills the shell if it still runs (its record ends as `closed`) and
    /// forgets the session everywhere.
    pub fn close(&self, user_id: i64, id: &str) -> Result<(), TerminalError> {
        let session = self.get(user_id, id)?;
        self.sessions.remove(id);
        if session.exit.lock().unwrap().is_none() {
            session.closing.store(true, Ordering::SeqCst);
            let _ = session.pty.lock().unwrap().kill();
        }
        let _ = session.events.send(Event::Closed);
        Ok(())
    }
}

/// Ended sessions, newest first.
pub async fn history(
    db: &SqlitePool,
    user_id: i64,
    limit: i64,
) -> Result<Vec<Record>, sqlx::Error> {
    sqlx::query_as(&format!(
        "SELECT {RECORD_COLUMNS} FROM terminal_sessions WHERE user_id = ? AND status != 'running'
         ORDER BY coalesce(ended_at, created_at) DESC LIMIT ?"
    ))
    .bind(user_id)
    .bind(limit.clamp(1, HISTORY_PER_USER))
    .fetch_all(db)
    .await
}

async fn record(db: &SqlitePool, user_id: i64, id: &str) -> Result<Record, TerminalError> {
    sqlx::query_as(&format!(
        "SELECT {RECORD_COLUMNS} FROM terminal_sessions WHERE id = ? AND user_id = ?"
    ))
    .bind(id)
    .bind(user_id)
    .fetch_optional(db)
    .await?
    .ok_or(TerminalError::NotFound)
}

/// On startup no PTY is alive anymore.
pub async fn mark_interrupted(db: &SqlitePool) -> Result<u64, sqlx::Error> {
    let now = now_ms();
    let done = sqlx::query("UPDATE terminal_sessions SET status = 'interrupted', ended_at = ?, updated_at = ? WHERE status = 'running'")
        .bind(now)
        .bind(now)
        .execute(db)
        .await?;
    Ok(done.rows_affected())
}

/// Keeps the newest HISTORY_PER_USER records of a user.
async fn prune(db: &SqlitePool, user_id: i64) -> Result<(), sqlx::Error> {
    sqlx::query(
        "DELETE FROM terminal_sessions WHERE user_id = ?1 AND status != 'running' AND id NOT IN
           (SELECT id FROM terminal_sessions WHERE user_id = ?1 ORDER BY created_at DESC LIMIT ?2)",
    )
    .bind(user_id)
    .bind(HISTORY_PER_USER)
    .execute(db)
    .await?;
    Ok(())
}

fn shell_name(shell: &str) -> &str {
    let base = shell.rsplit(['/', '\\']).next().unwrap_or(shell);
    base.strip_suffix(".exe").unwrap_or(base)
}

/// The engine's reader blocks, so it gets a thread; it ends with the shell,
/// then the record is closed from the async runtime.
// ponytail: exit is detected by EOF on the PTY; if a Windows ConPTY keeps
// the pipe open after the shell exits, add a try_wait poll here.
fn read_output(session: Arc<TermSession>, mut reader: Box<dyn Read + Send>, db: SqlitePool) {
    let runtime = tokio::runtime::Handle::current();
    std::thread::spawn(move || {
        let mut buffer = [0u8; READ_CHUNK];
        let mut utf8 = Utf8Stream::default();
        loop {
            match reader.read(&mut buffer) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    let text = utf8.push(&buffer[..n]);
                    if !text.is_empty() {
                        session.append(text);
                    }
                }
            }
        }
        let code = session.pty.lock().unwrap().wait();
        *session.exit.lock().unwrap() = Some(code);
        let status = if session.closing.load(Ordering::SeqCst) {
            "closed"
        } else {
            "exited"
        };
        let id = session.id.clone();
        runtime.spawn(async move {
            let now = now_ms();
            let done = sqlx::query("UPDATE terminal_sessions SET status = ?, exit_code = ?, ended_at = ?, updated_at = ? WHERE id = ? AND status = 'running'")
                .bind(status)
                .bind(code.map(i64::from))
                .bind(now)
                .bind(now)
                .bind(&id)
                .execute(&db)
                .await;
            if let Err(err) = done {
                tracing::warn!("terminal record {id}: {err}");
            }
        });
        let _ = session.events.send(Event::Exit(code));
    });
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use crate::db::testing::TestDb;
    use std::time::Duration;

    async fn until(
        events: &mut broadcast::Receiver<Event>,
        done: impl Fn(&Event) -> bool,
    ) -> Event {
        tokio::time::timeout(Duration::from_secs(10), async {
            loop {
                let event = events.recv().await.expect("events");
                if done(&event) {
                    return event;
                }
            }
        })
        .await
        .expect("timed out")
    }

    /// The record is closed on a runtime task right after the Exit event.
    async fn status_of(db: &TestDb, id: &str) -> String {
        for _ in 0..50 {
            let status = db
                .opt(&format!(
                    "SELECT status FROM terminal_sessions WHERE id = '{id}'"
                ))
                .await
                .unwrap();
            if status != "running" {
                return status;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        "running".into()
    }

    fn spec() -> Spawn {
        Spawn {
            shell: "/bin/sh".into(),
            cwd: std::env::temp_dir(),
            cols: 80,
            rows: 24,
        }
    }

    async fn db() -> TestDb {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0), (2, 'b', 0)")
            .await;
        db
    }

    #[tokio::test]
    async fn runs_a_shell_streams_output_and_keeps_users_apart() {
        let db = db().await;
        let registry = Registry::default();
        let session = registry
            .create(&db.pool, 1, spec(), Meta::default())
            .await
            .unwrap();
        assert!(matches!(
            registry.get(2, &session.id),
            Err(TerminalError::NotFound)
        ));
        assert_eq!(registry.list(2).len(), 0);
        assert_eq!(session.info()["title"], "sh 1");

        let (_, mut events) = session.attach();
        session.write("echo vesper-$((20+22))\n").unwrap();
        until(
            &mut events,
            |e| matches!(e, Event::Output(t) if t.contains("vesper-42")),
        )
        .await;
        let (scrollback, _) = session.attach();
        assert!(
            scrollback.contains("vesper-42"),
            "late attach gets the scrollback"
        );

        session.resize(100, 30).unwrap();
        assert_eq!(session.info()["cols"], 100);

        session.write("exit 3\n").unwrap();
        let exit = until(&mut events, |e| matches!(e, Event::Exit(_))).await;
        assert!(matches!(exit, Event::Exit(Some(3))), "{exit:?}");
        assert_eq!(session.info()["state"], "exited");
        assert_eq!(status_of(&db, &session.id).await, "exited");
        assert_eq!(
            db.int(&format!(
                "SELECT exit_code FROM terminal_sessions WHERE id = '{}'",
                session.id
            ))
            .await,
            3
        );

        registry.close(1, &session.id).unwrap();
        until(&mut events, |e| matches!(e, Event::Closed)).await;
        assert!(registry.list(1).is_empty());
        assert_eq!(
            status_of(&db, &session.id).await,
            "exited",
            "closing an exited session keeps how it ended"
        );
        db.close().await;
    }

    #[tokio::test]
    async fn caps_sessions_per_user_and_records_closes() {
        let db = db().await;
        let registry = Registry::default();
        let mut sessions = Vec::new();
        for _ in 0..MAX_SESSIONS_PER_USER {
            sessions.push(
                registry
                    .create(&db.pool, 1, spec(), Meta::default())
                    .await
                    .unwrap(),
            );
        }
        assert!(matches!(
            registry.create(&db.pool, 1, spec(), Meta::default()).await,
            Err(TerminalError::TooMany)
        ));
        assert!(
            registry
                .create(&db.pool, 2, spec(), Meta::default())
                .await
                .is_ok(),
            "the cap is per user"
        );

        let (_, mut events) = sessions[0].attach();
        registry.close(1, &sessions[0].id).unwrap();
        until(&mut events, |e| matches!(e, Event::Exit(_))).await;
        assert_eq!(status_of(&db, &sessions[0].id).await, "closed");
        assert_eq!(shell_name("C:\\Windows\\System32\\cmd.exe"), "cmd");
        assert_eq!(sessions[1].info()["title"], "sh 2");
        db.close().await;
    }

    #[tokio::test]
    async fn history_update_restore_interrupt_and_prune() {
        let db = db().await;
        let registry = Registry::default();
        let session = registry
            .create(&db.pool, 1, spec(), Meta::default())
            .await
            .unwrap();
        let (_, mut events) = session.attach();
        let meta = Meta {
            title: "  build ".into(),
            mission: "ship it".into(),
            next_action: "run tests".into(),
            parent_id: None,
        };
        registry
            .update(&db.pool, 1, &session.id, meta)
            .await
            .unwrap();
        until(&mut events, |e| matches!(e, Event::Updated)).await;
        assert_eq!(session.info()["title"], "build");
        assert!(matches!(
            registry
                .update(&db.pool, 2, &session.id, Meta::default())
                .await,
            Err(TerminalError::NotFound)
        ));
        assert!(matches!(
            registry
                .update(&db.pool, 1, &session.id, Meta::default())
                .await,
            Err(TerminalError::Invalid(_))
        ));

        assert!(
            history(&db.pool, 1, 30).await.unwrap().is_empty(),
            "running sessions are not history"
        );
        assert_eq!(mark_interrupted(&db.pool).await.unwrap(), 1);
        let past = history(&db.pool, 1, 30).await.unwrap();
        assert_eq!(
            (past[0].status.as_str(), past[0].mission.as_str()),
            ("interrupted", "ship it")
        );
        assert!(history(&db.pool, 2, 30).await.unwrap().is_empty());

        let restored = registry
            .restore(
                &db.pool,
                1,
                &session.id,
                &std::env::temp_dir(),
                80,
                24,
                "/bin/sh".into(),
            )
            .await
            .unwrap();
        let info = restored.info();
        assert_eq!(
            (info["title"].as_str(), info["next_action"].as_str()),
            (Some("build"), Some("run tests"))
        );
        assert_eq!(info["parent_id"], session.id.as_str());
        assert!(matches!(
            registry
                .restore(
                    &db.pool,
                    2,
                    &session.id,
                    &std::env::temp_dir(),
                    80,
                    24,
                    "/bin/sh".into()
                )
                .await,
            Err(TerminalError::NotFound)
        ));

        for i in 0..HISTORY_PER_USER + 5 {
            db.ok(&format!("INSERT INTO terminal_sessions (id, user_id, title, shell, cwd, status, created_at, updated_at, ended_at) VALUES ('old{i}', 1, 't', 'sh', '/', 'exited', {i}, 0, 1)")).await;
        }
        prune(&db.pool, 1).await.unwrap();
        assert_eq!(
            db.int("SELECT count(*) FROM terminal_sessions WHERE user_id = 1")
                .await,
            HISTORY_PER_USER
        );
        assert_eq!(
            db.int("SELECT count(*) FROM terminal_sessions WHERE status = 'running'")
                .await,
            1,
            "live records survive pruning"
        );
        db.close().await;
    }
}
