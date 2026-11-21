// Phase 1: mobile-only, deny-by-default route/capability contract.
// A browser URL, a prefix match or a remembered Pi mode is never permission.
use axum::http::Method;
use sqlx::SqlitePool;
use crate::core::{now_ms, sessions::Caller};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Capability {
    ChatRead,
    ChatCreate,
    ChatStream,
    ChatSend,
    ComfyStatus,
    ComfyResults,
    Events,
}

impl Capability {
    pub fn name(self) -> &'static str {
        match self {
            Self::ChatRead => "chat.read",
            Self::ChatCreate => "chat.create",
            Self::ChatStream => "chat.stream",
            Self::ChatSend => "chat.send",
            Self::ComfyStatus => "comfyui.status",
            Self::ComfyResults => "comfyui.results",
            Self::Events => "events.read",
        }
    }
}

fn identifier(segment: &str) -> bool {
    !segment.is_empty() && segment.len() <= 80 &&
        segment.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

pub fn known_capability(name: &str) -> bool {
    [Capability::ChatRead, Capability::ChatCreate, Capability::ChatStream,
     Capability::ChatSend, Capability::ComfyStatus, Capability::ComfyResults,
     Capability::Events].iter().any(|cap| cap.name() == name)
}

/// Exact method + route shape, not a prefix. Never authorize tools, shell,
/// approvals, credentials, permissions, device control or administrative paths.
pub fn classify(method: &Method, path: &str) -> Option<Capability> {
    match (method, path) {
        (&Method::GET, "/api/ai-chat/chats") => Some(Capability::ChatRead),
        (&Method::POST, "/api/ai-chat/chats") => Some(Capability::ChatCreate),
        (&Method::GET, "/api/ai-chat/ws") => Some(Capability::ChatStream),
        (&Method::GET, "/api/comfyui/status") => Some(Capability::ComfyStatus),
        (&Method::GET, "/api/comfyui/outputs") |
        (&Method::GET, "/api/comfyui/view") => Some(Capability::ComfyResults),
        (&Method::GET, "/api/events") => Some(Capability::Events),
        (&Method::GET, _) => {
            if let Some(id) = path.strip_prefix("/api/ai-chat/chats/")
                .and_then(|s| s.strip_suffix("/entries"))
            {
                identifier(id).then_some(Capability::ChatRead)
            } else if let Some(id) = path.strip_prefix("/api/comfyui/history/") {
                identifier(id).then_some(Capability::ComfyResults)
            } else {
                None
            }
        }
        _ => None,
    }
}

/// PC-side second authorization: requires an unrevoked mobile-class session,
/// matching user and an explicit grant. A new mobile device starts with zero grants.
pub async fn authorized(
    db: &SqlitePool,
    caller: &Caller,
    method: &Method,
    path: &str,
) -> Result<bool, sqlx::Error> {
    if caller.client != "mobile" {
        return Ok(false);
    }
    let Some(capability) = classify(method, path) else {
        return Ok(false);
    };
    authorized_capability(db, caller, capability).await
}

pub async fn authorized_capability(
    db: &SqlitePool,
    caller: &Caller,
    capability: Capability,
) -> Result<bool, sqlx::Error> {
    if caller.client != "mobile" {
        return Ok(false);
    }
    let (count,): (i64,) = sqlx::query_as(
        "SELECT COUNT(*) FROM mobile_capabilities mc
         JOIN mobile_sessions s ON s.id = mc.session_id AND s.user_id = mc.user_id
         WHERE mc.session_id = ? AND mc.user_id = ? AND mc.capability = ?
           AND s.revoked_at IS NULL AND s.expires_at > ?",
    )
    .bind(&caller.session_id)
    .bind(caller.user_id)
    .bind(capability.name())
    .bind(now_ms())
    .fetch_one(db).await?;
    Ok(count == 1)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::testing::TestDb;
    use crate::core::sessions;

    #[test]
    fn only_declared_methods_and_exact_routes_have_capabilities() {
        use Capability::*;
        for (method, path, expected) in [
            (Method::GET, "/api/ai-chat/chats", ChatRead),
            (Method::POST, "/api/ai-chat/chats", ChatCreate),
            (Method::GET, "/api/ai-chat/chats/id-123/entries", ChatRead),
            (Method::GET, "/api/ai-chat/ws", ChatStream),
            (Method::GET, "/api/events", Events),
            (Method::GET, "/api/comfyui/status", ComfyStatus),
            (Method::GET, "/api/comfyui/view", ComfyResults),
        ] {
            assert_eq!(classify(&method, path), Some(expected), "{method} {path}");
        }
        for (method, path) in [
            (Method::DELETE, "/api/ai-chat/chats"),
            (Method::POST, "/api/ai-chat/ws"),
            (Method::GET, "/api/ai-chat/chats/id/restore"),
            (Method::GET, "/api/ai-chat/chats/../entries"),
            (Method::GET, "/api/ai-chat/chats/%2F/entries"),
            (Method::GET, "/api/ai-chat/chats/id/entries/x"),
            (Method::GET, "/api/comfyui/status/anything"),
            (Method::POST, "/api/comfyui/restart"),
            (Method::POST, "/api/comfyui/control"),
            (Method::POST, "/api/tools/run"),
            (Method::GET, "/api/terminal"),
            (Method::GET, "/api/mcp"),
            (Method::POST, "/api/permissions/check"),
            (Method::GET, "/api/auth/devices"),
            (Method::POST, "/api/pc/send-note"),
            (Method::GET, "/api/scratchpad/notes"),
        ] {
            assert_eq!(classify(&method, path), None, "{method} {path}");
        }
    }

    #[tokio::test]
    async fn mobile_grants_are_per_session_and_revoke_immediately() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (10, 'one', 0), (11, 'two', 0)").await;
        let a = sessions::create(&db.pool, 10, "mobile", Some("device-a"), None).await.unwrap();
        let b = sessions::create(&db.pool, 10, "mobile", Some("device-b"), None).await.unwrap();
        let c = sessions::create(&db.pool, 11, "mobile", Some("device-c"), None).await.unwrap();
        let caller_a = sessions::resolve(&db.pool, &a.token).await.unwrap().unwrap();
        let caller_b = sessions::resolve(&db.pool, &b.token).await.unwrap().unwrap();
        let caller_c = sessions::resolve(&db.pool, &c.token).await.unwrap().unwrap();
        let method = Method::GET;
        let path = "/api/ai-chat/chats";
        assert!(!authorized(&db.pool, &caller_a, &method, path).await.unwrap());
        sqlx::query("INSERT INTO mobile_capabilities (session_id, user_id, capability, granted_at) VALUES (?, ?, ?, ?)")
            .bind(&a.id).bind(10).bind(Capability::ChatRead.name()).bind(now_ms())
            .execute(&db.pool).await.unwrap();
        assert!(authorized(&db.pool, &caller_a, &method, path).await.unwrap());
        assert!(!authorized(&db.pool, &caller_b, &method, path).await.unwrap());
        assert!(!authorized(&db.pool, &caller_c, &method, path).await.unwrap());
        assert!(!authorized(&db.pool, &caller_a, &Method::POST, path).await.unwrap());
        sessions::revoke(&db.pool, &a.id).await.unwrap();
        assert!(!authorized(&db.pool, &caller_a, &method, path).await.unwrap());
        db.close().await;
    }
}
