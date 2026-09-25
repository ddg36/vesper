// MCP client (engine, no tab): the person's MCP servers (`mcp_servers`), their
// tools cached in `mcp_tools`, and calls to them. A server's tools reach Pi
// and the relays as vesper tools named `mcp.<server>.<tool>`, gated with
// scope `mcp` (api/tools.rs). Transports: stdio (a child process speaking
// newline-delimited JSON-RPC) and Streamable HTTP (POST, JSON or SSE answer).
// Secrets never enter the DB: a server's `env_keys` are read from
// `<secrets>/mcp/<user>/<server>.env` (KEY=value lines) when it starts.

use std::collections::HashMap;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::{Arc, Mutex as StdMutex, OnceLock};
use std::time::Duration;

use serde_json::{json, Value};
use sqlx::SqlitePool;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, ChildStdout};
use tokio::sync::Mutex;

use crate::core::{now_ms, paths};

const TIMEOUT: Duration = Duration::from_secs(60);
const PROTOCOL: &str = "2025-06-18";

#[derive(Clone, Debug, sqlx::FromRow)]
pub struct Server {
    pub id: String,
    pub user_id: i64,
    pub name: String,
    pub transport: String,
    pub command: Option<String>,
    pub args: String,
    pub cwd: Option<String>,
    pub url: Option<String>,
    pub env_keys: String,
}

enum Link {
    Stdio { _child: Child, stdin: ChildStdin, stdout: BufReader<ChildStdout> },
    Http { client: reqwest::Client, url: String, session: Option<String> },
}

struct Conn {
    link: Link,
    next_id: i64,
}

// ponytail: one request at a time per server (a Mutex per connection), no
// multiplexing; enough for tool calls, upgrade with a pending-id map if a
// server's calls must overlap.
fn conns() -> &'static StdMutex<HashMap<String, Arc<Mutex<Option<Conn>>>>> {
    static CONNS: OnceLock<StdMutex<HashMap<String, Arc<Mutex<Option<Conn>>>>>> = OnceLock::new();
    CONNS.get_or_init(Default::default)
}

fn slot(server_id: &str) -> Arc<Mutex<Option<Conn>>> {
    conns().lock().unwrap().entry(server_id.to_owned()).or_default().clone()
}

/// Forgets a server's connection (its process is killed when dropped).
pub async fn disconnect(server_id: &str) {
    let slot = conns().lock().unwrap().remove(server_id);
    if let Some(slot) = slot {
        slot.lock().await.take();
    }
}

pub fn env_file(user_id: i64, server: &str) -> PathBuf {
    paths::secrets_dir().join("mcp").join(user_id.to_string()).join(format!("{server}.env"))
}

/// The values of the server's `env_keys`, from its env file; nothing else.
pub fn secret_env(file: &std::path::Path, keys: &[String]) -> Vec<(String, String)> {
    let text = std::fs::read_to_string(file).unwrap_or_default();
    text.lines()
        .filter_map(|line| line.split_once('='))
        .map(|(k, v)| (k.trim().to_owned(), v.trim().trim_matches('"').to_owned()))
        .filter(|(k, _)| keys.contains(k))
        .collect()
}

async fn open(server: &Server) -> Result<Conn, String> {
    let link = match server.transport.as_str() {
        "stdio" => {
            let args: Vec<String> = serde_json::from_str(&server.args).unwrap_or_default();
            let keys: Vec<String> = serde_json::from_str(&server.env_keys).unwrap_or_default();
            let mut cmd = tokio::process::Command::new(server.command.as_deref().ok_or("mcp.no_command")?);
            cmd.args(&args).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);
            if let Some(cwd) = &server.cwd {
                cmd.current_dir(cwd);
            }
            cmd.envs(secret_env(&env_file(server.user_id, &server.name), &keys));
            let mut child = cmd.spawn().map_err(|e| format!("mcp.spawn_failed: {e}"))?;
            let stdin = child.stdin.take().ok_or("mcp.spawn_failed")?;
            let stdout = BufReader::new(child.stdout.take().ok_or("mcp.spawn_failed")?);
            Link::Stdio { _child: child, stdin, stdout }
        }
        _ => Link::Http {
            client: reqwest::Client::builder().timeout(TIMEOUT).build().map_err(|e| e.to_string())?,
            url: server.url.clone().ok_or("mcp.no_url")?,
            session: None,
        },
    };
    let mut conn = Conn { link, next_id: 1 };
    request(&mut conn, "initialize", json!({
        "protocolVersion": PROTOCOL,
        "capabilities": {},
        "clientInfo": { "name": "vesper", "version": env!("CARGO_PKG_VERSION") },
    }))
    .await?;
    notify(&mut conn, "notifications/initialized").await?;
    Ok(conn)
}

async fn notify(conn: &mut Conn, method: &str) -> Result<(), String> {
    let message = json!({ "jsonrpc": "2.0", "method": method });
    match &mut conn.link {
        Link::Stdio { stdin, .. } => {
            stdin.write_all(format!("{message}\n").as_bytes()).await.map_err(|e| e.to_string())
        }
        Link::Http { client, url, session } => {
            let mut req = client.post(url.as_str()).header("accept", "application/json, text/event-stream").json(&message);
            if let Some(s) = session {
                req = req.header("mcp-session-id", s.as_str());
            }
            req.send().await.map(|_| ()).map_err(|e| e.to_string())
        }
    }
}

/// The JSON-RPC answer with this id from an SSE body or a JSON one.
pub fn pick_answer(body: &str, id: i64) -> Option<Value> {
    let parsed: Vec<Value> = if body.trim_start().starts_with(['{', '[']) {
        match serde_json::from_str::<Value>(body).ok()? {
            Value::Array(list) => list,
            one => vec![one],
        }
    } else {
        body.lines().filter_map(|l| l.strip_prefix("data:")).filter_map(|d| serde_json::from_str(d.trim()).ok()).collect()
    };
    parsed.into_iter().find(|m| m["id"] == id && (m.get("result").is_some() || m.get("error").is_some()))
}

async fn request(conn: &mut Conn, method: &str, params: Value) -> Result<Value, String> {
    let id = conn.next_id;
    conn.next_id += 1;
    let message = json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params });
    let answer = match &mut conn.link {
        Link::Stdio { stdin, stdout, .. } => {
            stdin.write_all(format!("{message}\n").as_bytes()).await.map_err(|e| format!("mcp.io: {e}"))?;
            tokio::time::timeout(TIMEOUT, async {
                loop {
                    let mut line = String::new();
                    if stdout.read_line(&mut line).await.map_err(|e| format!("mcp.io: {e}"))? == 0 {
                        return Err("mcp.server_exited".to_owned());
                    }
                    let Ok(msg) = serde_json::from_str::<Value>(&line) else { continue };
                    if msg["id"] == id && (msg.get("result").is_some() || msg.get("error").is_some()) {
                        return Ok(msg);
                    }
                    // A request from the server (roots, sampling...): vesper offers none.
                    if msg.get("method").is_some() && msg.get("id").is_some() {
                        let refuse = json!({ "jsonrpc": "2.0", "id": msg["id"], "error": { "code": -32601, "message": "not supported by vesper" } });
                        stdin.write_all(format!("{refuse}\n").as_bytes()).await.map_err(|e| format!("mcp.io: {e}"))?;
                    }
                }
            })
            .await
            .map_err(|_| "mcp.timeout".to_owned())??
        }
        Link::Http { client, url, session } => {
            let mut req = client.post(url.as_str()).header("accept", "application/json, text/event-stream").json(&message);
            if let Some(s) = session.as_deref() {
                req = req.header("mcp-session-id", s);
            }
            let res = req.send().await.map_err(|e| format!("mcp.io: {e}"))?;
            if let Some(s) = res.headers().get("mcp-session-id").and_then(|h| h.to_str().ok()) {
                *session = Some(s.to_owned());
            }
            if !res.status().is_success() {
                return Err(format!("mcp.http_{}", res.status().as_u16()));
            }
            let body = res.text().await.map_err(|e| format!("mcp.io: {e}"))?;
            pick_answer(&body, id).ok_or("mcp.no_answer")?
        }
    };
    if let Some(err) = answer.get("error") {
        return Err(format!("mcp.error: {}", err["message"].as_str().unwrap_or("unknown")));
    }
    Ok(answer["result"].clone())
}

/// One request on the server's connection, opened on first use; a broken
/// connection is dropped so the next call starts the server again.
async fn with_conn(server: &Server, method: &str, params: Value) -> Result<Value, String> {
    let slot = slot(&server.id);
    let mut guard = slot.lock().await;
    if guard.is_none() {
        *guard = Some(open(server).await?);
    }
    let outcome = request(guard.as_mut().unwrap(), method, params).await;
    if outcome.as_ref().is_err_and(|e| e.starts_with("mcp.io") || e == "mcp.server_exited" || e == "mcp.timeout") {
        guard.take();
    }
    outcome
}

pub async fn load(db: &SqlitePool, user_id: i64, server_id: &str) -> Result<Option<Server>, sqlx::Error> {
    sqlx::query_as("SELECT id, user_id, name, transport, command, args, cwd, url, env_keys FROM mcp_servers WHERE id = ? AND user_id = ?")
        .bind(server_id)
        .bind(user_id)
        .fetch_optional(db)
        .await
}

/// Connects, reads the server's tools and replaces its cached list; the
/// person's choices (enabled, risk) survive for tools that are still there.
pub async fn refresh(db: &SqlitePool, server: &Server) -> Result<usize, String> {
    disconnect(&server.id).await;
    let listed = with_conn(server, "tools/list", json!({})).await;
    let now = now_ms();
    let tools = match listed {
        Ok(result) => result["tools"].as_array().cloned().unwrap_or_default(),
        Err(err) => {
            let _ = sqlx::query("UPDATE mcp_servers SET last_error = ?, updated_at = ? WHERE id = ?").bind(&err).bind(now).bind(&server.id).execute(db).await;
            return Err(err);
        }
    };
    let mut tx = db.begin().await.map_err(|e| e.to_string())?;
    for tool in &tools {
        let annotations = tool.get("annotations").cloned().unwrap_or(json!({}));
        // What the server says about itself sets the first risk; the person may change it.
        let risk = if annotations["readOnlyHint"] == true { "low" } else if annotations["destructiveHint"] == true { "high" } else { "medium" };
        sqlx::query(
            "INSERT INTO mcp_tools (server_id, name, description, input_schema, annotations, risk, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT (server_id, name) DO UPDATE SET description = excluded.description, input_schema = excluded.input_schema, annotations = excluded.annotations, seen_at = excluded.seen_at",
        )
        .bind(&server.id)
        .bind(tool["name"].as_str().unwrap_or_default())
        .bind(tool["description"].as_str().unwrap_or_default())
        .bind(tool.get("inputSchema").cloned().unwrap_or(json!({"type": "object"})).to_string())
        .bind(annotations.to_string())
        .bind(risk)
        .bind(now)
        .execute(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
    }
    sqlx::query("DELETE FROM mcp_tools WHERE server_id = ? AND seen_at < ?").bind(&server.id).bind(now).execute(&mut *tx).await.map_err(|e| e.to_string())?;
    sqlx::query("UPDATE mcp_servers SET last_error = NULL, connected_at = ?, updated_at = ? WHERE id = ?").bind(now).bind(now).bind(&server.id).execute(&mut *tx).await.map_err(|e| e.to_string())?;
    tx.commit().await.map_err(|e| e.to_string())?;
    Ok(tools.len())
}

pub async fn call(server: &Server, tool: &str, args: Value) -> Result<Value, String> {
    let result = with_conn(server, "tools/call", json!({ "name": tool, "arguments": args })).await?;
    if result["isError"] == true {
        let text = result["content"].as_array().into_iter().flatten().filter_map(|c| c["text"].as_str()).collect::<Vec<_>>().join("\n");
        return Err(format!("mcp.tool_error: {text}"));
    }
    Ok(json!({ "content": result["content"] }))
}

/// The person's enabled MCP tools as vesper catalog entries (enabled servers only).
pub async fn catalog(db: &SqlitePool, user_id: i64) -> Result<Vec<Value>, sqlx::Error> {
    let rows: Vec<(String, String, String, String, String)> = sqlx::query_as(
        "SELECT s.name, t.name, t.description, t.input_schema, t.risk FROM mcp_tools t JOIN mcp_servers s ON s.id = t.server_id
         WHERE s.user_id = ? AND s.enabled = 1 AND t.enabled = 1 ORDER BY s.name, t.name",
    )
    .bind(user_id)
    .fetch_all(db)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(server, tool, description, schema, risk)| {
            let name = tool_name(&server, &tool);
            json!({ "name": name, "pi_name": pi_name(&name), "description": format!("[MCP {server}] {description}"),
                    "input_schema": serde_json::from_str::<Value>(&schema).unwrap_or(json!({"type": "object"})), "risk": risk })
        })
        .collect())
}

/// Pi's tool names allow letters, digits and `_` only.
pub fn pi_name(name: &str) -> String {
    format!("vesper_{}", name.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '_' }).collect::<String>())
}

/// The enabled server and risk of one of the person's MCP tools, by its vesper name.
pub async fn resolve(db: &SqlitePool, user_id: i64, name: &str) -> Result<Option<(Server, String)>, sqlx::Error> {
    let Some((server, tool)) = split_name(name) else { return Ok(None) };
    let row: Option<(String, String)> = sqlx::query_as(
        "SELECT s.id, t.risk FROM mcp_tools t JOIN mcp_servers s ON s.id = t.server_id WHERE s.user_id = ? AND s.name = ? AND t.name = ? AND s.enabled = 1 AND t.enabled = 1",
    )
    .bind(user_id)
    .bind(server)
    .bind(tool)
    .fetch_optional(db)
    .await?;
    let Some((id, risk)) = row else { return Ok(None) };
    Ok(load(db, user_id, &id).await?.map(|s| (s, risk)))
}

/// A vesper name for an MCP tool: `mcp.<server>.<tool>`.
pub fn tool_name(server: &str, tool: &str) -> String {
    format!("mcp.{server}.{tool}")
}

pub fn split_name(name: &str) -> Option<(&str, &str)> {
    name.strip_prefix("mcp.")?.split_once('.')
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::testing::TestDb;

    #[test]
    fn answers_env_and_names() {
        assert_eq!(pick_answer("event: message\ndata: {\"jsonrpc\":\"2.0\",\"id\":3,\"result\":{\"ok\":1}}\n\n", 3).unwrap()["result"]["ok"], 1);
        assert_eq!(pick_answer("{\"jsonrpc\":\"2.0\",\"id\":2,\"result\":{}}", 2).unwrap()["id"], 2);
        assert!(pick_answer("{\"jsonrpc\":\"2.0\",\"method\":\"note\"}", 2).is_none());
        let file = std::env::temp_dir().join(format!("vesper-mcp-{}.env", uuid::Uuid::new_v4()));
        std::fs::write(&file, "TOKEN=\"abc\"\nOTHER=nope\n# c\n").unwrap();
        assert_eq!(secret_env(&file, &["TOKEN".into()]), vec![("TOKEN".to_owned(), "abc".to_owned())]);
        std::fs::remove_file(file).unwrap();
        assert_eq!(split_name(&tool_name("git", "log.read")), Some(("git", "log.read")));
        assert_eq!(split_name("web.fetch"), None);
    }

    /// A tiny MCP server written in sh: initialize, tools/list, tools/call echo.
    #[tokio::test]
    async fn a_stdio_server_lists_and_runs_its_tools() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0)").await;
        let script = r#"while IFS= read -r line; do
  id=$(printf '%s' "$line" | sed -n 's/.*"id":\([0-9]*\).*/\1/p')
  case "$line" in
    *'"initialize"'*) printf '{"jsonrpc":"2.0","id":%s,"result":{"protocolVersion":"2025-06-18","capabilities":{},"serverInfo":{"name":"t"}}}\n' "$id" ;;
    *'"tools/list"'*) printf '{"jsonrpc":"2.0","method":"notifications/log"}\n{"jsonrpc":"2.0","id":%s,"result":{"tools":[{"name":"echo","description":"Echo","inputSchema":{"type":"object"},"annotations":{"readOnlyHint":true}}]}}\n' "$id" ;;
    *'"tools/call"'*) printf '{"jsonrpc":"2.0","id":%s,"result":{"content":[{"type":"text","text":"hi"}]}}\n' "$id" ;;
  esac
done"#;
        let args = serde_json::to_string(&["-c", script]).unwrap();
        sqlx::query("INSERT INTO mcp_servers (id, user_id, name, transport, command, args, created_at, updated_at) VALUES ('s1', 1, 'echo', 'stdio', 'sh', ?, 0, 0)")
            .bind(&args).execute(&db.pool).await.unwrap();
        let server = load(&db.pool, 1, "s1").await.unwrap().unwrap();
        assert_eq!(refresh(&db.pool, &server).await, Ok(1));
        assert_eq!(db.int("SELECT count(*) FROM mcp_tools WHERE server_id = 's1' AND risk = 'low'").await, 1);
        assert_eq!(call(&server, "echo", json!({})).await.unwrap()["content"][0]["text"], "hi");
        disconnect("s1").await;
        db.close().await;
    }
}
