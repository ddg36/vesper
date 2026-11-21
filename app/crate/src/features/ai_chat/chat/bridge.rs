// Pi bridge: chat lanes <-> the user's WebSocket clients.
//
// Unlike Aurora's bridge, vesper does not translate Pi events: they reach the
// UI as `{"type":"pi_event","chat_id","event"}` with Pi's own schema (Pi docs
// json.md / rpc-extension-ui.md), so a new Pi event needs no backend change.
//
// Client -> server:
//   {"type":"attach","chat_id"}   load the chat's Pi session, start streaming
//   {"type":"detach","chat_id"}
//   {"type":"pi","chat_id","request_id"?,"command":{...}}
//       any method listed in `pi_operations` (channel `rpc`, or `extension`
//       = run by vesper's Pi extension, e.g. {"type":"auth","operation":
//       "login"|"logout"|"list","provider","authType"}), plus
//       `extension_ui_response` to answer a dialog, and three the lane
//       answers itself: `kill` (/quit), `pulse` (the chat's clock, never
//       wakes Pi: Lane::pulse) and `touch` (keep it awake; returns the pulse)
// Server -> client:
//   {"type":"attached","chat_id","state","dialogs"}
//   {"type":"pi_event","chat_id","event"}
//   {"type":"pi_response","chat_id","request_id","ok","data"|"error"}
//   {"type":"lagged","chat_id","missed"}   refetch state, events were dropped
//   {"type":"error","chat_id"?,"error","detail"?}

use std::collections::HashMap;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::State;
use axum::http::{HeaderMap, Method};
use axum::response::Response;
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::SqlitePool;
use tokio::sync::{broadcast, mpsc};
use tokio::task::JoinHandle;

use crate::api::{pc_policy, websocket_origin_ok, ApiError};
use crate::core::approvals::ApprovalError;
use crate::core::auth::AuthError;
use crate::core::notifications::{self, NewNotification};
use crate::core::permissions::{self, Request};
use crate::core::sessions::Caller;
use crate::core::{chats, paths};
use crate::pi::control::{self, ControlError};
use crate::pi::{Lane, LaneError, PiError, DEFAULT_TIMEOUT};
use crate::state::AppState;

/// People's clients. `pi` never drives lanes; extension and mcp get their
/// own channels in later phases.
pub const WS_CLIENTS: [&str; 4] = ["app", "sidebar", "vscode", "mobile"];
const SESSION_CHANGING: [&str; 4] = ["new_session", "switch_session", "fork", "clone"];
// ponytail: one generous deadline for every forwarded command (bash and
// compact can be slow); per-method deadlines if a client needs them.
const COMMAND_TIMEOUT: Duration = Duration::from_secs(600);
const OUTBOX: usize = 256;

#[derive(thiserror::Error, Debug)]
pub enum BridgeError {
    #[error("chat.not_found")]
    ChatNotFound,
    #[error("chat.not_attached")]
    NotAttached,
    #[error("pi.operation_not_allowed: {0}")]
    NotAllowed(String),
    #[error("pi.session_outside_agent_dir")]
    SessionOutsideAgentDir,
    #[error("pi.session_switch_cancelled")]
    SwitchCancelled,
    #[error("pi.extension_missing")]
    ExtensionMissing,
    #[error("pi.control_no_reply")]
    NoControlReply,
    /// The extension's own stable code (e.g. `auth.cancelled`).
    #[error("{0}")]
    Control(String),
    #[error("permission.denied")]
    PermissionDenied,
    #[error(transparent)]
    Approval(#[from] ApprovalError),
    #[error(transparent)]
    Lane(#[from] LaneError),
    #[error(transparent)]
    Pi(#[from] PiError),
    #[error(transparent)]
    Db(#[from] sqlx::Error),
}

impl From<ControlError> for BridgeError {
    fn from(err: ControlError) -> Self {
        match err {
            ControlError::ExtensionMissing => Self::ExtensionMissing,
            ControlError::NoReply => Self::NoControlReply,
            ControlError::Control(code) => Self::Control(code),
            ControlError::Pi(err) => Self::Pi(err),
        }
    }
}

impl From<BridgeError> for crate::api::ApiError {
    fn from(err: BridgeError) -> Self {
        use axum::http::StatusCode;
        match err {
            BridgeError::Db(_)
            | BridgeError::Approval(ApprovalError::Db(_))
            | BridgeError::Lane(LaneError::Db(_) | LaneError::Io(_)) => Self::internal(err),
            BridgeError::ChatNotFound => Self::new(StatusCode::NOT_FOUND, err.to_string()),
            _ => Self::new(StatusCode::BAD_GATEWAY, err.to_string()),
        }
    }
}

impl BridgeError {
    fn to_json(&self) -> Value {
        if matches!(
            self,
            Self::Db(_)
                | Self::Approval(ApprovalError::Db(_))
                | Self::Lane(LaneError::Db(_) | LaneError::Io(_))
        ) {
            tracing::error!("bridge: {self}");
            return json!({ "error": "internal" });
        }
        let message = self.to_string();
        match message.split_once(": ") {
            Some((code, detail)) => json!({ "error": code, "detail": detail }),
            None => json!({ "error": message }),
        }
    }
}

/// Makes the lane's Pi run the chat's session and returns Pi's state. A
/// respawned process starts on a fresh session, so the chat's file is
/// switched back in once per process generation.
pub async fn ensure_session(
    db: &SqlitePool,
    lane: &Lane,
    chat_id: &str,
    agent_dir: &Path,
) -> Result<Value, BridgeError> {
    let mut bound = lane.bound_generation.lock().await;
    let state = lane
        .process
        .request(json!({ "type": "get_state" }), DEFAULT_TIMEOUT)
        .await?;
    let generation = lane.process.generation();
    if *bound == generation {
        return Ok(state);
    }
    let saved = chats::session_path(db, lane.user_id, chat_id, agent_dir)
        .await?
        .filter(|p| p.is_file());
    let state = match saved {
        Some(path) if state["sessionFile"].as_str() != Some(&path.display().to_string()) => {
            let switched = lane
                .process
                .request(
                    json!({ "type": "switch_session", "sessionPath": path }),
                    DEFAULT_TIMEOUT,
                )
                .await?;
            if switched["cancelled"] == true {
                return Err(BridgeError::SwitchCancelled);
            }
            lane.process
                .request(json!({ "type": "get_state" }), DEFAULT_TIMEOUT)
                .await?
        }
        _ => state,
    };
    // A session file that does not exist yet (nothing sent) is bound too:
    // Pi writes it on the first message.
    if let Some(file) = state["sessionFile"].as_str() {
        chats::bind_session(db, lane.user_id, chat_id, agent_dir, Path::new(file)).await?;
    }
    *bound = generation;
    Ok(state)
}

/// Before a command: a Pi that died (crash, trust restart, reaper) respawns
/// on a fresh session, so the chat's session is switched back in first.
async fn ensure_bound(
    db: &SqlitePool,
    lane: &Lane,
    chat_id: &str,
    agent_dir: &Path,
) -> Result<(), BridgeError> {
    if lane.process.is_alive().await
        && *lane.bound_generation.lock().await == lane.process.generation()
    {
        return Ok(());
    }
    ensure_session(db, lane, chat_id, agent_dir).await.map(drop)
}

/// Runs one client command on an attached chat's lane.
pub async fn run_command(
    db: &SqlitePool,
    lane: &Lane,
    chat_id: &str,
    agent_dir: &Path,
    mut command: Value,
) -> Result<Value, BridgeError> {
    let method = command["type"].as_str().unwrap_or_default().to_owned();
    lane.touch();
    if method == "extension_ui_response" {
        // "Always / never in this chat" on a confirm: the next identical one
        // is answered by the lane (pi::watch_lane).
        let remember =
            command.as_object_mut().and_then(|c| c.remove("remember")) == Some(json!(true));
        let dialog = lane.dialog(command["id"].as_str().unwrap_or_default());
        if let Some(dialog) = dialog.filter(|d| remember && d["method"] == "confirm") {
            let req = permissions::confirm_request(lane.user_id, Some(chat_id), &dialog);
            permissions::remember(db, &req, command["confirmed"] == true).await?;
        }
        lane.process.send(&command).await?;
        lane.process
            .emit(json!({ "type": "vesper_dialog_closed", "id": command["id"] }));
        return Ok(Value::Null);
    }
    let channel: Option<(String,)> = sqlx::query_as(
        "SELECT channel FROM pi_operations WHERE method = ? AND channel IN ('rpc', 'extension')",
    )
    .bind(&method)
    .fetch_optional(db)
    .await?;
    let Some((channel,)) = channel.filter(|_| command.is_object()) else {
        return Err(BridgeError::NotAllowed(method));
    };
    ensure_bound(db, lane, chat_id, agent_dir).await?;
    if channel == "extension" {
        let data = run_control(lane, &method, command).await?;
        if method == "reload" {
            lane.mark_reloaded();
        }
        return Ok(data);
    }
    // Pi runs as the same OS user for everyone: never let one user load
    // another user's session file.
    if method == "switch_session"
        && !inside(
            agent_dir,
            command["sessionPath"].as_str().unwrap_or_default(),
        )
    {
        return Err(BridgeError::SessionOutsideAgentDir);
    }
    // vesper owns request ids (a client id could collide with a pending one).
    command.as_object_mut().expect("checked").remove("id");
    let data = lane.process.request(command, COMMAND_TIMEOUT).await?;
    if SESSION_CHANGING.contains(&method.as_str()) && data["cancelled"] != true {
        let state = lane
            .process
            .request(json!({ "type": "get_state" }), DEFAULT_TIMEOUT)
            .await?;
        if let Some(file) = state["sessionFile"].as_str() {
            chats::bind_session(db, lane.user_id, chat_id, agent_dir, Path::new(file)).await?;
        }
    }
    Ok(data)
}

/// Pi decides project trust only at startup, and every lane of a user shares
/// the workspace: after a change, all of them restart (a newly trusted
/// project's extensions load, a revoked one's stop running).
fn changes_project_trust(method: &str, command: &Value) -> bool {
    (method == "trust" && command.get("decision").is_some())
        || (method == "preferences" && command["change"]["id"] == "default-project-trust")
}

async fn run_control(lane: &Lane, action: &str, command: Value) -> Result<Value, BridgeError> {
    Ok(control::run(lane, action, command, COMMAND_TIMEOUT).await?)
}

/// What a person's client asks Pi to run directly (shell, package installs,
/// exports to a path) goes through the same permission system as Pi's own
/// tools: scope `pi`, the client as caller. Waits while the person decides.
async fn authorize(
    state: &AppState,
    caller: &Caller,
    chat_id: &str,
    command: &Value,
) -> Result<(), BridgeError> {
    let method = command["type"].as_str().unwrap_or_default();
    if caller.client == "mobile" {
        if method != "prompt" || !pc_policy::authorized_capability(
            &state.db, caller, pc_policy::Capability::ChatSend
        ).await.map_err(LaneError::from)? {
            return Err(BridgeError::PermissionDenied);
        }
        // Capability is necessary but never sufficient: a PC owner's explicit
        // deny wins, and an undecided action requires the normal approval.
        let req = Request {
            user_id: caller.user_id,
            scope: "pi".into(),
            target: "mobile.chat.send".into(),
            resource: chat_id.to_owned(),
            client: "mobile".into(),
            chat_id: Some(chat_id.to_owned()),
            risk: "medium".into(),
        };
        if !permissions::check_and_wait(&state.db, &state.hub, &req, &caller.session_id).await?
            || !pc_policy::authorized_capability(&state.db, caller, pc_policy::Capability::ChatSend)
                .await.map_err(LaneError::from)? {
            return Err(BridgeError::PermissionDenied);
        }
    }
    let workspace = paths::workspace(&state.db, &paths::data_dir(), caller.user_id, Some(chat_id))
        .await
        .map_err(LaneError::from)?
        .ok_or(BridgeError::PermissionDenied)?;
    let Some((target, risk, resource)) =
        permissions::client_command_risk(method, command, &workspace)
    else {
        return Ok(());
    };
    let req = Request {
        user_id: caller.user_id,
        scope: "pi".into(),
        target,
        resource,
        client: caller.client.clone(),
        chat_id: Some(chat_id.to_owned()),
        risk: risk.into(),
    };
    if permissions::check_and_wait(&state.db, &state.hub, &req, &caller.session_id).await? {
        Ok(())
    } else {
        Err(BridgeError::PermissionDenied)
    }
}

fn inside(dir: &Path, path: &str) -> bool {
    match (dir.canonicalize(), Path::new(path).canonicalize()) {
        (Ok(dir), Ok(path)) => path.starts_with(dir),
        _ => false,
    }
}

pub async fn ws(
    State(state): State<AppState>,
    caller: Caller,
    headers: HeaderMap,
    upgrade: WebSocketUpgrade,
) -> Result<Response, ApiError> {
    if !WS_CLIENTS.contains(&caller.client.as_str()) {
        return Err(AuthError::Forbidden.into());
    }
    if caller.client == "mobile" && !pc_policy::authorized(
        &state.db, &caller, &Method::GET, "/api/ai-chat/ws"
    ).await? {
        return Err(AuthError::Forbidden.into());
    }
    if !websocket_origin_ok(&headers) {
        return Err(AuthError::Forbidden.into());
    }
    Ok(upgrade.on_upgrade(move |socket| serve(state, caller, socket)))
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum ClientMessage {
    Attach {
        chat_id: String,
    },
    Detach {
        chat_id: String,
    },
    Pi {
        chat_id: String,
        request_id: Option<Value>,
        command: Value,
    },
}

async fn serve(state: AppState, caller: Caller, socket: WebSocket) {
    let (mut sink, mut stream) = socket.split();
    let (outbox, mut rx) = mpsc::channel::<Value>(OUTBOX);
    let writer = tokio::spawn(async move {
        while let Some(message) = rx.recv().await {
            if sink.send(Message::Text(message.to_string())).await.is_err() {
                break;
            }
        }
    });
    let agent_dir = state.pi.agent_dir();
    let mut attached: HashMap<String, (Arc<Lane>, JoinHandle<()>)> = HashMap::new();

    let mut session_poll = tokio::time::interval(Duration::from_secs(2));
    loop {
        let incoming = tokio::select! {
            incoming = stream.next() => incoming,
            _ = session_poll.tick(), if caller.client == "mobile" => {
                if !pc_policy::authorized(&state.db, &caller, &Method::GET, "/api/ai-chat/ws")
                    .await.unwrap_or(false) {
                    break;
                }
                continue;
            }
        };
        let Some(Ok(message)) = incoming else { break; };
        let text = match message {
            Message::Text(text) => text,
            Message::Close(_) => break,
            _ => continue,
        };
        let Ok(message) = serde_json::from_str::<ClientMessage>(&text) else {
            let _ = outbox
                .send(json!({ "type": "error", "error": "ws.bad_message" }))
                .await;
            continue;
        };
        match message {
            // ponytail: attach runs inline, so a cold Pi spawn delays this
            // socket's next message by a few seconds; spawn it if that shows.
            ClientMessage::Attach { chat_id } => {
                // A reattach may be requested after a lagged broadcast. Stop
                // the old forwarder before snapshotting so it cannot deliver
                // the same event both live and in the replay.
                if let Some((_, old)) = attached.remove(&chat_id) {
                    old.abort();
                }
                match attach(&state, &caller, &chat_id, &agent_dir).await {
                    Ok((lane, events, pi_state, replay)) => {
                        let dialogs = lane.open_dialogs();
                        // Send the running turn snapshot BEFORE forwarding new
                        // events. The subscription already buffers anything
                        // produced between snapshot and this message.
                        if outbox.send(json!({ "type": "attached", "chat_id": chat_id,
                            "state": pi_state, "dialogs": dialogs, "replay": replay })).await.is_ok() {
                            let forward = tokio::spawn(forward(events, chat_id.clone(), outbox.clone()));
                            attached.insert(chat_id.clone(), (lane, forward));
                        }
                    }
                    Err(err) => {
                        notify_pi_timeout(&state, &caller, &chat_id, &err).await;
                        let _ = outbox.send(with_type("error", &chat_id, err.to_json())).await;
                    }
                }
            }
            ClientMessage::Detach { chat_id } => {
                if let Some((_, forward)) = attached.remove(&chat_id) {
                    forward.abort();
                }
            }
            ClientMessage::Pi {
                chat_id,
                request_id,
                command,
            } => {
                if caller.client == "mobile" && !matches!(
                    command["type"].as_str(), Some("prompt" | "pulse" | "touch")
                ) {
                    let mut reply = with_type("error", &chat_id, BridgeError::PermissionDenied.to_json());
                    reply["request_id"] = request_id.unwrap_or(Value::Null);
                    let _ = outbox.send(reply).await;
                    continue;
                }
                let Some((lane, _)) = attached.get(&chat_id) else {
                    let mut reply = with_type(
                        "error",
                        &chat_id,
                        BridgeError::NotAttached.to_json(),
                    );
                    // The browser correlates errors by request_id too. Without it,
                    // a command sent before attach remains pending indefinitely.
                    reply["request_id"] = request_id.unwrap_or(Value::Null);
                    let _ = outbox.send(reply).await;
                    continue;
                };
                let (state, caller, lane, agent_dir, outbox) = (
                    state.clone(),
                    caller.clone(),
                    lane.clone(),
                    agent_dir.clone(),
                    outbox.clone(),
                );
                tokio::spawn(async move {
                    let restart = changes_project_trust(
                        command["type"].as_str().unwrap_or_default(),
                        &command,
                    );
                    // `/quit` (pi_operations channel `process`): stop this chat's Pi;
                    // it respawns on the next command with the chat's session.
                    // `pulse` (the chat's clock) and `touch` (keep it awake) never
                    // reach Pi, so asking the clock does not wake a sleeping one.
                    let result = match command["type"].as_str() {
                        Some("kill") => {
                            lane.process.stop().await;
                            Ok(Value::Null)
                        }
                        Some("pulse") => Ok(lane.pulse().await),
                        Some("touch") => {
                            lane.touch();
                            Ok(lane.pulse().await)
                        }
                        _ => match authorize(&state, &caller, &chat_id, &command).await {
                            Ok(()) => {
                                // A message that starts a turn (not one queued while Pi works): the
                                // chat's folder is saved first, to come back to (checkpoints.rs).
                                if command["type"] == "prompt"
                                    && command.get("streamingBehavior").is_none()
                                {
                                    // Used now: it goes to the top of every device's list.
                                    if chats::touch(&state.db, caller.user_id, &chat_id)
                                        .await
                                        .is_ok()
                                    {
                                        state.hub.publish(caller.user_id, json!({ "type": "chats_changed", "chat_id": chat_id, "draft_only": false }));
                                    }
                                    if let Ok(Some(folder)) = paths::workspace(
                                        &state.db,
                                        &paths::data_dir(),
                                        caller.user_id,
                                        Some(&chat_id),
                                    )
                                    .await
                                    {
                                        super::checkpoints::before_turn(
                                            &folder,
                                            &chat_id,
                                            command["message"].as_str().unwrap_or_default(),
                                        )
                                        .await;
                                    }
                                }
                                run_command(&state.db, &lane, &chat_id, &agent_dir, command).await
                            }
                            Err(err) => Err(err),
                        },
                    };
                    if restart && result.is_ok() {
                        state.pi.restart_user(caller.user_id).await;
                    }
                    let reply = match result {
                        Ok(data) => json!({ "ok": true, "data": data }),
                        Err(err) => {
                            notify_pi_timeout(&state, &caller, &chat_id, &err).await;
                            let mut reply = err.to_json();
                            reply["ok"] = json!(false);
                            reply
                        }
                    };
                    let mut reply = with_type("pi_response", &chat_id, reply);
                    reply["request_id"] = request_id.unwrap_or(Value::Null);
                    let _ = outbox.send(reply).await;
                });
            }
        }
    }
    for (_, (_, forward)) in attached {
        forward.abort();
    }
    drop(outbox);
    let _ = writer.await;
}

async fn attach(
    state: &AppState,
    caller: &Caller,
    chat_id: &str,
    agent_dir: &Path,
) -> Result<(Arc<Lane>, broadcast::Receiver<Value>, Value, Vec<Value>), BridgeError> {
    if !chats::owned(&state.db, caller.user_id, chat_id).await? {
        return Err(BridgeError::ChatNotFound);
    }
    let lane = state.pi.lane(caller.user_id, Some(chat_id)).await?;
    let pi_state = ensure_session(&state.db, &lane, chat_id, agent_dir).await?;
    let (events, replay) = lane.process.subscribe_with_replay();
    Ok((lane, events, pi_state, replay))
}

async fn forward(
    mut events: broadcast::Receiver<Value>,
    chat_id: String,
    outbox: mpsc::Sender<Value>,
) {
    loop {
        let message = match events.recv().await {
            Ok(event) => json!({ "type": "pi_event", "chat_id": chat_id, "event": event }),
            Err(broadcast::error::RecvError::Lagged(missed)) => {
                json!({ "type": "lagged", "chat_id": chat_id, "missed": missed })
            }
            Err(broadcast::error::RecvError::Closed) => break,
        };
        if outbox.send(message).await.is_err() {
            break;
        }
    }
}

/// A stalled Pi call is both a dismissible inline error and a durable
/// notification. The latter survives tab switches, HMR and multiple devices;
/// it points at the exact chat and groups repeat timeouts until dismissed.
/// Other command failures are ordinary inline errors, not global alerts.
async fn notify_pi_timeout(state: &AppState, caller: &Caller, chat_id: &str, err: &BridgeError) {
    if !matches!(err, BridgeError::Pi(PiError::Timeout)) {
        return;
    }
    let dedup = format!("pi-timeout:{chat_id}");
    let title: Option<String> = sqlx::query_scalar::<_, Option<String>>(
        "SELECT title FROM chats WHERE id = ? AND user_id = ?",
    )
    .bind(chat_id)
    .bind(caller.user_id)
    .fetch_optional(&state.db)
    .await
    .ok()
    .flatten()
    .flatten()
    .filter(|title| !title.trim().is_empty());
    let params = json!({ "chat": title });
    if let Err(error) = notifications::notify(
        &state.db,
        &state.hub,
        NewNotification {
            user_id: caller.user_id,
            level: "problem",
            kind: "pi",
            message_key: "pi.timeout",
            params,
            fallback_text: "Pi did not answer in time",
            approval_id: None,
            actions: json!([]),
            link: Some(json!({ "view": "ai-chat", "id": chat_id })),
            dedup_key: Some(&dedup),
        },
    )
    .await
    {
        tracing::warn!("could not notify Pi timeout: {error}");
    }
}

fn with_type(kind: &str, chat_id: &str, mut body: Value) -> Value {
    body["type"] = json!(kind);
    body["chat_id"] = json!(chat_id);
    body
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::testing::TestDb;
    use crate::pi::{Launch, PiProcess};

    /// Fake Pi that keeps a current session file like the real one: a fresh
    /// file per process, `switch_session` / `new_session` change it.
    fn fake_pi(agent_dir: &Path) -> Launch {
        let script = r#"
cur="$AGENT/sessions/fresh-$$.jsonl"
while IFS= read -r line; do
  id=$(printf '%s' "$line" | sed -n 's/.*"id":"\([^"]*\)".*/\1/p')
  case "$line" in
    *'"type":"die"'*) exit 3 ;;
    *'"type":"switch_session"'*) cur=$(printf '%s' "$line" | sed -n 's/.*"sessionPath":"\([^"]*\)".*/\1/p')
      printf '{"type":"response","id":"%s","command":"switch_session","success":true,"data":{"cancelled":false}}\n' "$id" ;;
    *'"type":"new_session"'*) cur="$AGENT/sessions/new-$$.jsonl"
      printf '{"type":"response","id":"%s","command":"new_session","success":true,"data":{"cancelled":false}}\n' "$id" ;;
    *'"type":"extension_ui_response"'*) : ;;
    *) printf '{"type":"response","id":"%s","command":"x","success":true,"data":{"sessionFile":"%s"}}\n' "$id" "$cur" ;;
  esac
done"#;
        Launch {
            program: "sh".into(),
            args: vec!["-c".into(), script.into()],
            env: vec![("AGENT".into(), agent_dir.display().to_string())],
            cwd: std::env::temp_dir(),
            extension: false,
        }
    }

    #[tokio::test]
    async fn sessions_follow_the_chat_across_respawns_and_commands() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0)")
            .await;
        let chat = chats::create(&db.pool, 1, "c").await.unwrap();
        let agent = std::env::temp_dir().join(format!("vesper-agent-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(agent.join("sessions")).unwrap();
        let lane = Lane::new(PiProcess::new(fake_pi(&agent)), 1, "s".into());

        let first = ensure_session(&db.pool, &lane, &chat.id, &agent)
            .await
            .unwrap();
        let first = first["sessionFile"].as_str().unwrap().to_owned();
        assert_eq!(
            chats::session_path(&db.pool, 1, &chat.id, &agent)
                .await
                .unwrap()
                .unwrap(),
            Path::new(&first)
        );
        std::fs::write(&first, "").unwrap();

        // A respawned Pi starts fresh; the chat's session is switched back in.
        assert!(lane
            .process
            .request(json!({"type": "die"}), DEFAULT_TIMEOUT)
            .await
            .is_err());
        let again = ensure_session(&db.pool, &lane, &chat.id, &agent)
            .await
            .unwrap();
        assert_eq!(again["sessionFile"], first);
        assert_eq!(lane.process.generation(), 2);

        // Died with no one re-attaching (crash, trust restart): the next
        // command still runs on the chat's session, not a fresh one.
        assert!(lane
            .process
            .request(json!({"type": "die"}), DEFAULT_TIMEOUT)
            .await
            .is_err());
        let state = run_command(
            &db.pool,
            &lane,
            &chat.id,
            &agent,
            json!({"type": "get_state"}),
        )
        .await
        .unwrap();
        assert_eq!(state["sessionFile"], first);

        run_command(
            &db.pool,
            &lane,
            &chat.id,
            &agent,
            json!({"type": "new_session", "id": "mine"}),
        )
        .await
        .unwrap();
        let bound = chats::session_path(&db.pool, 1, &chat.id, &agent)
            .await
            .unwrap()
            .unwrap();
        assert!(bound
            .file_name()
            .unwrap()
            .to_string_lossy()
            .starts_with("new-"));

        let outside = run_command(
            &db.pool,
            &lane,
            &chat.id,
            &agent,
            json!({"type": "switch_session", "sessionPath": "/etc/hostname"}),
        )
        .await;
        assert!(matches!(outside, Err(BridgeError::SessionOutsideAgentDir)));
        let bogus = run_command(&db.pool, &lane, &chat.id, &agent, json!({"type": "rm_rf"})).await;
        assert!(matches!(bogus, Err(BridgeError::NotAllowed(_))));
        let no_extension = run_command(
            &db.pool,
            &lane,
            &chat.id,
            &agent,
            json!({"type": "auth", "operation": "list"}),
        )
        .await;
        assert!(matches!(no_extension, Err(BridgeError::ExtensionMissing)));

        lane.process.stop().await;
        std::fs::remove_dir_all(agent).ok();
        db.close().await;
    }

    /// Real Pi + vesper extension, isolated agent dir.
    /// Run with: cargo test -- --ignored real_pi
    #[tokio::test]
    #[ignore]
    async fn real_pi_lists_auth_providers_through_the_extension() {
        let db = TestDb::new().await;
        let dir = std::env::temp_dir().join(format!("vesper-pi-{}", uuid::Uuid::new_v4()));
        let launch = crate::pi::launch_spec(&dir.join("agent"), std::env::temp_dir(), "test-token")
            .expect("pi installed");
        let lane = Lane::new(PiProcess::new(launch), 1, "s".into());
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0)")
            .await;
        let chat = chats::create(&db.pool, 1, "c").await.unwrap();
        let data = run_command(
            &db.pool,
            &lane,
            &chat.id,
            &dir,
            json!({"type": "auth", "operation": "list"}),
        )
        .await
        .unwrap();
        let providers = data["providers"].as_array().expect("providers");
        assert!(!providers.is_empty(), "{data}");
        assert!(
            providers.iter().all(|p| p["stored"].is_null()),
            "fresh agent dir has no credentials"
        );
        let bad = run_command(
            &db.pool,
            &lane,
            &chat.id,
            &dir,
            json!({"type": "auth", "operation": "nope"}),
        )
        .await;
        assert!(
            matches!(bad, Err(BridgeError::Control(ref code)) if code == "auth.unknown_operation")
        );

        // Login asks for the key through a Pi dialog; cancelling it from the client aborts the login.
        let provider = providers
            .iter()
            .find(|p| p["apiKey"] == true)
            .expect("an api-key provider")["id"]
            .clone();
        let lane = Arc::new(lane);
        let mut events = lane.process.subscribe();
        let (pool, login_lane, login_dir) = (db.pool.clone(), lane.clone(), dir.clone());
        let login = tokio::spawn(async move {
            let command = json!({"type": "auth", "operation": "login", "provider": provider});
            run_command(&pool, &login_lane, "c", &login_dir, command).await
        });
        let dialog = loop {
            let event = tokio::time::timeout(DEFAULT_TIMEOUT, events.recv())
                .await
                .unwrap()
                .unwrap();
            let method = event["method"].as_str().unwrap_or_default();
            if event["type"] == "extension_ui_request"
                && crate::pi::DIALOG_METHODS.contains(&method)
            {
                break event;
            }
        };
        assert_eq!(lane.open_dialogs().len(), 1);
        let answer =
            json!({"type": "extension_ui_response", "id": dialog["id"], "cancelled": true});
        run_command(&db.pool, &lane, &chat.id, &dir, answer)
            .await
            .unwrap();
        let result = login.await.unwrap();
        assert!(
            matches!(result, Err(BridgeError::Control(ref code)) if code == "auth.cancelled"),
            "{result:?}"
        );
        lane.process.stop().await;
        std::fs::remove_dir_all(dir).ok();
        db.close().await;
    }

    /// Every read-only action of the vesper Pi extension against the real Pi.
    #[tokio::test]
    #[ignore]
    async fn real_pi_control_actions() {
        let db = TestDb::new().await;
        let dir = std::env::temp_dir().join(format!("vesper-pi-{}", uuid::Uuid::new_v4()));
        let launch = crate::pi::launch_spec(&dir.join("agent"), std::env::temp_dir(), "test-token")
            .expect("pi installed");
        let lane = Lane::new(PiProcess::new(launch), 1, "s".into());
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0)")
            .await;
        let chat = chats::create(&db.pool, 1, "c").await.unwrap();
        let run = |command: Value| run_command(&db.pool, &lane, &chat.id, &dir, command);

        let prefs = run(json!({"type": "preferences"})).await.unwrap();
        assert!(
            prefs["options"]
                .as_array()
                .is_some_and(|o| o.iter().any(|p| p["id"] == "default-thinking")),
            "{prefs}"
        );
        let changed = run(
            json!({"type": "preferences", "change": {"id": "retry-enabled", "value": "false"}}),
        )
        .await
        .unwrap();
        assert!(changed["options"]
            .as_array()
            .unwrap()
            .iter()
            .any(|p| p["id"] == "retry-enabled" && p["value"] == "false"));
        let bad =
            run(json!({"type": "preferences", "change": {"id": "setAnything", "value": "x"}}))
                .await;
        assert!(
            matches!(bad, Err(BridgeError::Control(ref c)) if c == "preferences.unknown_setting")
        );

        let resources = run(json!({"type": "resources"})).await.unwrap();
        assert!(
            resources["resources"].is_array() && resources["packages"].is_array(),
            "{resources}"
        );
        let trust = run(json!({"type": "trust"})).await.unwrap();
        assert!(trust["cwd"].is_string(), "{trust}");
        let models = run(json!({"type": "model-config"})).await.unwrap();
        assert!(models["models"].is_array(), "{models}");
        let notices = run(json!({"type": "cache-notices"})).await.unwrap();
        assert!(notices["notices"].is_array(), "{notices}");
        assert!(run(json!({"type": "cycle-backward"})).await.is_ok());
        let label = run(json!({"type": "label", "targetId": "nope", "label": "x"})).await;
        assert!(
            matches!(label, Err(BridgeError::Control(ref c)) if c == "session.entry_not_found")
        );

        run(json!({"type": "reload"})).await.unwrap();
        assert!(
            run(json!({"type": "trust"})).await.is_ok(),
            "the extension answers after reload"
        );

        lane.process.stop().await;
        std::fs::remove_dir_all(dir).ok();
        db.close().await;
    }

    #[tokio::test]
    async fn dialogs_are_kept_until_answered_or_expired() {
        let agent = std::env::temp_dir();
        let lane = Lane::new(PiProcess::new(fake_pi(&agent)), 1, "s".into());
        lane.process.emit(json!({"type": "extension_ui_request", "id": "d1", "method": "confirm", "title": "ok?"}));
        lane.process.emit(
            json!({"type": "extension_ui_request", "id": "d2", "method": "input", "timeout": 1}),
        );
        lane.process
            .emit(json!({"type": "extension_ui_request", "id": "n1", "method": "notify"}));
        tokio::time::sleep(Duration::from_millis(50)).await;
        let open = lane.open_dialogs();
        assert_eq!(open.len(), 1);
        assert_eq!(open[0]["id"], "d1");

        let db = TestDb::new().await;
        run_command(
            &db.pool,
            &lane,
            "c",
            &agent,
            json!({"type": "extension_ui_response", "id": "d1", "confirmed": true}),
        )
        .await
        .unwrap();
        tokio::time::sleep(Duration::from_millis(50)).await;
        assert!(lane.open_dialogs().is_empty());
        lane.process.stop().await;
        db.close().await;
    }

    #[test]
    fn trust_changes_restart_the_lane() {
        assert!(changes_project_trust("trust", &json!({"decision": true})));
        assert!(
            changes_project_trust("trust", &json!({"decision": null})),
            "revoking unloads"
        );
        assert!(!changes_project_trust("trust", &json!({})), "reading");
        assert!(changes_project_trust(
            "preferences",
            &json!({"change": {"id": "default-project-trust", "value": "never"}})
        ));
        assert!(!changes_project_trust(
            "preferences",
            &json!({"change": {"id": "hide-thinking", "value": "true"}})
        ));
    }

    #[tokio::test]
    async fn the_lane_tells_the_person_when_pi_waits_or_dies() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0)")
            .await;
        db.ok("INSERT INTO sessions (id, user_id, client, token_hash, created_at, last_used_at) VALUES ('s', 1, 'pi', 'h', 0, 0)").await;
        let chat = chats::create(&db.pool, 1, "notes").await.unwrap();
        let agent = std::env::temp_dir();
        let hub: Arc<crate::core::hub::Hub> = Default::default();
        let lane = Arc::new(Lane::new(PiProcess::new(fake_pi(&agent)), 1, "s".into()));
        crate::pi::watch_lane(&lane, db.pool.clone(), hub.clone(), Some(chat.id.clone()));
        let open = || async {
            crate::core::notifications::list_open(&db.pool, 1)
                .await
                .unwrap()
        };
        let settle = || tokio::time::sleep(Duration::from_millis(100));

        lane.process.emit(json!({"type": "extension_ui_request", "id": "d1", "method": "select", "title": "Pick one"}));
        settle().await;
        let waiting = open().await;
        assert_eq!(
            (waiting.len(), waiting[0].message_key.as_str()),
            (1, "pi.waiting")
        );
        assert_eq!(waiting[0].params.0["chat"], "notes");
        run_command(
            &db.pool,
            &lane,
            &chat.id,
            &agent,
            json!({"type": "extension_ui_response", "id": "d1", "cancelled": true}),
        )
        .await
        .unwrap();
        settle().await;
        assert!(open().await.is_empty(), "answered: the alert closes");

        let _ = lane
            .process
            .request(json!({"type": "die"}), DEFAULT_TIMEOUT)
            .await;
        settle().await;
        let crashed = open().await;
        assert_eq!(
            (
                crashed.len(),
                crashed[0].level.as_str(),
                crashed[0].message_key.as_str()
            ),
            (1, "problem", "pi.exited")
        );

        lane.process
            .request(json!({"type": "get_state"}), DEFAULT_TIMEOUT)
            .await
            .unwrap();
        lane.process.stop().await;
        settle().await;
        assert_eq!(
            open().await[0].occurrences,
            1,
            "a requested stop is not a crash"
        );
        db.close().await;
    }

    #[tokio::test]
    async fn remembered_confirms_are_answered_by_the_lane() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0)")
            .await;
        db.ok("INSERT INTO sessions (id, user_id, client, token_hash, created_at, last_used_at) VALUES ('s', 1, 'pi', 'h', 0, 0)").await;
        let chat = chats::create(&db.pool, 1, "c").await.unwrap();
        let agent = std::env::temp_dir();
        let lane = Arc::new(Lane::new(PiProcess::new(fake_pi(&agent)), 1, "s".into()));
        crate::pi::watch_lane(
            &lane,
            db.pool.clone(),
            Default::default(),
            Some(chat.id.clone()),
        );
        let confirm = |id: &str, title: &str| json!({"type": "extension_ui_request", "id": id, "method": "confirm", "title": title, "message": "sure?"});
        let settle = || tokio::time::sleep(Duration::from_millis(100));
        let open = |lane: &Lane| {
            lane.open_dialogs()
                .iter()
                .map(|d| d["id"].as_str().unwrap().to_owned())
                .collect::<Vec<_>>()
        };
        let answer = |id: &str, confirmed: bool| json!({"type": "extension_ui_response", "id": id, "confirmed": confirmed, "remember": true});

        lane.process.emit(confirm("d1", "Delete a.txt?"));
        settle().await;
        assert_eq!(open(&lane), ["d1"], "no rule: a person answers");
        run_command(&db.pool, &lane, &chat.id, &agent, answer("d1", true))
            .await
            .unwrap();

        lane.process.emit(confirm("d2", "Delete a.txt?"));
        lane.process.emit(confirm("d3", "Delete b.txt?"));
        settle().await;
        assert_eq!(open(&lane), ["d3"], "only the exact dialog is remembered");

        run_command(&db.pool, &lane, &chat.id, &agent, answer("d3", false))
            .await
            .unwrap();
        lane.process.emit(confirm("d4", "Delete b.txt?"));
        settle().await;
        assert!(open(&lane).is_empty());
        let audited: Vec<(String,)> = sqlx::query_as(
            "SELECT action FROM events WHERE action LIKE 'permission.%' ORDER BY id",
        )
        .fetch_all(&db.pool)
        .await
        .unwrap();
        assert_eq!(
            audited,
            [("permission.allow".into(),), ("permission.deny".into(),)]
        );
        lane.process.stop().await;
        db.close().await;
    }
}

#[cfg(test)]
mod mobile_socket_tests {
    use super::*;
    use axum::http::HeaderValue;
    use axum::Router;
    use tokio_tungstenite::tungstenite::{client::IntoClientRequest, Error as WsError, Message as RemoteFrame};

    #[tokio::test]
    async fn mobile_websocket_rejects_missing_grant_and_closes_after_revoke() {
        let db = crate::db::testing::TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (80, 'mobile-ws', 0)").await;
        let session = crate::core::sessions::create(&db.pool, 80, "mobile", None, None).await.unwrap();
        let hub: Arc<crate::core::hub::Hub> = Default::default();
        let state = AppState {
            db: db.pool.clone(),
            pi: Arc::new(crate::pi::PiManager::new(db.pool.clone(),
                std::env::temp_dir(), std::env::temp_dir(), hub.clone())),
            system_token_hash: Arc::from("unused"), hub,
        };
        let app = Router::new().route("/api/ai-chat/ws", axum::routing::get(ws)).with_state(state);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("ws://{}/api/ai-chat/ws", listener.local_addr().unwrap());
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let anonymous = tokio_tungstenite::connect_async(url.as_str()).await;
        assert!(matches!(anonymous, Err(WsError::Http(response)) if response.status() == 401));
        let authorized_request = || {
            let mut request = url.as_str().into_client_request().unwrap();
            request.headers_mut().insert("authorization", HeaderValue::from_str(
                &format!("Bearer {}", session.token)).unwrap());
            request
        };
        assert!(matches!(tokio_tungstenite::connect_async(authorized_request()).await,
            Err(WsError::Http(response)) if response.status() == 403));
        sqlx::query("INSERT INTO mobile_capabilities (session_id, user_id, capability, granted_at) VALUES (?, 80, 'chat.stream', 0)")
            .bind(&session.id).execute(&db.pool).await.unwrap();
        let (mut socket, _) = tokio_tungstenite::connect_async(authorized_request()).await.unwrap();
        crate::core::sessions::revoke(&db.pool, &session.id).await.unwrap();
        let ended = tokio::time::timeout(Duration::from_secs(5), socket.next()).await
            .expect("the live WS must stop after revocation");
        assert!(matches!(ended, None | Some(Ok(RemoteFrame::Close(_))) | Some(Err(_))),
            "revocation must close the WS, not merely deliver a message");
        assert!(matches!(tokio_tungstenite::connect_async(authorized_request()).await,
            Err(WsError::Http(response)) if response.status() == 401));
        server.abort();
        db.close().await;
    }
}
