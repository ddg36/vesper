use std::path::{Path, PathBuf};

use sqlx::SqlitePool;

use super::now_ms;

const KEY: &str = "mcp.workspace";

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("mcp.workspace_invalid")]
    Invalid,
    #[error("mcp.workspace_db")]
    Db(#[from] sqlx::Error),
}

pub async fn configured_path(db: &SqlitePool, user_id: i64) -> Result<Option<String>, sqlx::Error> {
    sqlx::query_scalar("SELECT json_extract(value, '$') FROM user_settings WHERE user_id = ? AND key = ?")
        .bind(user_id)
        .bind(KEY)
        .fetch_optional(db)
        .await
}

async fn directory(path: &Path) -> Result<PathBuf, Error> {
    if !path.is_absolute() {
        return Err(Error::Invalid);
    }
    let dir = tokio::fs::canonicalize(path).await.map_err(|_| Error::Invalid)?;
    let info = tokio::fs::metadata(&dir).await.map_err(|_| Error::Invalid)?;
    if !info.is_dir() {
        return Err(Error::Invalid);
    }
    #[cfg(windows)]
    let dir = pi_directory(path, dir).await?;
    Ok(dir)
}

#[cfg(windows)]
async fn pi_directory(input: &Path, canonical: PathBuf) -> Result<PathBuf, Error> {
    let path = canonical.to_str().ok_or(Error::Invalid)?;
    let Some(unprefixed) = path.strip_prefix(r"\\?\") else {
        return Ok(canonical);
    };
    // Pi includes the cwd in its session folder name. Use a normal Win32
    // path only if it resolves to the same directory as the verbatim path.
    let normal = match unprefixed.strip_prefix(r"UNC\") {
        Some(network) => PathBuf::from(format!(r"\\{network}")),
        None => PathBuf::from(unprefixed),
    };
    if normal.is_absolute()
        && (normal.as_path() == input
            || tokio::fs::canonicalize(&normal).await.is_ok_and(|resolved| resolved == canonical))
    {
        return Ok(normal);
    }
    Err(Error::Invalid)
}

pub async fn is_available(path: &str) -> bool {
    directory(Path::new(path)).await.is_ok()
}

pub async fn resolve(db: &SqlitePool, user_id: i64) -> Result<Option<PathBuf>, Error> {
    match configured_path(db, user_id).await? {
        Some(path) => directory(Path::new(&path)).await.map(Some),
        None => Ok(None),
    }
}

pub async fn set(
    db: &SqlitePool,
    user_id: i64,
    path: Option<&str>,
) -> Result<Option<String>, Error> {
    let Some(path) = path else {
        sqlx::query("DELETE FROM user_settings WHERE user_id = ? AND key = ?")
            .bind(user_id)
            .bind(KEY)
            .execute(db)
            .await?;
        return Ok(None);
    };

    let dir = directory(Path::new(path)).await?;
    let path = dir.to_str().ok_or(Error::Invalid)?;
    sqlx::query(
        "INSERT INTO user_settings (user_id, key, value, updated_at) VALUES (?, ?, json_quote(?), ?)
         ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    )
    .bind(user_id)
    .bind(KEY)
    .bind(path)
    .bind(now_ms())
    .execute(db)
    .await?;
    Ok(Some(path.to_owned()))
}
