// One Pi child in RPC mode (port of Aurora pi/proceso.py).
// Protocol (Pi docs/rpc.md): JSONL over stdin/stdout, records split ONLY on
// LF (never on U+2028/U+2029, which are valid inside JSON strings). A
// command with an `id` gets a `{"type":"response","id":...}`; every other
// stdout record is a session event. stderr is diagnostics, never protocol.

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicI64, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use dashmap::DashMap;
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, Command};
use tokio::sync::{broadcast, oneshot, Mutex};

pub const DEFAULT_TIMEOUT: Duration = Duration::from_secs(30);
const STOP_GRACE: Duration = Duration::from_secs(5);
const EVENT_BUFFER: usize = 1024;
// Preserve large in-flight replies while a browser reloads, without retaining
// unbounded tool results from many long-running chats.
const LIVE_REPLAY_LIMIT: usize = 16 * 1024 * 1024;

#[derive(Default)]
struct LiveReplay {
    running: bool,
    bytes: usize,
    events: Vec<Value>,
    /// Last Pi RPC extension UI status/widgets/title, including startup events.
    /// Unlike turn replay, these survive agent_end and clear on process exit.
    ui: BTreeMap<String, Value>,
}

impl LiveReplay {
    fn record(&mut self, event: &Value) {
        let kind = event["type"].as_str().unwrap_or_default();
        if kind == "extension_ui_request" {
            let (key, present) = match event["method"].as_str() {
                Some("setStatus") => (
                    event["statusKey"].as_str().map(|key| format!("status:{key}")),
                    event["statusText"].as_str().is_some_and(|text| !text.is_empty()),
                ),
                Some("setWidget") => (
                    event["widgetKey"].as_str().map(|key| format!("widget:{key}")),
                    event["widgetLines"].as_array().is_some_and(|lines| !lines.is_empty()),
                ),
                Some("setTitle") => (
                    Some("title".to_string()),
                    event["title"].as_str().is_some_and(|title| !title.is_empty()),
                ),
                _ => (None, false),
            };
            if let Some(key) = key.filter(|key| key.len() <= 160) {
                if !present {
                    self.ui.remove(&key);
                } else if event.to_string().len() <= 8192 &&
                    (self.ui.len() < 64 || self.ui.contains_key(&key)) {
                    self.ui.insert(key, event.clone());
                }
            }
            return;
        }
        if kind == "agent_start" {
            if !self.running {
                self.events.clear();
                self.bytes = 0;
                self.running = true;
            }
        } else if (kind == "agent_end" && event["willRetry"] != true)
            || kind == "agent_settled" || kind == "vesper_process_exit"
        {
            if kind == "vesper_process_exit" { self.ui.clear(); }
            self.events.clear();
            self.bytes = 0;
            self.running = false;
            return;
        }
        if !self.running || kind == "extension_ui_request" { return; }
        // Pi sends text/thinking one token at a time. Coalesce adjacent deltas
        // to make a reconnect proportional to output size, not token count.
        if kind == "message_update" {
            if let Some(last) = self.events.last_mut() {
                let next = &event["assistantMessageEvent"];
                let prev = &last["assistantMessageEvent"];
                if last["type"] == "message_update"
                    && next["contentIndex"] == prev["contentIndex"]
                    && next["type"] == prev["type"]
                    && matches!(next["type"].as_str(), Some("text_delta" | "thinking_delta"))
                {
                    if let Some(delta) = next["delta"].as_str() {
                        if self.bytes + delta.len() <= LIVE_REPLAY_LIMIT {
                            if let Value::String(text) = &mut last["assistantMessageEvent"]["delta"] {
                                text.push_str(delta);
                                self.bytes += delta.len();
                                return;
                            }
                        }
                    }
                }
            }
        }
        let size = event.to_string().len();
        if self.bytes + size <= LIVE_REPLAY_LIMIT {
            self.events.push(event.clone());
            self.bytes += size;
        }
    }
}

/// How to launch Pi. Built by `pi::launch_spec`; tests use a fake program.
#[derive(Clone, Debug)]
pub struct Launch {
    pub program: PathBuf,
    pub args: Vec<String>,
    pub env: Vec<(String, String)>,
    pub cwd: PathBuf,
    /// vesper's Pi extension is loaded (its control channel answers).
    pub extension: bool,
}

#[derive(thiserror::Error, Debug)]
pub enum PiError {
    #[error("pi.spawn_failed: {0}")]
    Spawn(std::io::Error),
    #[error("pi.io: {0}")]
    Io(#[from] std::io::Error),
    #[error("pi.exited")]
    Exited,
    #[error("pi.timeout")]
    Timeout,
    #[error("pi.duplicate_id")]
    DuplicateId,
    #[error("pi.command_failed: {command}: {error}")]
    Command { command: String, error: String },
}

/// id -> (process generation that received it, waiter). A dying process only
/// fails its own generation's waiters, never those of its replacement.
type Pending = Arc<DashMap<String, (u64, oneshot::Sender<Value>)>>;

struct Running {
    child: Child,
    stdin: ChildStdin,
    generation: u64,
}

pub struct PiProcess {
    launch: Launch,
    running: Mutex<Option<Running>>,
    pending: Pending,
    events: broadcast::Sender<Value>,
    live_replay: Arc<std::sync::Mutex<LiveReplay>>,
    next_id: AtomicU64,
    generation: Arc<AtomicU64>,
    /// Generation `stop` was asked to end: its exit is expected, not a crash.
    stopped: Arc<AtomicU64>,
    /// When the current generation started (ms, 0 = never).
    born_at: AtomicI64,
}

impl PiProcess {
    pub fn new(launch: Launch) -> Self {
        Self {
            launch,
            running: Mutex::new(None),
            pending: Arc::new(DashMap::new()),
            events: broadcast::channel(EVENT_BUFFER).0,
            live_replay: Arc::new(std::sync::Mutex::new(LiveReplay::default())),
            next_id: AtomicU64::new(1),
            generation: Arc::new(AtomicU64::new(0)),
            stopped: Arc::new(AtomicU64::new(0)),
            born_at: AtomicI64::new(0),
        }
    }

    /// Subscribe BEFORE sending a prompt so a fast run is not missed.
    /// A `{"type":"vesper_process_exit", "generation", "expected"}` record is
    /// emitted when the child dies (`expected` = vesper stopped it).
    pub fn subscribe(&self) -> broadcast::Receiver<Value> {
        self.events.subscribe()
    }

    /// Atomic snapshot + subscription: events emitted during reconnect are
    /// either in the snapshot or in the receiver, never lost or duplicated.
    pub fn subscribe_with_replay(&self) -> (broadcast::Receiver<Value>, Vec<Value>) {
        let live = self.live_replay.lock().unwrap();
        (self.events.subscribe(), live.events.clone())
    }

    /// Fire-and-forget Pi extension UI emitted before client attach is not in
    /// turn replay. Return the current snapshot for reconnect and late attach.
    pub fn ui_snapshot(&self) -> Vec<Value> {
        self.live_replay.lock().unwrap().ui.values().cloned().collect()
    }

    /// Injects a vesper record into the event stream (every subscriber sees it).
    pub fn emit(&self, event: Value) {
        publish(&self.live_replay, &self.events, event);
    }

    pub fn launch(&self) -> &Launch {
        &self.launch
    }

    pub fn generation(&self) -> u64 {
        self.generation.load(Ordering::SeqCst)
    }

    pub fn born_at(&self) -> i64 {
        self.born_at.load(Ordering::SeqCst)
    }

    pub async fn is_alive(&self) -> bool {
        let mut running = self.running.lock().await;
        alive(&mut running)
    }

    /// Sends a command and waits for its response. Returns `data` on success.
    pub async fn request(&self, mut command: Value, timeout: Duration) -> Result<Value, PiError> {
        let id = match command.get("id").and_then(Value::as_str) {
            Some(id) => id.to_string(),
            None => format!("vesper-{}", self.next_id.fetch_add(1, Ordering::SeqCst)),
        };
        command["id"] = json!(id);
        if self.pending.contains_key(&id) {
            return Err(PiError::DuplicateId);
        }
        let (tx, rx) = oneshot::channel();
        self.write(&command, Some((&id, tx))).await?;
        let response = match tokio::time::timeout(timeout, rx).await {
            Ok(Ok(response)) => response,
            Ok(Err(_)) => return Err(PiError::Exited),
            Err(_) => {
                self.pending.remove(&id);
                return Err(PiError::Timeout);
            }
        };
        if response.get("success").and_then(Value::as_bool) == Some(true) {
            Ok(response.get("data").cloned().unwrap_or(Value::Null))
        } else {
            Err(PiError::Command {
                command: response
                    .get("command")
                    .and_then(Value::as_str)
                    .unwrap_or("?")
                    .to_string(),
                error: response
                    .get("error")
                    .and_then(Value::as_str)
                    .unwrap_or("unknown")
                    .to_string(),
            })
        }
    }

    /// Fire-and-forget record (e.g. extension_ui_response). Spawns Pi if needed.
    pub async fn send(&self, record: &Value) -> Result<(), PiError> {
        self.write(record, None).await
    }

    /// Writes one record. The waiter is registered under the generation that
    /// actually receives the line, inside the same lock as the spawn.
    async fn write(
        &self,
        record: &Value,
        waiter: Option<(&str, oneshot::Sender<Value>)>,
    ) -> Result<(), PiError> {
        let mut line = serde_json::to_vec(record).expect("Value always serializes");
        line.push(b'\n');
        let (id, mut tx) = match waiter {
            Some((id, tx)) => (Some(id), Some(tx)),
            None => (None, None),
        };
        let mut running = self.running.lock().await;
        // A child that just died may not be reaped yet (still "alive"): its
        // stdin fails with BrokenPipe, so respawn once and retry.
        for attempt in 0..2 {
            if !alive(&mut running) {
                *running = Some(self.spawn()?);
            }
            let r = running.as_mut().expect("just ensured");
            if let (Some(id), Some(tx)) = (id, tx.take()) {
                self.pending.insert(id.to_string(), (r.generation, tx));
            }
            match async {
                r.stdin.write_all(&line).await?;
                r.stdin.flush().await
            }
            .await
            {
                Ok(()) => return Ok(()),
                Err(err) => {
                    if let Some(id) = id {
                        tx = self.pending.remove(id).map(|(_, (_, tx))| tx);
                    }
                    if attempt == 1 {
                        return Err(err.into());
                    }
                    *running = None;
                }
            }
        }
        unreachable!("the second attempt always returns")
    }

    /// Orderly shutdown: closing stdin asks Pi to dispose and exit; kill after a grace period.
    pub async fn stop(&self) {
        let Some(Running {
            mut child, stdin, ..
        }) = self.running.lock().await.take()
        else {
            return;
        };
        self.stopped
            .store(self.generation.load(Ordering::SeqCst), Ordering::SeqCst);
        drop(stdin);
        if tokio::time::timeout(STOP_GRACE, child.wait())
            .await
            .is_err()
        {
            let _ = child.kill().await;
        }
    }

    fn spawn(&self) -> Result<Running, PiError> {
        if let Some(dir) = self
            .launch
            .env
            .iter()
            .find(|(k, _)| k == "PI_CODING_AGENT_DIR")
            .map(|(_, v)| v)
        {
            std::fs::create_dir_all(dir).map_err(PiError::Spawn)?;
        }
        let mut command = Command::new(&self.launch.program);
        #[cfg(windows)]
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW: RPC has no terminal UI.
        let mut child = command.args(&self.launch.args)
            .envs(self.launch.env.iter().map(|(k, v)| (k, v)))
            .current_dir(&self.launch.cwd)
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .kill_on_drop(true)
            .spawn()
            .map_err(PiError::Spawn)?;
        let generation = self.generation.fetch_add(1, Ordering::SeqCst) + 1;
        self.born_at.store(crate::core::now_ms(), Ordering::SeqCst);
        let stdin = child.stdin.take().expect("piped");
        let stdout = child.stdout.take().expect("piped");
        let stderr = child.stderr.take().expect("piped");
        tracing::info!(pid = child.id(), generation, "pi rpc started");

        let pending = self.pending.clone();
        let events = self.events.clone();
        let live_replay = self.live_replay.clone();
        let stopped = self.stopped.clone();
        tokio::spawn(async move {
            let mut reader = BufReader::new(stdout);
            let mut buf = Vec::new();
            loop {
                buf.clear();
                match reader.read_until(b'\n', &mut buf).await {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {}
                }
                let record = buf.strip_suffix(b"\n").unwrap_or(&buf);
                let record = record.strip_suffix(b"\r").unwrap_or(record);
                if record.is_empty() {
                    continue;
                }
                let Ok(msg) = serde_json::from_slice::<Value>(record) else {
                    tracing::warn!(
                        "pi stdout non-JSON: {:.200}",
                        String::from_utf8_lossy(record)
                    );
                    continue;
                };
                dispatch(&pending, &events, &live_replay, msg);
            }
            // Dropping the senders wakes this generation's waiters with PiError::Exited.
            pending.retain(|_, (g, _)| *g != generation);
            let expected = stopped.load(Ordering::SeqCst) == generation;
            publish(&live_replay, &events, json!({ "type": "vesper_process_exit", "generation": generation, "expected": expected }));
            tracing::warn!(generation, "pi rpc exited");
        });
        tokio::spawn(async move {
            let mut lines = BufReader::new(stderr).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                tracing::warn!(target: "pi", "{line}");
            }
        });
        Ok(Running {
            child,
            stdin,
            generation,
        })
    }
}

fn alive(running: &mut Option<Running>) -> bool {
    running
        .as_mut()
        .is_some_and(|r| matches!(r.child.try_wait(), Ok(None)))
}

fn publish(live: &std::sync::Mutex<LiveReplay>, events: &broadcast::Sender<Value>, msg: Value) {
    let mut state = live.lock().unwrap();
    state.record(&msg);
    let _ = events.send(msg);
}

fn dispatch(pending: &Pending, events: &broadcast::Sender<Value>, live: &std::sync::Mutex<LiveReplay>, msg: Value) {
    if msg.get("type").and_then(Value::as_str) == Some("response") {
        if let Some(id) = msg.get("id").and_then(Value::as_str) {
            if let Some((_, (_, tx))) = pending.remove(id) {
                let _ = tx.send(msg);
                return;
            }
        }
        tracing::warn!("pi orphan response (nobody waiting): {msg}");
        return;
    }
    publish(live, events, msg);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn reconnect_replays_partial_text_then_streams_new_events_without_duplicates() {
        let pi = PiProcess::new(fake_pi());
        pi.emit(json!({"type":"agent_start"}));
        pi.emit(json!({"type":"message_start","message":{"role":"assistant","content":[]}}));
        for delta in ["large ", "partial ", "reply"] {
            pi.emit(json!({"type":"message_update","assistantMessageEvent":{
                "type":"text_delta","contentIndex":0,"delta":delta
            }}));
        }
        let (mut receiver, snapshot) = pi.subscribe_with_replay();
        assert_eq!(snapshot.len(), 3, "consecutive token deltas are coalesced");
        assert_eq!(snapshot[2]["assistantMessageEvent"]["delta"], "large partial reply");
        pi.emit(json!({"type":"message_update","assistantMessageEvent":{
            "type":"text_delta","contentIndex":0,"delta":" after reload"
        }}));
        assert_eq!(receiver.recv().await.unwrap()["assistantMessageEvent"]["delta"],
                   " after reload", "new events arrive exactly once after the snapshot");
        pi.emit(json!({"type":"agent_end","willRetry":false}));
        assert!(pi.subscribe_with_replay().1.is_empty(), "finished turns are not replayed");
    }

    #[tokio::test]
    async fn replay_keeps_retry_and_forgets_dead_process() {
        let pi = PiProcess::new(fake_pi());
        pi.emit(json!({"type":"agent_start"}));
        pi.emit(json!({"type":"message_start","message":{"role":"assistant","content":[]}}));
        pi.emit(json!({"type":"agent_end","willRetry":true}));
        assert_eq!(pi.subscribe_with_replay().1.len(), 3, "retry keeps the partial turn");
        pi.emit(json!({"type":"vesper_process_exit"}));
        assert!(pi.subscribe_with_replay().1.is_empty());
    }

    #[test]
    fn plugin_status_widgets_and_title_survive_turn_end_but_not_process_exit() {
        let pi = PiProcess::new(fake_pi());
        pi.emit(json!({"type":"extension_ui_request","method":"setStatus",
            "statusKey":"speed","statusText":"126 tok/s"}));
        pi.emit(json!({"type":"extension_ui_request","method":"setWidget",
            "widgetKey":"metrics","widgetLines":["fast","ok"],"widgetPlacement":"belowEditor"}));
        pi.emit(json!({"type":"extension_ui_request","method":"setTitle","title":"Pi plugins"}));
        assert_eq!(pi.ui_snapshot().len(), 3);
        pi.emit(json!({"type":"agent_start"}));
        pi.emit(json!({"type":"agent_end"}));
        assert_eq!(pi.ui_snapshot().len(), 3, "UI status survives normal turn end");
        pi.emit(json!({"type":"extension_ui_request","method":"setStatus","statusKey":"speed"}));
        assert_eq!(pi.ui_snapshot().len(), 2, "missing statusText clears the entry");
        pi.emit(json!({"type":"extension_ui_request","method":"setWidget","widgetKey":"metrics"}));
        assert_eq!(pi.ui_snapshot().len(), 1, "missing widgetLines clears the widget");
        pi.emit(json!({"type":"vesper_process_exit"}));
        assert!(pi.ui_snapshot().is_empty(), "do not replay stale plugin UI on next Pi generation");
    }

    /// Fake Pi: answers every command with an event plus a response echoing
    /// its id; `{"type":"fail"}` gets success=false; `{"type":"die"}` exits.
    fn fake_pi() -> Launch {
        let script = r#"
while IFS= read -r line; do
  id=$(printf '%s' "$line" | sed -n 's/.*"id":"\([^"]*\)".*/\1/p')
  case "$line" in
    *'"type":"die"'*) exit 3 ;;
    *'"type":"fail"'*) printf '{"type":"response","id":"%s","command":"fail","success":false,"error":"nope"}\n' "$id" ;;
    *'"type":"silent"'*) : ;;
    *) printf '{"type":"agent_start","text":"a\342\200\250b"}\r\n{"type":"response","id":"%s","command":"x","success":true,"data":{"ok":true}}\n' "$id" ;;
  esac
done"#;
        Launch {
            program: "sh".into(),
            args: vec!["-c".into(), script.into()],
            env: vec![],
            cwd: std::env::temp_dir(),
            extension: false,
        }
    }

    #[tokio::test]
    async fn request_response_events_and_errors() {
        let pi = PiProcess::new(fake_pi());
        let mut events = pi.subscribe();

        let data = pi
            .request(json!({"type": "get_state"}), DEFAULT_TIMEOUT)
            .await
            .unwrap();
        assert_eq!(data, json!({"ok": true}));
        let event = events.recv().await.unwrap();
        assert_eq!(event["type"], "agent_start");
        assert_eq!(
            event["text"], "a\u{2028}b",
            "U+2028 must not split a record"
        );

        let err = pi
            .request(json!({"type": "fail"}), DEFAULT_TIMEOUT)
            .await
            .unwrap_err();
        assert!(matches!(err, PiError::Command { ref error, .. } if error == "nope"));

        let err = pi
            .request(json!({"type": "silent"}), Duration::from_millis(200))
            .await
            .unwrap_err();
        assert!(matches!(err, PiError::Timeout));
        assert!(pi.pending.is_empty(), "timed-out requests must not leak");
        assert!(pi.is_alive().await);
        pi.stop().await;
        assert!(!pi.is_alive().await);
    }

    #[tokio::test]
    async fn exit_fails_waiters_and_respawns() {
        let pi = PiProcess::new(fake_pi());
        let mut events = pi.subscribe();
        let err = pi
            .request(json!({"type": "die"}), DEFAULT_TIMEOUT)
            .await
            .unwrap_err();
        assert!(matches!(err, PiError::Exited));
        let exit = events.recv().await.unwrap();
        assert_eq!(
            (exit["type"].as_str(), exit["expected"].as_bool()),
            (Some("vesper_process_exit"), Some(false)),
            "a crash"
        );

        pi.request(json!({"type": "get_state"}), DEFAULT_TIMEOUT)
            .await
            .unwrap();
        assert_eq!(pi.generation(), 2);
        pi.stop().await;
        let exit = loop {
            let event = events.recv().await.unwrap();
            if event["type"] == "vesper_process_exit" {
                break event;
            }
        };
        assert_eq!(exit["expected"], true, "stopped by vesper");
    }
}
