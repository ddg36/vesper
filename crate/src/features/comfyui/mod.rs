// ComfyUI tab: vesper does not install ComfyUI; when it runs
// (`VESPER_COMFYUI_URL`, default http://127.0.0.1:8188) its own UI is shown
// in the tab, and agents drive it with the comfyui.* tools. Mirror of
// ui/src/modules/comfyui/. Route: /api/comfyui/status.

pub mod prompts;

use axum::routing::get;
use axum::{Json, Router};
use serde_json::{json, Value};

use crate::core::sessions::Caller;
use crate::features::Feature;
use crate::state::AppState;
use crate::tools::comfyui;

pub struct ComfyFeature;

impl Feature for ComfyFeature {
    fn id(&self) -> &'static str {
        "comfyui"
    }

    fn name(&self) -> &'static str {
        "ComfyUI"
    }

    fn routes(&self) -> Router<AppState> {
        Router::new().route("/comfyui/status", get(status)).merge(prompts::routes())
    }
}

async fn status(_caller: Caller) -> Json<Value> {
    let url = comfyui::base();
    let client = reqwest::Client::builder().timeout(std::time::Duration::from_secs(3)).build();
    let stats = match client {
        Ok(c) => match c.get(format!("{url}/system_stats")).send().await {
            Ok(res) if res.status().is_success() => res.json::<Value>().await.ok(),
            _ => None,
        },
        Err(_) => None,
    };
    Json(json!({ "url": url, "reachable": stats.is_some(), "system": stats.map(|s| s["system"].clone()) }))
}
