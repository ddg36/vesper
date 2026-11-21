//! A persistent multiplexed connection. Only writes and initialization serialize;
//! a slow tool never holds the connection lock while waiting for its answer.
use super::{env_file, secret_env, Server, PROTOCOL, TIMEOUT};
use serde_json::{json, Value};
use std::{collections::HashMap, process::Stdio, sync::{Arc, Mutex as StdMutex, atomic::{AtomicBool, AtomicI64, Ordering}}, time::Duration};
use tokio::{io::{AsyncBufReadExt, AsyncWriteExt, BufReader}, process::{Child, ChildStdin}, sync::{oneshot, Mutex}, task::JoinHandle};

const MAX_FRAME: usize = 32 * 1024 * 1024;
type Pending = Arc<StdMutex<HashMap<i64, oneshot::Sender<Result<Value, String>>>>>;

enum Link {
    Stdio {
        child: Mutex<Child>,
        stdin: Arc<Mutex<ChildStdin>>,
        pending: Pending,
        reader: JoinHandle<()>,
    },
    Http {
        client: reqwest::Client,
        url: String,
        session: StdMutex<Option<String>>,
        bearer: Option<String>,
    },
}

pub(super) struct Conn {
    link: Link,
    next_id: AtomicI64,
    closed: Arc<AtomicBool>,
    pub catalog_changed: Arc<AtomicBool>,
}

// Dropping a timed-out or cancelled request must not retain its response sender.
struct PendingGuard { pending: Pending, id: i64 }
impl Drop for PendingGuard {
    fn drop(&mut self) { self.pending.lock().unwrap().remove(&self.id); }
}

fn fail_pending(pending: &Pending, error: &str) {
    for (_, tx) in pending.lock().unwrap().drain() {
        let _ = tx.send(Err(error.to_owned()));
    }
}

impl Drop for Conn {
    fn drop(&mut self) {
        self.closed.store(true, Ordering::Release);
        if let Link::Stdio { reader, pending, .. } = &self.link {
            reader.abort();
            fail_pending(pending, "mcp.disconnected");
        }
        // Child::kill_on_drop also handles failed/cancelled initialization.
    }
}

impl Conn {
    pub async fn open(server: &Server, cwd: Option<&std::path::Path>) -> Result<Self, String> {
        let keys: Vec<String> = serde_json::from_str(&server.env_keys).unwrap_or_default();
        let file = env_file(server.user_id, &server.name);
        // Secret IO only once per connection, away from the runtime worker.
        let secrets = tokio::task::spawn_blocking(move || secret_env(&file, &keys))
            .await.map_err(|e| e.to_string())?;
        let closed = Arc::new(AtomicBool::new(false));
        let changed = Arc::new(AtomicBool::new(false));
        let link = if server.transport == "stdio" {
            let args: Vec<String> = serde_json::from_str(&server.args).unwrap_or_default();
            let mut cmd = tokio::process::Command::new(server.command.as_deref().ok_or("mcp.no_command")?);
            crate::core::process::hide_console(&mut cmd);
            cmd.args(args).envs(secrets).stdin(Stdio::piped()).stdout(Stdio::piped())
                .stderr(Stdio::null()).kill_on_drop(true);
            if let Some(cwd) = cwd { cmd.current_dir(cwd); }
            let mut child = cmd.spawn().map_err(|e| format!("mcp.spawn_failed: {e}"))?;
            let stdin = Arc::new(Mutex::new(child.stdin.take().ok_or("mcp.spawn_failed")?));
            let mut stdout = BufReader::new(child.stdout.take().ok_or("mcp.spawn_failed")?);
            let pending: Pending = Arc::new(StdMutex::new(HashMap::new()));
            let (p, input, dead, dirty) = (pending.clone(), stdin.clone(), closed.clone(), changed.clone());
            let reader = tokio::spawn(async move {
                let mut frame = Vec::new();
                let error = loop {
                    // Scan only bytes not yet consumed; never rescan a growing string.
                    let chunk = match stdout.fill_buf().await {
                        Ok([]) => break "mcp.server_exited".to_owned(),
                        Ok(chunk) => chunk,
                        Err(e) => break format!("mcp.io: {e}"),
                    };
                    let end = chunk.iter().position(|b| *b == b'\n').map(|i| i + 1);
                    let count = end.unwrap_or(chunk.len());
                    if frame.len() + count > MAX_FRAME { break "mcp.frame_too_large".into(); }
                    frame.extend_from_slice(&chunk[..count]);
                    stdout.consume(count);
                    if end.is_none() { continue; }
                    let parsed = serde_json::from_slice::<Value>(&frame);
                    frame.clear();
                    let Ok(msg) = parsed else { continue };
                    if msg["method"] == "notifications/tools/list_changed" {
                        dirty.store(true, Ordering::Release);
                    }
                    if msg.get("result").is_some() || msg.get("error").is_some() {
                        if let Some(id) = msg["id"].as_i64() {
                            if let Some(tx) = p.lock().unwrap().remove(&id) { let _ = tx.send(Ok(msg)); }
                        }
                    } else if msg.get("method").is_some() && msg.get("id").is_some() {
                        let refuse = json!({"jsonrpc":"2.0", "id":msg["id"], "error":{"code":-32601,"message":"not supported by vesper"}});
                        if let Err(e) = write_message(&input, &refuse).await { break e; }
                    }
                };
                dead.store(true, Ordering::Release);
                fail_pending(&p, &error);
            });
            Link::Stdio { child: Mutex::new(child), stdin, pending, reader }
        } else {
            let bearer = secrets.into_iter().find(|(key, _)| key == "MCP_AUTH_TOKEN")
                .map(|(_, value)| value).filter(|value| !value.is_empty());
            let url = server.url.clone().ok_or("mcp.no_url")?;
            let parsed = reqwest::Url::parse(&url).map_err(|_| "mcp.bad_url")?;
            let loopback = matches!(parsed.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"));
            if bearer.is_some() && parsed.scheme() != "https" && !(parsed.scheme() == "http" && loopback) {
                return Err("mcp.bearer_requires_https_or_loopback".into());
            }
            Link::Http { client: reqwest::Client::builder().timeout(TIMEOUT)
                .connect_timeout(Duration::from_secs(2)).tcp_nodelay(true)
                .tcp_keepalive(Duration::from_secs(30)).pool_max_idle_per_host(8)
                .build().map_err(|e| e.to_string())?, url, session: StdMutex::new(None), bearer }
        };
        let conn = Self { link, next_id: AtomicI64::new(1), closed, catalog_changed: changed };
        conn.request("initialize", json!({"protocolVersion":PROTOCOL,"capabilities":{},
            "clientInfo":{"name":"vesper","version":env!("CARGO_PKG_VERSION")}})).await?;
        conn.notify("notifications/initialized", None).await?;
        Ok(conn)
    }

    pub async fn close(&self) {
        self.closed.store(true, Ordering::Release);
        if let Link::Stdio { reader, pending, child, .. } = &self.link {
            reader.abort();
            fail_pending(pending, "mcp.disconnected");
            let _ = child.lock().await.kill().await;
        }
    }

    pub fn is_closed(&self) -> bool { self.closed.load(Ordering::Acquire) }

    async fn http_send(&self, message: &Value) -> Result<reqwest::Response, String> {
        let Link::Http { client, url, session, bearer } = &self.link else { unreachable!() };
        let session_id = session.lock().unwrap().clone();
        let mut req = client.post(url).header("accept", "application/json, text/event-stream")
            .header("MCP-Protocol-Version", PROTOCOL).json(message);
        if let Some(token) = bearer { req = req.bearer_auth(token); }
        if let Some(id) = &session_id { req = req.header("mcp-session-id", id); }
        let res = req.send().await.map_err(|e| format!("mcp.io: {e}"))?;
        if !res.status().is_success() { return Err(format!("mcp.http_{}", res.status().as_u16())); }
        if message["method"] == "initialize" {
            if let Some(id) = res.headers().get("mcp-session-id").and_then(|h| h.to_str().ok()) {
                *session.lock().unwrap() = Some(id.to_owned());
            }
        }
        Ok(res)
    }

    async fn notify(&self, method: &str, params: Option<Value>) -> Result<(), String> {
        let mut message = json!({"jsonrpc":"2.0", "method":method});
        if let Some(params) = params { message["params"] = params; }
        match &self.link {
            Link::Stdio { stdin, .. } => write_message(stdin, &message).await,
            Link::Http { .. } => self.http_send(&message).await.map(|_| ()),
        }
    }

    pub async fn request(&self, method: &str, params: Value) -> Result<Value, String> {
        if self.is_closed() { return Err("mcp.disconnected".into()); }
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let message = json!({"jsonrpc":"2.0", "id":id, "method":method, "params":params});
        let result = tokio::time::timeout(TIMEOUT, async {
            match &self.link {
                Link::Stdio { stdin, pending, .. } => {
                    let (tx, rx) = oneshot::channel();
                    pending.lock().unwrap().insert(id, tx);
                    let _guard = PendingGuard { pending: pending.clone(), id };
                    if self.is_closed() { return Err("mcp.disconnected".into()); }
                    write_message(stdin, &message).await?;
                    rx.await.map_err(|_| "mcp.server_exited".to_owned())?
                }
                Link::Http { .. } => {
                    let mut response = self.http_send(&message).await?;
                    let sse = response.headers().get("content-type").and_then(|h| h.to_str().ok())
                        .is_some_and(|v| v.starts_with("text/event-stream"));
                    let mut body = Vec::new();
                    let mut scanned = 0;
                    while let Some(chunk) = response.chunk().await.map_err(|e| format!("mcp.io: {e}"))? {
                        if body.len() + chunk.len() > MAX_FRAME { return Err("mcp.frame_too_large".into()); }
                        body.extend_from_slice(&chunk);
                        if sse {
                            while scanned < body.len() {
                                let end = if body[scanned..].starts_with(b"\n\n") { Some(scanned + 2) }
                                    else if body[scanned..].starts_with(b"\r\n\r\n") { Some(scanned + 4) } else { None };
                                if let Some(end) = end {
                                    let event = String::from_utf8_lossy(&body[..end]);
                                    if event.contains("notifications/tools/list_changed") {
                                        self.catalog_changed.store(true, Ordering::Release);
                                    }
                                    if let Some(answer) = super::pick_answer(&event, id) { return Ok(answer); }
                                    body.drain(..end);
                                    scanned = 0;
                                } else { scanned += 1; }
                            }
                            scanned = scanned.saturating_sub(3);
                        }
                    }
                    super::pick_answer(&String::from_utf8_lossy(&body), id).ok_or_else(|| "mcp.no_answer".into())
                }
            }
        }).await;
        let answer = match result {
            Ok(result) => result?,
            Err(_) => {
                // Bound cancellation too: a wedged peer must not block cleanup.
                let _ = tokio::time::timeout(Duration::from_millis(100), self.notify("notifications/cancelled",
                    Some(json!({"requestId":id,"reason":"request timed out"})))).await;
                return Err("mcp.timeout".into());
            }
        };
        if let Some(error) = answer.get("error") {
            return Err(format!("mcp.error: {}", error["message"].as_str().unwrap_or("unknown")));
        }
        Ok(answer["result"].clone())
    }

    #[cfg(test)]
    pub fn pending_count(&self) -> usize {
        match &self.link { Link::Stdio { pending, .. } => pending.lock().unwrap().len(), _ => 0 }
    }
}

async fn write_message(stdin: &Mutex<ChildStdin>, message: &Value) -> Result<(), String> {
    let mut frame = serde_json::to_vec(message).map_err(|e| e.to_string())?;
    frame.push(b'\n');
    stdin.lock().await.write_all(&frame).await.map_err(|e| format!("mcp.io: {e}"))
}
