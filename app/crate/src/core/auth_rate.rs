// Database-backed, atomic attempt limiting. Do not trust forwarded address headers:
// the source is the peer observed by the Rust listener (or a conservative shared bucket).
use sqlx::SqlitePool;
use crate::core::{now_ms, sessions::hash_token};

const WINDOW_MS: i64 = 10 * 60 * 1000;

#[derive(Clone, Copy)]
pub enum Operation {
    Login,
    Issue,
    Redeem,
}

impl Operation {
    fn name(self) -> &'static str {
        match self {
            Self::Login => "login",
            Self::Issue => "pair.issue",
            Self::Redeem => "pair.redeem",
        }
    }

    fn source_limit(self) -> i64 {
        match self {
            Self::Login => 12,
            Self::Issue => 6,
            Self::Redeem => 8,
        }
    }
}

/// Count before validation, including failures. The global and account buckets
/// stop attacks that rotate source addresses; the source bucket limits one peer.
/// A rejected attempt never performs the protected operation.
pub async fn allow(
    db: &SqlitePool,
    operation: Operation,
    source: &str,
    account: Option<&str>,
) -> Result<bool, sqlx::Error> {
    let now = now_ms();
    // Amortized cleanup, bounded by each request's 10-minute window.
    sqlx::query("DELETE FROM auth_attempts WHERE reset_at <= ?")
        .bind(now).execute(db).await?;
    let op = operation.name();
    let mut permitted = counter(db, &format!("{op}:global"), 300, now).await?;
    permitted &= counter(db, &format!("{op}:source:{source}"), operation.source_limit(), now).await?;
    if let Some(account) = account {
        // Case-normalize the account solely for rate-limit aggregation.
        permitted &= counter(db, &format!("{op}:account:{}", account.trim().to_lowercase()), 24, now).await?;
    }
    Ok(permitted)
}

async fn counter(db: &SqlitePool, key: &str, maximum: i64, now: i64) -> Result<bool, sqlx::Error> {
    let (count,): (i64,) = sqlx::query_as(
        "INSERT INTO auth_attempts (key_hash, attempts, reset_at) VALUES (?, 1, ?)
         ON CONFLICT(key_hash) DO UPDATE SET
           attempts = CASE WHEN auth_attempts.reset_at <= ? THEN 1 ELSE auth_attempts.attempts + 1 END,
           reset_at = CASE WHEN auth_attempts.reset_at <= ? THEN excluded.reset_at ELSE auth_attempts.reset_at END
         RETURNING attempts",
    )
    .bind(hash_token(key))
    .bind(now + WINDOW_MS)
    .bind(now)
    .bind(now)
    .fetch_one(db).await?;
    Ok(count <= maximum)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::testing::TestDb;

    #[tokio::test]
    async fn code_guesses_are_limited_and_keys_do_not_reveal_sources() {
        let db = TestDb::new().await;
        for _ in 0..8 {
            assert!(allow(&db.pool, Operation::Redeem, "test-peer", None).await.unwrap());
        }
        assert!(!allow(&db.pool, Operation::Redeem, "test-peer", None).await.unwrap());
        assert!(allow(&db.pool, Operation::Redeem, "other-peer", None).await.unwrap());
        let count: (i64,) = sqlx::query_as(
            "SELECT COUNT(*) FROM auth_attempts WHERE key_hash LIKE '%test-peer%'"
        ).fetch_one(&db.pool).await.unwrap();
        assert_eq!(count.0, 0);
        db.close().await;
    }

    #[tokio::test]
    async fn concurrent_attempts_cannot_bypass_the_limit() {
        let db = TestDb::new().await;
        let results = futures_util::future::join_all((0..24).map(|_| {
            let pool = db.pool.clone();
            async move { allow(&pool, Operation::Issue, "same-session", None).await.unwrap() }
        })).await;
        assert_eq!(results.iter().filter(|&&ok| ok).count(), 6);
        db.close().await;
    }

    #[tokio::test]
    async fn an_expired_bucket_resets() {
        let db = TestDb::new().await;
        for _ in 0..9 {
            let _ = allow(&db.pool, Operation::Redeem, "expired-test", None).await.unwrap();
        }
        sqlx::query("UPDATE auth_attempts SET reset_at = 1")
            .execute(&db.pool).await.unwrap();
        assert!(allow(&db.pool, Operation::Redeem, "expired-test", None).await.unwrap());
        db.close().await;
    }
}
