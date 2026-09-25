// /api/events: Server-Sent Events with the caller's live events (hub).
// SSE, not a WebSocket: one-way, reconnects by itself in the browser
// (EventSource) and carries the session cookie.
use std::convert::Infallible;
use std::time::Duration;

use axum::extract::State;
use axum::http::HeaderMap;
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::routing::get;
use axum::Router;
use futures_util::Stream;
use tokio::sync::broadcast::error::RecvError;

use super::{websocket_origin_ok, ApiError};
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
    if !LOGIN_CLIENTS.contains(&caller.client.as_str()) || !websocket_origin_ok(&headers) {
        return Err(AuthError::Forbidden.into());
    }
    let stream = futures_util::stream::unfold(state.hub.subscribe(caller.user_id), |mut rx| async move {
        let data = match rx.recv().await {
            Ok(event) => event.to_string(),
            // Missed events: the client reloads from the DB.
            Err(RecvError::Lagged(_)) => r#"{"type":"lagged"}"#.to_string(),
            Err(RecvError::Closed) => return None,
        };
        Some((Ok(Event::default().data(data)), rx))
    });
    // A first byte right away: proxies (Vite's dev proxy) hold the headers
    // until the body starts, so EventSource would not open until the first
    // keep-alive and events published meanwhile would be lost.
    let ready = futures_util::stream::once(async { Ok(Event::default().comment("ready")) });
    let stream = futures_util::StreamExt::chain(ready, stream);
    Ok(Sse::new(stream).keep_alive(KeepAlive::new().interval(Duration::from_secs(20))))
}
