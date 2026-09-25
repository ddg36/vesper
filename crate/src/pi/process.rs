// One Pi child in RPC mode (port of Aurora pi/proceso.py).
// Protocol (Pi docs/rpc.md): JSONL over stdin/stdout, records split ONLY on
// LF (never on U+2028/U+2029, which are valid inside JSON strings). A
// command with an `id` gets a `{"type":"response","id":...}`; every other
// stdout record is a session event. stderr is diagnostics, never protocol.

use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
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
    next_id: AtomicU64,
    generation: Arc<AtomicU64>,
    /// Generation `stop` was asked to end: its exit is expected, not a crash.
    stopped: Arc<AtomicU64>,
}

impl PiProcess {
    pub fn new(launch: Launch) -> Self {
        Self {
            launch,
            running: Mutex::new(None),
            pending: Arc::new(DashMap::new()),
            events: broadcast::channel(EVENT_BUFFER).0,
            next_id: AtomicU64::new(1),
            generation: Arc::new(AtomicU64::new(0)),
            stopped: Arc::new(AtomicU64::new(0)),
        }
    }

    /// Subscribe BEFORE sending a prompt so a fast run is not missed.
    /// A `{"type":"vesper_process_exit", "generation", "expected"}` record is
    /// emitted when the child dies (`expected` = vesper stopped it).
    pub fn subscribe(&self) -> broadcast::Receiver<Value> {
        self.events.subscribe()
    }

    /// Injects a vesper record into the event stream (every subscriber sees it).
    pub fn emit(&self, event: Value) {
        let _ = self.events.send(event);
    }

    pub fn launch(&self) -> &Launch {
        &self.launch
    }

    pub fn generation(&self) -> u64 {
        self.generation.load(Ordering::SeqCst)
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
                command: response.get("command").and_then(Value::as_str).unwrap_or("?").to_string(),
                error: response.get("error").and_then(Value::as_str).unwrap_or("unknown").to_string(),
            })
        }
    }

    /// Fire-and-forget record (e.g. extension_ui_response). Spawns Pi if needed.
    pub async fn send(&self, record: &Value) -> Result<(), PiError> {
        self.write(record, None).await
    }

    /// Writes one record. The waiter is registered under the generation that
    /// actually receives the line, inside the same lock as the spawn.
    async fn write(&self, record: &Value, waiter: Option<(&str, oneshot::Sender<Value>)>) -> Result<(), PiError> {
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
            match async { r.stdin.write_all(&line).await?; r.stdin.flush().await }.await {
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
        let Some(Running { mut child, stdin, .. }) = self.running.lock().await.take() else { return };
        self.stopped.store(self.generation.load(Ordering::SeqCst), Ordering::SeqCst);
        drop(stdin);
        if tokio::time::timeout(STOP_GRACE, child.wait()).await.is_err() {
            let _ = child.kill().await;
        }
    }

    fn spawn(&self) -> Result<Running, PiError> {
        if let Some(dir) = self.launch.env.iter().find(|(k, _)| k == "PI_CODING_AGENT_DIR").map(|(_, v)| v) {
            std::fs::create_dir_all(dir).map_err(PiError::Spawn)?;
        }
        let mut child = Command::new(&self.launch.program)
            .args(&self.launch.args)
            .envs(self.launch.env.iter().map(|(k, v)| (k, v)))
            .current_dir(&self.launch.cwd)
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .kill_on_drop(true)
            .spawn()
            .map_err(PiError::Spawn)?;
        let generation = self.generation.fetch_add(1, Ordering::SeqCst) + 1;
        let stdin = child.stdin.take().expect("piped");
        let stdout = child.stdout.take().expect("piped");
        let stderr = child.stderr.take().expect("piped");
        tracing::info!(pid = child.id(), generation, "pi rpc started");

        let pending = self.pending.clone();
        let events = self.events.clone();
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
                    tracing::warn!("pi stdout non-JSON: {:.200}", String::from_utf8_lossy(record));
                    continue;
                };
                dispatch(&pending, &events, msg);
            }
            // Dropping the senders wakes this generation's waiters with PiError::Exited.
            pending.retain(|_, (g, _)| *g != generation);
            let expected = stopped.load(Ordering::SeqCst) == generation;
            let _ = events.send(json!({ "type": "vesper_process_exit", "generation": generation, "expected": expected }));
            tracing::warn!(generation, "pi rpc exited");
        });
        tokio::spawn(async move {
            let mut lines = BufReader::new(stderr).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                tracing::warn!(target: "pi", "{line}");
            }
        });
        Ok(Running { child, stdin, generation })
    }
}

fn alive(running: &mut Option<Running>) -> bool {
    running.as_mut().is_some_and(|r| matches!(r.child.try_wait(), Ok(None)))
}

fn dispatch(pending: &Pending, events: &broadcast::Sender<Value>, msg: Value) {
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
    let _ = events.send(msg);
}

#[cfg(test)]
mod tests {
    use super::*;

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
        Launch { program: "sh".into(), args: vec!["-c".into(), script.into()], env: vec![], cwd: std::env::temp_dir(), extension: false }
    }

    #[tokio::test]
    async fn request_response_events_and_errors() {
        let pi = PiProcess::new(fake_pi());
        let mut events = pi.subscribe();

        let data = pi.request(json!({"type": "get_state"}), DEFAULT_TIMEOUT).await.unwrap();
        assert_eq!(data, json!({"ok": true}));
        let event = events.recv().await.unwrap();
        assert_eq!(event["type"], "agent_start");
        assert_eq!(event["text"], "a\u{2028}b", "U+2028 must not split a record");

        let err = pi.request(json!({"type": "fail"}), DEFAULT_TIMEOUT).await.unwrap_err();
        assert!(matches!(err, PiError::Command { ref error, .. } if error == "nope"));

        let err = pi.request(json!({"type": "silent"}), Duration::from_millis(200)).await.unwrap_err();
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
        let err = pi.request(json!({"type": "die"}), DEFAULT_TIMEOUT).await.unwrap_err();
        assert!(matches!(err, PiError::Exited));
        let exit = events.recv().await.unwrap();
        assert_eq!((exit["type"].as_str(), exit["expected"].as_bool()), (Some("vesper_process_exit"), Some(false)), "a crash");

        pi.request(json!({"type": "get_state"}), DEFAULT_TIMEOUT).await.unwrap();
        assert_eq!(pi.generation(), 2);
        pi.stop().await;
        let exit = loop {
            let event = events.recv().await.unwrap();
            if event["type"] == "vesper_process_exit" { break event; }
        };
        assert_eq!(exit["expected"], true, "stopped by vesper");
    }
}
