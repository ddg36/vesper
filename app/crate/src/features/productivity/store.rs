// Captures, tasks and clips of one person (0018_productivity). Used by the
// tab's routes and by the agents' tools (tools/productivity.rs); every
// change wakes the person's devices (`productivity_changed`).

use serde_json::{json, Value};
use sqlx::SqlitePool;

use crate::core::hub::Hub;
use crate::core::now_ms;

pub const STATUSES: [&str; 3] = ["open", "doing", "done"];
pub const PRIORITIES: [&str; 3] = ["low", "normal", "high"];

fn changed(hub: &Hub, user_id: i64) {
    hub.publish(user_id, json!({ "type": "productivity_changed" }));
}

pub async fn save_capture(
    db: &SqlitePool,
    hub: &Hub,
    user_id: i64,
    kind: &str,
    title: &str,
    url: Option<&str>,
    selection: &str,
    content: &str,
    meta: &Value,
) -> Result<String, sqlx::Error> {
    let id = uuid::Uuid::new_v4().to_string();
    sqlx::query("INSERT INTO captures (id, user_id, kind, title, url, selection, content, meta, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(&id)
        .bind(user_id)
        .bind(kind)
        .bind(title.chars().take(500).collect::<String>())
        .bind(url)
        .bind(selection.chars().take(20_000).collect::<String>())
        .bind(content.chars().take(200_000).collect::<String>())
        .bind(meta.to_string())
        .bind(now_ms())
        .execute(db)
        .await?;
    changed(hub, user_id);
    Ok(id)
}

/// Newest first, without their text (a list); `read_capture` has it all.
pub async fn captures(
    db: &SqlitePool,
    user_id: i64,
    limit: i64,
) -> Result<Vec<Value>, sqlx::Error> {
    let rows: Vec<(String, String, String, Option<String>, i64, i64)> = sqlx::query_as(
        "SELECT id, kind, title, url, length(content), created_at FROM captures WHERE user_id = ? ORDER BY created_at DESC LIMIT ?",
    )
    .bind(user_id)
    .bind(limit)
    .fetch_all(db)
    .await?;
    Ok(rows.into_iter().map(|(id, kind, title, url, chars, at)| json!({ "id": id, "kind": kind, "title": title, "url": url, "chars": chars, "created_at": at })).collect())
}

pub async fn read_capture(
    db: &SqlitePool,
    user_id: i64,
    id: &str,
) -> Result<Option<Value>, sqlx::Error> {
    let row: Option<(String, String, Option<String>, String, String, String, i64)> =
        sqlx::query_as("SELECT kind, title, url, selection, content, meta, created_at FROM captures WHERE id = ? AND user_id = ?")
            .bind(id)
            .bind(user_id)
            .fetch_optional(db)
            .await?;
    Ok(row.map(|(kind, title, url, selection, content, meta, at)| {
        json!({ "id": id, "kind": kind, "title": title, "url": url, "selection": selection, "content": content,
                "meta": serde_json::from_str::<Value>(&meta).unwrap_or_default(), "created_at": at })
    }))
}

pub async fn delete_capture(
    db: &SqlitePool,
    hub: &Hub,
    user_id: i64,
    id: &str,
) -> Result<bool, sqlx::Error> {
    let done = sqlx::query("DELETE FROM captures WHERE id = ? AND user_id = ?")
        .bind(id)
        .bind(user_id)
        .execute(db)
        .await?
        .rows_affected()
        > 0;
    changed(hub, user_id);
    Ok(done)
}

pub struct NewTask<'a> {
    pub title: &'a str,
    pub description: &'a str,
    pub url: Option<&'a str>,
    pub priority: &'a str,
    pub capture_id: Option<&'a str>,
}

pub async fn add_task(
    db: &SqlitePool,
    hub: &Hub,
    user_id: i64,
    task: NewTask<'_>,
) -> Result<String, sqlx::Error> {
    let id = uuid::Uuid::new_v4().to_string();
    let now = now_ms();
    // A capture that is not the person's is not linked.
    sqlx::query(
        "INSERT INTO tasks_board (id, user_id, capture_id, title, description, url, priority, created_at, updated_at)
         VALUES (?, ?, (SELECT id FROM captures WHERE id = ? AND user_id = ?), ?, ?, ?, ?, ?, ?)",
    )
    .bind(&id)
    .bind(user_id)
    .bind(task.capture_id)
    .bind(user_id)
    .bind(task.title)
    .bind(task.description)
    .bind(task.url)
    .bind(task.priority)
    .bind(now)
    .bind(now)
    .execute(db)
    .await?;
    changed(hub, user_id);
    Ok(id)
}

pub async fn tasks(
    db: &SqlitePool,
    user_id: i64,
    status: Option<&str>,
) -> Result<Vec<Value>, sqlx::Error> {
    let rows: Vec<(String, Option<String>, String, String, Option<String>, String, String, i64)> = sqlx::query_as(
        "SELECT id, capture_id, title, description, url, status, priority, updated_at FROM tasks_board
         WHERE user_id = ? AND (? IS NULL OR status = ?)
         ORDER BY status = 'done', CASE priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END, updated_at DESC LIMIT 300",
    )
    .bind(user_id)
    .bind(status)
    .bind(status)
    .fetch_all(db)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(id, capture, title, description, url, status, priority, at)| {
            json!({ "id": id, "capture_id": capture, "title": title, "description": description, "url": url, "status": status, "priority": priority, "updated_at": at })
        })
        .collect())
}

/// Any of title / description / status / priority; `false` when it is not the person's.
pub async fn update_task(
    db: &SqlitePool,
    hub: &Hub,
    user_id: i64,
    id: &str,
    patch: &Value,
) -> Result<bool, sqlx::Error> {
    let done = sqlx::query(
        "UPDATE tasks_board SET title = coalesce(?, title), description = coalesce(?, description), status = coalesce(?, status),
           priority = coalesce(?, priority), updated_at = ? WHERE id = ? AND user_id = ?",
    )
    .bind(patch["title"].as_str())
    .bind(patch["description"].as_str())
    .bind(patch["status"].as_str())
    .bind(patch["priority"].as_str())
    .bind(now_ms())
    .bind(id)
    .bind(user_id)
    .execute(db)
    .await?
    .rows_affected()
        > 0;
    changed(hub, user_id);
    Ok(done)
}

pub async fn delete_task(
    db: &SqlitePool,
    hub: &Hub,
    user_id: i64,
    id: &str,
) -> Result<bool, sqlx::Error> {
    let done = sqlx::query("DELETE FROM tasks_board WHERE id = ? AND user_id = ?")
        .bind(id)
        .bind(user_id)
        .execute(db)
        .await?
        .rows_affected()
        > 0;
    changed(hub, user_id);
    Ok(done)
}

pub async fn add_clip(
    db: &SqlitePool,
    hub: &Hub,
    user_id: i64,
    content: &str,
    tags: &[String],
    url: Option<&str>,
) -> Result<String, sqlx::Error> {
    let id = uuid::Uuid::new_v4().to_string();
    sqlx::query(
        "INSERT INTO clips (id, user_id, content, tags, url, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(&id)
    .bind(user_id)
    .bind(content)
    .bind(serde_json::to_string(tags).unwrap_or_else(|_| "[]".into()))
    .bind(url)
    .bind(now_ms())
    .execute(db)
    .await?;
    changed(hub, user_id);
    Ok(id)
}

pub async fn clips(db: &SqlitePool, user_id: i64, limit: i64) -> Result<Vec<Value>, sqlx::Error> {
    let rows: Vec<(String, String, String, Option<String>, i64)> =
        sqlx::query_as("SELECT id, content, tags, url, created_at FROM clips WHERE user_id = ? ORDER BY created_at DESC LIMIT ?")
            .bind(user_id)
            .bind(limit)
            .fetch_all(db)
            .await?;
    Ok(rows
        .into_iter()
        .map(|(id, content, tags, url, at)| json!({ "id": id, "content": content, "tags": serde_json::from_str::<Value>(&tags).unwrap_or_default(), "url": url, "created_at": at }))
        .collect())
}

pub async fn delete_clip(
    db: &SqlitePool,
    hub: &Hub,
    user_id: i64,
    id: &str,
) -> Result<bool, sqlx::Error> {
    let done = sqlx::query("DELETE FROM clips WHERE id = ? AND user_id = ?")
        .bind(id)
        .bind(user_id)
        .execute(db)
        .await?
        .rows_affected()
        > 0;
    changed(hub, user_id);
    Ok(done)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::testing::TestDb;

    #[tokio::test]
    async fn tasks_captures_and_clips_belong_to_their_person() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0), (2, 'b', 0)")
            .await;
        let hub = Hub::default();
        let cap = save_capture(
            &db.pool,
            &hub,
            1,
            "page",
            "Docs",
            Some("https://x.dev"),
            "",
            "text",
            &json!({}),
        )
        .await
        .unwrap();
        let theirs = add_task(
            &db.pool,
            &hub,
            2,
            NewTask {
                title: "Steal",
                description: "",
                url: None,
                priority: "normal",
                capture_id: Some(&cap),
            },
        )
        .await
        .unwrap();
        let mine = add_task(
            &db.pool,
            &hub,
            1,
            NewTask {
                title: "Read docs",
                description: "",
                url: None,
                priority: "high",
                capture_id: Some(&cap),
            },
        )
        .await
        .unwrap();
        assert_eq!(
            db.int(&format!(
                "SELECT count(*) FROM tasks_board WHERE id = '{theirs}' AND capture_id IS NULL"
            ))
            .await,
            1,
            "another person's capture is not linked"
        );
        assert!(
            update_task(&db.pool, &hub, 1, &mine, &json!({"status": "done"}))
                .await
                .unwrap()
        );
        assert!(
            !update_task(&db.pool, &hub, 2, &mine, &json!({"status": "open"}))
                .await
                .unwrap()
        );
        assert!(
            update_task(&db.pool, &hub, 1, &mine, &json!({"status": "nope"}))
                .await
                .is_err(),
            "the table's CHECK"
        );
        assert_eq!(tasks(&db.pool, 1, Some("done")).await.unwrap().len(), 1);
        assert!(read_capture(&db.pool, 2, &cap).await.unwrap().is_none());
        add_clip(&db.pool, &hub, 1, "keep this", &["idea".into()], None)
            .await
            .unwrap();
        assert_eq!(clips(&db.pool, 1, 10).await.unwrap()[0]["tags"][0], "idea");
        db.close().await;
    }
}
