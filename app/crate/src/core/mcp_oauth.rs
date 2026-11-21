use serde::Serialize;
use sqlx::SqlitePool;

use super::{now_ms, sessions};

pub const LINK_SECONDS: i64 = 300;
const CODE_SECONDS: i64 = 90;
const ACCESS_SECONDS: i64 = 3600;
const REFRESH_SECONDS: i64 = 30 * 24 * 3600;

#[derive(Serialize)]
pub struct Tokens {
    access_token: String,
    refresh_token: String,
    token_type: &'static str,
    expires_in: i64,
    scope: String,
}

fn tokens(access_token: String, refresh_token: String, scope: String) -> Tokens {
    Tokens { access_token, refresh_token, token_type: "Bearer", expires_in: ACCESS_SECONDS, scope }
}

pub fn valid_secret(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

pub async fn issue_link(db: &SqlitePool, user_id: i64, issuer: &str) -> Result<String, sqlx::Error> {
    let token = sessions::new_token();
    sqlx::query(
        "INSERT INTO mcp_oauth_links(user_id, token_hash, issuer, expires_at) VALUES(?,?,?,?)
         ON CONFLICT(user_id) DO UPDATE SET token_hash=excluded.token_hash,
         issuer=excluded.issuer, expires_at=excluded.expires_at",
    )
    .bind(user_id).bind(sessions::hash_token(&token)).bind(issuer)
    .bind(now_ms() + LINK_SECONDS * 1000).execute(db).await?;
    Ok(token)
}

pub async fn approve(
    db: &SqlitePool, issuer: &str, link: &str, challenge: &str, scope: &str,
) -> Result<Option<String>, sqlx::Error> {
    if !valid_secret(link) { return Ok(None); }
    let now = now_ms();
    let mut tx = db.begin().await?;
    let user_id = sqlx::query_scalar::<_, i64>(
        "DELETE FROM mcp_oauth_links WHERE token_hash=? AND issuer=? AND expires_at>?
         RETURNING user_id",
    ).bind(sessions::hash_token(link)).bind(issuer).bind(now)
        .fetch_optional(&mut *tx).await?;
    let Some(user_id) = user_id else { return Ok(None); };
    sqlx::query("DELETE FROM mcp_oauth_codes WHERE expires_at<=?").bind(now).execute(&mut *tx).await?;
    let code = sessions::new_token();
    sqlx::query("INSERT INTO mcp_oauth_codes VALUES(?,?,?,?,?,?)")
        .bind(sessions::hash_token(&code)).bind(user_id).bind(issuer).bind(challenge)
        .bind(scope).bind(now + CODE_SECONDS * 1000).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(Some(code))
}

pub async fn exchange(
    db: &SqlitePool, issuer: &str, code: &str, challenge: &str,
) -> Result<Option<(i64, Tokens)>, sqlx::Error> {
    if !valid_secret(code) { return Ok(None); }
    let now = now_ms();
    let mut tx = db.begin().await?;
    let grant = sqlx::query_as::<_, (i64, String)>(
        "DELETE FROM mcp_oauth_codes WHERE code_hash=? AND issuer=? AND challenge=? AND expires_at>?
         RETURNING user_id, scope",
    ).bind(sessions::hash_token(code)).bind(issuer).bind(challenge).bind(now)
        .fetch_optional(&mut *tx).await?;
    let Some((user_id, scope)) = grant else { return Ok(None); };
    let session = sessions::create(&mut *tx, user_id, "mcp", Some("ChatGPT web"),
        Some(now + ACCESS_SECONDS * 1000)).await?;
    let refresh = sessions::new_token();
    sqlx::query("INSERT INTO mcp_oauth_refresh VALUES(?,?,?,?,?)")
        .bind(sessions::hash_token(&refresh)).bind(&session.id).bind(issuer).bind(&scope)
        .bind(now + REFRESH_SECONDS * 1000).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(Some((user_id, tokens(session.token, refresh, scope))))
}

pub async fn refresh(
    db: &SqlitePool, issuer: &str, refresh_token: &str,
) -> Result<Option<Tokens>, sqlx::Error> {
    if !valid_secret(refresh_token) { return Ok(None); }
    let now = now_ms();
    let mut tx = db.begin().await?;
    let next_refresh = sessions::new_token();
    let grant = sqlx::query_as::<_, (String, String)>(
        "UPDATE mcp_oauth_refresh SET token_hash=? WHERE token_hash=? AND issuer=? AND expires_at>?
           AND EXISTS(SELECT 1 FROM sessions WHERE id=session_id AND revoked_at IS NULL)
         RETURNING session_id, scope",
    ).bind(sessions::hash_token(&next_refresh)).bind(sessions::hash_token(refresh_token))
        .bind(issuer).bind(now).fetch_optional(&mut *tx).await?;
    let Some((session, scope)) = grant else { return Ok(None); };
    let access = sessions::new_token();
    sqlx::query("UPDATE sessions SET token_hash=?, expires_at=?, last_used_at=? WHERE id=?")
        .bind(sessions::hash_token(&access)).bind(now + ACCESS_SECONDS * 1000).bind(now)
        .bind(session).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(Some(tokens(access, next_refresh, scope)))
}

pub async fn audience(db: &SqlitePool, session_id: &str) -> Result<Option<String>, sqlx::Error> {
    sqlx::query_scalar("SELECT issuer FROM mcp_oauth_refresh WHERE session_id=?")
        .bind(session_id).fetch_optional(db).await
}
