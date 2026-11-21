// Client sessions: one token per connected client (app, sidebar, vscode,
// extension, mcp, pi). Only the SHA-256 of the token is stored.

use serde::Serialize;
use sha2::{Digest, Sha256};
use sqlx::SqlitePool;

use crate::core::now_ms;

#[path = "mobile_sessions.rs"]
mod mobile_sessions;

pub struct NewSession {
    pub id: String,
    /// Plain token, returned once to the client and never stored.
    pub token: String,
}

/// Who is calling: resolved from a session token on every request.
#[derive(Serialize, Clone, Debug)]
pub struct Caller {
    pub user_id: i64,
    pub user_name: String,
    pub session_id: String,
    pub client: String,
}

pub fn hash_token(token: &str) -> String {
    Sha256::digest(token.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

pub fn new_token() -> String {
    // ponytail: two v4 UUIDs = 244 random bits from the OS RNG; swap for a
    // dedicated token generator only if a spec demands a specific format.
    format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    )
}

pub async fn create(
    db: impl sqlx::SqliteExecutor<'_>,
    user_id: i64,
    client: &str,
    label: Option<&str>,
    expires_at: Option<i64>,
) -> Result<NewSession, sqlx::Error> {
    if client == "mobile" {
        return mobile_sessions::create(db, user_id, label, expires_at).await;
    }
    let id = uuid::Uuid::new_v4().to_string();
    let token = new_token();
    let now = now_ms();
    sqlx::query(
        "INSERT INTO sessions (id, user_id, client, label, token_hash, created_at, last_used_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&id)
    .bind(user_id)
    .bind(client)
    .bind(label)
    .bind(hash_token(&token))
    .bind(now)
    .bind(now)
    .bind(expires_at)
    .execute(db)
    .await?;
    Ok(NewSession { id, token })
}

/// Live session for a token: not revoked, not expired.
pub async fn resolve(db: &SqlitePool, token: &str) -> Result<Option<Caller>, sqlx::Error> {
    let now = now_ms();
    let row: Option<(i64, String, String, String, i64)> = sqlx::query_as(
        "SELECT s.user_id, u.name, s.id, s.client, s.last_used_at
           FROM sessions s JOIN users u ON u.id = s.user_id
          WHERE s.token_hash = ? AND s.revoked_at IS NULL AND (s.expires_at IS NULL OR s.expires_at > ?)",
    )
    .bind(hash_token(token))
    .bind(now)
    .fetch_optional(db)
    .await?;
    let Some((user_id, user_name, session_id, client, last_used_at)) = row else {
        return mobile_sessions::resolve(db, token).await;
    };
    // Touch at most once a minute: a write on every request is wasted I/O.
    // A sliding session (`ttl_ms`, a login) lives `ttl_ms` past this use.
    if now - last_used_at > 60_000 {
        sqlx::query("UPDATE sessions SET last_used_at = ?1, expires_at = CASE WHEN ttl_ms IS NULL THEN expires_at ELSE ?1 + ttl_ms END WHERE id = ?2")
            .bind(now)
            .bind(&session_id)
            .execute(db)
            .await?;
    }
    Ok(Some(Caller {
        user_id,
        user_name,
        session_id,
        client,
    }))
}

pub async fn revoke(db: &SqlitePool, session_id: &str) -> Result<(), sqlx::Error> {
    sqlx::query("UPDATE sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL")
        .bind(now_ms())
        .bind(session_id)
        .execute(db)
        .await?;
    mobile_sessions::revoke(db, session_id).await?;
    Ok(())
}

/// Pi sessions only live as long as their process; on startup none is alive.
pub async fn revoke_stale_pi(db: &SqlitePool) -> Result<u64, sqlx::Error> {
    let done = sqlx::query(
        "UPDATE sessions SET revoked_at = ? WHERE client = 'pi' AND revoked_at IS NULL",
    )
    .bind(now_ms())
    .execute(db)
    .await?;
    Ok(done.rows_affected())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::testing::TestDb;

    #[tokio::test]
    async fn stores_only_the_hash_and_revokes() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0)")
            .await;
        let s = create(&db.pool, 1, "pi", Some("pi:c1"), None)
            .await
            .unwrap();
        assert_eq!(s.token.len(), 64);
        assert_eq!(
            db.opt(&format!(
                "SELECT token_hash FROM sessions WHERE id = '{}'",
                s.id
            ))
            .await,
            Some(hash_token(&s.token))
        );
        assert_eq!(
            db.int(&format!(
                "SELECT count(*) FROM sessions WHERE token_hash = '{}'",
                s.token
            ))
            .await,
            0
        );
        assert_eq!(
            resolve(&db.pool, &s.token)
                .await
                .unwrap()
                .unwrap()
                .session_id,
            s.id
        );
        assert!(resolve(&db.pool, "wrong").await.unwrap().is_none());
        let old = create(&db.pool, 1, "app", None, Some(1)).await.unwrap();
        assert!(resolve(&db.pool, &old.token).await.unwrap().is_none());
        db.ok(&format!(
            "UPDATE sessions SET revoked_at = 1 WHERE id = '{}'",
            old.id
        ))
        .await;

        assert_eq!(revoke_stale_pi(&db.pool).await.unwrap(), 1);
        assert_eq!(
            db.int("SELECT count(*) FROM sessions WHERE revoked_at IS NULL")
                .await,
            0
        );
        db.close().await;
    }
}
