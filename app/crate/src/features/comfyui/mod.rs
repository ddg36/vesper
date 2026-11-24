// ComfyUI tab: vesper does not install ComfyUI; when it runs
// (`VESPER_COMFYUI_URL`, default http://127.0.0.1:8188) its own UI is shown
// in the tab, and agents drive it with the comfyui.* tools. Mirror of
// ui/src/modules/comfyui/. Routes: /api/comfyui/status, /api/comfyui/bridge
// (vesper's bridge in the person's ComfyUI: is it there, put it there),
// /api/comfyui/restart (ComfyUI-Manager's reboot, the bridge loads at start).

pub mod atelier;
pub mod cinema;
mod control;
mod launcher;
pub mod music;
pub mod prompts;

use axum::extract::{DefaultBodyLimit, Path, Query, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde_json::{json, Value};
use std::collections::HashMap;

use crate::api::ApiError;
use crate::core::sessions::Caller;
use crate::features::ai_chat::characters::only_the_app;
use crate::features::Feature;
use crate::state::AppState;
use crate::tools::comfyui;
use axum::http::StatusCode;

pub struct ComfyFeature;

impl Feature for ComfyFeature {
    fn id(&self) -> &'static str {
        "comfyui"
    }

    fn routes(&self) -> Router<AppState> {
        Router::new()
            .route("/comfyui/status", get(status))
            .route("/comfyui/history/:prompt_id", get(history_proxy))
            .route("/comfyui/view", get(view_proxy))
            .route("/comfyui/outputs", get(outputs_proxy))
            .route("/comfyui/atelier/delete-output", post(control::delete_atelier_output))
            .route("/comfyui/cinema/delete-output", post(control::delete_cinema_output))
            .route("/comfyui/bridge", get(bridge).post(install_bridge))
            .route("/comfyui/restart", post(restart))
            .route("/comfyui/control", post(control::control))
            .route("/comfyui/workflow-template", get(control::workflow_template))
            .route("/comfyui/workflow-canvas", post(control::canvas_workflow)
                .layer(DefaultBodyLimit::max(48 * 1024 * 1024)))
            .route("/comfyui/open", post(open_workflow))
            .route("/comfyui/settings", get(settings).post(save_setting))
            .route("/comfyui/launcher", get(launcher::get_managed).post(launcher::save_managed))
            .route("/comfyui/inspect-launcher", post(launcher::inspect))
            .route("/comfyui/ssh-profiles", get(launcher::ssh_profiles))
            .merge(prompts::routes())
            .merge(atelier::routes())
            .merge(cinema::routes())
            .merge(music::routes())
    }
}

/// ComfyUI's address for this person (their setting, else VESPER_COMFYUI_URL, else :8188).
async fn base_of(state: &AppState, caller: &Caller) -> String {
    comfyui::get_url(&state.db, Some(caller.user_id)).await
}

async fn base_of_opt(state: &AppState, caller: Option<&Caller>) -> String {
    comfyui::get_url(&state.db, caller.map(|c| c.user_id)).await
}

async fn status(State(state): State<AppState>, caller: Option<Caller>) -> Json<Value> {
    let url = base_of_opt(&state, caller.as_ref()).await;
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(3))
        .build();
    let stats = match client {
        Ok(c) => match c.get(format!("{url}/system_stats")).send().await {
            Ok(res) if res.status().is_success() => res.json::<Value>().await.ok(),
            _ => None,
        },
        Err(_) => None,
    };
    Json(
        json!({ "url": url, "reachable": stats.is_some(), "system": stats.map(|s| s["system"].clone()) }),
    )
}

async fn history_proxy(
    State(state): State<AppState>,
    caller: Option<Caller>,
    Path(prompt_id): Path<String>,
) -> Json<Value> {
    let url = base_of_opt(&state, caller.as_ref()).await;
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(5))
        .build()
        .unwrap();
    if let Ok(resp) = client
        .get(format!("{}/history/{}", url, prompt_id))
        .send()
        .await
    {
        if let Ok(j) = resp.json::<Value>().await {
            return Json(j);
        }
    }
    Json(json!({}))
}

async fn outputs_proxy(State(state): State<AppState>, caller: Option<Caller>) -> Json<Value> {
    let url = base_of_opt(&state, caller.as_ref()).await;
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(5))
        .build()
        .unwrap();
    if let Ok(resp) = client.get(format!("{}/history", url)).send().await {
        if let Ok(j) = resp.json::<Value>().await {
            return Json(j);
        }
    }
    Json(json!({}))
}

async fn view_proxy(
    State(state): State<AppState>,
    caller: Option<Caller>,
    Query(params): Query<HashMap<String, String>>,
    request_headers: axum::http::HeaderMap,
) -> Response {
    let url = base_of_opt(&state, caller.as_ref()).await;
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(120))
        .build()
        .unwrap();
    let filename = params.get("filename").cloned().unwrap_or_default();
    let subfolder = params.get("subfolder").cloned().unwrap_or_default();
    let typ = params
        .get("type")
        .cloned()
        .unwrap_or_else(|| "output".into());
    let comfy_view_url = format!("{}/view", url);
    let mut request = client.get(&comfy_view_url).query(&[
        ("filename", filename),
        ("subfolder", subfolder),
        ("type", typ),
    ]);
    // Video players request byte ranges. Forward them and stream the response
    // rather than buffering an entire video in Vesper's memory.
    if let Some(range) = request_headers.get(axum::http::header::RANGE) {
        if let Ok(value) = range.to_str() {
            request = request.header(reqwest::header::RANGE, value);
        }
    }
    if let Ok(resp) = request.send().await {
        let status = resp.status();
        let mut builder = axum::http::Response::builder().status(status);
        for name in [
            "content-type",
            "content-range",
            "accept-ranges",
            "content-length",
        ] {
            if let Some(value) = resp.headers().get(name) {
                builder = builder.header(name, value);
            }
        }
        return builder
            .body(axum::body::Body::from_stream(resp.bytes_stream()))
            .unwrap()
            .into_response();
    }
    (axum::http::StatusCode::NOT_FOUND, "not found").into_response()
}

/// vesper's bridge, a custom node with no nodes: its script lets the app framing ComfyUI open a
/// workflow in it and take the one on the canvas back (crate/src/features/comfyui/bridge/).
const BRIDGE_JS: &str = include_str!("bridge/vesper_bridge.js");
const BRIDGE_PY: &str = "# vesper's bridge: no nodes, a script (web/) for the vesper app framing ComfyUI.\nNODE_CLASS_MAPPINGS = {}\nWEB_DIRECTORY = \"./web\"\n";
const BRIDGE: &str = "vesper_bridge";

fn quick() -> reqwest::Client {
    reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(5))
        .build()
        .unwrap_or_default()
}

/// ComfyUI's custom_nodes folder, when it runs on this machine (vesper writes there).
async fn custom_nodes(base: &str) -> Option<std::path::PathBuf> {
    let host = reqwest::Url::parse(base).ok()?.host_str()?.to_owned();
    if !matches!(host.as_str(), "127.0.0.1" | "localhost" | "[::1]" | "::1") {
        return None;
    }
    let paths: Value = quick()
        .get(format!("{base}/internal/folder_paths"))
        .send()
        .await
        .ok()?
        .json()
        .await
        .ok()?;
    paths["custom_nodes"]
        .as_array()?
        .first()?
        .as_str()
        .map(std::path::PathBuf::from)
}

/// Is the bridge in ComfyUI's folder (`installed`), and running (`loaded`: it loads at ComfyUI's start).
async fn bridge(State(state): State<AppState>, caller: Caller) -> Json<Value> {
    let base = base_of(&state, &caller).await;
    let dir = custom_nodes(&base).await;
    let installed = dir.as_ref().is_some_and(|d| {
        std::fs::read_to_string(d.join(BRIDGE).join("web").join("vesper_bridge.js"))
            .is_ok_and(|s| s == BRIDGE_JS)
    });
    let loaded = match quick().get(format!("{base}/extensions")).send().await {
        Ok(res) => res
            .json::<Value>()
            .await
            .ok()
            .and_then(|v| {
                v.as_array().map(|a| {
                    a.iter()
                        .any(|x| x.as_str().is_some_and(|x| x.contains(BRIDGE)))
                })
            })
            .unwrap_or(false),
        Err(_) => false,
    };
    Json(json!({ "installed": installed, "loaded": loaded, "local": dir.is_some() }))
}

async fn install_bridge(
    State(state): State<AppState>,
    caller: Caller,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    let dir = custom_nodes(&base_of(&state, &caller).await)
        .await
        .ok_or_else(|| ApiError::new(StatusCode::BAD_GATEWAY, "comfyui.not_local"))?
        .join(BRIDGE);
    std::fs::create_dir_all(dir.join("web")).map_err(ApiError::internal)?;
    std::fs::write(dir.join("__init__.py"), BRIDGE_PY).map_err(ApiError::internal)?;
    std::fs::write(dir.join("web").join("vesper_bridge.js"), BRIDGE_JS)
        .map_err(ApiError::internal)?;
    Ok(Json(json!({ "installed": true })))
}

/// ComfyUI started again by ComfyUI-Manager (the only way it offers): what it was drawing stops.
async fn restart(State(state): State<AppState>, caller: Caller) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    let base = base_of(&state, &caller).await;
    // ComfyUI-Manager 4 answers on /v2; older ones without it.
    for path in [
        "/api/v2/manager/reboot",
        "/v2/manager/reboot",
        "/api/manager/reboot",
        "/manager/reboot",
    ] {
        match quick().post(format!("{base}{path}")).send().await {
            Ok(res) if res.status().is_success() => return Ok(Json(json!({ "restarting": true }))),
            Ok(_) => continue,
            // It went down while answering: restarting.
            Err(e) if !e.is_connect() => return Ok(Json(json!({ "restarting": true }))),
            Err(_) => return Err(ApiError::new(StatusCode::BAD_GATEWAY, "comfyui.down")),
        }
    }
    Err(ApiError::new(StatusCode::BAD_GATEWAY, "comfyui.no_manager"))
}

#[derive(serde::Deserialize)]
struct Opening {
    workflow: Value,
    #[serde(default)]
    name: String,
}

/// POST /api/comfyui/open {workflow, name}: left in ComfyUI's userdata (vesper-open.json) for the next
/// ComfyUI page that starts; vesper's bridge there opens it once (a workflow in the address is lost:
/// ComfyUI rewrites it as it starts).
async fn open_workflow(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<Opening>,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    let api_workflow = body.workflow.as_object()
        .is_some_and(|nodes| !nodes.is_empty() &&
            nodes.values().all(|node| node["class_type"].is_string()));
    let ui_workflow = body.workflow["nodes"].as_array()
        .is_some_and(|nodes| !nodes.is_empty() &&
            nodes.iter().all(|node| node["type"].is_string()));
    if !api_workflow && !ui_workflow {
        return Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            "images.bad_workflow",
        ));
    }
    let base = base_of(&state, &caller).await;
    let left = json!({ "workflow": body.workflow, "name": body.name, "at": crate::core::now_ms() });
    let res = quick()
        .post(format!(
            "{base}/api/userdata/vesper-open.json?overwrite=true"
        ))
        .body(left.to_string())
        .send()
        .await
        .map_err(|_| ApiError::new(StatusCode::BAD_GATEWAY, "comfyui.down"))?;
    if !res.status().is_success() {
        return Err(ApiError::new(StatusCode::BAD_GATEWAY, "comfyui.down"));
    }
    Ok(Json(json!({ "left": true })))
}

#[derive(serde::Deserialize)]
struct Setting {
    key: String,
    value: Value,
}

/// GET /api/comfyui/settings: this person's ComfyUI settings (its address).
async fn settings(State(state): State<AppState>, caller: Caller) -> Json<Value> {
    Json(json!({ "comfyui_url": base_of(&state, &caller).await }))
}

/// POST /api/comfyui/settings {key, value}: one of them saved (only `comfyui_url`, an http(s) address or "" for the default).
async fn save_setting(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<Setting>,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    let url = body
        .value
        .as_str()
        .unwrap_or_default()
        .trim()
        .trim_end_matches('/')
        .to_owned();
    if body.key != "comfyui_url"
        || !(url.is_empty()
            || reqwest::Url::parse(&url).is_ok_and(|u| matches!(u.scheme(), "http" | "https")))
    {
        return Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            "comfyui.bad_setting",
        ));
    }
    sqlx::query("INSERT INTO user_settings (user_id, key, value, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
        .bind(caller.user_id).bind(&body.key).bind(json!(url).to_string()).bind(crate::core::now_ms())
        .execute(&state.db).await?;
    Ok(Json(
        json!({ "comfyui_url": base_of(&state, &caller).await }),
    ))
}
