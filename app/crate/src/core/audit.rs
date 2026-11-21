// Audit log: append-only rows in `events` (kind = 'audit').

use serde_json::{json, Value};
use sqlx::SqlitePool;

use crate::core::{now_ms, truncate_chars};

pub const MAX_META_CHARS: usize = 2000;

pub async fn record(
    db: &SqlitePool,
    user_id: i64,
    session_id: Option<&str>,
    action: &str,
    source: &str,
    detail: &Value,
) -> Result<(), sqlx::Error> {
    let raw = detail.to_string();
    // A cut JSON string is not JSON anymore (events.meta has json_valid).
    let meta = if raw.chars().count() > MAX_META_CHARS {
        json!({ "truncated": true, "preview": truncate_chars(&raw, MAX_META_CHARS) }).to_string()
    } else {
        raw
    };
    sqlx::query(
        "INSERT INTO events (user_id, session_id, kind, action, source, meta, created_at)
         VALUES (?, ?, 'audit', ?, ?, ?, ?)",
    )
    .bind(user_id)
    .bind(session_id)
    .bind(action)
    .bind(source)
    .bind(meta)
    .bind(now_ms())
    .execute(db)
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::testing::TestDb;

    #[tokio::test]
    async fn records_and_keeps_meta_valid_when_truncating() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0)")
            .await;
        record(
            &db.pool,
            1,
            None,
            "shell_exec",
            "runtime",
            &json!({"cmd": "ls"}),
        )
        .await
        .unwrap();
        record(
            &db.pool,
            1,
            None,
            "shell_exec",
            "runtime",
            &json!({"cmd": "ñ".repeat(5000)}),
        )
        .await
        .unwrap();
        assert_eq!(
            db.int("SELECT count(*) FROM events WHERE kind = 'audit'")
                .await,
            2
        );
        assert_eq!(
            db.int("SELECT count(*) FROM events WHERE json_extract(meta, '$.truncated') = 1")
                .await,
            1
        );
        db.close().await;
    }
}
