// terminal tab. Mirror of ui/src/modules/terminal/. Built on the PTY engine
// module crate/src/terminal (like ai_chat/chat is built on pi).
// One WebSocket, /api/terminal/ws; live sessions in the server per user,
// each recorded in `terminal_sessions` (docs/handoff-claude.md §11 terminal).
//
// Client -> server (request_id? is echoed in the reply):
//   {"type":"list"} {"type":"health"}
//   {"type":"create","cols"?,"rows"?,"title"?,"mission"?,"next_action"?}
//                                            -> created (+ attached to this socket)
//   {"type":"attach","session_id"}           -> attached (with scrollback)
//   {"type":"detach","session_id"}
//   {"type":"input","session_id","data"}
//   {"type":"resize","session_id","cols","rows"}
//   {"type":"update","session_id","title","mission"?,"next_action"?}
//                                            -> session_updated, to every attached socket
//   {"type":"close","session_id"}            -> closed, to every attached socket
//   {"type":"history","limit"?}              -> history {sessions: records, newest first}
//   {"type":"restore","record_id","cols"?,"rows"?}
//                                            -> created (new session, parent_id = record)
// Server -> client:
//   list {sessions} · health {shell,platform,sessions} · created / attached
//   {session, output} · output {session_id,data} · exit {session_id,exit_code}
//   · session_updated {session} · closed {session_id} · history {sessions}
//   · lagged {session_id} (attach again) · error {error}

pub mod sessions;

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::State;
use axum::http::HeaderMap;
use axum::response::Response;
use axum::routing::get;
use axum::{Extension, Router};
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::{json, Value};
use tokio::sync::{broadcast, mpsc};
use tokio::task::JoinHandle;

use crate::api::{websocket_origin_ok, ApiError};
use crate::core::approvals::ApprovalError;
use crate::core::auth::AuthError;
use crate::core::paths;
use crate::core::permissions::{self, Request as PermissionRequest};
use crate::core::sessions::Caller;
use crate::features::Feature;
use crate::state::AppState;
use crate::terminal::{default_shell, Spawn};
use sessions::{Event, Meta, Registry, TermSession, TerminalError};

// Only a person's own app clients; each new shell also passes the
// permission resolver (`authorize`). Widen (vscode) with a higher risk.
pub const WS_CLIENTS: [&str; 2] = ["app", "sidebar"];
const MAX_INPUT_BYTES: usize = 64 * 1024;
const OUTBOX: usize = 1024;

pub struct TerminalFeature {
    registry: Arc<Registry>,
}

impl TerminalFeature {
    pub fn new() -> Self {
        Self {
            registry: sessions::registry().clone(),
        }
    }
}

impl Feature for TerminalFeature {
    fn id(&self) -> &'static str {
        "terminal"
    }

    fn routes(&self) -> Router<AppState> {
        Router::new()
            .route("/terminal/ws", get(ws))
            .layer(Extension(self.registry.clone()))
    }
}

async fn ws(
    State(state): State<AppState>,
    Extension(registry): Extension<Arc<Registry>>,
    caller: Caller,
    headers: HeaderMap,
    upgrade: WebSocketUpgrade,
) -> Result<Response, ApiError> {
    if !WS_CLIENTS.contains(&caller.client.as_str()) || !websocket_origin_ok(&headers) {
        return Err(AuthError::Forbidden.into());
    }
    Ok(upgrade.on_upgrade(move |socket| serve(state, registry, caller, socket)))
}

#[derive(Deserialize)]
struct Request {
    #[serde(default)]
    request_id: Value,
    #[serde(flatten)]
    body: ClientMessage,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum ClientMessage {
    List,
    Health,
    Create {
        cols: Option<u16>,
        rows: Option<u16>,
        #[serde(default)]
        title: String,
        #[serde(default)]
        mission: String,
        #[serde(default)]
        next_action: String,
    },
    Attach {
        session_id: String,
    },
    Update {
        session_id: String,
        title: String,
        #[serde(default)]
        mission: String,
        #[serde(default)]
        next_action: String,
    },
    History {
        limit: Option<i64>,
    },
    Restore {
        record_id: String,
        cols: Option<u16>,
        rows: Option<u16>,
    },
    Detach {
        session_id: String,
    },
    Input {
        session_id: String,
        data: String,
    },
    Resize {
        session_id: String,
        cols: u16,
        rows: u16,
    },
    Close {
        session_id: String,
    },
}

fn clamp_size(value: Option<u16>, default: u16) -> u16 {
    value.unwrap_or(default).clamp(2, 1000)
}

async fn serve(state: AppState, registry: Arc<Registry>, caller: Caller, socket: WebSocket) {
    let (mut sink, mut stream) = socket.split();
    let (outbox, mut rx) = mpsc::channel::<Value>(OUTBOX);
    let writer = tokio::spawn(async move {
        while let Some(message) = rx.recv().await {
            if sink.send(Message::Text(message.to_string())).await.is_err() {
                break;
            }
        }
    });
    let user = caller.user_id;
    let mut attached: HashMap<String, JoinHandle<()>> = HashMap::new();
    // New shells may wait for a permission answer: they spawn off the loop
    // and come back here to be attached, so other sessions keep flowing.
    let (spawned_tx, mut spawned_rx) =
        mpsc::channel::<(Value, Result<Arc<TermSession>, TerminalError>)>(8);

    loop {
        let (request_id, reply) = tokio::select! {
            Some((request_id, spawned)) = spawned_rx.recv() => {
                (request_id, spawned.map(|session| Some(attach(&session, "created", &mut attached, &outbox))))
            }
            message = stream.next() => {
                let text = match message {
                    Some(Ok(Message::Text(text))) => text,
                    Some(Ok(Message::Close(_)) | Err(_)) | None => break,
                    Some(Ok(_)) => continue,
                };
                let Ok(Request { request_id, body }) = serde_json::from_str::<Request>(&text) else {
                    let _ = outbox.send(json!({ "type": "error", "error": "ws.bad_message" })).await;
                    continue;
                };
                let reply = match body {
                    ClientMessage::List => {
                        Ok(Some(json!({ "type": "list", "sessions": registry.list(user).iter().map(|s| s.info()).collect::<Vec<_>>() })))
                    }
                    ClientMessage::Health => Ok(Some(json!({
                        "type": "health", "shell": default_shell(), "platform": std::env::consts::OS,
                        "sessions": registry.list(user).len(),
                    }))),
                    ClientMessage::Create { cols, rows, title, mission, next_action } => {
                        let meta = Meta { title, mission, next_action, parent_id: None };
                        let (state, registry, caller, done) = (state.clone(), registry.clone(), caller.clone(), spawned_tx.clone());
                        tokio::spawn(async move {
                            let spawned = match authorize(&state, &caller).await {
                                Ok(cwd) => create(&state, &registry, caller.user_id, cwd, cols, rows, meta).await,
                                Err(err) => Err(err),
                            };
                            let _ = done.send((request_id, spawned)).await;
                        });
                        continue;
                    }
                    ClientMessage::Restore { record_id, cols, rows } => {
                        let (state, registry, caller, done) = (state.clone(), registry.clone(), caller.clone(), spawned_tx.clone());
                        tokio::spawn(async move {
                            let spawned = match authorize(&state, &caller).await {
                                Ok(cwd) => {
                                    registry
                                        .restore(&state.db, caller.user_id, &record_id, &cwd, clamp_size(cols, 80), clamp_size(rows, 24), default_shell())
                                        .await
                                }
                                Err(err) => Err(err),
                            };
                            let _ = done.send((request_id, spawned)).await;
                        });
                        continue;
                    }
                    ClientMessage::Update { session_id, title, mission, next_action } => registry
                        .update(&state.db, user, &session_id, Meta { title, mission, next_action, parent_id: None })
                        .await
                        .map(|_| None),
                    ClientMessage::History { limit } => sessions::history(&state.db, user, limit.unwrap_or(30))
                        .await
                        .map(|records| Some(json!({ "type": "history", "sessions": records })))
                        .map_err(TerminalError::from),
                    ClientMessage::Attach { session_id } => {
                        registry.get(user, &session_id).map(|session| Some(attach(&session, "attached", &mut attached, &outbox)))
                    }
                    ClientMessage::Detach { session_id } => {
                        if let Some(forward) = attached.remove(&session_id) {
                            forward.abort();
                        }
                        Ok(None)
                    }
                    ClientMessage::Input { session_id, data } if data.len() <= MAX_INPUT_BYTES => registry
                        .get(user, &session_id)
                        .and_then(|s| s.write(&data).map_err(TerminalError::Io))
                        .map(|_| None),
                    ClientMessage::Input { .. } => Err(TerminalError::Io("input too large".into())),
                    ClientMessage::Resize { session_id, cols, rows } => registry
                        .get(user, &session_id)
                        .and_then(|s| s.resize(clamp_size(Some(cols), 80), clamp_size(Some(rows), 24)).map_err(TerminalError::Io))
                        .map(|_| None),
                    ClientMessage::Close { session_id } => registry.close(user, &session_id).map(|_| None),
                };
                (request_id, reply)
            }
        };
        let message = match reply {
            Ok(Some(message)) => message,
            Ok(None) => continue,
            Err(err) => error_json(&err),
        };
        let mut message = message;
        if !request_id.is_null() {
            message["request_id"] = request_id;
        }
        let _ = outbox.send(message).await;
    }
    // Sessions outlive the socket: only this socket's forwarding stops.
    for forward in attached.into_values() {
        forward.abort();
    }
    drop(outbox);
    let _ = writer.await;
}

async fn workspace(state: &AppState, user: i64) -> Result<std::path::PathBuf, TerminalError> {
    paths::user_workspace(&state.db, &paths::data_dir(), user)
        .await
        .map_err(|e| TerminalError::Io(e.to_string()))?
        .ok_or(TerminalError::NotFound)
}

/// A shell is the OS user: opening one goes through the permission system
/// (scope `tool`, target `terminal`, resource = where it starts). Low risk
/// because only a person's own app clients reach this socket; a rule can
/// still make it ask or deny. Returns the cwd.
async fn authorize(state: &AppState, caller: &Caller) -> Result<PathBuf, TerminalError> {
    let cwd = workspace(state, caller.user_id).await?;
    let req = PermissionRequest {
        user_id: caller.user_id,
        scope: "tool".into(),
        target: "terminal".into(),
        resource: cwd.display().to_string(),
        client: caller.client.clone(),
        chat_id: None,
        risk: "low".into(),
    };
    if permissions::check_and_wait(&state.db, &state.hub, &req, &caller.session_id).await? {
        Ok(cwd)
    } else {
        Err(TerminalError::PermissionDenied)
    }
}

async fn create(
    state: &AppState,
    registry: &Registry,
    user: i64,
    cwd: PathBuf,
    cols: Option<u16>,
    rows: Option<u16>,
    meta: Meta,
) -> Result<Arc<TermSession>, TerminalError> {
    let spec = Spawn {
        shell: default_shell(),
        cwd,
        cols: clamp_size(cols, 80),
        rows: clamp_size(rows, 24),
    };
    registry.create(&state.db, user, spec, meta).await
}

/// Snapshot + subscribe, then stream this session to the socket.
fn attach(
    session: &Arc<TermSession>,
    kind: &str,
    attached: &mut HashMap<String, JoinHandle<()>>,
    outbox: &mpsc::Sender<Value>,
) -> Value {
    let (output, events) = session.attach();
    let forward = tokio::spawn(forward(events, session.clone(), outbox.clone()));
    if let Some(old) = attached.insert(session.id.clone(), forward) {
        old.abort();
    }
    json!({ "type": kind, "session": session.info(), "output": output })
}

async fn forward(
    mut events: broadcast::Receiver<Event>,
    session: Arc<TermSession>,
    outbox: mpsc::Sender<Value>,
) {
    let session_id = session.id.clone();
    loop {
        let message = match events.recv().await {
            Ok(Event::Output(data)) => {
                json!({ "type": "output", "session_id": session_id, "data": data })
            }
            Ok(Event::Exit(code)) => {
                json!({ "type": "exit", "session_id": session_id, "exit_code": code })
            }
            Ok(Event::Updated) => json!({ "type": "session_updated", "session": session.info() }),
            Ok(Event::Closed) | Err(broadcast::error::RecvError::Closed) => {
                let _ = outbox
                    .send(json!({ "type": "closed", "session_id": session_id }))
                    .await;
                break;
            }
            Err(broadcast::error::RecvError::Lagged(_)) => {
                json!({ "type": "lagged", "session_id": session_id })
            }
        };
        if outbox.send(message).await.is_err() {
            break;
        }
    }
}

fn error_json(err: &TerminalError) -> Value {
    if let TerminalError::Db(db) | TerminalError::Approval(ApprovalError::Db(db)) = err {
        tracing::error!("terminal: {db}");
        return json!({ "type": "error", "error": "internal" });
    }
    let message = err.to_string();
    match message.split_once(": ") {
        Some((code, detail)) => json!({ "type": "error", "error": code, "detail": detail }),
        None => json!({ "type": "error", "error": message }),
    }
}
