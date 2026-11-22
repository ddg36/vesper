// core: pure backend, no tab. config, shell, discovery, paths, auth,
// sessions, audit, approvals, notifications, tasks.

use serde::Serialize;
use sqlx::SqlitePool;

pub mod appearance;
pub mod app_sync;
pub mod app_sync_github;
pub mod secure_store;
pub mod approvals;
#[cfg(feature = "desktop")]
pub mod assets;
pub mod audit;
pub mod auth;
pub mod auth_rate;
pub mod chats;
#[cfg(windows)]
pub mod codex_mcp;
pub mod config;
pub mod discovery;
pub mod hub;
pub mod integrations;
pub mod mcp_oauth;
pub mod mcp_workspace;
pub mod mobile_outbox;
pub mod ngrok;
pub mod notifications;
pub mod paths;
pub mod process;
pub mod permissions;
pub mod pruning;
pub mod sessions;
pub mod shell;
pub mod tasks;

pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Truncates on a char boundary (byte slicing panics on multi-byte chars).
pub fn truncate_chars(s: &str, max: usize) -> &str {
    s.char_indices().nth(max).map_or(s, |(i, _)| &s[..i])
}

/// When this process started (unix ms): lets a dev check tell a server
/// running older code than the sources apart from a fresh one. Forced in main.
pub static STARTED_AT: std::sync::LazyLock<i64> = std::sync::LazyLock::new(now_ms);

#[derive(Serialize, Clone)]
pub struct Health {
    pub status: String,
    pub broken_features: std::collections::HashMap<String, String>,
    pub db_schema: Option<i64>,
    pub version: String,
    pub started_at: i64,
}

pub async fn check_health(db: &SqlitePool) -> Health {
    let broken = crate::features::broken_features();
    let db_schema = sqlx::query_as::<_, (Option<i64>,)>(
        "SELECT max(version) FROM _sqlx_migrations WHERE success = 1",
    )
    .fetch_one(db)
    .await
    .ok()
    .and_then(|(v,)| v);
    let ok = broken.is_empty() && db_schema.is_some();
    Health {
        status: if ok { "ok" } else { "degraded" }.into(),
        broken_features: broken,
        db_schema,
        version: env!("CARGO_PKG_VERSION").into(),
        started_at: *STARTED_AT,
    }
}
