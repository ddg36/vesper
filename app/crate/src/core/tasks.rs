// Runtime tasks (ported from Aurora runtime_tasks.py), persisted in the DB.
// This module owns the records; running the command is the shell's job.

use sqlx::SqlitePool;

use crate::core::now_ms;

/// On startup no task process is alive: whatever was running got interrupted.
pub async fn mark_interrupted(db: &SqlitePool) -> Result<u64, sqlx::Error> {
    let done = sqlx::query(
        "UPDATE tasks SET status = 'interrupted', finished_at = ? WHERE status IN ('pending', 'running')",
    )
    .bind(now_ms())
    .execute(db)
    .await?;
    Ok(done.rows_affected())
}
