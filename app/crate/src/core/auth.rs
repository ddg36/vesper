// Identity: the system token (this machine), user profiles, login and the
// pairing of vscode / extension / mcp clients. Sessions live in sessions.rs.

use std::io::Write;
use std::path::Path;

use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::Argon2;
use serde::Serialize;
use serde_json::{json, Value};
use sqlx::types::Json;
use sqlx::SqlitePool;

use crate::core::approvals::{self, Approval, ApprovalError, NewApproval};
use crate::core::notifications::{self, NewNotification};
use crate::core::sessions::{self, hash_token, NewSession};
use crate::core::{audit, now_ms};

/// A remembered login: this long past its last use (sliding, see sessions::resolve).
pub const SESSION_TTL_MS: i64 = 30 * 24 * 60 * 60 * 1000;
/// A login without "remember me": half a day past its last use.
pub const SHORT_SESSION_TTL_MS: i64 = 12 * 60 * 60 * 1000;
pub const LOGIN_CLIENTS: [&str; 2] = ["app", "sidebar"];
pub const PAIRING_CLIENTS: [&str; 4] = ["vscode", "extension", "mcp", "mobile"];
/// Mobile devices must re-pair when this fixed (non-sliding) TTL expires.
pub const MOBILE_SESSION_TTL_MS: i64 = 7 * 24 * 60 * 60 * 1000;
pub const PAIR_ACTION: &str = "session.pair";
pub const MAX_NAME_CHARS: usize = 64;
pub const MAX_LABEL_CHARS: usize = 64;
pub const MAX_PASSWORD_CHARS: usize = 1024;

/// Stable codes; the UI translates them.
#[derive(thiserror::Error, Debug)]
pub enum AuthError {
    #[error("auth.required")]
    Required,
    #[error("auth.forbidden")]
    Forbidden,
    #[error("auth.too_many_attempts")]
    TooMany,
    #[error("auth.invalid_credentials")]
    InvalidCredentials,
    #[error("auth.invalid: {0}")]
    Invalid(String),
    #[error("auth.name_taken")]
    NameTaken,
    #[error("pairing.not_found")]
    PairingNotFound,
    #[error("pairing.expired")]
    PairingExpired,
    #[error("pairing.consumed")]
    PairingConsumed,
    #[error(transparent)]
    Approval(#[from] ApprovalError),
    #[error(transparent)]
    Db(#[from] sqlx::Error),
}

#[derive(Serialize, sqlx::FromRow, Debug)]
pub struct Profile {
    pub id: i64,
    pub name: String,
    pub has_password: bool,
}

#[derive(Serialize, Debug)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum PairingStatus {
    Pending,
    Denied,
    Approved { session_id: String, token: String },
}

/// Reads `<dir>/system.token`, creating it on first run. Returns its hash:
/// the plain token is only for local clients that can read the file.
pub fn system_token_hash(dir: &Path) -> std::io::Result<String> {
    std::fs::create_dir_all(dir)?;
    restrict(dir, 0o700)?;
    let file = dir.join("system.token");
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    // ponytail: on Windows the file inherits the ACL of the data dir (the
    // user's profile); an explicit ACL comes with the cross-platform pass.
    let token = match options.open(&file) {
        Ok(mut f) => {
            let token = sessions::new_token();
            f.write_all(token.as_bytes())?;
            token
        }
        Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => {
            restrict(&file, 0o600)?;
            let token = std::fs::read_to_string(&file)?.trim().to_owned();
            if token.is_empty() {
                return Err(std::io::Error::other(format!(
                    "{} is empty; delete it to regenerate",
                    file.display()
                )));
            }
            token
        }
        Err(err) => return Err(err),
    };
    Ok(hash_token(&token))
}

#[cfg(unix)]
fn restrict(path: &Path, mode: u32) -> std::io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode))
}

#[cfg(not(unix))]
fn restrict(_path: &Path, _mode: u32) -> std::io::Result<()> {
    Ok(())
}

fn hash_password(password: &str) -> String {
    // A v4 UUID is 122 random bits, above the 64-bit salt argon2 asks for.
    let salt = SaltString::encode_b64(uuid::Uuid::new_v4().as_bytes()).expect("16-byte salt");
    Argon2::default()
        .hash_password(password.as_bytes(), &salt)
        .expect("argon2 hash")
        .to_string()
}

fn verify_password(password: &str, phc: &str) -> bool {
    PasswordHash::new(phc).is_ok_and(|h| {
        Argon2::default()
            .verify_password(password.as_bytes(), &h)
            .is_ok()
    })
}

pub async fn list_profiles(db: &SqlitePool) -> Result<Vec<Profile>, sqlx::Error> {
    sqlx::query_as(
        "SELECT id, name, password_hash IS NOT NULL AS has_password FROM users ORDER BY name",
    )
    .fetch_all(db)
    .await
}

/// `authorized` = the caller is a logged-in person. Without it only the
/// first profile can be created (first run).
pub async fn create_profile(
    db: &SqlitePool,
    name: &str,
    password: Option<&str>,
    authorized: bool,
) -> Result<Profile, AuthError> {
    let name = name.trim();
    if name.is_empty()
        || name.chars().count() > MAX_NAME_CHARS
        || name.chars().any(char::is_control)
    {
        return Err(AuthError::Invalid(format!(
            "name must be 1..={MAX_NAME_CHARS} printable chars"
        )));
    }
    let hash = match password.filter(|p| !p.is_empty()) {
        None => None,
        Some(p) if p.chars().count() > MAX_PASSWORD_CHARS => {
            return Err(AuthError::Invalid(format!(
                "password exceeds {MAX_PASSWORD_CHARS} chars"
            )))
        }
        Some(p) => {
            let p = p.to_owned();
            Some(
                tokio::task::spawn_blocking(move || hash_password(&p))
                    .await
                    .expect("argon2 task"),
            )
        }
    };
    let created = sqlx::query_as::<_, Profile>(
        "INSERT INTO users (name, password_hash, created_at)
         SELECT ?, ?, ? WHERE ? OR NOT EXISTS (SELECT 1 FROM users)
         RETURNING id, name, password_hash IS NOT NULL AS has_password",
    )
    .bind(name)
    .bind(hash)
    .bind(now_ms())
    .bind(authorized)
    .fetch_optional(db)
    .await;
    match created {
        Ok(Some(profile)) => Ok(profile),
        Ok(None) => Err(AuthError::Required),
        Err(err)
            if err
                .as_database_error()
                .is_some_and(|e| e.is_unique_violation()) =>
        {
            Err(AuthError::NameTaken)
        }
        Err(err) => Err(err.into()),
    }
}

/// A profile without password logs in by name: vesper is local-first and
/// the host guard keeps other machines and web pages out.
pub async fn login(
    db: &SqlitePool,
    name: &str,
    password: Option<&str>,
    client: &str,
    remember: bool,
) -> Result<(NewSession, i64), AuthError> {
    if !LOGIN_CLIENTS.contains(&client) {
        return Err(AuthError::Invalid(format!(
            "client must be one of {LOGIN_CLIENTS:?}"
        )));
    }
    let user: Option<(i64, Option<String>)> =
        sqlx::query_as("SELECT id, password_hash FROM users WHERE name = ?")
            .bind(name.trim())
            .fetch_optional(db)
            .await?;
    let Some((user_id, hash)) = user else {
        return Err(AuthError::InvalidCredentials);
    };
    if let Some(hash) = hash {
        let password = password.unwrap_or_default().to_owned();
        // ponytail: no attempt limiter; argon2's cost is the only brake. Add
        // one when vesper listens beyond loopback.
        let ok = tokio::task::spawn_blocking(move || verify_password(&password, &hash))
            .await
            .unwrap_or(false);
        if !ok {
            return Err(AuthError::InvalidCredentials);
        }
    }
    let ttl = if remember {
        SESSION_TTL_MS
    } else {
        SHORT_SESSION_TTL_MS
    };
    let session = sessions::create(db, user_id, client, None, Some(now_ms() + ttl)).await?;
    sqlx::query("UPDATE sessions SET ttl_ms = ? WHERE id = ?")
        .bind(ttl)
        .bind(&session.id)
        .execute(db)
        .await?;
    audit::record(
        db,
        user_id,
        Some(&session.id),
        "session.login",
        client,
        &json!({}),
    )
    .await?;
    Ok((session, user_id))
}

/// A local client (it proved it can read system.token) asks to act as a
/// user. The user answers the approval from the app; the notification
/// closes itself on any device when that happens.
pub async fn request_pairing(
    db: &SqlitePool,
    user_name: &str,
    client: &str,
    label: Option<&str>,
) -> Result<Approval, AuthError> {
    if !PAIRING_CLIENTS.contains(&client) {
        return Err(AuthError::Invalid(format!(
            "client must be one of {PAIRING_CLIENTS:?}"
        )));
    }
    let label = label.map(str::trim).filter(|l| !l.is_empty());
    if label.is_some_and(|l| l.chars().count() > MAX_LABEL_CHARS) {
        return Err(AuthError::Invalid(format!(
            "label exceeds {MAX_LABEL_CHARS} chars"
        )));
    }
    let user: Option<(i64,)> = sqlx::query_as("SELECT id FROM users WHERE name = ?")
        .bind(user_name.trim())
        .fetch_optional(db)
        .await?;
    let Some((user_id,)) = user else {
        return Err(AuthError::InvalidCredentials);
    };

    let params = json!({ "client": client, "label": label });
    let approval = approvals::create_pending(
        db,
        NewApproval {
            user_id,
            chat_id: None,
            session_id: None,
            action: PAIR_ACTION,
            command: params.clone(),
            reason: None,
        },
    )
    .await?;
    notifications::create(
        db,
        NewNotification {
            user_id,
            level: "action",
            kind: "pairing",
            message_key: "pairing.requested",
            fallback_text: &format!("{client} wants to connect as you"),
            params,
            approval_id: Some(&approval.id),
            link: None,
            dedup_key: None,
            actions: json!([
                { "id": "approve", "label_key": "actions.allow" },
                { "id": "deny", "label_key": "actions.deny" }
            ]),
        },
    )
    .await?;
    Ok(approval)
}

/// Claim an approval without rewriting the legacy sessions foreign keys.
/// Mobile claims use a separate unique table, in the same transaction that
/// creates their token. Concurrent claims cannot issue two valid sessions.
async fn consume_pairing(
    tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    approval_id: &str,
    session_id: &str,
    client: &str,
) -> Result<bool, sqlx::Error> {
    let changed = if client == "mobile" {
        sqlx::query(
            "INSERT OR IGNORE INTO mobile_pair_consumptions (approval_id, mobile_session_id, consumed_at)
             SELECT id, ?, ? FROM approvals
             WHERE id = ? AND status = 'approved' AND session_id IS NULL AND expires_at > ?",
        )
        .bind(session_id).bind(now_ms()).bind(approval_id).bind(now_ms())
        .execute(&mut **tx).await?
    } else {
        sqlx::query("UPDATE approvals SET session_id = ? WHERE id = ? AND session_id IS NULL")
            .bind(session_id).bind(approval_id)
            .execute(&mut **tx).await?
    };
    Ok(changed.rows_affected() == 1)
}

/// Polled by the pairing client. Once approved, the session token is handed
/// out exactly once, with its claim in the same transaction.
pub async fn poll_pairing(db: &SqlitePool, id: &str) -> Result<PairingStatus, AuthError> {
    let row: Option<(i64, String, Json<Value>, i64, Option<String>)> = sqlx::query_as(
        "SELECT user_id, status, command, expires_at, session_id FROM approvals WHERE id = ? AND action = ?",
    )
    .bind(id)
    .bind(PAIR_ACTION)
    .fetch_optional(db)
    .await?;
    let Some((user_id, status, Json(command), expires_at, issued)) = row else {
        return Err(AuthError::PairingNotFound);
    };
    if issued.is_some() {
        return Err(AuthError::PairingConsumed);
    }
    match status.as_str() {
        "denied" => return Ok(PairingStatus::Denied),
        "pending" | "approved" if expires_at <= now_ms() => return Err(AuthError::PairingExpired),
        "pending" => return Ok(PairingStatus::Pending),
        "approved" => {}
        _ => return Err(AuthError::PairingExpired),
    }

    let client = command["client"].as_str().unwrap_or_default();
    let mut tx = db.begin().await?;
    let expires_at = (client == "mobile").then(|| now_ms() + MOBILE_SESSION_TTL_MS);
    let session =
        sessions::create(&mut *tx, user_id, client, command["label"].as_str(), expires_at).await?;
    if !consume_pairing(&mut tx, id, &session.id, client).await? {
        return Err(AuthError::PairingConsumed);
    }
    tx.commit().await?;
    audit::record(
        db,
        user_id,
        (client != "mobile").then_some(session.id.as_str()),
        "session.paired",
        client,
        &json!({ "pairing_id": id }),
    )
    .await?;
    Ok(PairingStatus::Approved {
        session_id: session.id,
        token: session.token,
    })
}

pub const PAIR_CODE_ACTION: &str = "session.pair_code";
const PAIR_CODE_TTL_MS: i64 = 10 * 60 * 1000;
// Crockford base32: no I, L, O, U to misread.
const CODE_ALPHABET: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";

fn normalize_code(code: &str) -> String {
    code.chars()
        .filter(char::is_ascii_alphanumeric)
        .map(|c| c.to_ascii_uppercase())
        .collect()
}

#[derive(Serialize, Debug)]
pub struct PairCode {
    pub code: String,
    pub expires_at: i64,
}

/// A person logged into the app asks for a one-time code for a client that
/// cannot read `system.token` (the browser extension). The row is born
/// approved: the person asking is the approval. A new code replaces the
/// unused one of the same client.
pub async fn create_pair_code(
    db: &SqlitePool,
    user_id: i64,
    client: &str,
) -> Result<PairCode, AuthError> {
    create_pair_code_with_origin(db, user_id, client, None).await
}

/// Records the authenticated session which generated the code, separately
/// from the client that eventually redeems it.
pub async fn create_pair_code_with_origin(
    db: &SqlitePool,
    user_id: i64,
    client: &str,
    generated_by_session: Option<&str>,
) -> Result<PairCode, AuthError> {
    if !PAIRING_CLIENTS.contains(&client) {
        return Err(AuthError::Invalid(format!(
            "client must be one of {PAIRING_CLIENTS:?}"
        )));
    }
    // 40 random bits: the bytes of a v4 UUID outside its version / variant.
    // API rate limiting applies to issuance, redemption and login.
    let bytes = uuid::Uuid::new_v4().into_bytes();
    let code: String = [0, 1, 2, 3, 4, 5, 9, 10]
        .iter()
        .map(|&i| CODE_ALPHABET[(bytes[i] & 31) as usize] as char)
        .collect();
    let now = now_ms();
    let mut tx = db.begin().await?;
    sqlx::query(
        "UPDATE approvals SET status = 'expired', resolved_at = ?
         WHERE user_id = ? AND action = ? AND status = 'approved' AND session_id IS NULL AND json_extract(command, '$.client') = ?",
    )
    .bind(now)
    .bind(user_id)
    .bind(PAIR_CODE_ACTION)
    .bind(client)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO approvals (id, user_id, action, command, status, created_at, expires_at, resolved_at)
         VALUES (?, ?, ?, ?, 'approved', ?, ?, ?)",
    )
    .bind(uuid::Uuid::new_v4().to_string())
    .bind(user_id)
    .bind(PAIR_CODE_ACTION)
    .bind(json!({ "client": client, "code_hash": hash_token(&code), "generated_by_session": generated_by_session }).to_string())
    .bind(now)
    .bind(now + PAIR_CODE_TTL_MS)
    .bind(now)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(PairCode {
        code: format!("{}-{}", &code[..4], &code[4..]),
        expires_at: now + PAIR_CODE_TTL_MS,
    })
}

#[derive(Serialize, Debug)]
pub struct Paired {
    pub user_id: i64,
    pub session_id: String,
    pub token: String,
    pub client: String,
}

/// The client trades the code for its session token, once.
pub async fn redeem_pair_code(
    db: &SqlitePool,
    code: &str,
    label: Option<&str>,
) -> Result<Paired, AuthError> {
    let label = label.map(str::trim).filter(|l| !l.is_empty());
    if label.is_some_and(|l| l.chars().count() > MAX_LABEL_CHARS) {
        return Err(AuthError::Invalid(format!(
            "label exceeds {MAX_LABEL_CHARS} chars"
        )));
    }
    let normalized = normalize_code(code);
    if code.len() > 32 || normalized.len() != 8 ||
        !normalized.bytes().all(|c| CODE_ALPHABET.contains(&c)) {
        return Err(AuthError::PairingNotFound);
    }
    let row: Option<(String, i64, String)> = sqlx::query_as(
        "SELECT id, user_id, json_extract(command, '$.client') FROM approvals
         WHERE action = ? AND status = 'approved' AND session_id IS NULL AND expires_at > ? AND json_extract(command, '$.code_hash') = ?",
    )
    .bind(PAIR_CODE_ACTION)
    .bind(now_ms())
    .bind(hash_token(&normalized))
    .fetch_optional(db)
    .await?;
    let Some((id, user_id, client)) = row else {
        return Err(AuthError::PairingNotFound);
    };
    let mut tx = db.begin().await?;
    let expires_at = (client == "mobile").then(|| now_ms() + MOBILE_SESSION_TTL_MS);
    let session = sessions::create(&mut *tx, user_id, &client, label, expires_at).await?;
    if !consume_pairing(&mut tx, &id, &session.id, &client).await? {
        return Err(AuthError::PairingConsumed);
    }
    tx.commit().await?;
    audit::record(
        db,
        user_id,
        (client != "mobile").then_some(session.id.as_str()),
        "session.paired",
        &client,
        &json!({ "pairing_id": id, "by": "code" }),
    )
    .await?;
    Ok(Paired {
        user_id,
        session_id: session.id,
        token: session.token,
        client,
    })
}

#[derive(Serialize, sqlx::FromRow, Debug)]
pub struct Device {
    pub id: String,
    pub client: String,
    pub label: Option<String>,
    pub created_at: i64,
    pub last_used_at: i64,
}

/// The user's live paired clients (including mobile devices).
pub async fn devices(db: &SqlitePool, user_id: i64) -> Result<Vec<Device>, sqlx::Error> {
    sqlx::query_as(
        "SELECT id, client, label, created_at, last_used_at FROM sessions
         WHERE user_id = ? AND client IN ('vscode', 'extension', 'mcp') AND revoked_at IS NULL
           AND (expires_at IS NULL OR expires_at > ? OR EXISTS(
             SELECT 1 FROM mcp_oauth_refresh WHERE session_id = sessions.id AND mcp_oauth_refresh.expires_at > ?
           ))
         UNION ALL
         SELECT id, 'mobile' AS client, label, created_at, last_used_at FROM mobile_sessions
         WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?
         ORDER BY last_used_at DESC",
    )
    .bind(user_id)
    .bind(now_ms())
    .bind(now_ms())
    .bind(user_id)
    .bind(now_ms())
    .fetch_all(db)
    .await
}

/// False when the session is not one of this user's paired clients.
pub async fn revoke_device(
    db: &SqlitePool,
    user_id: i64,
    session_id: &str,
) -> Result<bool, sqlx::Error> {
    let done = sqlx::query(
        "UPDATE sessions SET revoked_at = ? WHERE id = ? AND user_id = ? AND client IN ('vscode', 'extension', 'mcp') AND revoked_at IS NULL",
    )
    .bind(now_ms()).bind(session_id).bind(user_id).execute(db).await?;
    if done.rows_affected() == 1 {
        return Ok(true);
    }
    let mobile = sqlx::query(
        "UPDATE mobile_sessions SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL",
    )
    .bind(now_ms()).bind(session_id).bind(user_id).execute(db).await?;
    Ok(mobile.rows_affected() == 1)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::testing::TestDb;

    #[tokio::test]
    async fn pair_code_is_redeemed_once_and_replaced_by_a_new_one() {
        let db = TestDb::new().await;
        let ana = create_profile(&db.pool, "ana", None, false).await.unwrap();
        assert!(matches!(
            create_pair_code(&db.pool, ana.id, "app").await,
            Err(AuthError::Invalid(_))
        ));
        let old = create_pair_code(&db.pool, ana.id, "extension")
            .await
            .unwrap();
        let code = create_pair_code(&db.pool, ana.id, "extension")
            .await
            .unwrap();
        assert!(
            matches!(
                redeem_pair_code(&db.pool, &old.code, None).await,
                Err(AuthError::PairingNotFound)
            ),
            "replaced"
        );
        let typed = code.code.to_lowercase().replace('-', " ");
        let paired = redeem_pair_code(&db.pool, &typed, Some("Chrome"))
            .await
            .unwrap();
        assert_eq!(
            (paired.user_id, paired.client.as_str()),
            (ana.id, "extension")
        );
        assert!(
            matches!(
                redeem_pair_code(&db.pool, &code.code, None).await,
                Err(AuthError::PairingNotFound)
            ),
            "once"
        );
        let caller = sessions::resolve(&db.pool, &paired.token)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(caller.client, "extension");
        let listed = devices(&db.pool, ana.id).await.unwrap();
        assert_eq!(
            (listed.len(), listed[0].label.as_deref()),
            (1, Some("Chrome"))
        );
        assert!(
            !revoke_device(&db.pool, ana.id + 1, &paired.session_id)
                .await
                .unwrap(),
            "not someone else's"
        );
        assert!(revoke_device(&db.pool, ana.id, &paired.session_id)
            .await
            .unwrap());
        assert!(sessions::resolve(&db.pool, &paired.token)
            .await
            .unwrap()
            .is_none());
        assert!(devices(&db.pool, ana.id).await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn mobile_pairs_once_expires_and_can_be_revoked_only_by_its_owner() {
        let db = TestDb::new().await;
        let owner = create_profile(&db.pool, "owner-mobile", None, false).await.unwrap();
        assert!(matches!(
            login(&db.pool, "owner-mobile", None, "mobile", true).await,
            Err(AuthError::Invalid(_))
        ), "mobile must not be a privileged login class");
        let code = create_pair_code(&db.pool, owner.id, "mobile").await.unwrap();
        let issued = redeem_pair_code(&db.pool, &code.code, Some("test-phone")).await.unwrap();
        assert_eq!(issued.client, "mobile");
        assert!(matches!(
            redeem_pair_code(&db.pool, &code.code, None).await,
            Err(AuthError::PairingConsumed | AuthError::PairingNotFound)
        ), "the code is consumed atomically");
        let expires: (i64,) = sqlx::query_as(
            "SELECT expires_at FROM mobile_sessions WHERE id = ?"
        ).bind(&issued.session_id).fetch_one(&db.pool).await.unwrap();
        let remaining = expires.0 - now_ms();
        assert!(remaining > MOBILE_SESSION_TTL_MS - 10_000 && remaining <= MOBILE_SESSION_TTL_MS);
        assert_eq!(devices(&db.pool, owner.id).await.unwrap().len(), 1);
        assert!(!revoke_device(&db.pool, owner.id + 1, &issued.session_id).await.unwrap());
        assert!(sessions::resolve(&db.pool, &issued.token).await.unwrap().is_some());
        assert!(revoke_device(&db.pool, owner.id, &issued.session_id).await.unwrap());
        assert!(sessions::resolve(&db.pool, &issued.token).await.unwrap().is_none());
        assert!(devices(&db.pool, owner.id).await.unwrap().is_empty());
        db.close().await;
    }

    #[tokio::test]
    async fn first_profile_bootstraps_then_login_needs_password() {
        let db = TestDb::new().await;
        let first = create_profile(&db.pool, " ana ", Some("secret"), false)
            .await
            .unwrap();
        assert!(first.has_password && first.name == "ana");
        assert!(matches!(
            create_profile(&db.pool, "bob", None, false).await,
            Err(AuthError::Required)
        ));
        assert!(matches!(
            create_profile(&db.pool, "ana", None, true).await,
            Err(AuthError::NameTaken)
        ));
        assert!(
            !create_profile(&db.pool, "bob", Some(""), true)
                .await
                .unwrap()
                .has_password
        );
        assert_eq!(list_profiles(&db.pool).await.unwrap().len(), 2);

        assert!(matches!(
            login(&db.pool, "ana", None, "app", true).await,
            Err(AuthError::InvalidCredentials)
        ));
        assert!(matches!(
            login(&db.pool, "ana", Some("nope"), "app", true).await,
            Err(AuthError::InvalidCredentials)
        ));
        assert!(matches!(
            login(&db.pool, "ana", Some("secret"), "pi", true).await,
            Err(AuthError::Invalid(_))
        ));
        let (session, user_id) = login(&db.pool, "ana", Some("secret"), "app", true)
            .await
            .unwrap();
        let caller = sessions::resolve(&db.pool, &session.token)
            .await
            .unwrap()
            .unwrap();
        assert_eq!((caller.user_id, caller.client.as_str()), (user_id, "app"));
        assert!(login(&db.pool, "bob", None, "sidebar", true).await.is_ok());
        db.close().await;
    }

    #[tokio::test]
    async fn logins_slide_past_their_last_use() {
        let db = TestDb::new().await;
        create_profile(&db.pool, "ana", None, true).await.unwrap();
        let expiry = |id: String| {
            let pool = db.pool.clone();
            async move {
                sqlx::query_as::<_, (i64,)>("SELECT expires_at FROM sessions WHERE id = ?")
                    .bind(id)
                    .fetch_one(&pool)
                    .await
                    .unwrap()
                    .0
            }
        };
        let (short, _) = login(&db.pool, "ana", None, "app", false).await.unwrap();
        let left = expiry(short.id.clone()).await - now_ms();
        assert!(
            left > SHORT_SESSION_TTL_MS - 5_000 && left <= SHORT_SESSION_TTL_MS,
            "no remember: half a day"
        );

        let (kept, _) = login(&db.pool, "ana", None, "app", true).await.unwrap();
        // Used an hour ago, about to end: using it again gives it a whole TTL.
        sqlx::query("UPDATE sessions SET last_used_at = ?, expires_at = ? WHERE id = ?")
            .bind(now_ms() - 3_600_000)
            .bind(now_ms() + 1_000)
            .bind(&kept.id)
            .execute(&db.pool)
            .await
            .unwrap();
        assert!(sessions::resolve(&db.pool, &kept.token)
            .await
            .unwrap()
            .is_some());
        assert!(
            expiry(kept.id.clone()).await - now_ms() > SESSION_TTL_MS - 5_000,
            "slid a whole TTL"
        );
        db.close().await;
    }

    #[tokio::test]
    async fn pairing_hands_out_the_token_once() {
        let db = TestDb::new().await;
        create_profile(&db.pool, "ana", None, false).await.unwrap();
        assert!(matches!(
            request_pairing(&db.pool, "ana", "app", None).await,
            Err(AuthError::Invalid(_))
        ));
        assert!(matches!(
            request_pairing(&db.pool, "zoe", "vscode", None).await,
            Err(AuthError::InvalidCredentials)
        ));

        let a = request_pairing(&db.pool, "ana", "vscode", Some("laptop"))
            .await
            .unwrap();
        assert_eq!(
            db.int("SELECT count(*) FROM notifications WHERE resolved_at IS NULL")
                .await,
            1
        );
        assert!(matches!(
            poll_pairing(&db.pool, &a.id).await,
            Ok(PairingStatus::Pending)
        ));

        approvals::resolve(&db.pool, &a.id, a.user_id, true)
            .await
            .unwrap();
        assert_eq!(
            db.int("SELECT count(*) FROM notifications WHERE resolved_at IS NULL")
                .await,
            0
        );
        let PairingStatus::Approved { token, .. } = poll_pairing(&db.pool, &a.id).await.unwrap()
        else {
            panic!()
        };
        let caller = sessions::resolve(&db.pool, &token).await.unwrap().unwrap();
        assert_eq!(caller.client, "vscode");
        assert!(matches!(
            poll_pairing(&db.pool, &a.id).await,
            Err(AuthError::PairingConsumed)
        ));

        let b = request_pairing(&db.pool, "ana", "extension", None)
            .await
            .unwrap();
        approvals::resolve(&db.pool, &b.id, b.user_id, false)
            .await
            .unwrap();
        assert!(matches!(
            poll_pairing(&db.pool, &b.id).await,
            Ok(PairingStatus::Denied)
        ));

        let c = request_pairing(&db.pool, "ana", "mcp", None).await.unwrap();
        db.ok(&format!(
            "UPDATE approvals SET expires_at = 1 WHERE id = '{}'",
            c.id
        ))
        .await;
        assert!(matches!(
            poll_pairing(&db.pool, &c.id).await,
            Err(AuthError::PairingExpired)
        ));
        assert!(matches!(
            poll_pairing(&db.pool, "ap_nope").await,
            Err(AuthError::PairingNotFound)
        ));
        db.close().await;
    }

    #[test]
    fn system_token_is_created_once_and_private() {
        let dir = std::env::temp_dir().join(format!("vesper-secrets-{}", uuid::Uuid::new_v4()));
        let first = system_token_hash(&dir).unwrap();
        assert_eq!(system_token_hash(&dir).unwrap(), first);
        let plain = std::fs::read_to_string(dir.join("system.token")).unwrap();
        assert_eq!(hash_token(&plain), first);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(dir.join("system.token"))
                .unwrap()
                .permissions()
                .mode();
            assert_eq!(mode & 0o777, 0o600);
        }
        std::fs::remove_dir_all(dir).ok();
    }
}
