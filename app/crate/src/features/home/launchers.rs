// Launchers: commands the person set up (a local model server, a dev
// server) started and stopped from Home. The process runs in its own group
// (so stopping it stops what it started), its output goes to
// `<data>/logs/launchers/<user>/<id>.log` (the last run only; Home reads its end).

use std::collections::HashMap;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::{Mutex, OnceLock};

use tokio::process::Child;

use crate::core::paths;

const LOG_MAX_BYTES: u64 = 2 * 1024 * 1024;

fn running() -> &'static Mutex<HashMap<String, Child>> {
    static RUNNING: OnceLock<Mutex<HashMap<String, Child>>> = OnceLock::new();
    RUNNING.get_or_init(Default::default)
}

pub fn log_file(user_id: i64, id: &str) -> PathBuf {
    paths::data_dir()
        .join("logs")
        .join("launchers")
        .join(user_id.to_string())
        .join(format!("{id}.log"))
}

/// Whether it still runs (a process that ended is forgotten here).
pub fn is_running(id: &str) -> bool {
    let mut map = running().lock().unwrap();
    match map.get_mut(id).map(|c| c.try_wait()) {
        Some(Ok(None)) => true,
        Some(_) => {
            map.remove(id);
            false
        }
        None => false,
    }
}

pub fn start(
    user_id: i64,
    id: &str,
    command: &str,
    args: &[String],
    cwd: Option<&str>,
) -> Result<(), String> {
    if is_running(id) {
        return Ok(());
    }
    let log = log_file(user_id, id);
    std::fs::create_dir_all(log.parent().unwrap()).map_err(|e| e.to_string())?;
    let out = std::fs::File::create(&log).map_err(|e| e.to_string())?;
    let err = out.try_clone().map_err(|e| e.to_string())?;
    let mut cmd = tokio::process::Command::new(command);
    crate::core::process::hide_console(&mut cmd);
    cmd.args(args).stdin(Stdio::null()).stdout(out).stderr(err);
    if let Some(dir) = cwd.filter(|d| !d.is_empty()) {
        cmd.current_dir(dir);
    }
    // Its own process group: stop reaches whatever it spawned.
    #[cfg(unix)]
    cmd.process_group(0);
    let child = cmd
        .spawn()
        .map_err(|e| format!("home.launch_failed: {e}"))?;
    running().lock().unwrap().insert(id.to_owned(), child);
    Ok(())
}

pub fn stop(id: &str) -> bool {
    let Some(mut child) = running().lock().unwrap().remove(id) else {
        return false;
    };
    #[cfg(unix)]
    if let Some(pid) = child.id().filter(|&pid| pid > 1) {
        // The whole group: the command and what it started. `--` is vital:
        // procps-ng 4 reads `kill -TERM -<pid>` as `kill(-1)`, SIGTERM to every
        // process of the user (the desktop session logs out).
        let _ = std::process::Command::new("kill")
            .args(["-s", "TERM", "--", &format!("-{pid}")])
            .status();
    }
    let _ = child.start_kill();
    true
}

/// The end of the log (the last `max` bytes, on a char boundary).
pub fn tail(user_id: i64, id: &str, max: u64) -> String {
    let text = std::fs::read(log_file(user_id, id)).unwrap_or_default();
    let from = text.len().saturating_sub(max.min(LOG_MAX_BYTES) as usize);
    String::from_utf8_lossy(&text[from..]).into_owned()
}
