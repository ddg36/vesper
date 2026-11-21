// Persistent MCP client: tools are permission-gated by api/tools.rs.
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex as StdMutex, OnceLock};
use std::time::{Duration, Instant};
use serde_json::{json, Value};
use sqlx::SqlitePool;
use tokio::sync::Mutex;
use crate::core::{mcp_workspace, now_ms, paths};
pub(crate) mod instructions;
mod transport;
pub(crate) mod prompts;
use transport::Conn;
const TIMEOUT: Duration = Duration::from_secs(60);
const PROTOCOL: &str = "2025-06-18";

#[derive(Default)]
struct Slot {
    conn: Option<Arc<Conn>>,
    cwd: Option<PathBuf>,
    failed: Option<(Instant, String)>,
}
fn conns() -> &'static StdMutex<HashMap<String, Arc<Mutex<Slot>>>> {
    static CONNS: OnceLock<StdMutex<HashMap<String, Arc<Mutex<Slot>>>>> = OnceLock::new();
    CONNS.get_or_init(Default::default)
}
fn slot(server_id: &str) -> Arc<Mutex<Slot>> {
    conns().lock().unwrap().entry(server_id.to_owned()).or_default().clone()
}
pub async fn disconnect(server_id: &str) {
    let removed = conns().lock().unwrap().remove(server_id);
    if let Some(slot) = removed {
        if let Some(conn) = slot.lock().await.conn.take() { conn.close().await; }
    }
}
pub async fn effective_cwd(db: &SqlitePool, server: &Server) -> Result<Option<PathBuf>, mcp_workspace::Error> {
    if server.transport != "stdio" {
        Ok(None)
    } else if let Some(cwd) = &server.cwd {
        Ok(Some(PathBuf::from(cwd)))
    } else {
        mcp_workspace::resolve(db, server.user_id).await
    }
}

async fn with_conn(server: &Server, cwd: Option<PathBuf>, method: &str, params: Value) -> Result<Value, String> {
    let slot = slot(&server.id);
    let conn = {
        let mut guard = slot.lock().await;
        if guard.cwd != cwd {
            // Calls already using the old child can finish before it is dropped.
            guard.conn.take();
            guard.failed = None;
            guard.cwd = cwd;
        }
        if guard.conn.as_ref().is_some_and(|c| c.is_closed()) { guard.conn.take(); }
        if guard.conn.is_none() {
            if let Some((when, error)) = &guard.failed {
                if when.elapsed() < Duration::from_secs(1) { return Err(error.clone()); }
            }
            match Conn::open(server, guard.cwd.as_deref()).await {
                Ok(conn) => { guard.conn = Some(Arc::new(conn)); guard.failed = None; }
                Err(error) => { guard.failed = Some((Instant::now(), error.clone())); return Err(error); }
            }
        }
        guard.conn.as_ref().unwrap().clone()
    };
    let result = conn.request(method, params).await;
    if result.as_ref().is_err_and(|e| e.starts_with("mcp.io") || matches!(e.as_str(),
        "mcp.server_exited" | "mcp.disconnected" | "mcp.timeout" | "mcp.http_404" | "mcp.frame_too_large")) {
        let mut guard = slot.lock().await;
        // An old in-flight failure must not discard a newer connection.
        if guard.conn.as_ref().is_some_and(|current| Arc::ptr_eq(current, &conn)) {
            guard.conn.take();
            guard.failed = Some((Instant::now(), result.as_ref().unwrap_err().clone()));
        }
        drop(guard);
        conn.close().await;
    }
    result
}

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

pub fn env_file(user_id: i64, server: &str) -> PathBuf {
    paths::secrets_dir()
        .join("mcp")
        .join(user_id.to_string())
        .join(format!("{server}.env"))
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

/// The JSON-RPC answer with this id from an SSE body or a JSON one.
pub fn pick_answer(body: &str, id: i64) -> Option<Value> {
    let parsed: Vec<Value> = if body.trim_start().starts_with(['{', '[']) {
        match serde_json::from_str::<Value>(body).ok()? {
            Value::Array(list) => list,
            one => vec![one],
        }
    } else {
        body.lines()
            .filter_map(|l| l.strip_prefix("data:"))
            .filter_map(|d| serde_json::from_str(d.trim()).ok())
            .collect()
    };
    parsed
        .into_iter()
        .find(|m| m["id"] == id && (m.get("result").is_some() || m.get("error").is_some()))
}

pub async fn load(
    db: &SqlitePool,
    user_id: i64,
    server_id: &str,
) -> Result<Option<Server>, sqlx::Error> {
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
    refresh_connected(db, server).await
}

async fn refresh_connected(db: &SqlitePool, server: &Server) -> Result<usize, String> {
    let listed = match effective_cwd(db, server).await {
        Ok(cwd) => with_conn(server, cwd, "tools/list", json!({})).await,
        Err(error) => Err(error.to_string()),
    };
    let now = now_ms();
    let tools = match listed {
        Ok(result) => result["tools"].as_array().cloned().unwrap_or_default(),
        Err(err) => {
            let _ =
                sqlx::query("UPDATE mcp_servers SET last_error = ?, updated_at = ? WHERE id = ?")
                    .bind(&err)
                    .bind(now)
                    .bind(&server.id)
                    .execute(db)
                    .await;
            return Err(err);
        }
    };
    let mut tx = db.begin().await.map_err(|e| e.to_string())?;
    for tool in &tools {
        let annotations = tool.get("annotations").cloned().unwrap_or(json!({}));
        // What the server says about itself sets the first risk; the person may change it.
        let risk = if annotations["readOnlyHint"] == true {
            "low"
        } else if annotations["destructiveHint"] == true {
            "high"
        } else {
            "medium"
        };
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
    sqlx::query("DELETE FROM mcp_tools WHERE server_id = ? AND seen_at < ?")
        .bind(&server.id)
        .bind(now)
        .execute(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
    sqlx::query(
        "UPDATE mcp_servers SET last_error = NULL, connected_at = ?, updated_at = ? WHERE id = ?",
    )
    .bind(now)
    .bind(now)
    .bind(&server.id)
    .execute(&mut *tx)
    .await
    .map_err(|e| e.to_string())?;
    tx.commit().await.map_err(|e| e.to_string())?;
    Ok(tools.len())
}

pub async fn call(server: &Server, cwd: Option<PathBuf>, tool: &str, args: Value) -> Result<Value, String> {
    let result = with_conn(
        server,
        cwd,
        "tools/call",
        json!({ "name": tool, "arguments": args }),
    )
    .await?;
    if result["isError"] == true {
        let text = result["content"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|c| c["text"].as_str())
            .collect::<Vec<_>>()
            .join("\n");
        return Err(format!("mcp.tool_error: {text}"));
    }
    Ok(result)
}

/// The person's enabled MCP tools as vesper catalog entries (enabled servers only).
pub async fn catalog(db: &SqlitePool, user_id: i64) -> Result<Vec<Value>, sqlx::Error> {
    let slots: Vec<_> = conns().lock().unwrap().iter()
        .map(|(id, slot)| (id.clone(), slot.clone())).collect();
    for (id, slot) in slots {
        let conn = slot.lock().await.conn.clone();
        if let Some(conn) = conn {
            if conn.catalog_changed.load(std::sync::atomic::Ordering::Acquire) {
                if let Some(server) = load(db, user_id, &id).await? {
                    if conn.catalog_changed.swap(false, std::sync::atomic::Ordering::AcqRel)
                        && refresh_connected(db, &server).await.is_err() {
                        conn.catalog_changed.store(true, std::sync::atomic::Ordering::Release);
                    }
                }
            }
        }
    }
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
    format!(
        "vesper_{}",
        name.chars()
            .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
            .collect::<String>()
    )
}

/// The enabled server and risk of one of the person's MCP tools, by its vesper name.
pub async fn resolve(
    db: &SqlitePool,
    user_id: i64,
    name: &str,
) -> Result<Option<(Server, String)>, sqlx::Error> {
    let Some((server, tool)) = split_name(name) else {
        return Ok(None);
    };
    let row: Option<(String, String)> = sqlx::query_as(
        "SELECT s.id, t.risk FROM mcp_tools t JOIN mcp_servers s ON s.id = t.server_id WHERE s.user_id = ? AND s.name = ? AND t.name = ? AND s.enabled = 1 AND t.enabled = 1",
    )
    .bind(user_id)
    .bind(server)
    .bind(tool)
    .fetch_optional(db)
    .await?;
    let Some((id, risk)) = row else {
        return Ok(None);
    };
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
mod transport_tests;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::testing::TestDb;

    #[tokio::test]
    async fn mcp_workspace_restarts_only_stdio_connections_without_an_explicit_cwd() {
        let Some(node) = crate::core::discovery::find_node() else {
            eprintln!("skipped: Node not installed");
            return;
        };
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0)").await;
        let root = std::env::temp_dir().join(format!("vesper-mcp-stdio-{}", uuid::Uuid::new_v4()));
        let first = root.join("first workspace");
        let second = root.join("second workspace");
        std::fs::create_dir_all(&first).unwrap();
        std::fs::create_dir_all(&second).unwrap();
        let script = r#"require('node:readline').createInterface({input:process.stdin}).on('line', line => {
  const message = JSON.parse(line);
  if ('id' in message) console.log(JSON.stringify({jsonrpc:'2.0', id:message.id, result:{cwd:process.cwd()}}));
});"#;
        let server = Server {
            id: uuid::Uuid::new_v4().to_string(), user_id: 1, name: "test".into(),
            transport: "stdio".into(), command: Some(node.display().to_string()),
            args: json!(["-e", script]).to_string(), cwd: None, url: None, env_keys: "[]".into(),
        };
        let explicit = Server { id: format!("{}-explicit", server.id),
            cwd: Some(first.display().to_string()), ..server.clone() };
        async fn launched_in(db: &SqlitePool, server: &Server, path: &std::path::Path) {
            let cwd = effective_cwd(db, server).await.unwrap();
            let result = call(server, cwd, "cwd", json!({})).await.unwrap();
            assert_eq!(std::fs::canonicalize(result["cwd"].as_str().unwrap()).unwrap(),
                std::fs::canonicalize(path).unwrap());
        }
        mcp_workspace::set(&db.pool, 1, first.to_str()).await.unwrap();
        launched_in(&db.pool, &server, &first).await;
        launched_in(&db.pool, &explicit, &first).await;
        mcp_workspace::set(&db.pool, 1, second.to_str()).await.unwrap();
        launched_in(&db.pool, &server, &second).await;
        launched_in(&db.pool, &explicit, &first).await;
        mcp_workspace::set(&db.pool, 1, None).await.unwrap();
        launched_in(&db.pool, &server, &std::env::current_dir().unwrap()).await;
        disconnect(&server.id).await;
        disconnect(&explicit.id).await;
        std::fs::remove_dir_all(root).unwrap();
        db.close().await;
    }

    #[test]
    fn answers_env_and_names() {
        assert_eq!(
            pick_answer(
                "event: message\ndata: {\"jsonrpc\":\"2.0\",\"id\":3,\"result\":{\"ok\":1}}\n\n",
                3
            )
            .unwrap()["result"]["ok"],
            1
        );
        assert_eq!(
            pick_answer("{\"jsonrpc\":\"2.0\",\"id\":2,\"result\":{}}", 2).unwrap()["id"],
            2
        );
        assert!(pick_answer("{\"jsonrpc\":\"2.0\",\"method\":\"note\"}", 2).is_none());
        let file = std::env::temp_dir().join(format!("vesper-mcp-{}.env", uuid::Uuid::new_v4()));
        std::fs::write(&file, "TOKEN=\"abc\"\nOTHER=nope\n# c\n").unwrap();
        assert_eq!(
            secret_env(&file, &["TOKEN".into()]),
            vec![("TOKEN".to_owned(), "abc".to_owned())]
        );
        std::fs::remove_file(file).unwrap();
        assert_eq!(
            split_name(&tool_name("git", "log.read")),
            Some(("git", "log.read"))
        );
        assert_eq!(split_name("web.fetch"), None);
    }

    /// A tiny MCP server written in sh: initialize, tools/list, tools/call echo.
    #[tokio::test]
    async fn a_stdio_server_lists_and_runs_its_tools() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0)")
            .await;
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
        assert_eq!(
            db.int("SELECT count(*) FROM mcp_tools WHERE server_id = 's1' AND risk = 'low'")
                .await,
            1
        );
        assert_eq!(
            call(&server, None, "echo", json!({})).await.unwrap()["content"][0]["text"],
            "hi"
        );
        disconnect("s1").await;
        db.close().await;
    }

    /// Real live E2E test: Vesper MCP client connects to Aurora MCP server with Bearer auth,
    /// performs initialize, notifications/initialized, tools/list, and calls aurora.tabs.list.
    #[tokio::test]
    async fn http_mcp_client_with_bearer_against_aurora() {
        let token_path = std::path::Path::new("/mnt/c/Users/Administrator/Downloads/core_instruction/aurora/user/config/service-token.txt");
        if !token_path.exists() {
            return;
        }
        let token = std::fs::read_to_string(token_path).unwrap_or_default().trim().to_owned();
        if token.is_empty() {
            return;
        }

        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'deml', 0)").await;

        let env_path = crate::mcp::env_file(1, "aurora_test");
        std::fs::create_dir_all(env_path.parent().unwrap()).unwrap();
        std::fs::write(&env_path, format!("MCP_AUTH_TOKEN={token}\n")).unwrap();

        sqlx::query("INSERT INTO mcp_servers (id, user_id, name, transport, url, env_keys, created_at, updated_at) VALUES ('s_aurora', 1, 'aurora_test', 'http', 'http://127.0.0.1:7779/mcp', '[\"MCP_AUTH_TOKEN\"]', 0, 0)")
            .execute(&db.pool).await.unwrap();
        let server = load(&db.pool, 1, "s_aurora").await.unwrap().unwrap();

        let count = refresh(&db.pool, &server).await;
        assert!(count.is_ok(), "Failed to refresh from Aurora: {:?}", count);
        let n = count.unwrap();
        assert!(n >= 50, "Expected at least 50 tools from Aurora, got {}", n);

        // Verify tools in mcp_tools table
        let tabs_tool = db.int("SELECT count(*) FROM mcp_tools WHERE server_id = 's_aurora' AND name = 'aurora.tabs.list'").await;
        assert_eq!(tabs_tool, 1, "aurora.tabs.list should be present in mcp_tools");

        // Call specialized tool: aurora.tabs.list
        let call_res = call(&server, None, "aurora.tabs.list", json!({})).await;
        assert!(call_res.is_ok(), "Failed to call aurora.tabs.list: {:?}", call_res);

        disconnect("s_aurora").await;
        let _ = std::fs::remove_file(&env_path);
        db.close().await;
    }
}
