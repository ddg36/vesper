// Pi: pure backend, no tab. vesper drives the Pi CLI in RPC mode; Pi owns
// conversations, skills and settings, vesper owns lanes, identity and UI.

pub mod control;
pub mod process;
pub mod usage;

use std::path::{Path, PathBuf};
use std::sync::Arc;

use dashmap::DashMap;
use serde_json::{json, Value};
use sqlx::SqlitePool;
use tokio::sync::broadcast;

use crate::core::hub::Hub;
use crate::core::notifications::{self, NewNotification};
use crate::core::{discovery, permissions, sessions};
pub use process::{Launch, PiError, PiProcess, DEFAULT_TIMEOUT};

const EPHEMERAL_LANE: &str = "__ephemeral__";

#[derive(thiserror::Error, Debug)]
pub enum LaneError {
    #[error("pi.not_installed")]
    NotInstalled,
    #[error("pi.user_not_found")]
    UserNotFound,
    /// The chat's folder is gone (deleted, unmounted drive).
    #[error("{0}")]
    WorkspaceMissing(String),
    #[error(transparent)]
    Db(#[from] sqlx::Error),
    #[error(transparent)]
    Io(#[from] std::io::Error),
}

/// Command line for a lane's Pi: Pi's own home (it keeps its sessions per
/// folder there) and a per-process vesper token so Pi's calls back to vesper
/// act as the chat's owner (Aurora ran Pi as a fake system user).
pub fn launch_spec(agent_dir: &Path, cwd: PathBuf, vesper_token: &str) -> Result<Launch, LaneError> {
    let pi = discovery::find_pi().ok_or(LaneError::NotInstalled)?;
    let mut args = vec![
        "--mode".to_string(),
        "rpc".to_string(),
    ];
    // Without it Pi still chats; only extension-channel operations (login) fail.
    let extension = crate::core::paths::pi_extension();
    let loaded = extension.is_file();
    if loaded {
        if let Err(err) = install_extension(agent_dir, &extension) {
            // A `pi` this one spawns (a subagent) would then run ungated.
            tracing::warn!(%err, "cannot write vesper's loader into Pi's home; loading it for this process only");
            args.extend(["--extension".to_string(), extension.display().to_string()]);
        }
    } else {
        tracing::warn!(path = %extension.display(), "vesper Pi extension not found; login from vesper unavailable");
    }
    // `pi` is usually a `#!/usr/bin/env node` script: run it through a
    // discovered runtime so it works even when node is not in PATH.
    let program = match discovery::find_node().filter(|_| is_node_script(&pi)) {
        Some(node) => {
            args.insert(0, pi.display().to_string());
            node
        }
        None => pi.clone(),
    };
    // Share what vesper discovered with Pi's own children (`!pi update`
    // needs `pi` and `node` in PATH, Aurora learned this the hard way).
    let path = std::env::var_os("PATH").unwrap_or_default();
    let extra = [program.parent(), pi.parent()].into_iter().flatten().map(Path::to_path_buf);
    let path = std::env::join_paths(extra.chain(std::env::split_paths(&path))).unwrap_or(path);

    Ok(Launch {
        program,
        args,
        env: vec![
            ("PI_CODING_AGENT_DIR".into(), agent_dir.display().to_string()),
            ("VESPER_TOKEN".into(), vesper_token.into()),
            // The vesper extension asks /api/permissions/check before every tool.
            ("VESPER_URL".into(), crate::core::paths::local_url()),
            ("PATH".into(), path.to_string_lossy().into_owned()),
        ],
        cwd,
        extension: loaded,
    })
}

/// vesper's extension lives in Pi's home as a loader, so every `pi` on that
/// home loads it: a subagent a lane spawns inherits `VESPER_URL` +
/// `VESPER_TOKEN` and is gated too (`--extension` reached only the lane).
/// Without those variables (the terminal's own Pi) the loader does nothing.
pub fn install_extension(agent_dir: &Path, extension: &Path) -> std::io::Result<PathBuf> {
    let dir = agent_dir.join("extensions");
    std::fs::create_dir_all(&dir)?;
    let loader = dir.join("vesper.ts");
    let target = Value::String(extension.display().to_string());
    let body = format!(
        "// Written by vesper on every Pi start: its extension, only under vesper.\n\
         import type {{ ExtensionAPI }} from '@earendil-works/pi-coding-agent';\n\n\
         export default async function (pi: ExtensionAPI) {{\n\
         \x20 if (!process.env.VESPER_URL || !process.env.VESPER_TOKEN) return;\n\
         \x20 const {{ default: vesper }} = await import({target});\n\
         \x20 await vesper(pi);\n\
         }}\n"
    );
    if std::fs::read_to_string(&loader).ok().as_deref() != Some(body.as_str()) {
        std::fs::write(&loader, body)?;
    }
    Ok(loader)
}

fn is_node_script(path: &Path) -> bool {
    let mut head = [0u8; 128];
    let n = std::fs::File::open(path).and_then(|mut f| std::io::Read::read(&mut f, &mut head)).unwrap_or(0);
    head[..n].starts_with(b"#!") && head[..n].windows(4).any(|w| w == b"node")
}

pub const DIALOG_METHODS: [&str; 4] = ["select", "confirm", "input", "editor"];

pub struct Lane {
    pub process: PiProcess,
    pub user_id: i64,
    pub session_id: String,
    /// Process generation whose Pi session is the chat's (0 = none yet).
    pub bound_generation: tokio::sync::Mutex<u64>,
    /// Open extension dialogs by id, so a device that attaches later (or
    /// another device) can still answer them.
    dialogs: Arc<DashMap<String, (Option<i64>, Value)>>,
    /// Last Pi event or client command (ms), for the idle reaper.
    last_active: std::sync::atomic::AtomicI64,
    /// Between `agent_start` and the `agent_end` that will not retry.
    busy: std::sync::atomic::AtomicBool,
}

impl Lane {
    pub(crate) fn new(process: PiProcess, user_id: i64, session_id: String) -> Self {
        let dialogs = Arc::new(DashMap::new());
        track_dialogs(process.subscribe(), dialogs.clone());
        Self {
            process,
            user_id,
            session_id,
            bound_generation: tokio::sync::Mutex::new(0),
            dialogs,
            last_active: crate::core::now_ms().into(),
            busy: false.into(),
        }
    }

    pub fn open_dialogs(&self) -> Vec<Value> {
        let now = crate::core::now_ms();
        self.dialogs.retain(|_, (expires_at, _)| expires_at.map_or(true, |t| t > now));
        self.dialogs.iter().map(|d| d.value().1.clone()).collect()
    }

    pub fn touch(&self) {
        self.last_active.store(crate::core::now_ms(), std::sync::atomic::Ordering::Relaxed);
    }

    /// Nothing running, nobody asked, quiet for longer than `idle_ms`.
    fn idle_for(&self, idle_ms: i64) -> bool {
        use std::sync::atomic::Ordering::Relaxed;
        !self.busy.load(Relaxed) && self.open_dialogs().is_empty() && crate::core::now_ms() - self.last_active.load(Relaxed) > idle_ms
    }

    pub fn dialog(&self, id: &str) -> Option<Value> {
        self.dialogs.get(id).map(|d| d.value().1.clone())
    }
}

/// Watches one lane for what needs the person:
/// - a `confirm` they already answered for good ("always / never in this
///   chat" → a permission rule) is answered here, attached device or not;
/// - any other open dialog becomes a notification ("Pi is waiting for you"),
///   closed when the dialog is answered, times out or Pi exits;
/// - Pi exiting without vesper stopping it becomes a problem notification;
/// - every finished run leaves its usage numbers (`pi_usage`).
/// Holds the lane weakly, so it ends with it.
pub(crate) fn watch_lane(lane: &Arc<Lane>, db: SqlitePool, hub: Arc<Hub>, chat_id: Option<String>) {
    let mut events = lane.process.subscribe();
    let lane = Arc::downgrade(lane);
    tokio::spawn(async move {
        let mut waiting = std::collections::HashSet::new();
        let mut started: Option<std::time::Instant> = None;
        loop {
            let event = match events.recv().await {
                Ok(event) => event,
                Err(broadcast::error::RecvError::Lagged(_)) => continue,
                Err(broadcast::error::RecvError::Closed) => break,
            };
            let Some(lane) = lane.upgrade() else { break };
            lane.touch();
            let id = event["id"].as_str().unwrap_or_default().to_owned();
            let result = match event["type"].as_str() {
                Some("extension_ui_request") if event["method"].as_str().is_some_and(|m| DIALOG_METHODS.contains(&m)) => {
                    if event["method"] == "confirm" && answer_by_rules(&lane, &db, chat_id.as_deref(), &event).await {
                        continue;
                    }
                    waiting.insert(id.clone());
                    let timeout = event["timeout"].as_u64();
                    let key = format!("dialog:{id}");
                    if let Some(ms) = timeout {
                        // Pi answers a timed-out dialog by itself and says nothing.
                        let (db, hub, user, key) = (db.clone(), hub.clone(), lane.user_id, key.clone());
                        tokio::spawn(async move {
                            tokio::time::sleep(std::time::Duration::from_millis(ms)).await;
                            let _ = notifications::resolve_key(&db, &hub, user, &key).await;
                        });
                    }
                    let params = json!({ "title": event["title"], "chat": chat_title(&db, chat_id.as_deref()).await });
                    notify_chat(&db, &hub, &lane, chat_id.as_deref(), "action", "pi.waiting", "Pi is waiting for you", params, &key).await
                }
                Some("vesper_dialog_closed") if waiting.remove(&id) => {
                    notifications::resolve_key(&db, &hub, lane.user_id, &format!("dialog:{id}")).await
                }
                Some("vesper_process_exit") => {
                    lane.busy.store(false, std::sync::atomic::Ordering::Relaxed);
                    for id in waiting.drain() {
                        let _ = notifications::resolve_key(&db, &hub, lane.user_id, &format!("dialog:{id}")).await;
                    }
                    if event["expected"] == true {
                        continue;
                    }
                    let key = format!("pi-exit:{}", chat_id.as_deref().unwrap_or_default());
                    let params = json!({ "chat": chat_title(&db, chat_id.as_deref()).await });
                    notify_chat(&db, &hub, &lane, chat_id.as_deref(), "problem", "pi.exited", "Pi stopped unexpectedly", params, &key).await
                }
                Some("agent_start") => {
                    lane.busy.store(true, std::sync::atomic::Ordering::Relaxed);
                    started = Some(std::time::Instant::now());
                    continue;
                }
                Some("agent_end") => {
                    if event["willRetry"] != true {
                        lane.busy.store(false, std::sync::atomic::Ordering::Relaxed);
                    }
                    let Some(run) = usage::of_run(event["messages"].as_array().map_or(&[][..], Vec::as_slice)) else { continue };
                    let duration_ms = started.take().map(|t| t.elapsed().as_millis() as i64);
                    let (db, chat_id, lane) = (db.clone(), chat_id.clone(), lane.clone());
                    tokio::spawn(async move {
                        let stats = lane.process.request(json!({ "type": "get_session_stats" }), DEFAULT_TIMEOUT).await.unwrap_or_default();
                        if let Err(err) = usage::record(&db, lane.user_id, chat_id.as_deref(), &run, &stats, duration_ms).await {
                            tracing::warn!("pi usage: {err}");
                        }
                    });
                    continue;
                }
                _ => continue,
            };
            if let Err(err) = result {
                tracing::warn!("lane watch: {err}");
            }
        }
    });
}

/// True when a rule answered the confirm (audited by `decide`).
async fn answer_by_rules(lane: &Lane, db: &SqlitePool, chat_id: Option<&str>, event: &Value) -> bool {
    let req = permissions::confirm_request(lane.user_id, chat_id, event);
    let confirmed = match permissions::decide(db, &req, &lane.session_id).await {
        Ok(Some(allow)) => allow,
        Ok(None) => return false,
        Err(err) => {
            tracing::warn!("confirm rules: {err}");
            return false;
        }
    };
    let answer = json!({ "type": "extension_ui_response", "id": event["id"], "confirmed": confirmed });
    if lane.process.send(&answer).await.is_err() {
        return false;
    }
    lane.process.emit(json!({ "type": "vesper_dialog_closed", "id": event["id"] }));
    true
}

async fn chat_title(db: &SqlitePool, chat_id: Option<&str>) -> Option<String> {
    let row: Option<(Option<String>,)> = sqlx::query_as("SELECT title FROM chats WHERE id = ?").bind(chat_id?).fetch_optional(db).await.ok()?;
    row.and_then(|(title,)| title).filter(|t| !t.is_empty())
}

#[allow(clippy::too_many_arguments)]
async fn notify_chat(
    db: &SqlitePool,
    hub: &Hub,
    lane: &Lane,
    chat_id: Option<&str>,
    level: &str,
    message_key: &str,
    fallback_text: &str,
    params: Value,
    dedup_key: &str,
) -> Result<(), sqlx::Error> {
    let new = NewNotification {
        user_id: lane.user_id,
        level,
        kind: "pi",
        message_key,
        params,
        fallback_text,
        approval_id: None,
        actions: json!([]),
        link: chat_id.map(|id| json!({ "view": "ai-chat", "id": id })),
        dedup_key: Some(dedup_key),
    };
    notifications::notify(db, hub, new).await.map(drop)
}

/// Ends with the lane: the task only holds the map, and the channel closes
/// when the lane's process is dropped.
fn track_dialogs(mut events: broadcast::Receiver<Value>, dialogs: Arc<DashMap<String, (Option<i64>, Value)>>) {
    tokio::spawn(async move {
        loop {
            let event = match events.recv().await {
                Ok(event) => event,
                Err(broadcast::error::RecvError::Lagged(_)) => continue,
                Err(broadcast::error::RecvError::Closed) => break,
            };
            let id = event["id"].as_str().map(str::to_owned);
            match (event["type"].as_str(), id) {
                (Some("extension_ui_request"), Some(id))
                    if event["method"].as_str().is_some_and(|m| DIALOG_METHODS.contains(&m)) =>
                {
                    // Pi resolves a dialog with `timeout` by itself and says nothing.
                    let expires_at = event["timeout"].as_i64().map(|ms| crate::core::now_ms() + ms);
                    dialogs.insert(id, (expires_at, event));
                }
                (Some("vesper_dialog_closed"), Some(id)) => {
                    dialogs.remove(&id);
                }
                (Some("vesper_process_exit"), _) => dialogs.clear(),
                _ => {}
            }
        }
    });
}

/// One Pi process per (user, chat) — never a shared singleton, so two chats
/// never interleave turns. Chat-less requests use the user's ephemeral lane.
pub struct PiManager {
    db: SqlitePool,
    data_dir: PathBuf,
    agent_dir: PathBuf,
    hub: Arc<Hub>,
    lanes: DashMap<String, Arc<Lane>>,
}

impl PiManager {
    /// `agent_dir`: Pi's home (`paths::pi_home()`), shared by every profile.
    pub fn new(db: SqlitePool, data_dir: PathBuf, agent_dir: PathBuf, hub: Arc<Hub>) -> Self {
        Self { db, data_dir, agent_dir, hub, lanes: DashMap::new() }
    }

    /// The person's Pis that run now, and how many are working on a turn.
    pub async fn counts(&self, user_id: i64) -> (usize, usize) {
        let lanes: Vec<Arc<Lane>> = self.lanes.iter().filter(|l| l.user_id == user_id).map(|l| l.clone()).collect();
        let (mut running, mut busy) = (0, 0);
        for lane in lanes {
            if lane.process.is_alive().await {
                running += 1;
                busy += usize::from(lane.busy.load(std::sync::atomic::Ordering::Relaxed));
            }
        }
        (running, busy)
    }

    pub fn agent_dir(&self) -> PathBuf {
        self.agent_dir.clone()
    }

    fn key(user_id: i64, chat_id: Option<&str>) -> String {
        format!("{user_id}:{}", chat_id.unwrap_or(EPHEMERAL_LANE))
    }

    /// Returns the lane, creating it (session + launch spec) on first use.
    /// The process itself spawns lazily on the first command.
    pub async fn lane(&self, user_id: i64, chat_id: Option<&str>) -> Result<Arc<Lane>, LaneError> {
        let key = Self::key(user_id, chat_id);
        if let Some(lane) = self.lanes.get(&key) {
            return Ok(lane.clone());
        }
        let cwd = match crate::core::paths::workspace(&self.db, &self.data_dir, user_id, chat_id).await {
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Err(LaneError::WorkspaceMissing(err.to_string())),
            other => other?,
        };
        let Some(cwd) = cwd else {
            return Err(LaneError::UserNotFound);
        };

        let label = format!("pi:{}", chat_id.unwrap_or(EPHEMERAL_LANE));
        let session = sessions::create(&self.db, user_id, "pi", Some(&label), None).await?;
        let launch = match launch_spec(&self.agent_dir, cwd, &session.token) {
            Ok(launch) => launch,
            Err(err) => {
                sessions::revoke(&self.db, &session.id).await?;
                return Err(err);
            }
        };
        let lane = Arc::new(Lane::new(PiProcess::new(launch), user_id, session.id));
        watch_lane(&lane, self.db.clone(), self.hub.clone(), chat_id.map(str::to_owned));
        let winner = self.lanes.entry(key).or_insert_with(|| lane.clone()).clone();
        if !Arc::ptr_eq(&winner, &lane) {
            // Lost a race with a concurrent caller: keep theirs, drop ours.
            sessions::revoke(&self.db, &lane.session_id).await?;
        }
        Ok(winner)
    }

    pub async fn stop(&self, user_id: i64, chat_id: Option<&str>) -> Result<(), sqlx::Error> {
        if let Some((_, lane)) = self.lanes.remove(&Self::key(user_id, chat_id)) {
            lane.process.stop().await;
            sessions::revoke(&self.db, &lane.session_id).await?;
        }
        Ok(())
    }

    /// Stops every Pi of the user; each respawns on its next command (the
    /// bridge switches the chat's session back in). Sessions stay valid.
    pub async fn restart_user(&self, user_id: i64) {
        let prefix = format!("{user_id}:");
        let lanes: Vec<Arc<Lane>> = self.lanes.iter().filter(|l| l.key().starts_with(&prefix)).map(|l| l.value().clone()).collect();
        for lane in lanes {
            lane.process.stop().await;
        }
    }

    /// Makes every running Pi re-read its resources (SYSTEM.md, AGENTS.md,
    /// extensions...), which Pi only reads at startup or on reload. A Pi in
    /// the middle of a run is left alone: it reads them when it next starts.
    pub async fn reload_all(&self) {
        let lanes: Vec<Arc<Lane>> = self.lanes.iter().map(|l| l.value().clone()).collect();
        for lane in lanes {
            if lane.busy.load(std::sync::atomic::Ordering::Relaxed) || !lane.process.is_alive().await {
                continue;
            }
            if let Err(err) = control::run(&lane, "reload", serde_json::json!({}), std::time::Duration::from_secs(30)).await {
                tracing::warn!(%err, "reload after an instructions change failed");
            }
        }
    }

    /// Stops the Pi of every lane quiet for longer than `idle_ms` (not in a
    /// run, no open dialog). The lane and its session stay: the next command
    /// respawns Pi on the chat's session. Returns how many were stopped.
    pub async fn reap_idle(&self, idle_ms: i64) -> usize {
        let idle: Vec<Arc<Lane>> = self.lanes.iter().filter(|l| l.idle_for(idle_ms)).map(|l| l.value().clone()).collect();
        let mut stopped = 0;
        for lane in idle {
            if lane.process.is_alive().await {
                lane.process.stop().await;
                stopped += 1;
            }
        }
        stopped
    }

    pub async fn stop_all(&self) {
        let keys: Vec<String> = self.lanes.iter().map(|l| l.key().clone()).collect();
        for key in keys {
            if let Some((_, lane)) = self.lanes.remove(&key) {
                lane.process.stop().await;
                let _ = sessions::revoke(&self.db, &lane.session_id).await;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::testing::TestDb;
    use serde_json::json;

    #[test]
    fn extension_loader_in_pi_home() {
        let home = std::env::temp_dir().join(format!("vesper-loader-{}", std::process::id()));
        let loader = install_extension(&home, Path::new("/opt/vesper/pi-extension/x.ts")).unwrap();
        let body = std::fs::read_to_string(&loader).unwrap();
        assert_eq!(loader, home.join("extensions").join("vesper.ts"));
        assert!(body.contains("if (!process.env.VESPER_URL || !process.env.VESPER_TOKEN) return;"));
        assert!(body.contains("await import(\"/opt/vesper/pi-extension/x.ts\")"));
        assert!(body.contains("\n  await vesper(pi);\n"));
        install_extension(&home, Path::new("/opt/vesper/pi-extension/x.ts")).unwrap();
        std::fs::remove_dir_all(home).unwrap();
    }

    #[tokio::test]
    async fn lanes_are_per_user_and_chat_with_their_own_session() {
        if discovery::find_pi().is_none() {
            eprintln!("skipped: pi not installed");
            return;
        }
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0), (2, 'b', 0)").await;
        let data_dir = std::env::temp_dir().join(format!("vesper-data-{}", uuid::Uuid::new_v4()));
        let pis = PiManager::new(db.pool.clone(), data_dir.clone(), data_dir.join("agent"), Default::default());
        let a = pis.lane(1, Some("c1")).await.unwrap();
        assert!(Arc::ptr_eq(&a, &pis.lane(1, Some("c1")).await.unwrap()));
        assert!(!Arc::ptr_eq(&a, &pis.lane(2, Some("c1")).await.unwrap()));
        assert!(matches!(pis.lane(99, None).await, Err(LaneError::UserNotFound)));
        assert_eq!(db.int("SELECT count(*) FROM sessions WHERE client = 'pi' AND revoked_at IS NULL").await, 2);

        let agent_dir = pis.agent_dir().display().to_string();
        assert!(a.process_env_has("PI_CODING_AGENT_DIR", &agent_dir));
        pis.stop_all().await;
        assert_eq!(db.int("SELECT count(*) FROM sessions WHERE revoked_at IS NULL").await, 0);
        std::fs::remove_dir_all(data_dir).ok();
        db.close().await;
    }

    #[tokio::test]
    async fn the_reaper_stops_only_quiet_lanes() {
        use std::sync::atomic::Ordering::Relaxed;
        let db = TestDb::new().await;
        let pis = PiManager::new(db.pool.clone(), std::env::temp_dir(), std::env::temp_dir().join("vesper-agent"), Default::default());
        let echo = r#"while IFS= read -r l; do id=$(printf '%s' "$l" | sed -n 's/.*"id":"\([^"]*\)".*/\1/p'); printf '{"type":"response","id":"%s","success":true,"data":{}}\n' "$id"; done"#;
        let lane = |key: &str| {
            let launch = Launch { program: "sh".into(), args: vec!["-c".into(), echo.into()], env: vec![], cwd: std::env::temp_dir(), extension: false };
            let lane = Arc::new(Lane::new(PiProcess::new(launch), 1, "s".into()));
            pis.lanes.insert(key.into(), lane.clone());
            lane
        };
        let (quiet, working, asking) = (lane("1:a"), lane("1:b"), lane("1:c"));
        for l in [&quiet, &working, &asking] {
            l.process.request(json!({"type": "get_state"}), DEFAULT_TIMEOUT).await.unwrap();
            l.last_active.store(0, Relaxed);
        }
        working.busy.store(true, Relaxed);
        asking.process.emit(json!({"type": "extension_ui_request", "id": "d", "method": "input"}));
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        asking.last_active.store(0, Relaxed);

        assert_eq!(pis.reap_idle(60_000).await, 1);
        assert!(!quiet.process.is_alive().await);
        assert!(working.process.is_alive().await && asking.process.is_alive().await);
        assert_eq!(pis.reap_idle(60_000).await, 0, "already stopped");
        quiet.process.request(json!({"type": "get_state"}), DEFAULT_TIMEOUT).await.expect("respawns on use");
        pis.stop_all().await;
        db.close().await;
    }

    /// Real Pi, isolated agent dir. Run with: cargo test -- --ignored real_pi
    #[tokio::test]
    #[ignore]
    async fn real_pi_answers_get_state() {
        let dir = std::env::temp_dir().join(format!("vesper-pi-{}", uuid::Uuid::new_v4()));
        let launch = launch_spec(&dir.join("agent"), std::env::temp_dir(), "test-token").expect("pi installed");
        let pi = PiProcess::new(launch);
        let state = pi.request(json!({"type": "get_state"}), DEFAULT_TIMEOUT).await.unwrap();
        assert!(state.get("isStreaming").is_some(), "unexpected get_state: {state}");
        pi.stop().await;
        std::fs::remove_dir_all(dir).ok();
    }

    impl Lane {
        fn process_env_has(&self, key: &str, value: &str) -> bool {
            self.process.launch().env.iter().any(|(k, v)| k == key && v == value)
        }
    }
}
