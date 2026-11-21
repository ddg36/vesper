// The browser extension's command channel (engine, no tab): vesper asks the
// person's paired extension to act in their Chrome — read the page, open a
// tab in the agent's workspace, click, screenshot — and waits for the answer.
// The extension holds one WebSocket (`/api/extension/ws`); a command is
// `EXT_CMD {id, cmd, params}`, its answer `EXT_RESULT {id, ok, data, error}`.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use serde_json::{json, Value};
use tokio::sync::{mpsc, oneshot};

// ponytail: process-wide registry (the hub's shape without living in
// AppState): tools reach it without threading state through ToolCtx.
struct Links {
    by_user: HashMap<i64, Vec<Connection>>,
    pending: HashMap<String, (i64, u64, oneshot::Sender<Result<Value, CommandFailure>>)>,
}

pub(crate) struct CommandFailure {
    pub message: String,
    pub data: Value,
}

impl From<&str> for CommandFailure {
    fn from(message: &str) -> Self {
        Self { message: message.into(), data: Value::Null }
    }
}

struct Connection {
    id: u64,
    sender: mpsc::UnboundedSender<String>,
    aurora_hub: bool,
}

fn links() -> &'static Mutex<Links> {
    static LINKS: OnceLock<Mutex<Links>> = OnceLock::new();
    LINKS.get_or_init(|| {
        Mutex::new(Links {
            by_user: HashMap::new(),
            pending: HashMap::new(),
        })
    })
}

static NEXT: AtomicU64 = AtomicU64::new(1);

/// A connected extension of `user_id`: its id and what vesper sends it.
pub fn connect(user_id: i64) -> (u64, mpsc::UnboundedReceiver<String>) {
    let (tx, rx) = mpsc::unbounded_channel();
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    links()
        .lock()
        .unwrap()
        .by_user
        .entry(user_id)
        .or_default()
        .push(Connection { id, sender: tx, aurora_hub: false });
    (id, rx)
}

/// Number of currently open browser-extension WebSocket channels for this
/// user. This is NOT proof of an installed extension on every browser, nor
/// of a working CDP session: it only reports the live Vesper transport.
pub fn connected_count(user_id: i64) -> usize {
    links()
        .lock()
        .unwrap()
        .by_user
        .get(&user_id)
        .map_or(0, |list| list.iter().filter(|link| !link.sender.is_closed()).count())
}

pub fn identify_aurora_hub(user_id: i64, conn: u64) {
    if let Some(link) = links().lock().unwrap().by_user.get_mut(&user_id)
        .and_then(|list| list.iter_mut().find(|link| link.id == conn))
    {
        link.aurora_hub = true;
    }
}

pub fn aurora_hub_connected(user_id: i64) -> bool {
    links().lock().unwrap().by_user.get(&user_id)
        .is_some_and(|list| list.iter().any(|link| link.aurora_hub && !link.sender.is_closed()))
}

pub fn disconnect(user_id: i64, conn: u64) {
    let mut links = links().lock().unwrap();
    if let Some(list) = links.by_user.get_mut(&user_id) {
        list.retain(|link| link.id != conn);
        if list.is_empty() {
            links.by_user.remove(&user_id);
        }
    }
    links.pending.retain(|_, (owner, connection, _)| *owner != user_id || *connection != conn);
}

/// The extension's answer to one command. Only its own user's commands.
pub fn answer(user_id: i64, conn: u64, id: &str, ok: bool, data: Value, error: Option<String>) {
    let mut links = links().lock().unwrap();
    if links
        .pending
        .get(id)
        .is_some_and(|(owner, connection, _)| *owner == user_id && *connection == conn)
    {
        let (_, _, done) = links.pending.remove(id).unwrap();
        let _ = done.send(if ok {
            Ok(data)
        } else {
            Err(CommandFailure { message: error.unwrap_or_else(|| "extension.failed".into()), data })
        });
    }
}

/// Asks the person's newest connected extension to run `cmd` and waits for it.
pub async fn command(
    user_id: i64,
    cmd: &str,
    params: Value,
    timeout: Duration,
) -> Result<Value, String> {
    command_detailed(user_id, cmd, params, timeout).await.map_err(|failure| failure.message)
}

pub(crate) async fn command_detailed(
    user_id: i64, cmd: &str, params: Value, timeout: Duration,
) -> Result<Value, CommandFailure> {
    let id = uuid::Uuid::new_v4().to_string();
    let (done, answer) = oneshot::channel();
    {
        let mut links = links().lock().unwrap();
        let Some(link) = links.by_user.get(&user_id).and_then(|list| list.iter().rev()
            .find(|link| !link.sender.is_closed() && (cmd == "capture_page_context" || link.aurora_hub))) else {
            return Err("extension.not_connected".into());
        };
        let message =
            json!({ "type": "EXT_CMD", "id": id, "cmd": cmd, "params": params }).to_string();
        if link.sender.send(message).is_err() {
            return Err("extension.not_connected".into());
        }
        let conn = link.id;
        links.pending.insert(id.clone(), (user_id, conn, done));
    }
    let outcome = tokio::time::timeout(timeout, answer).await;
    links().lock().unwrap().pending.remove(&id);
    match outcome {
        Ok(Ok(result)) => result,
        Ok(Err(_)) => Err("extension.disconnected".into()),
        Err(_) => Err("extension.timeout".into()),
    }
}


#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn diagnostics_count_only_live_channels_of_the_correct_user() {
        // A stale channel and an unrelated user's connection are never
        // reported as this person's live extension.
        let user = -900_013;
        let other = -900_014;
        let (a, receiver_a) = connect(user);
        let (b, receiver_b) = connect(user);
        let (c, receiver_c) = connect(other);
        assert_eq!(connected_count(user), 2);
        assert_eq!(connected_count(other), 1);
        drop(receiver_a);
        assert_eq!(connected_count(user), 1);
        disconnect(user, a);
        assert_eq!(connected_count(user), 1);
        disconnect(user, b);
        assert_eq!(connected_count(user), 0);
        assert_eq!(connected_count(other), 1);
        drop(receiver_b);
        drop(receiver_c);
        disconnect(other, c);
    }
}
