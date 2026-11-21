//! Durable phone-local outbox for explicitly requested, safe note transfers.
//! This is storage only: the Phase 1 authenticated PC connector must verify
//! link ownership, capability and session validity before calling claim_due.
//! Never enqueue prompts, commands, approvals, shell, tools or ComfyUI jobs.

use serde::Serialize;
use sha2::{Digest, Sha256};
use sqlx::SqlitePool;

use crate::core::now_ms;

pub const MAX_PAYLOAD_BYTES: usize = 64 * 1024;
pub const MAX_PENDING_PER_USER: i64 = 100;
pub const MAX_PENDING_BYTES_PER_USER: i64 = 4 * 1024 * 1024;
pub const MAX_ATTEMPTS: i64 = 5;
pub const LEASE_MS: i64 = 30_000;

#[derive(Debug, thiserror::Error)]
pub enum OutboxError {
    #[error("mobile_outbox.invalid_input")]
    InvalidInput,
    #[error("mobile_outbox.note_not_found")]
    NoteNotFound,
    #[error("mobile_outbox.stale_revision")]
    StaleRevision,
    #[error("mobile_outbox.operation_reused")]
    OperationReused,
    #[error("mobile_outbox.limit_reached")]
    LimitReached,
    #[error(transparent)]
    Db(#[from] sqlx::Error),
}

/// Safe for a UI status endpoint: never includes payloads, URLs or credentials.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Receipt {
    pub operation_id: String,
    pub state: String,
    pub attempts: i64,
    pub remote_id: Option<String>,
    pub remote_revision: Option<i64>,
}

/// Internal-only transfer body; never serialize this type into the WebView.
#[derive(Debug)]
pub struct Lease {
    pub operation_id: String,
    pub payload: String,
    pub attempt: i64,
}

pub enum Outcome<'a> {
    /// PC has durably recorded this operation (including replayed success).
    Ack { remote_id: &'a str, revision: i64 },
    /// Transport failure or explicitly retryable server response.
    Retry,
    /// The PC has a newer revision; user action is required.
    Conflict,
    /// Revoked, expired or denied session: do not retry automatically.
    AuthBlocked,
}

fn fingerprint(link_id: &str, note_id: &str, revision: i64, markdown: &str) -> String {
    let bytes = serde_json::to_vec(&(link_id, note_id, revision, markdown))
        .expect("a tuple of strings and integers is serializable");
    format!("{:x}", Sha256::digest(bytes))
}

fn valid_link_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b':'))
}

fn valid_operation_id(id: &str) -> bool {
    uuid::Uuid::parse_str(id).is_ok()
}

async fn receipt(
    db: &SqlitePool,
    user_id: i64,
    operation_id: &str,
) -> Result<Option<Receipt>, sqlx::Error> {
    let row: Option<(String, i64, Option<String>, Option<i64>)> = sqlx::query_as(
        "SELECT state, attempts, remote_id, remote_revision
           FROM mobile_outbox WHERE user_id = ? AND operation_id = ?",
    )
    .bind(user_id)
    .bind(operation_id)
    .fetch_optional(db)
    .await?;
    Ok(
        row.map(|(state, attempts, remote_id, remote_revision)| Receipt {
            operation_id: operation_id.to_string(),
            state,
            attempts,
            remote_id,
            remote_revision,
        }),
    )
}

/// A caller-owned note is snapshotted into SQLite before returning success.
/// A repeated operation ID returns its old receipt when its inputs match,
/// even if the source note was edited since. Never silently overwrite.
pub async fn enqueue_note(
    db: &SqlitePool,
    user_id: i64,
    link_id: &str,
    operation_id: &str,
    note_id: &str,
    expected_revision: i64,
    markdown: &str,
) -> Result<Receipt, OutboxError> {
    if user_id <= 0
        || !valid_link_id(link_id)
        || !valid_operation_id(operation_id)
        || note_id.is_empty()
        || expected_revision < 0
        || markdown.len() > MAX_PAYLOAD_BYTES
    {
        return Err(OutboxError::InvalidInput);
    }
    let hash = fingerprint(link_id, note_id, expected_revision, markdown);
    let mut tx = db.begin_with("BEGIN IMMEDIATE").await?;
    let existing: Option<(String, String)> = sqlx::query_as(
        "SELECT input_hash, link_id FROM mobile_outbox WHERE user_id = ? AND operation_id = ?",
    )
    .bind(user_id)
    .bind(operation_id)
    .fetch_optional(&mut *tx)
    .await?;
    if let Some((old_hash, old_link)) = existing {
        if old_hash != hash || old_link != link_id {
            return Err(OutboxError::OperationReused);
        }
        tx.commit().await?;
        return receipt(db, user_id, operation_id)
            .await?
            .ok_or(OutboxError::OperationReused);
    }

    let note: Option<(String, i64)> = sqlx::query_as(
        "SELECT title, revision FROM notes
           WHERE id = ? AND user_id = ? AND archived_at IS NULL",
    )
    .bind(note_id)
    .bind(user_id)
    .fetch_optional(&mut *tx)
    .await?;
    let (title, revision) = note.ok_or(OutboxError::NoteNotFound)?;
    if revision != expected_revision {
        return Err(OutboxError::StaleRevision);
    }
    let payload = serde_json::json!({
        "source_note_id": note_id,
        "source_revision": revision,
        "title": title,
        "markdown": markdown
    })
    .to_string();
    let bytes = payload.len();
    if bytes > MAX_PAYLOAD_BYTES {
        return Err(OutboxError::LimitReached);
    }
    let (count, total): (i64, i64) = sqlx::query_as(
        "SELECT count(*), coalesce(sum(payload_bytes), 0)
           FROM mobile_outbox WHERE user_id = ? AND state != 'acked'",
    )
    .bind(user_id)
    .fetch_one(&mut *tx)
    .await?;
    if count >= MAX_PENDING_PER_USER || total + bytes as i64 > MAX_PENDING_BYTES_PER_USER {
        return Err(OutboxError::LimitReached);
    }
    let now = now_ms();
    sqlx::query(
        "INSERT INTO mobile_outbox (
            user_id, operation_id, link_id, kind, source_id, source_revision,
            input_hash, payload, payload_bytes, next_attempt_at, created_at, updated_at
         ) VALUES (?, ?, ?, 'note.transfer', ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(user_id)
    .bind(operation_id)
    .bind(link_id)
    .bind(note_id)
    .bind(revision)
    .bind(hash)
    .bind(payload)
    .bind(bytes as i64)
    .bind(now)
    .bind(now)
    .bind(now)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Receipt {
        operation_id: operation_id.to_string(),
        state: "pending".to_string(),
        attempts: 0,
        remote_id: None,
        remote_revision: None,
    })
}

/// Returns only the current user's receipt; no transfer body is exposed.
pub async fn get(
    db: &SqlitePool,
    user_id: i64,
    operation_id: &str,
) -> Result<Option<Receipt>, sqlx::Error> {
    receipt(db, user_id, operation_id).await
}

/// Atomically leases one due transfer for a specific authenticated link.
/// The caller must independently validate user ownership and link permissions.
/// Expired leases are eligible for retry; only the receiver may deduplicate
/// the remote side effect, using the same operation_id.
pub async fn claim_due(
    db: &SqlitePool,
    user_id: i64,
    link_id: &str,
    now: i64,
) -> Result<Option<Lease>, sqlx::Error> {
    let mut tx = db.begin_with("BEGIN IMMEDIATE").await?;
    // A crashed worker that exhausted its attempts must not remain 'in_flight'.
    sqlx::query(
        "UPDATE mobile_outbox SET state = 'paused', lease_until = NULL, updated_at = ?
         WHERE user_id = ? AND link_id = ? AND state = 'in_flight'
           AND attempts >= ? AND lease_until <= ?",
    )
    .bind(now)
    .bind(user_id)
    .bind(link_id)
    .bind(MAX_ATTEMPTS)
    .bind(now)
    .execute(&mut *tx)
    .await?;

    let due: Option<(String, String, i64)> = sqlx::query_as(
        "SELECT operation_id, payload, attempts FROM mobile_outbox
         WHERE user_id = ? AND link_id = ? AND attempts < ?
           AND ((state IN ('pending', 'retry_wait') AND next_attempt_at <= ?)
             OR (state = 'in_flight' AND lease_until <= ?))
         ORDER BY created_at, operation_id LIMIT 1",
    )
    .bind(user_id)
    .bind(link_id)
    .bind(MAX_ATTEMPTS)
    .bind(now)
    .bind(now)
    .fetch_optional(&mut *tx)
    .await?;
    let result = if let Some((operation_id, payload, previous)) = due {
        let attempt = previous + 1;
        sqlx::query(
            "UPDATE mobile_outbox
             SET state = 'in_flight', attempts = ?, lease_until = ?, updated_at = ?
             WHERE user_id = ? AND operation_id = ?",
        )
        .bind(attempt)
        .bind(now.saturating_add(LEASE_MS))
        .bind(now)
        .bind(user_id)
        .bind(&operation_id)
        .execute(&mut *tx)
        .await?;
        Some(Lease {
            operation_id,
            payload,
            attempt,
        })
    } else {
        None
    };
    tx.commit().await?;
    Ok(result)
}

/// A stale worker may not overwrite the outcome of a newer attempt.
pub async fn settle(
    db: &SqlitePool,
    user_id: i64,
    link_id: &str,
    operation_id: &str,
    attempt: i64,
    outcome: Outcome<'_>,
    now: i64,
) -> Result<bool, OutboxError> {
    if attempt < 1 || attempt > MAX_ATTEMPTS || !valid_link_id(link_id) {
        return Err(OutboxError::InvalidInput);
    }
    let (state, next_attempt_at, remote_id, remote_revision) = match outcome {
        Outcome::Ack {
            remote_id,
            revision,
        } => {
            if remote_id.is_empty() || remote_id.len() > 255 || revision < 0 {
                return Err(OutboxError::InvalidInput);
            }
            ("acked", now, Some(remote_id), Some(revision))
        }
        Outcome::Retry if attempt >= MAX_ATTEMPTS => ("paused", now, None, None),
        Outcome::Retry => {
            // Capped exponential delay with bounded jitter; never spin.
            let delay = (1_000_i64 << (attempt - 1)).min(30_000);
            let jitter = (uuid::Uuid::new_v4().as_u128() % 500) as i64;
            ("retry_wait", now.saturating_add(delay + jitter), None, None)
        }
        Outcome::Conflict => ("conflict", now, None, None),
        Outcome::AuthBlocked => ("auth_blocked", now, None, None),
    };
    let changed = sqlx::query(
        "UPDATE mobile_outbox
           SET state = ?, next_attempt_at = ?, lease_until = NULL,
               remote_id = ?, remote_revision = ?, updated_at = ?
         WHERE user_id = ? AND link_id = ? AND operation_id = ?
           AND state = 'in_flight' AND attempts = ?",
    )
    .bind(state)
    .bind(next_attempt_at)
    .bind(remote_id)
    .bind(remote_revision)
    .bind(now)
    .bind(user_id)
    .bind(link_id)
    .bind(operation_id)
    .bind(attempt)
    .execute(db)
    .await?
    .rows_affected()
        == 1;
    Ok(changed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::testing::TestDb;

    async fn fixture() -> TestDb {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'alice', 0), (2, 'bob', 0)")
            .await;
        db.ok("INSERT INTO notes (id, user_id, title, position, created_at, updated_at) VALUES ('a', 1, 'Local note', 0, 0, 0), ('b', 2, 'Private', 0, 0, 0)").await;
        db
    }
    fn id() -> String {
        uuid::Uuid::new_v4().to_string()
    }

    #[tokio::test]
    async fn enqueue_persists_and_duplicate_id_reuses_original_receipt() {
        let db = fixture().await;
        let key = id();
        let first = enqueue_note(&db.pool, 1, "pc-1", &key, "a", 0, "hello")
            .await
            .unwrap();
        assert_eq!(first.state, "pending");
        db.ok("UPDATE notes SET revision = revision + 1, title = 'Edited' WHERE id = 'a'")
            .await;
        let repeated = enqueue_note(&db.pool, 1, "pc-1", &key, "a", 0, "hello")
            .await
            .unwrap();
        assert_eq!(repeated, first);
        assert!(matches!(
            enqueue_note(&db.pool, 1, "pc-1", &key, "a", 0, "different").await,
            Err(OutboxError::OperationReused)
        ));
        assert!(matches!(
            enqueue_note(&db.pool, 1, "pc-2", &key, "a", 0, "hello").await,
            Err(OutboxError::OperationReused)
        ));
        assert_eq!(db.int("SELECT count(*) FROM mobile_outbox").await, 1);
        db.close().await;
    }

    #[tokio::test]
    async fn ownership_and_revision_prevent_cross_user_leaks() {
        let db = fixture().await;
        assert!(matches!(
            enqueue_note(&db.pool, 1, "pc-1", &id(), "b", 0, "private").await,
            Err(OutboxError::NoteNotFound)
        ));
        assert!(matches!(
            enqueue_note(&db.pool, 1, "pc-1", &id(), "a", 1, "stale").await,
            Err(OutboxError::StaleRevision)
        ));
        let key = id();
        enqueue_note(&db.pool, 1, "pc-1", &key, "a", 0, "hello")
            .await
            .unwrap();
        assert!(get(&db.pool, 2, &key).await.unwrap().is_none());
        assert!(claim_due(&db.pool, 2, "pc-1", now_ms())
            .await
            .unwrap()
            .is_none());
        assert!(claim_due(&db.pool, 1, "another-pc", now_ms())
            .await
            .unwrap()
            .is_none());
        let active = claim_due(&db.pool, 1, "pc-1", now_ms())
            .await
            .unwrap()
            .unwrap();
        assert!(!settle(
            &db.pool,
            2,
            "pc-1",
            &key,
            active.attempt,
            Outcome::Ack {
                remote_id: "foreign",
                revision: 1
            },
            now_ms()
        )
        .await
        .unwrap());
        assert!(!settle(
            &db.pool,
            1,
            "another-pc",
            &key,
            active.attempt,
            Outcome::Ack {
                remote_id: "foreign",
                revision: 1
            },
            now_ms()
        )
        .await
        .unwrap());
        db.close().await;
    }

    #[tokio::test]
    async fn concurrent_claims_are_serialized_and_late_acks_rejected() {
        let db = fixture().await;
        let key = id();
        enqueue_note(&db.pool, 1, "pc-1", &key, "a", 0, "test")
            .await
            .unwrap();
        let now = now_ms();
        let (left, right) = tokio::join!(
            claim_due(&db.pool, 1, "pc-1", now),
            claim_due(&db.pool, 1, "pc-1", now)
        );
        assert_eq!(
            left.unwrap().is_some() as u8 + right.unwrap().is_some() as u8,
            1
        );
        let retry = claim_due(&db.pool, 1, "pc-1", now + LEASE_MS + 1)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(retry.attempt, 2);
        assert!(!settle(
            &db.pool,
            1,
            "pc-1",
            &key,
            1,
            Outcome::Ack {
                remote_id: "old",
                revision: 1
            },
            now
        )
        .await
        .unwrap());
        assert!(settle(
            &db.pool,
            1,
            "pc-1",
            &key,
            2,
            Outcome::Ack {
                remote_id: "new",
                revision: 1
            },
            now
        )
        .await
        .unwrap());
        assert_eq!(
            get(&db.pool, 1, &key)
                .await
                .unwrap()
                .unwrap()
                .remote_id
                .as_deref(),
            Some("new")
        );
        db.close().await;
    }

    #[tokio::test]
    async fn retry_is_bounded_and_conflict_or_revocation_stops_claims() {
        let db = fixture().await;
        for outcome in [Outcome::Conflict, Outcome::AuthBlocked] {
            let key = id();
            enqueue_note(&db.pool, 1, "pc-1", &key, "a", 0, "a")
                .await
                .unwrap();
            let start = now_ms();
            let lease = claim_due(&db.pool, 1, "pc-1", start)
                .await
                .unwrap()
                .unwrap();
            assert_eq!(lease.operation_id, key);
            settle(&db.pool, 1, "pc-1", &key, lease.attempt, outcome, start)
                .await
                .unwrap();
            assert_eq!(
                claim_due(&db.pool, 1, "pc-1", start + 60_000)
                    .await
                    .unwrap()
                    .is_none(),
                true
            );
        }
        let key = id();
        enqueue_note(&db.pool, 1, "pc-1", &key, "a", 0, "retry")
            .await
            .unwrap();
        let mut now = now_ms();
        for attempt in 1..=MAX_ATTEMPTS {
            let lease = claim_due(&db.pool, 1, "pc-1", now).await.unwrap().unwrap();
            assert_eq!(lease.attempt, attempt);
            settle(&db.pool, 1, "pc-1", &key, attempt, Outcome::Retry, now)
                .await
                .unwrap();
            now += 60_000;
        }
        assert_eq!(
            get(&db.pool, 1, &key).await.unwrap().unwrap().state,
            "paused"
        );
        assert!(claim_due(&db.pool, 1, "pc-1", now).await.unwrap().is_none());
        db.close().await;
    }

    #[tokio::test]
    async fn payload_and_kind_limits_are_enforced() {
        let db = fixture().await;
        assert!(matches!(
            enqueue_note(
                &db.pool,
                1,
                "pc-1",
                &id(),
                "a",
                0,
                &"z".repeat(MAX_PAYLOAD_BYTES)
            )
            .await,
            Err(OutboxError::LimitReached)
        ));
        assert!(matches!(
            enqueue_note(
                &db.pool,
                1,
                "pc-1",
                &id(),
                "a",
                0,
                &"z".repeat(MAX_PAYLOAD_BYTES + 1)
            )
            .await,
            Err(OutboxError::InvalidInput)
        ));
        assert!(db.fails("INSERT INTO mobile_outbox (user_id, operation_id, link_id, kind, source_id, source_revision, input_hash, payload, payload_bytes, next_attempt_at, created_at, updated_at) VALUES (1, 'invalid', 'pc', 'shell', 'a', 0, 'hash', '{}', 2, 0, 0, 0)").await.contains("CHECK"));
        db.close().await;
    }

    #[tokio::test]
    async fn lost_ack_retries_without_duplicate_remote_effect_using_mock() {
        use std::collections::HashSet;
        let db = fixture().await;
        let key = id();
        enqueue_note(&db.pool, 1, "pc-1", &key, "a", 0, "send")
            .await
            .unwrap();
        let now = now_ms();
        let first = claim_due(&db.pool, 1, "pc-1", now).await.unwrap().unwrap();
        let mut fake_pc = HashSet::new();
        let snapshot: serde_json::Value = serde_json::from_str(&first.payload).unwrap();
        assert_eq!(snapshot["title"], "Local note");
        assert_eq!(snapshot["markdown"], "send");
        assert!(fake_pc.insert(first.operation_id.clone()));
        // Simulated lost HTTP response: do not settle the first lease.
        let second = claim_due(&db.pool, 1, "pc-1", now + LEASE_MS + 1)
            .await
            .unwrap()
            .unwrap();
        assert!(!fake_pc.insert(second.operation_id.clone()));
        assert_eq!(fake_pc.len(), 1);
        assert!(settle(
            &db.pool,
            1,
            "pc-1",
            &key,
            second.attempt,
            Outcome::Ack {
                remote_id: "pc-note",
                revision: 1
            },
            now + LEASE_MS + 1
        )
        .await
        .unwrap());
        assert!(claim_due(&db.pool, 1, "pc-1", now + 120_000)
            .await
            .unwrap()
            .is_none());
        db.close().await;
    }

    #[tokio::test]
    async fn snapshot_survives_closing_and_reopening_sqlite() {
        let db = fixture().await;
        let key = id();
        enqueue_note(&db.pool, 1, "pc-1", &key, "a", 0, "durable")
            .await
            .unwrap();
        let (file,): (String,) =
            sqlx::query_as("SELECT file FROM pragma_database_list WHERE name = 'main'")
                .fetch_one(&db.pool)
                .await
                .unwrap();
        db.pool.close().await;
        let reopened = crate::db::open(&format!("sqlite://{file}")).await.unwrap();
        assert_eq!(
            get(&reopened, 1, &key).await.unwrap().unwrap().state,
            "pending"
        );
        let lease = claim_due(&reopened, 1, "pc-1", now_ms())
            .await
            .unwrap()
            .unwrap();
        assert_eq!(lease.operation_id, key);
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&lease.payload).unwrap()["markdown"],
            "durable"
        );
        reopened.close().await;
        db.close().await;
    }

    #[tokio::test]
    async fn queue_capacity_is_enforced_per_user() {
        let db = fixture().await;
        for _ in 0..MAX_PENDING_PER_USER {
            enqueue_note(&db.pool, 1, "pc-1", &id(), "a", 0, "small")
                .await
                .unwrap();
        }
        assert!(matches!(
            enqueue_note(&db.pool, 1, "pc-1", &id(), "a", 0, "overflow").await,
            Err(OutboxError::LimitReached)
        ));
        assert_eq!(
            db.int("SELECT count(*) FROM mobile_outbox WHERE user_id = 1")
                .await,
            MAX_PENDING_PER_USER
        );
        assert!(enqueue_note(&db.pool, 2, "pc-2", &id(), "b", 0, "own slot")
            .await
            .is_ok());
        db.close().await;
    }
}
