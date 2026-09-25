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
    by_user: HashMap<i64, Vec<(u64, mpsc::UnboundedSender<String>)>>,
    pending: HashMap<String, (i64, oneshot::Sender<Result<Value, String>>)>,
}

fn links() -> &'static Mutex<Links> {
    static LINKS: OnceLock<Mutex<Links>> = OnceLock::new();
    LINKS.get_or_init(|| Mutex::new(Links { by_user: HashMap::new(), pending: HashMap::new() }))
}

static NEXT: AtomicU64 = AtomicU64::new(1);

/// A connected extension of `user_id`: its id and what vesper sends it.
pub fn connect(user_id: i64) -> (u64, mpsc::UnboundedReceiver<String>) {
    let (tx, rx) = mpsc::unbounded_channel();
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    links().lock().unwrap().by_user.entry(user_id).or_default().push((id, tx));
    (id, rx)
}

pub fn disconnect(user_id: i64, conn: u64) {
    let mut links = links().lock().unwrap();
    if let Some(list) = links.by_user.get_mut(&user_id) {
        list.retain(|(id, _)| *id != conn);
        if list.is_empty() {
            links.by_user.remove(&user_id);
        }
    }
}

pub fn connected(user_id: i64) -> bool {
    links().lock().unwrap().by_user.get(&user_id).is_some_and(|l| !l.is_empty())
}

/// The extension's answer to one command. Only its own user's commands.
pub fn answer(user_id: i64, id: &str, ok: bool, data: Value, error: Option<String>) {
    let mut links = links().lock().unwrap();
    if links.pending.get(id).is_some_and(|(owner, _)| *owner == user_id) {
        let (_, done) = links.pending.remove(id).unwrap();
        let _ = done.send(if ok { Ok(data) } else { Err(error.unwrap_or_else(|| "extension.failed".into())) });
    }
}

/// Asks the person's newest connected extension to run `cmd` and waits for it.
pub async fn command(user_id: i64, cmd: &str, params: Value, timeout: Duration) -> Result<Value, String> {
    let id = uuid::Uuid::new_v4().to_string();
    let (done, answer) = oneshot::channel();
    {
        let mut links = links().lock().unwrap();
        let Some((_, tx)) = links.by_user.get(&user_id).and_then(|l| l.last()) else {
            return Err("extension.not_connected".into());
        };
        let message = json!({ "type": "EXT_CMD", "id": id, "cmd": cmd, "params": params }).to_string();
        if tx.send(message).is_err() {
            return Err("extension.not_connected".into());
        }
        links.pending.insert(id.clone(), (user_id, done));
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

    #[tokio::test]
    async fn a_command_goes_to_the_users_extension_and_waits_for_its_answer() {
        assert_eq!(command(900, "x", json!({}), Duration::from_millis(50)).await, Err("extension.not_connected".into()));
        let (conn, mut rx) = connect(901);
        assert!(connected(901));
        let asking = tokio::spawn(command(901, "get_active_tab", json!({"a": 1}), Duration::from_secs(5)));
        let sent: Value = serde_json::from_str(&rx.recv().await.unwrap()).unwrap();
        assert_eq!((sent["type"].as_str(), sent["cmd"].as_str()), (Some("EXT_CMD"), Some("get_active_tab")));
        let id = sent["id"].as_str().unwrap();
        answer(902, id, true, json!("someone else"), None);
        answer(901, id, true, json!({"url": "https://x.org"}), None);
        assert_eq!(asking.await.unwrap(), Ok(json!({"url": "https://x.org"})));
        let slow = command(901, "page_wait", json!({}), Duration::from_millis(30)).await;
        assert_eq!(slow, Err("extension.timeout".into()));
        disconnect(901, conn);
        assert!(!connected(901));
    }
}
