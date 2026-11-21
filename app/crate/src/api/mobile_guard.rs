// Secondary PC-side guard for mobile-class sessions. Fail closed on all
// endpoints not expressly approved for that exact device and PC user.
use axum::extract::{FromRequestParts, Request, State};
use axum::http::header::{AUTHORIZATION, COOKIE};
use axum::http::StatusCode;
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};

use crate::core::sessions::Caller;
use crate::state::AppState;
use super::pc_policy;

/// Registered on the common router: an unrelated desktop app session keeps
/// its existing behavior, but mobile never inherits the app's privileges.
/// No X-Forwarded-For or browser-provided identity is trusted.
pub async fn restrict(State(state): State<AppState>, req: Request, next: Next) -> Response {
    // This guard is for authenticated API calls only. The embedded desktop
    // HTML, bundled JS/CSS and public login routes must remain reachable even
    // when WebView2 has an expired cookie from an older Vesper installation.
    // Protected API routes still validate every presented session below.
    let path = req.uri().path();
    let method = req.method();
    if !path.starts_with("/api/")
        || (method == axum::http::Method::GET && path == "/api/auth/profiles")
        || (method == axum::http::Method::POST
            && matches!(path, "/api/auth/login" | "/api/auth/profiles"))
    {
        return next.run(req).await;
    }
    // Caller accepts Bearer and vesper_session cookies. Apply the same
    // precedence and parser or a mobile token in a cookie bypasses the gate.
    let has_session = req.headers().contains_key(AUTHORIZATION)
        || req.headers().get_all(COOKIE).iter().filter_map(|v| v.to_str().ok())
            .flat_map(|v| v.split(';'))
            .any(|v| v.trim().starts_with("vesper_session="));
    if !has_session {
        // Anonymous endpoints preserve their existing behavior.
        return next.run(req).await;
    }
    let (mut parts, body) = req.into_parts();
    let caller = match Caller::from_request_parts(&mut parts, &state).await {
        Ok(caller) => caller,
        Err(err) => return err.into_response(),
    };
    let req = Request::from_parts(parts, body);
    if caller.client != "mobile" {
        return next.run(req).await;
    }
    let method = req.method();
    let path = req.uri().path();
    if (method == axum::http::Method::GET && path == "/api/auth/me")
        || (method == axum::http::Method::POST && path == "/api/auth/logout")
    {
        return next.run(req).await;
    }
    match pc_policy::authorized(&state.db, &caller, method, path).await {
        Ok(true) => next.run(req).await,
        Ok(false) => StatusCode::FORBIDDEN.into_response(),
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::hub::Hub;
    use crate::db::testing::TestDb;
    use crate::core::sessions;
    use axum::{body::Body, http::Request, routing::get, Router};
    use std::sync::Arc;
    use tower::ServiceExt;

    #[tokio::test]
    async fn mobile_may_not_reach_dangerous_routes_even_with_a_chat_grant() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0), (2, 'b', 0)").await;
        let a = sessions::create(&db.pool, 1, "mobile", Some("phone-a"), None).await.unwrap();
        let b = sessions::create(&db.pool, 2, "mobile", Some("phone-b"), None).await.unwrap();
        let hub: Arc<Hub> = Default::default();
        let state = AppState {
            db: db.pool.clone(),
            pi: Arc::new(crate::pi::PiManager::new(
                db.pool.clone(), std::env::temp_dir(), std::env::temp_dir(), hub.clone()
            )),
            system_token_hash: Arc::from("unused"),
            hub,
        };
        let app = Router::new()
            .route("/", get(|| async { "embedded UI" }))
            .route("/assets/app.js", get(|| async { "app bundle" }))
            .route("/api/auth/profiles", get(|| async { "public profiles" }).post(|| async { "first profile" }))
            .route("/api/auth/login", axum::routing::post(|| async { "public login" }))
            .route("/api/ai-chat/chats", get(|| async { "allowed" }))
            .route("/api/terminal", get(|| async { "forbidden" }))
            .route("/api/auth/me", get(|| async { "self" }))
            .with_state(state.clone())
            .layer(axum::middleware::from_fn_with_state(state, restrict));
        let request = |token: &str, path: &str| Request::builder()
            .uri(path).header(AUTHORIZATION, format!("Bearer {token}"))
            .body(Body::empty()).unwrap();
        let cookie_request = |token: &str, path: &str| Request::builder()
            .uri(path).header(COOKIE, format!("vesper_session={token}"))
            .body(Body::empty()).unwrap();
        // A stale WebView2 cookie must not turn the native UI into raw 401 JSON.
        let cookie_request_with_method = |method: axum::http::Method, path: &str| Request::builder()
            .method(method).uri(path).header(COOKIE, "vesper_session=expired")
            .body(Body::empty()).unwrap();
        for path in ["/", "/assets/app.js", "/api/auth/profiles"] {
            assert_eq!(app.clone().oneshot(cookie_request_with_method(axum::http::Method::GET, path)).await.unwrap().status(), StatusCode::OK, "public path with expired session: {path}");
        }
        for path in ["/api/auth/login", "/api/auth/profiles"] {
            assert_eq!(app.clone().oneshot(cookie_request_with_method(axum::http::Method::POST, path)).await.unwrap().status(), StatusCode::OK, "login path with expired session: {path}");
        }
        assert_eq!(app.clone().oneshot(request("bad", "/api/ai-chat/chats")).await.unwrap().status(), StatusCode::UNAUTHORIZED);
        assert_eq!(app.clone().oneshot(cookie_request("bad", "/api/ai-chat/chats")).await.unwrap().status(), StatusCode::UNAUTHORIZED);
        assert_eq!(app.clone().oneshot(request(&a.token, "/api/ai-chat/chats")).await.unwrap().status(), StatusCode::FORBIDDEN);
        sqlx::query("INSERT INTO mobile_capabilities (session_id, user_id, capability, granted_at) VALUES (?, 1, 'chat.read', 0)")
            .bind(&a.id).execute(&db.pool).await.unwrap();
        assert_eq!(app.clone().oneshot(request(&a.token, "/api/ai-chat/chats")).await.unwrap().status(), StatusCode::OK);
        assert_eq!(app.clone().oneshot(cookie_request(&a.token, "/api/ai-chat/chats")).await.unwrap().status(), StatusCode::OK);
        assert_eq!(app.clone().oneshot(request(&b.token, "/api/ai-chat/chats")).await.unwrap().status(), StatusCode::FORBIDDEN);
        assert_eq!(app.clone().oneshot(request(&a.token, "/api/terminal")).await.unwrap().status(), StatusCode::FORBIDDEN);
        assert_eq!(app.clone().oneshot(cookie_request(&a.token, "/api/terminal")).await.unwrap().status(), StatusCode::FORBIDDEN);
        assert_eq!(app.clone().oneshot(request(&a.token, "/api/auth/me")).await.unwrap().status(), StatusCode::OK);
        sessions::revoke(&db.pool, &a.id).await.unwrap();
        assert_eq!(app.clone().oneshot(request(&a.token, "/api/ai-chat/chats")).await.unwrap().status(), StatusCode::UNAUTHORIZED);
        assert_eq!(app.clone().oneshot(cookie_request(&a.token, "/api/ai-chat/chats")).await.unwrap().status(), StatusCode::UNAUTHORIZED);
        db.close().await;
    }
}
