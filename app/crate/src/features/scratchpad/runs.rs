// Code block runs (notebook, `note_runs` 0002). The person asks to run a
// code block: the permission gate decides (scope `tool`, target `notes.run`,
// medium), the block's interpreter runs it with the code on stdin in the
// user's workspace (the same cwd as Pi and the terminal), and the output is
// kept under the block. vesper ships no interpreter: the language runs only
// if its program is installed.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, Instant};

use serde::Serialize;
use sqlx::SqlitePool;
use tokio::io::AsyncWriteExt;

use super::store::{self, NoteError};
use crate::core::{discovery, now_ms, truncate_chars};

const TIMEOUT: Duration = Duration::from_secs(60);
const MAX_OUTPUT_CHARS: usize = 64_000;
const RUNS_KEPT: i64 = 20;

#[derive(Serialize, sqlx::FromRow)]
pub struct Run {
    pub id: i64,
    pub block_id: String,
    pub ok: bool,
    pub stdout: String,
    pub stderr: String,
    pub error: Option<String>,
    pub duration_ms: Option<i64>,
    pub created_at: i64,
}

/// The program for a code block's language and the arguments that make it
/// read the program from stdin.
pub fn interpreter(lang: &str) -> Option<(PathBuf, &'static [&'static str])> {
    match lang.trim().to_lowercase().as_str() {
        "sh" | "bash" | "shell" | "zsh" => {
            discovery::find_binary("bash", &["sh"]).map(|p| (p, &["-s"][..]))
        }
        "python" | "py" | "python3" => {
            discovery::find_binary("python3", &["python"]).map(|p| (p, &["-"][..]))
        }
        "js" | "javascript" | "node" => discovery::find_node().map(|p| (p, &["-"][..])),
        "powershell" | "ps1" | "pwsh" => discovery::find_binary("pwsh", &["powershell"])
            .map(|p| (p, &["-NoProfile", "-Command", "-"][..])),
        "ruby" | "rb" => discovery::find_binary("ruby", &[]).map(|p| (p, &["-"][..])),
        _ => None,
    }
}

/// Runs `code` with `program` in `cwd`; (ok, stdout, stderr, error).
pub async fn execute(
    program: &Path,
    args: &[&str],
    code: &str,
    cwd: &Path,
) -> (bool, String, String, Option<String>) {
    let mut command = tokio::process::Command::new(program);
    crate::core::process::hide_console(&mut command);
    let spawned = command
        .args(args)
        .current_dir(cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn();
    let mut child = match spawned {
        Ok(child) => child,
        Err(err) => {
            return (
                false,
                String::new(),
                String::new(),
                Some(format!("notes.run_failed: {err}")),
            )
        }
    };
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(code.as_bytes()).await;
    }
    // ponytail: output is read whole, then cut; a program printing gigabytes
    // within the timeout would fill memory. Stream with a cap if that happens.
    match tokio::time::timeout(TIMEOUT, child.wait_with_output()).await {
        Err(_) => (
            false,
            String::new(),
            String::new(),
            Some("notes.run_timeout".into()),
        ),
        Ok(Err(err)) => (
            false,
            String::new(),
            String::new(),
            Some(format!("notes.run_failed: {err}")),
        ),
        Ok(Ok(out)) => {
            let text = |bytes: &[u8]| {
                truncate_chars(&String::from_utf8_lossy(bytes), MAX_OUTPUT_CHARS).to_owned()
            };
            (
                out.status.success(),
                text(&out.stdout),
                text(&out.stderr),
                (!out.status.success())
                    .then(|| format!("exit {}", out.status.code().unwrap_or(-1))),
            )
        }
    }
}

/// Records one run and keeps the newest `RUNS_KEPT` of the block.
pub async fn record(
    db: &SqlitePool,
    block_id: &str,
    session_id: &str,
    code_revision: i64,
    result: (bool, String, String, Option<String>),
    started: Instant,
) -> Result<Run, sqlx::Error> {
    let (ok, stdout, stderr, error) = result;
    let run: Run = sqlx::query_as(
        "INSERT INTO note_runs (block_id, session_id, code_revision, ok, stdout, stderr, error, duration_ms, created_at)
         VALUES (?, (SELECT id FROM sessions WHERE id = ?), ?, ?, ?, ?, ?, ?, ?)
         RETURNING id, block_id, ok, stdout, stderr, error, duration_ms, created_at",
    )
    .bind(block_id)
    .bind(session_id)
    .bind(code_revision)
    .bind(ok)
    .bind(stdout)
    .bind(stderr)
    .bind(error)
    .bind(started.elapsed().as_millis() as i64)
    .bind(now_ms())
    .fetch_one(db)
    .await?;
    sqlx::query("DELETE FROM note_runs WHERE block_id = ? AND id NOT IN (SELECT id FROM note_runs WHERE block_id = ? ORDER BY id DESC LIMIT ?)")
        .bind(block_id)
        .bind(block_id)
        .bind(RUNS_KEPT)
        .execute(db)
        .await?;
    Ok(run)
}

/// The newest run of every code block of a note.
pub async fn latest(db: &SqlitePool, user_id: i64, note_id: &str) -> Result<Vec<Run>, NoteError> {
    store::get_note(db, user_id, note_id).await?;
    Ok(sqlx::query_as(
        "SELECT r.id, r.block_id, r.ok, r.stdout, r.stderr, r.error, r.duration_ms, r.created_at
         FROM note_runs r JOIN note_blocks b ON b.id = r.block_id
         WHERE b.note_id = ? AND r.id = (SELECT max(id) FROM note_runs WHERE block_id = r.block_id)",
    )
    .bind(note_id)
    .fetch_all(db)
    .await?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::testing::TestDb;

    #[tokio::test]
    async fn a_shell_block_runs_and_keeps_its_output() {
        let Some((sh, args)) = interpreter("sh") else {
            return;
        };
        let cwd = std::env::temp_dir();
        let started = Instant::now();
        let good = execute(&sh, args, "echo hello; echo oops >&2", &cwd).await;
        assert_eq!(
            (good.0, good.1.as_str(), good.2.as_str()),
            (true, "hello\n", "oops\n")
        );
        let bad = execute(&sh, args, "exit 3", &cwd).await;
        assert_eq!((bad.0, bad.3.as_deref()), (false, Some("exit 3")));
        assert!(interpreter("brainfuck").is_none());

        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0), (2, 'b', 0)")
            .await;
        db.ok("INSERT INTO notes (id, user_id, position, created_at, updated_at) VALUES ('n', 1, 1, 0, 0)").await;
        db.ok("INSERT INTO note_blocks (id, note_id, position, type, text, created_at, updated_at) VALUES ('b', 'n', 1, 'code', 'x', 0, 0)").await;
        for _ in 0..(RUNS_KEPT + 3) {
            record(&db.pool, "b", "none", 0, good.clone(), started)
                .await
                .unwrap();
        }
        assert_eq!(
            db.int("SELECT count(*) FROM note_runs").await,
            RUNS_KEPT,
            "old runs pruned"
        );
        let last = latest(&db.pool, 1, "n").await.unwrap();
        assert_eq!((last.len(), last[0].stdout.as_str()), (1, "hello\n"));
        assert!(matches!(
            latest(&db.pool, 2, "n").await,
            Err(NoteError::NotFound)
        ));
        db.close().await;
    }
}
