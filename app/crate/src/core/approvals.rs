// Approvals (ported from Aurora runtime_approvals.py), persisted in the DB so
// a pending request survives restarts and can be answered from any device.

use serde::Serialize;
use serde_json::Value;
use sqlx::types::Json;
use sqlx::{SqliteConnection, SqlitePool};

use crate::core::now_ms;

pub const APPROVAL_TTL_MS: i64 = 30 * 60 * 1000;
pub const MAX_ACTIVE_APPROVALS_PER_USER: i64 = 32;
pub const MAX_ACTION_CHARS: usize = 128;
pub const MAX_REASON_CHARS: usize = 1024;
pub const MAX_COMMAND_KEYS: usize = 32;
pub const MAX_COMMAND_ITEMS: usize = 64;
pub const MAX_COMMAND_DEPTH: usize = 4;
pub const MAX_STRING_CHARS: usize = 32_768;
pub const MAX_KEY_CHARS: usize = 128;

#[derive(Serialize, sqlx::FromRow, Clone, Debug)]
pub struct Approval {
    pub id: String,
    pub user_id: i64,
    pub chat_id: Option<String>,
    pub session_id: Option<String>,
    pub action: String,
    pub command: Json<Value>,
    pub reason: Option<String>,
    pub status: String,
    pub created_at: i64,
    pub expires_at: i64,
    pub resolved_at: Option<i64>,
    pub permission_id: Option<String>,
}

/// Stable codes; the UI translates them.
#[derive(thiserror::Error, Debug)]
pub enum ApprovalError {
    #[error("approval.invalid: {0}")]
    Invalid(String),
    #[error("approval.too_many")]
    TooMany,
    #[error("approval.not_found")]
    NotFound,
    #[error("approval.expired")]
    Expired,
    #[error("approval.already_resolved")]
    AlreadyResolved,
    #[error(transparent)]
    Db(#[from] sqlx::Error),
}

pub struct NewApproval<'a> {
    pub user_id: i64,
    pub chat_id: Option<&'a str>,
    pub session_id: Option<&'a str>,
    pub action: &'a str,
    pub command: Value,
    pub reason: Option<&'a str>,
}

pub async fn create_pending(
    db: &SqlitePool,
    new: NewApproval<'_>,
) -> Result<Approval, ApprovalError> {
    if new.action.is_empty() || new.action.chars().count() > MAX_ACTION_CHARS {
        return Err(ApprovalError::Invalid(format!(
            "action must be 1..={MAX_ACTION_CHARS} chars"
        )));
    }
    if new
        .reason
        .is_some_and(|r| r.chars().count() > MAX_REASON_CHARS)
    {
        return Err(ApprovalError::Invalid(format!(
            "reason exceeds {MAX_REASON_CHARS} chars"
        )));
    }
    validate_command(&new.command).map_err(ApprovalError::Invalid)?;

    let now = now_ms();
    let (active,): (i64,) =
        sqlx::query_as("SELECT count(*) FROM approvals WHERE user_id = ? AND status = 'pending' AND expires_at > ?")
            .bind(new.user_id)
            .bind(now)
            .fetch_one(db)
            .await?;
    if active >= MAX_ACTIVE_APPROVALS_PER_USER {
        return Err(ApprovalError::TooMany);
    }

    let id = format!("ap_{}", &uuid::Uuid::new_v4().simple().to_string()[..16]);
    let approval = sqlx::query_as::<_, Approval>(
        "INSERT INTO approvals (id, user_id, chat_id, session_id, action, command, reason, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *",
    )
    .bind(&id)
    .bind(new.user_id)
    .bind(new.chat_id)
    .bind(new.session_id)
    .bind(new.action)
    .bind(Json(&new.command))
    .bind(new.reason)
    .bind(now)
    .bind(now + APPROVAL_TTL_MS)
    .fetch_one(db)
    .await?;
    Ok(approval)
}

pub async fn resolve(
    db: &SqlitePool,
    id: &str,
    user_id: i64,
    approved: bool,
) -> Result<Approval, ApprovalError> {
    let mut connection = db.acquire().await?;
    resolve_on(&mut connection, id, user_id, approved).await
}

pub(crate) async fn resolve_on(
    connection: &mut SqliteConnection,
    id: &str,
    user_id: i64,
    approved: bool,
) -> Result<Approval, ApprovalError> {
    let now = now_ms();
    sqlx::query("UPDATE approvals SET status = 'expired' WHERE id = ? AND user_id = ? AND status = 'pending' AND expires_at <= ?")
        .bind(id)
        .bind(user_id)
        .bind(now)
        .execute(&mut *connection)
        .await?;

    let resolved = sqlx::query_as::<_, Approval>(
        "UPDATE approvals SET status = ?, resolved_at = ?
         WHERE id = ? AND user_id = ? AND status = 'pending' RETURNING *",
    )
    .bind(if approved { "approved" } else { "denied" })
    .bind(now)
    .bind(id)
    .bind(user_id)
    .fetch_optional(&mut *connection)
    .await?;
    if let Some(approval) = resolved {
        return Ok(approval);
    }

    // Another user's approval reads as not found: never leak its existence.
    let status: Option<(String,)> =
        sqlx::query_as("SELECT status FROM approvals WHERE id = ? AND user_id = ?")
            .bind(id)
            .bind(user_id)
            .fetch_optional(connection)
            .await?;
    Err(match status.as_ref().map(|(s,)| s.as_str()) {
        None => ApprovalError::NotFound,
        Some("expired") => ApprovalError::Expired,
        Some(_) => ApprovalError::AlreadyResolved,
    })
}

/// On startup: whoever waited for a permission answer (a Pi lane, a client
/// command) died with the previous run. Pairings survive: they are polled.
pub async fn expire_orphans(db: &SqlitePool) -> Result<u64, sqlx::Error> {
    let done = sqlx::query(
        "UPDATE approvals SET status = 'expired', resolved_at = ? WHERE status = 'pending' AND action = 'permission'",
    )
    .bind(now_ms())
    .execute(db)
    .await?;
    Ok(done.rows_affected())
}

pub async fn list_pending(db: &SqlitePool, user_id: i64) -> Result<Vec<Approval>, sqlx::Error> {
    sqlx::query_as::<_, Approval>(
        "SELECT * FROM approvals WHERE user_id = ? AND status = 'pending' AND expires_at > ? ORDER BY created_at",
    )
    .bind(user_id)
    .bind(now_ms())
    .fetch_all(db)
    .await
}

pub fn validate_command(command: &Value) -> Result<(), String> {
    if !command.is_object() {
        return Err("command must be a JSON object".into());
    }
    walk(command, 0, "root")
}

fn walk(value: &Value, depth: usize, path: &str) -> Result<(), String> {
    if depth > MAX_COMMAND_DEPTH {
        return Err(format!("{path} exceeds max depth {MAX_COMMAND_DEPTH}"));
    }
    match value {
        Value::Null | Value::Bool(_) | Value::Number(_) => Ok(()),
        Value::String(s) if s.chars().count() > MAX_STRING_CHARS => {
            Err(format!("{path} exceeds {MAX_STRING_CHARS} chars"))
        }
        Value::String(_) => Ok(()),
        Value::Object(obj) => {
            if obj.len() > MAX_COMMAND_KEYS {
                return Err(format!("{path} exceeds {MAX_COMMAND_KEYS} keys"));
            }
            for (key, item) in obj {
                if key.chars().count() > MAX_KEY_CHARS {
                    return Err(format!("{path} has a key that is too long"));
                }
                walk(item, depth + 1, &format!("{path}.{key}"))?;
            }
            Ok(())
        }
        Value::Array(arr) => {
            if arr.len() > MAX_COMMAND_ITEMS {
                return Err(format!("{path} exceeds {MAX_COMMAND_ITEMS} items"));
            }
            for (i, item) in arr.iter().enumerate() {
                walk(item, depth + 1, &format!("{path}[{i}]"))?;
            }
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::testing::TestDb;
    use serde_json::json;

    fn new(user_id: i64, command: Value) -> NewApproval<'static> {
        NewApproval {
            user_id,
            chat_id: None,
            session_id: None,
            action: "bash",
            command,
            reason: Some("r"),
        }
    }

    #[tokio::test]
    async fn lifecycle_isolation_and_expiry() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0), (2, 'b', 0)")
            .await;

        let a = create_pending(&db.pool, new(1, json!({"cmd": "ls"})))
            .await
            .unwrap();
        assert!(a.id.starts_with("ap_"));
        assert_eq!(list_pending(&db.pool, 1).await.unwrap().len(), 1);
        assert!(matches!(
            resolve(&db.pool, &a.id, 2, true).await,
            Err(ApprovalError::NotFound)
        ));
        assert_eq!(
            resolve(&db.pool, &a.id, 1, true).await.unwrap().status,
            "approved"
        );
        assert!(matches!(
            resolve(&db.pool, &a.id, 1, false).await,
            Err(ApprovalError::AlreadyResolved)
        ));

        let b = create_pending(&db.pool, new(1, json!({}))).await.unwrap();
        db.ok(&format!(
            "UPDATE approvals SET expires_at = 1 WHERE id = '{}'",
            b.id
        ))
        .await;
        assert!(list_pending(&db.pool, 1).await.unwrap().is_empty());
        assert!(matches!(
            resolve(&db.pool, &b.id, 1, true).await,
            Err(ApprovalError::Expired)
        ));
        db.close().await;
    }

    #[tokio::test]
    async fn rejects_bad_commands_and_caps_active() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0)")
            .await;
        assert!(matches!(
            create_pending(&db.pool, new(1, json!([1, 2]))).await,
            Err(ApprovalError::Invalid(_))
        ));
        assert!(validate_command(&json!({"a": {"b": {"c": {"d": {"e": {"f": 1}}}}}})).is_err());
        for _ in 0..MAX_ACTIVE_APPROVALS_PER_USER {
            create_pending(&db.pool, new(1, json!({}))).await.unwrap();
        }
        assert!(matches!(
            create_pending(&db.pool, new(1, json!({}))).await,
            Err(ApprovalError::TooMany)
        ));
        db.close().await;
    }

    #[tokio::test]
    async fn startup_expires_only_permission_approvals() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0)")
            .await;
        let permission = NewApproval {
            action: "permission",
            ..new(1, json!({}))
        };
        create_pending(&db.pool, permission).await.unwrap();
        let other = create_pending(&db.pool, new(1, json!({}))).await.unwrap();
        assert_eq!(expire_orphans(&db.pool).await.unwrap(), 1);
        let left = list_pending(&db.pool, 1).await.unwrap();
        assert_eq!((left.len(), left[0].id.as_str()), (1, other.id.as_str()));
        db.close().await;
    }
}
