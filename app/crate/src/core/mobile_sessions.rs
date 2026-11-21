// Mobile-class identities live separately because the historical sessions
// table has a CHECK that explicitly excludes them. Never rewrite that table.
use sqlx::SqlitePool;
use crate::core::{auth::MOBILE_SESSION_TTL_MS, now_ms};
use super::{hash_token, new_token, Caller, NewSession};

pub async fn create(
    db: impl sqlx::SqliteExecutor<'_>,
    user_id: i64,
    label: Option<&str>,
    expires_at: Option<i64>,
) -> Result<NewSession, sqlx::Error> {
    let id = uuid::Uuid::new_v4().to_string();
    let token = new_token();
    let now = now_ms();
    sqlx::query(
        "INSERT INTO mobile_sessions (id, user_id, label, token_hash, created_at, last_used_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&id)
    .bind(user_id)
    .bind(label)
    .bind(hash_token(&token))
    .bind(now)
    .bind(now)
    .bind(expires_at.unwrap_or(now + MOBILE_SESSION_TTL_MS))
    .execute(db).await?;
    Ok(NewSession { id, token })
}

pub async fn resolve(db: &SqlitePool, token: &str) -> Result<Option<Caller>, sqlx::Error> {
    let now = now_ms();
    let row: Option<(i64, String, String, i64)> = sqlx::query_as(
        "SELECT m.user_id, u.name, m.id, m.last_used_at
         FROM mobile_sessions m JOIN users u ON u.id = m.user_id
         WHERE m.token_hash = ? AND m.revoked_at IS NULL AND m.expires_at > ?",
    )
    .bind(hash_token(token))
    .bind(now)
    .fetch_optional(db).await?;
    let Some((user_id, user_name, session_id, last_used_at)) = row else {
        return Ok(None);
    };
    if now - last_used_at > 60_000 {
        // Mobile expiration is absolute. Activity must never silently extend it.
        sqlx::query("UPDATE mobile_sessions SET last_used_at = ? WHERE id = ?")
            .bind(now).bind(&session_id).execute(db).await?;
    }
    Ok(Some(Caller {
        user_id, user_name, session_id, client: "mobile".into()
    }))
}

pub async fn revoke(db: &SqlitePool, session_id: &str) -> Result<(), sqlx::Error> {
    sqlx::query("UPDATE mobile_sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL")
        .bind(now_ms()).bind(session_id).execute(db).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::testing::TestDb;

    #[tokio::test]
    async fn mobile_tokens_are_hashed_separate_and_expire_without_sliding() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0)").await;
        let issued = create(&db.pool, 1, Some("phone"), Some(now_ms() + 1_000)).await.unwrap();
        assert!(resolve(&db.pool, &issued.token).await.unwrap().is_some());
        let raw: (i64,) = sqlx::query_as("SELECT COUNT(*) FROM sessions WHERE id = ?")
            .bind(&issued.id).fetch_one(&db.pool).await.unwrap();
        assert_eq!(raw.0, 0, "mobile must not bypass the legacy session CHECK");
        let hashed: (String,) = sqlx::query_as("SELECT token_hash FROM mobile_sessions WHERE id = ?")
            .bind(&issued.id).fetch_one(&db.pool).await.unwrap();
        assert_eq!(hashed.0, hash_token(&issued.token));
        assert_ne!(hashed.0, issued.token);
        sqlx::query("UPDATE mobile_sessions SET expires_at = 1 WHERE id = ?")
            .bind(&issued.id).execute(&db.pool).await.unwrap();
        assert!(resolve(&db.pool, &issued.token).await.unwrap().is_none());
        db.close().await;
    }

    #[tokio::test]
    async fn mobile_capabilities_reject_cross_user_foreign_keys() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0), (2, 'b', 0)").await;
        let issued = create(&db.pool, 1, None, None).await.unwrap();
        let wrong = sqlx::query(
            "INSERT INTO mobile_capabilities (session_id, user_id, capability, granted_at) VALUES (?, 2, 'chat.read', 0)"
        ).bind(&issued.id).execute(&db.pool).await;
        assert!(wrong.is_err(), "database foreign key must prevent cross-user grants");
        db.close().await;
    }
}
