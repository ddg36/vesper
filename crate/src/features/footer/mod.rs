// Footer (frame, always visible): how vesper is doing — Pis running and
// working, features that failed to start — and the machine: CPU, RAM, the
// GPU's memory (what decides whether a local model fits). Mirror of
// ui/src/modules/footer/. Route: /api/footer/status.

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

    fn name(&self) -> &'static str {
        "Footer"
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
    std::process::Command::new("nvidia-smi")
        .args(["--query-gpu=name,utilization.gpu,temperature.gpu,memory.used,memory.total,power.draw", "--format=csv,noheader,nounits"])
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
            label.contains("cpu") || label.contains("package") || label.contains("tctl") || label.contains("core")
        })
        .filter_map(|c| c.temperature())
        .fold(None, |max: Option<f32>, t| Some(max.map_or(t, |m| m.max(t))));
    json!({
        "cpu": { "usage": sys.global_cpu_usage(), "threads": sys.cpus().len(), "temp": cpu_temp },
        "ram": { "used_mb": sys.used_memory() / 1024 / 1024, "total_mb": sys.total_memory() / 1024 / 1024 },
        "gpus": gpus(),
        "uptime_s": System::uptime(),
    })
}

async fn status(State(state): State<AppState>, caller: Caller) -> Result<Json<Value>, ApiError> {
    let (lanes, busy) = state.pi.counts(caller.user_id).await;
    let machine = tokio::task::spawn_blocking(machine).await.map_err(ApiError::internal)?;
    Ok(Json(json!({
        "pi": { "running": lanes, "busy": busy },
        "broken_features": crate::features::broken_features(),
        "started_at": *crate::core::STARTED_AT,
        "machine": machine,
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
}
