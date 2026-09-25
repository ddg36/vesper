// Runtime tasks (ported from Aurora runtime_tasks.py), persisted in the DB.
// This module owns the records; running the command is the shell's job.

use serde::Serialize;
use serde_json::Value;
use sqlx::types::Json;
use sqlx::SqlitePool;

use crate::core::{now_ms, truncate_chars};

pub const MAX_ACTIVE_TASKS: i64 = 4;
pub const DEFAULT_TIMEOUT_S: u64 = 600;
pub const MIN_TIMEOUT_S: u64 = 1;
pub const MAX_TIMEOUT_S: u64 = 600;
pub const MAX_ORIGIN_KEYS: usize = 16;
pub const MAX_ORIGIN_STRING_CHARS: usize = 256;
pub const MAX_ORIGIN_KEY_CHARS: usize = 64;
pub const MAX_ORIGIN_DEPTH: usize = 2;

#[derive(Serialize, sqlx::FromRow, Clone, Debug)]
pub struct Task {
    pub id: String,
    pub user_id: i64,
    pub session_id: Option<String>,
    pub command: String,
    pub origin: Json<Value>,
    pub timeout_ms: i64,
    pub status: String,
    pub exit_code: Option<i64>,
    pub output: String,
    pub created_at: i64,
    pub finished_at: Option<i64>,
}

#[derive(thiserror::Error, Debug)]
pub enum TaskError {
    #[error("task.too_many_active")]
    TooManyActive,
    #[error(transparent)]
    Db(#[from] sqlx::Error),
}

pub async fn create(
    db: &SqlitePool,
    user_id: i64,
    session_id: Option<&str>,
    command: &str,
    origin: &Value,
    timeout_s: Option<u64>,
) -> Result<Task, TaskError> {
    let (active,): (i64,) =
        sqlx::query_as("SELECT count(*) FROM tasks WHERE user_id = ? AND status IN ('pending', 'running')")
            .bind(user_id)
            .fetch_one(db)
            .await?;
    if active >= MAX_ACTIVE_TASKS {
        return Err(TaskError::TooManyActive);
    }
    let timeout_s = timeout_s.unwrap_or(DEFAULT_TIMEOUT_S).clamp(MIN_TIMEOUT_S, MAX_TIMEOUT_S);
    let (origin, _) = normalize_origin(origin);
    let task = sqlx::query_as::<_, Task>(
        "INSERT INTO tasks (id, user_id, session_id, command, origin, timeout_ms, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING *",
    )
    .bind(&uuid::Uuid::new_v4().simple().to_string()[..12])
    .bind(user_id)
    .bind(session_id)
    .bind(command)
    .bind(Json(&origin))
    .bind((timeout_s * 1000) as i64)
    .bind(now_ms())
    .fetch_one(db)
    .await?;
    Ok(task)
}

pub async fn get_for_user(db: &SqlitePool, id: &str, user_id: i64) -> Result<Option<Task>, sqlx::Error> {
    sqlx::query_as::<_, Task>("SELECT * FROM tasks WHERE id = ? AND user_id = ?")
        .bind(id)
        .bind(user_id)
        .fetch_optional(db)
        .await
}

pub async fn list(db: &SqlitePool, user_id: i64) -> Result<Vec<Task>, sqlx::Error> {
    sqlx::query_as::<_, Task>("SELECT * FROM tasks WHERE user_id = ? ORDER BY created_at DESC")
        .bind(user_id)
        .fetch_all(db)
        .await
}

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

/// Caps size and depth of the caller-provided origin. Returns (clean, truncated).
pub fn normalize_origin(origin: &Value) -> (Value, bool) {
    let mut truncated = false;
    let clean = clean(origin, 0, &mut truncated);
    (clean, truncated)
}

fn clean(value: &Value, depth: usize, truncated: &mut bool) -> Value {
    match value {
        Value::Null | Value::Bool(_) | Value::Number(_) => value.clone(),
        Value::String(s) => {
            let cut = truncate_chars(s, MAX_ORIGIN_STRING_CHARS);
            *truncated |= cut.len() < s.len();
            Value::String(cut.to_string())
        }
        Value::Object(_) | Value::Array(_) if depth >= MAX_ORIGIN_DEPTH => {
            *truncated = true;
            Value::Null
        }
        Value::Object(obj) => {
            *truncated |= obj.len() > MAX_ORIGIN_KEYS;
            let out = obj
                .iter()
                .take(MAX_ORIGIN_KEYS)
                .map(|(raw_key, item)| {
                    let key = truncate_chars(raw_key, MAX_ORIGIN_KEY_CHARS);
                    *truncated |= key.len() < raw_key.len();
                    (key.to_string(), clean(item, depth + 1, truncated))
                })
                .collect();
            Value::Object(out)
        }
        Value::Array(arr) => {
            *truncated |= arr.len() > MAX_ORIGIN_KEYS;
            Value::Array(arr.iter().take(MAX_ORIGIN_KEYS).map(|item| clean(item, depth + 1, truncated)).collect())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::testing::TestDb;
    use serde_json::json;

    #[tokio::test]
    async fn lifecycle_isolation_and_interrupt() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0), (2, 'b', 0)").await;
        let t = create(&db.pool, 1, None, "ls", &json!({"a": 1}), Some(9999)).await.unwrap();
        assert_eq!((t.status.as_str(), t.timeout_ms), ("pending", (MAX_TIMEOUT_S * 1000) as i64));
        assert!(get_for_user(&db.pool, &t.id, 1).await.unwrap().is_some());
        assert!(get_for_user(&db.pool, &t.id, 2).await.unwrap().is_none());

        for _ in 1..MAX_ACTIVE_TASKS {
            create(&db.pool, 1, None, "ls", &json!({}), None).await.unwrap();
        }
        assert!(matches!(create(&db.pool, 1, None, "ls", &json!({}), None).await, Err(TaskError::TooManyActive)));
        assert_eq!(mark_interrupted(&db.pool).await.unwrap(), MAX_ACTIVE_TASKS as u64);
        assert_eq!(list(&db.pool, 1).await.unwrap()[0].status, "interrupted");
        db.close().await;
    }

    #[test]
    fn normalize_origin_truncates_on_char_boundaries() {
        let (clean, truncated) = normalize_origin(&json!({"k": "ñ".repeat(300), "deep": {"a": {"b": 1}}}));
        assert!(truncated);
        assert_eq!(clean["k"].as_str().unwrap().chars().count(), MAX_ORIGIN_STRING_CHARS);
        assert_eq!(clean["deep"]["a"], Value::Null);
    }
}
