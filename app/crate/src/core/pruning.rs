// Pruning: the append-heavy tables keep what someone may still look at and
// drop the rest. Run at startup and every few hours (main.rs).
//   tool_runs      full results cleared after a day (replay needs them only
//                  while a caller may retry); rows after 30 days
//   events         audit and log rows after 90 days
//   note_history   undo steps after 30 days
//   notifications  resolved ones after 30 days
//   approvals      answered / expired ones after 7 days (their notifications go with them)
//   pi_usage       kept a year (the stats screen reads it)

use sqlx::SqlitePool;

const DAY: i64 = 24 * 60 * 60 * 1000;

pub const EVERY: std::time::Duration = std::time::Duration::from_secs(6 * 60 * 60);

pub async fn prune(db: &SqlitePool, now: i64) -> Result<u64, sqlx::Error> {
    let mut removed = sqlx::query("UPDATE tool_runs SET pending_result = NULL, delivered_at = coalesce(delivered_at, ?) WHERE pending_result IS NOT NULL AND created_at < ?")
        .bind(now)
        .bind(now - DAY)
        .execute(db)
        .await?
        .rows_affected();
    let deletes: [(&str, i64); 6] = [
        ("DELETE FROM tool_runs WHERE created_at < ?", 30 * DAY),
        ("DELETE FROM events WHERE created_at < ?", 90 * DAY),
        ("DELETE FROM note_history WHERE created_at < ?", 30 * DAY),
        ("DELETE FROM notifications WHERE resolved_at IS NOT NULL AND resolved_at < ?", 30 * DAY),
        ("DELETE FROM approvals WHERE status != 'pending' AND coalesce(resolved_at, expires_at) < ?", 7 * DAY),
        ("DELETE FROM pi_usage WHERE created_at < ?", 365 * DAY),
    ];
    for (sql, keep) in deletes {
        removed += sqlx::query(sql)
            .bind(now - keep)
            .execute(db)
            .await?
            .rows_affected();
    }
    Ok(removed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::testing::TestDb;

    #[tokio::test]
    async fn old_rows_go_recent_ones_stay() {
        let db = TestDb::new().await;
        let now = 1_000 * DAY;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0)")
            .await;
        for (id, age) in [("old", 40), ("mid", 2), ("new", 0)] {
            db.ok(&format!("INSERT INTO tool_runs (id, user_id, source, tool, input_hash, status, pending_result, created_at) VALUES ('{id}', 1, 'pi', 't', 'h', 'done', 'full', {})", now - age * DAY)).await;
        }
        db.ok(&format!("INSERT INTO events (user_id, kind, action, source, meta, created_at) VALUES (1, 'audit', 'x', 'y', '{{}}', {})", now - 100 * DAY)).await;
        db.ok(&format!("INSERT INTO events (user_id, kind, action, source, meta, created_at) VALUES (1, 'audit', 'x', 'y', '{{}}', {})", now - DAY)).await;
        assert!(prune(&db.pool, now).await.unwrap() >= 3);
        assert_eq!(db.int("SELECT count(*) FROM tool_runs").await, 2);
        assert_eq!(
            db.int("SELECT count(*) FROM tool_runs WHERE pending_result IS NOT NULL")
                .await,
            1,
            "only the newest keeps its full result"
        );
        assert_eq!(db.int("SELECT count(*) FROM events").await, 1);
        db.close().await;
    }
}
