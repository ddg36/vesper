// Notification center rows (0007). Stored as i18n key + params; each device
// renders them in its own language. `notify` also wakes every device
// (`notifications_changed` on /api/events); the same open alert (same
// `dedup_key`) is counted, not repeated.

use serde_json::{json, Value};
use sqlx::SqlitePool;

use crate::core::hub::Hub;
use crate::core::now_ms;

pub struct NewNotification<'a> {
    pub user_id: i64,
    pub level: &'a str,
    pub kind: &'a str,
    pub message_key: &'a str,
    pub params: Value,
    pub fallback_text: &'a str,
    pub approval_id: Option<&'a str>,
    pub actions: Value,
    /// Where a click leads, e.g. `{"view": "ai-chat", "id": "<chat>"}`.
    pub link: Option<Value>,
    pub dedup_key: Option<&'a str>,
}

pub async fn create(db: &SqlitePool, new: NewNotification<'_>) -> Result<String, sqlx::Error> {
    let now = now_ms();
    let (id,): (String,) = sqlx::query_as(
        "INSERT INTO notifications (id, user_id, level, kind, message_key, params, fallback_text, link, approval_id, actions, dedup_key, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (user_id, dedup_key) WHERE resolved_at IS NULL AND dedup_key IS NOT NULL
         DO UPDATE SET occurrences = occurrences + 1, params = excluded.params, read_at = NULL, updated_at = excluded.updated_at
         RETURNING id",
    )
    .bind(uuid::Uuid::new_v4().to_string())
    .bind(new.user_id)
    .bind(new.level)
    .bind(new.kind)
    .bind(new.message_key)
    .bind(new.params.to_string())
    .bind(new.fallback_text)
    .bind(new.link.map(|l| l.to_string()))
    .bind(new.approval_id)
    .bind(new.actions.to_string())
    .bind(new.dedup_key)
    .bind(now)
    .bind(now)
    .fetch_one(db)
    .await?;
    Ok(id)
}

/// `create`, and every device of the user hears about it.
pub async fn notify(
    db: &SqlitePool,
    hub: &Hub,
    new: NewNotification<'_>,
) -> Result<String, sqlx::Error> {
    let user_id = new.user_id;
    let id = create(db, new).await?;
    hub.publish(user_id, json!({ "type": "notifications_changed" }));
    Ok(id)
}

/// Closes the open alert with this key (the thing it was about is over).
pub async fn resolve_key(
    db: &SqlitePool,
    hub: &Hub,
    user_id: i64,
    dedup_key: &str,
) -> Result<(), sqlx::Error> {
    let now = now_ms();
    let done = sqlx::query("UPDATE notifications SET resolved_at = ?, updated_at = ? WHERE user_id = ? AND dedup_key = ? AND resolved_at IS NULL")
        .bind(now)
        .bind(now)
        .bind(user_id)
        .bind(dedup_key)
        .execute(db)
        .await?;
    if done.rows_affected() > 0 {
        hub.publish(user_id, json!({ "type": "notifications_changed" }));
    }
    Ok(())
}

#[derive(sqlx::FromRow, serde::Serialize)]
pub struct Notification {
    pub id: String,
    pub level: String,
    pub kind: String,
    pub message_key: String,
    pub params: sqlx::types::Json<Value>,
    pub fallback_text: String,
    pub link: Option<sqlx::types::Json<Value>>,
    pub occurrences: i64,
    pub read_at: Option<i64>,
    pub updated_at: i64,
}

/// Open alerts, newest first. Approvals are left out: the approvals strip is
/// where those are answered.
pub async fn list_open(db: &SqlitePool, user_id: i64) -> Result<Vec<Notification>, sqlx::Error> {
    sqlx::query_as(
        "SELECT id, level, kind, message_key, params, fallback_text, link, occurrences, read_at, updated_at
         FROM notifications WHERE user_id = ? AND resolved_at IS NULL AND approval_id IS NULL
         ORDER BY updated_at DESC LIMIT 100",
    )
    .bind(user_id)
    .fetch_all(db)
    .await
}

/// `read` marks it seen; otherwise it is dismissed (resolved). False = not
/// this user's open notification.
pub async fn update(
    db: &SqlitePool,
    user_id: i64,
    id: &str,
    read: bool,
) -> Result<bool, sqlx::Error> {
    let now = now_ms();
    let sql = if read {
        "UPDATE notifications SET read_at = coalesce(read_at, ?1) WHERE id = ?2 AND user_id = ?3 AND resolved_at IS NULL"
    } else {
        "UPDATE notifications SET resolved_at = ?1, updated_at = ?1 WHERE id = ?2 AND user_id = ?3 AND resolved_at IS NULL"
    };
    let done = sqlx::query(sql)
        .bind(now)
        .bind(id)
        .bind(user_id)
        .execute(db)
        .await?;
    Ok(done.rows_affected() > 0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::testing::TestDb;

    fn alert(key: &str) -> NewNotification<'_> {
        NewNotification {
            user_id: 1,
            level: "problem",
            kind: "pi",
            message_key: "pi.exited",
            params: json!({}),
            fallback_text: "Pi stopped",
            approval_id: None,
            actions: json!([]),
            link: Some(json!({ "view": "ai-chat", "id": "c" })),
            dedup_key: Some(key),
        }
    }

    #[tokio::test]
    async fn same_alert_counts_and_every_device_wakes() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0), (2, 'b', 0)")
            .await;
        let hub = Hub::default();
        let mut events = hub.subscribe(1);

        let first = notify(&db.pool, &hub, alert("k")).await.unwrap();
        assert_eq!(
            notify(&db.pool, &hub, alert("k")).await.unwrap(),
            first,
            "grouped"
        );
        assert_eq!(
            events.recv().await.unwrap()["type"],
            "notifications_changed"
        );
        let open = list_open(&db.pool, 1).await.unwrap();
        assert_eq!((open.len(), open[0].occurrences), (1, 2));
        assert_eq!(open[0].link.as_ref().unwrap().0["id"], "c");

        assert!(update(&db.pool, 1, &first, true).await.unwrap());
        assert!(list_open(&db.pool, 1).await.unwrap()[0].read_at.is_some());
        assert!(
            !update(&db.pool, 2, &first, false).await.unwrap(),
            "another user's"
        );
        resolve_key(&db.pool, &hub, 1, "k").await.unwrap();
        assert!(list_open(&db.pool, 1).await.unwrap().is_empty());
        let again = notify(&db.pool, &hub, alert("k")).await.unwrap();
        assert_ne!(again, first, "a resolved alert does not swallow a new one");
        db.close().await;
    }
}
