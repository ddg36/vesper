// /api/events: Server-Sent Events with the caller's live events (hub).
// SSE, not a WebSocket: one-way, reconnects by itself in the browser
// (EventSource) and carries the session cookie.
use std::convert::Infallible;
use std::time::Duration;

use axum::extract::State;
use axum::http::{HeaderMap, Method};
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::routing::get;
use axum::Router;
use futures_util::Stream;
use tokio::sync::broadcast::error::RecvError;

use super::{pc_policy, websocket_origin_ok, ApiError};
use crate::core::auth::{AuthError, LOGIN_CLIENTS};
use crate::core::sessions::Caller;
use crate::state::AppState;

pub fn routes() -> Router<AppState> {
    Router::new().route("/events", get(events))
}

async fn events(
    State(state): State<AppState>,
    caller: Caller,
    headers: HeaderMap,
) -> Result<Sse<impl Stream<Item = Result<Event, Infallible>>>, ApiError> {
    if !websocket_origin_ok(&headers) ||
        !(LOGIN_CLIENTS.contains(&caller.client.as_str()) || caller.client == "mobile") {
        return Err(AuthError::Forbidden.into());
    }
    if caller.client == "mobile" && !pc_policy::authorized(
        &state.db, &caller, &Method::GET, "/api/events"
    ).await? {
        return Err(AuthError::Forbidden.into());
    }
    let stream = futures_util::stream::unfold(
        (state.hub.subscribe(caller.user_id), state.db.clone(), caller),
        |(mut rx, db, caller)| async move {
            loop {
                let data = tokio::select! {
                    event = rx.recv() => match event {
                        Ok(event) => Some(event.to_string()),
                        // Missed events: the client reloads authoritative state.
                        Err(RecvError::Lagged(_)) => Some(r#"{"type":"lagged"}"#.to_string()),
                        Err(RecvError::Closed) => return None,
                    },
                    _ = tokio::time::sleep(Duration::from_secs(2)), if caller.client == "mobile" => None,
                };
                if caller.client == "mobile" && !pc_policy::authorized(
                    &db, &caller, &Method::GET, "/api/events"
                ).await.unwrap_or(false) {
                    return None;
                }
                if let Some(data) = data {
                    return Some((Ok(Event::default().data(data)), (rx, db, caller)));
                }
            }
        });
    // A first byte right away: proxies (Vite's dev proxy) hold the headers
    // until the body starts, so EventSource would not open until the first
    // keep-alive and events published meanwhile would be lost.
    let ready = futures_util::stream::once(async { Ok(Event::default().comment("ready")) });
    let stream = futures_util::StreamExt::chain(ready, stream);
    Ok(Sse::new(stream).keep_alive(KeepAlive::new().interval(Duration::from_secs(20))))
}

#[cfg(test)]
mod mobile_event_tests {
    use super::*;
    use axum::body::Body;
    use axum::http::{Request, StatusCode};
    use futures_util::StreamExt;
    use serde_json::json;
    use std::sync::Arc;
    use tower::ServiceExt;

    #[tokio::test]
    async fn mobile_events_require_grant_are_user_scoped_and_end_after_revocation() {
        let db = crate::db::testing::TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (70, 'alpha', 0), (71, 'beta', 0)").await;
        let a = crate::core::sessions::create(&db.pool, 70, "mobile", None, None).await.unwrap();
        let hub: Arc<crate::core::hub::Hub> = Default::default();
        let state = AppState {
            db: db.pool.clone(),
            pi: Arc::new(crate::pi::PiManager::new(db.pool.clone(),
                std::env::temp_dir(), std::env::temp_dir(), hub.clone())),
            system_token_hash: Arc::from("unused"), hub: hub.clone(),
        };
        let app = routes().with_state(state);
        let request = |token: Option<&str>| {
            let mut builder = Request::builder().uri("/events");
            if let Some(token) = token { builder = builder.header("authorization", format!("Bearer {token}")); }
            builder.body(Body::empty()).unwrap()
        };
        assert_eq!(app.clone().oneshot(request(None)).await.unwrap().status(), StatusCode::UNAUTHORIZED);
        assert_eq!(app.clone().oneshot(request(Some(&a.token))).await.unwrap().status(), StatusCode::FORBIDDEN);
        sqlx::query("INSERT INTO mobile_capabilities (session_id, user_id, capability, granted_at) VALUES (?, 70, 'events.read', 0)")
            .bind(&a.id).execute(&db.pool).await.unwrap();
        let response = app.clone().oneshot(request(Some(&a.token))).await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let mut stream = response.into_body().into_data_stream();
        let _ready = tokio::time::timeout(Duration::from_secs(2), stream.next()).await.unwrap().unwrap().unwrap();
        hub.publish(71, json!({ "type": "foreign_event" }));
        assert!(tokio::time::timeout(Duration::from_millis(150), stream.next()).await.is_err(),
            "another user's events must never appear here");
        hub.publish(70, json!({ "type": "own_event" }));
        let own = tokio::time::timeout(Duration::from_secs(2), stream.next()).await.unwrap().unwrap().unwrap();
        assert!(String::from_utf8_lossy(&own).contains("own_event"));
        crate::core::sessions::revoke(&db.pool, &a.id).await.unwrap();
        assert!(tokio::time::timeout(Duration::from_secs(5), stream.next()).await.unwrap().is_none(),
            "existing SSE response must terminate after revocation");
        assert_eq!(app.oneshot(request(Some(&a.token))).await.unwrap().status(), StatusCode::UNAUTHORIZED);
        db.close().await;
    }
}
