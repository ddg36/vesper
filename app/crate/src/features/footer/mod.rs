// Footer (frame, always visible): how vesper is doing — Pis running and
// working, features that failed to start, the RAM vesper itself holds — and
// the machine: CPU, RAM, the GPU's memory (what decides whether a local
// model fits). Mirror of
// ui/src/modules/footer/. Route: /api/footer/status.

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

use axum::extract::State;
use axum::routing::get;
use axum::{Json, Router};
use serde_json::{json, Value};
use sysinfo::{Components, System};

use crate::api::ApiError;
use crate::core::sessions::Caller;
use crate::features::Feature;
use crate::state::AppState;

pub struct FooterFeature;

impl Feature for FooterFeature {
    fn id(&self) -> &'static str {
        "footer"
    }

    fn routes(&self) -> Router<AppState> {
        Router::new().route("/footer/status", get(status))
    }
}

// One System kept between calls: CPU usage is the change since the last refresh.
fn system() -> &'static Mutex<System> {
    static SYSTEM: OnceLock<Mutex<System>> = OnceLock::new();
    SYSTEM.get_or_init(|| Mutex::new(System::new()))
}

/// NVIDIA GPUs through `nvidia-smi` (the same on Linux and Windows); none when it is absent.
pub fn parse_nvidia(csv: &str) -> Vec<Value> {
    csv.lines()
        .filter_map(|line| {
            let parts: Vec<&str> = line.split(',').map(str::trim).collect();
            (parts.len() >= 5).then(|| {
                let num = |i: usize| parts.get(i).and_then(|v| v.parse::<f64>().ok());
                json!({ "name": parts[0], "usage": num(1), "temp": num(2), "mem_used_mb": num(3), "mem_total_mb": num(4), "power_w": num(5) })
            })
        })
        .collect()
}

fn gpus() -> Vec<Value> {
    let mut command = std::process::Command::new("nvidia-smi");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // Periodic telemetry must never create a desktop console window.
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    command
        .args([
            "--query-gpu=name,utilization.gpu,temperature.gpu,memory.used,memory.total,power.draw",
            "--format=csv,noheader,nounits",
        ])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| parse_nvidia(&String::from_utf8_lossy(&o.stdout)))
        .unwrap_or_default()
}

fn machine() -> Value {
    let mut sys = system().lock().unwrap();
    sys.refresh_cpu_usage();
    sys.refresh_memory();
    let cpu_temp = Components::new_with_refreshed_list()
        .iter()
        .filter(|c| {
            let label = c.label().to_lowercase();
            label.contains("cpu")
                || label.contains("package")
                || label.contains("tctl")
                || label.contains("core")
        })
        .filter_map(|c| c.temperature())
        .fold(None, |max: Option<f32>, t| {
            Some(max.map_or(t, |m| m.max(t)))
        });
    json!({
        "cpu": { "usage": sys.global_cpu_usage(), "threads": sys.cpus().len(), "temp": cpu_temp },
        "ram": { "used_mb": sys.used_memory() / 1024 / 1024, "total_mb": sys.total_memory() / 1024 / 1024 },
        "gpus": gpus(),
        "uptime_s": System::uptime(),
    })
}

/// `root` and every process under it, from each process's parent.
fn family(parents: &HashMap<u32, u32>, root: u32) -> Vec<u32> {
    let mut found = vec![root];
    let mut i = 0;
    while i < found.len() {
        let parent = found[i];
        found.extend(
            parents
                .iter()
                .filter(|&(_, &p)| p == parent)
                .map(|(&child, _)| child),
        );
        i += 1;
    }
    found
}

/// Every process's parent and name (`/proc/<pid>/stat`).
#[cfg(target_os = "linux")]
fn processes() -> HashMap<u32, (u32, String)> {
    let mut all = HashMap::new();
    let Ok(dir) = std::fs::read_dir("/proc") else {
        return all;
    };
    for entry in dir.flatten() {
        let Some(pid) = entry
            .file_name()
            .to_str()
            .and_then(|s| s.parse::<u32>().ok())
        else {
            continue;
        };
        let Ok(stat) = std::fs::read_to_string(format!("/proc/{pid}/stat")) else {
            continue;
        };
        // "pid (name) state ppid …": the name may hold spaces and parentheses.
        let (Some(open), Some(close)) = (stat.find('('), stat.rfind(')')) else {
            continue;
        };
        let ppid = stat[close + 1..]
            .split_whitespace()
            .nth(1)
            .and_then(|s| s.parse().ok())
            .unwrap_or(0);
        all.insert(pid, (ppid, stat[open + 1..close].to_string()));
    }
    all
}

/// Proportional set size: the RAM a process holds, shared pages split among their users.
#[cfg(target_os = "linux")]
fn pss_mb(pids: &[u32]) -> u64 {
    let kb: u64 = pids
        .iter()
        .filter_map(|p| std::fs::read_to_string(format!("/proc/{p}/smaps_rollup")).ok())
        .filter_map(|s| {
            s.lines()
                .find(|l| l.starts_with("Pss:"))?
                .split_whitespace()
                .nth(1)?
                .parse::<u64>()
                .ok()
        })
        .sum();
    kb / 1024
}

/// The RAM vesper itself holds: this backend, what it started (Pis,
/// terminals, tools) and, in the AppImage, its window (what the launcher
/// `AppRun` started beside the backend).
#[cfg(target_os = "linux")]
fn own_memory() -> Value {
    let all = processes();
    let parents: HashMap<u32, u32> = all.iter().map(|(&pid, (ppid, _))| (pid, *ppid)).collect();
    let me = std::process::id();
    let ours = family(&parents, me);
    let children: Vec<u32> = ours.iter().copied().filter(|&p| p != me).collect();
    let launcher = parents
        .get(&me)
        .copied()
        .filter(|p| all.get(p).is_some_and(|(_, name)| name == "AppRun"));
    let window: Vec<u32> = launcher
        .map(|l| {
            family(&parents, l)
                .into_iter()
                .filter(|p| *p != l && !ours.contains(p))
                .collect()
        })
        .unwrap_or_default();
    let (backend, children, window) = (pss_mb(&[me]), pss_mb(&children), pss_mb(&window));
    json!({ "total_mb": backend + children + window, "backend_mb": backend, "children_mb": children, "window_mb": window })
}

#[cfg(not(target_os = "linux"))]
fn own_memory() -> Value {
    Value::Null
}

/// Threads waiting on the disk (state D) by program, most first, from `/proc/<pid>/task/<tid>/stat` lines.
pub fn blocked_from(stats: impl Iterator<Item = String>) -> (usize, Vec<(String, usize)>) {
    let mut by: HashMap<String, usize> = HashMap::new();
    for stat in stats {
        let (Some(open), Some(close)) = (stat.find('('), stat.rfind(')')) else {
            continue;
        };
        if stat[close + 1..].split_whitespace().next() == Some("D") {
            *by.entry(stat[open + 1..close].to_string()).or_default() += 1;
        }
    }
    let total = by.values().sum();
    let mut top: Vec<(String, usize)> = by.into_iter().collect();
    top.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    top.truncate(3);
    (total, top)
}

/// A disk everything waits on (a slow external drive, a search crawling it):
/// how many threads are stuck, who holds them, and the load.
// ponytail: reads every thread's stat on each footer poll; sample it less often if that shows.
#[cfg(target_os = "linux")]
fn io() -> Value {
    let stats = std::fs::read_dir("/proc")
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| {
            e.file_name()
                .to_str()
                .is_some_and(|n| n.bytes().all(|b| b.is_ascii_digit()))
        })
        .flat_map(|e| {
            std::fs::read_dir(e.path().join("task"))
                .into_iter()
                .flatten()
                .flatten()
        })
        .filter_map(|t| std::fs::read_to_string(t.path().join("stat")).ok());
    let (blocked, top) = blocked_from(stats);
    let load = std::fs::read_to_string("/proc/loadavg")
        .ok()
        .and_then(|l| l.split_whitespace().next()?.parse::<f64>().ok());
    json!({ "blocked": blocked, "load": load, "top": top.iter().map(|(name, threads)| json!({ "name": name, "threads": threads })).collect::<Vec<_>>() })
}

#[cfg(not(target_os = "linux"))]
fn io() -> Value {
    Value::Null
}

async fn status(State(state): State<AppState>, caller: Caller) -> Result<Json<Value>, ApiError> {
    let (lanes, busy) = state.pi.counts(caller.user_id).await;
    let (machine, vesper, io) = tokio::task::spawn_blocking(|| (machine(), own_memory(), io()))
        .await
        .map_err(ApiError::internal)?;
    Ok(Json(json!({
        "pi": { "running": lanes, "busy": busy },
        "broken_features": crate::features::broken_features(),
        "started_at": *crate::core::STARTED_AT,
        "machine": machine,
        "vesper": vesper,
        "io": io,
    })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nvidia_lines() {
        let gpus = parse_nvidia("NVIDIA GeForce RTX 4090, 37, 51, 20480, 24564, 120.5\nbad line\n");
        assert_eq!(gpus.len(), 1);
        assert_eq!(gpus[0]["mem_total_mb"], 24564.0);
        assert_eq!(gpus[0]["name"], "NVIDIA GeForce RTX 4090");
        assert!(machine()["ram"]["total_mb"].as_u64().unwrap() > 0);
    }

    #[test]
    fn threads_stuck_on_the_disk_by_program() {
        let lines = [
            "1 (rg) D 2",
            "2 (rg) D 2",
            "3 (code helper) R 1",
            "4 (mount.ntfs-3g) D 1",
            "5 (rg) S 1",
            "bad",
        ]
        .map(String::from);
        let (total, top) = blocked_from(lines.into_iter());
        assert_eq!(total, 3);
        assert_eq!(
            top,
            vec![("rg".to_string(), 2), ("mount.ntfs-3g".to_string(), 1)]
        );
    }

    #[test]
    fn family_is_the_root_and_everything_under_it() {
        // 1 ─ 2 ─ 4 ─ 5, 1 ─ 3, and 9 elsewhere.
        let parents = HashMap::from([(2, 1), (3, 1), (4, 2), (5, 4), (9, 7)]);
        let mut under_2 = family(&parents, 2);
        under_2.sort();
        assert_eq!(under_2, vec![2, 4, 5]);
        assert_eq!(family(&parents, 9), vec![9]);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn own_memory_counts_this_process() {
        assert!(own_memory()["backend_mb"].as_u64().unwrap() > 0);
    }
}
