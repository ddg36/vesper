use crate::api::ApiError;
use crate::core::sessions::Caller;
use crate::state::AppState;
use crate::tools::comfyui;
use axum::extract::{DefaultBodyLimit, State};
use axum::{
    routing::{get, post},
    Json, Router,
};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

#[derive(Deserialize, Debug)]
pub struct CinemaRequest {
    pub mode: String, // "t2v" | "i2v" | "v2v" | "inpaint"
    pub prompt: String,
    #[serde(default)]
    pub negative_prompt: Option<String>,
    #[serde(default)]
    pub duration: Option<f32>, // seconds: e.g. 3.0, 5.0, 6.0
    #[serde(default)]
    pub width: Option<u32>,
    #[serde(default)]
    pub height: Option<u32>,
    #[serde(default)]
    pub fps: Option<u32>,
    #[serde(default)]
    pub seed: Option<u64>,
    #[serde(default)]
    pub base_image: Option<String>, // data URL or filename for I2V / inpaint
    #[serde(default)]
    pub base_video: Option<String>, // filename for V2V / inpaint
    #[serde(default)]
    pub mask: Option<String>, // mask data URL for inpaint
    #[serde(default)]
    pub track_subject: Option<String>, // subject description to track with SAM3.1 (e.g. "person, woman")
    #[serde(default)]
    pub client_id: Option<String>,
}

#[derive(Serialize)]
pub struct CinemaResponse {
    pub status: String,
    pub comfy_prompt_id: Option<String>,
    pub message: String,
    pub mode: String,
}

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/comfyui/cinema/generate", post(generate).layer(DefaultBodyLimit::max(128 * 1024 * 1024)))
        .route("/comfyui/cinema/models", get(list_models))
}

async fn list_models(
    State(state): State<AppState>,
    caller: Option<Caller>,
) -> Result<Json<Value>, ApiError> {
    let url = comfyui::get_url(&state.db, caller.as_ref().map(|c| c.user_id)).await;
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(3))
        .build()
        .unwrap_or_default();

    let mut video_models = Vec::new();
    // Linux-only local model discovery for a co-located ComfyUI instance.
    // On Windows these directories are absent; HTTP discovery remains active.
    // Keep this fallback for the native Linux release, without starting WSL.
    let dirs = [
        "/home/deml/models/comfyui/models/diffusion_models/minimax",
        "/home/deml/models/comfyui/models/diffusion_models",
    ];
    for d in dirs {
        if let Ok(entries) = std::fs::read_dir(d) {
            for entry in entries.flatten() {
                let path = entry.path();
                if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
                    if matches!(ext, "safetensors" | "ckpt" | "gguf") {
                        if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                            if !name.ends_with(".metadata.json") {
                                video_models.push(name.to_string());
                            }
                        }
                    }
                }
            }
        }
    }

    // ComfyUI live check
    if let Ok(resp) = client
        .get(format!("{}/object_info/UNETLoader", url))
        .send()
        .await
    {
        if let Ok(v) = resp.json::<Value>().await {
            if let Some(arr) = v["UNETLoader"]["input"]["required"]["unet_name"][0].as_array() {
                for item in arr {
                    if let Some(s) = item.as_str() {
                        if s.contains("minimax") || s.contains("wan") || s.contains("video") {
                            video_models.push(s.to_string());
                        }
                    }
                }
            }
        }
    }

    video_models.sort();
    video_models.dedup();

    Ok(Json(json!({
        "video_models": video_models,
        "default_engine": "MiniMax-H3",
    })))
}

/// Helper that converts a ComfyUI UI workflow graph into an executable API prompt map.
fn graph_to_api_prompt(graph: &Value) -> HashMap<String, Value> {
    let mut links_map: HashMap<i64, (String, i64)> = HashMap::new();
    if let Some(links_arr) = graph["links"].as_array() {
        for link in links_arr {
            if let Some(arr) = link.as_array() {
                if arr.len() >= 4 {
                    let lid = arr[0].as_i64().unwrap_or(0);
                    let from_id = match &arr[1] {
                        Value::Number(n) => n.to_string(),
                        Value::String(s) => s.clone(),
                        _ => String::new(),
                    };
                    let from_slot = arr[2].as_i64().unwrap_or(0);
                    links_map.insert(lid, (from_id, from_slot));
                }
            }
        }
    }

    // Resolve SetNode -> GetNode virtual links (used in advanced workflows like MiniMax H3 Inpainting)
    let mut set_vars: HashMap<String, (String, i64)> = HashMap::new();
    if let Some(nodes) = graph["nodes"].as_array() {
        for node in nodes {
            if node["type"].as_str() == Some("SetNode") {
                let var_name = node["widgets_values_named"]["Constant"]
                    .as_str()
                    .or_else(|| node["widgets_values"]["Constant"].as_str())
                    .or_else(|| node["widgets_values"].as_array()
                        .and_then(|values| values.first())
                        .and_then(Value::as_str))
                    .unwrap_or("");
                if let Some(inputs) = node["inputs"].as_array() {
                    if let Some(first_inp) = inputs.first() {
                        if let Some(lid) = first_inp["link"].as_i64() {
                            if let Some(src) = links_map.get(&lid) {
                                set_vars.insert(var_name.to_string(), src.clone());
                            }
                        }
                    }
                }
            }
        }
    }

    let mut get_node_map: HashMap<String, (String, i64)> = HashMap::new();
    if let Some(nodes) = graph["nodes"].as_array() {
        for node in nodes {
            if node["type"].as_str() == Some("GetNode") {
                let var_name = node["widgets_values_named"]["Constant"]
                    .as_str()
                    .or_else(|| node["widgets_values"]["Constant"].as_str())
                    .or_else(|| node["widgets_values"].as_array()
                        .and_then(|values| values.first())
                        .and_then(Value::as_str))
                    .unwrap_or("");
                let nid = match &node["id"] {
                    Value::Number(n) => n.to_string(),
                    Value::String(s) => s.clone(),
                    _ => continue,
                };
                if let Some(src) = set_vars.get(var_name) {
                    get_node_map.insert(nid, src.clone());
                }
            }
        }
    }

    let skip_types = [
        "SetNode",
        "GetNode",
        "MarkdownNote",
        "Label (rgthree)",
        "Image Comparer (rgthree)",
    ];

    let mut prompt_map: HashMap<String, Value> = HashMap::new();
    if let Some(nodes) = graph["nodes"].as_array() {
        for node in nodes {
            let mode = node["mode"].as_i64().unwrap_or(0);
            if mode == 4 {
                // Muted node
                continue;
            }
            let ntype = match node["type"].as_str() {
                Some(t) => t.to_string(),
                None => continue,
            };
            if skip_types.contains(&ntype.as_str()) {
                continue;
            }

            let nid = match &node["id"] {
                Value::Number(n) => n.to_string(),
                Value::String(s) => s.clone(),
                _ => continue,
            };

            let mut inputs = serde_json::Map::new();

            // 1. Inputs connected via links (resolving GetNode references)
            if let Some(inps) = node["inputs"].as_array() {
                for inp in inps {
                    if let Some(iname) = inp["name"].as_str() {
                        if let Some(lid) = inp["link"].as_i64() {
                            if let Some((from_node, from_slot)) = links_map.get(&lid) {
                                let (mut final_node, mut final_slot) =
                                    (from_node.clone(), *from_slot);
                                let mut visited = HashSet::new();
                                while let Some((next, slot)) = get_node_map.get(&final_node) {
                                    if !visited.insert(final_node.clone()) {
                                        break;
                                    }
                                    final_node = next.clone();
                                    final_slot = *slot;
                                }
                                inputs.insert(
                                    iname.to_string(),
                                    json!([final_node, final_slot]),
                                );
                            }
                        }
                    }
                }
            }

            // 2. Named widgets / parameters
            if let Some(widgets_named) = node["widgets_values_named"].as_object() {
                for (k, v) in widgets_named {
                    if !inputs.contains_key(k) {
                        inputs.insert(k.clone(), v.clone());
                    }
                }
            } else if let Some(widgets_arr) = node["widgets_values"].as_array() {
                // Fallback for nodes that only have indexed widgets
                let _ = widgets_arr;
            }

            prompt_map.insert(
                nid,
                json!({
                    "class_type": ntype,
                    "inputs": Value::Object(inputs)
                }),
            );
        }
    }

    prompt_map
}

// Validate generated ComfyUI workflows without executing unrelated preview nodes.
fn prune_to_output(prompt: &mut HashMap<String, Value>, output_id: &str) {
    let mut required = HashSet::new();
    let mut pending = vec![output_id.to_string()];
    while let Some(id) = pending.pop() {
        if !required.insert(id.clone()) {
            continue;
        }
        let Some(inputs) = prompt.get(&id).and_then(|node| node["inputs"].as_object()) else {
            continue;
        };
        for value in inputs.values() {
            if let Some(parts) = value.as_array() {
                if parts.len() == 2 {
                    if let Some(link_id) = parts[0].as_str() {
                        if prompt.contains_key(link_id) {
                            pending.push(link_id.to_string());
                        }
                    }
                }
            }
        }
    }
    prompt.retain(|id, _| required.contains(id));
}

async fn upload_existing_output(
    client: &reqwest::Client,
    comfy_url: &str,
    reference: &str,
    is_video: bool,
) -> Option<String> {
    // Only permit Vesper's own ComfyUI output URLs as import sources.
    if !reference.starts_with("/api/comfyui/view?") {
        return None;
    }
    let parsed = reqwest::Url::parse(&format!("http://vesper.invalid{reference}")).ok()?;
    let query: HashMap<String, String> = parsed.query_pairs().into_owned().collect();
    let filename = query.get("filename")?.clone();
    let subfolder = query.get("subfolder").cloned().unwrap_or_default();
    let kind = query.get("type").cloned().unwrap_or_else(|| "output".into());
    if filename.is_empty() || !["output", "temp", "input"].contains(&kind.as_str()) {
        return None;
    }
    let response = client
        .get(format!("{comfy_url}/view"))
        .query(&[
            ("filename", filename.as_str()),
            ("subfolder", subfolder.as_str()),
            ("type", kind.as_str()),
        ])
        .send()
        .await
        .ok()?
        .error_for_status()
        .ok()?;
    let bytes = response.bytes().await.ok()?;
    let video_webm = is_video && filename.to_ascii_lowercase().ends_with(".webm");
    let suffix = if video_webm { "webm" } else if is_video { "mp4" } else { "png" };
    let mime = if video_webm { "video/webm" } else if is_video { "video/mp4" } else { "image/png" };
    let upload_name = format!("vesper_cinema_reference_{}.{}", chrono::Utc::now().timestamp_millis(), suffix);
    let part = reqwest::multipart::Part::bytes(bytes.to_vec())
        .file_name(upload_name)
        .mime_str(mime)
        .ok()?;
    let form = reqwest::multipart::Form::new()
        .part("image", part)
        .text("overwrite", "true");
    let result: Value = client
        .post(format!("{comfy_url}/upload/image"))
        .multipart(form)
        .send()
        .await
        .ok()?
        .error_for_status()
        .ok()?
        .json()
        .await
        .ok()?;
    result["name"].as_str().map(str::to_owned)
}

async fn upload_base_to_comfy(
    client: &reqwest::Client,
    comfy_url: &str,
    data_url: &str,
    filename: &str,
    is_video: bool,
) -> Option<String> {
    let parts: Vec<&str> = data_url.split(',').collect();
    if parts.len() < 2 {
        return None;
    }
    let bytes = BASE64.decode(parts[1]).ok()?;
    let webm = is_video && parts[0].starts_with("data:video/webm");
    let mime = if webm { "video/webm" } else if is_video { "video/mp4" } else { "image/png" };
    let actual_name = if webm { format!("{}.webm", filename.trim_end_matches(".mp4")) } else { filename.to_string() };
    let part = reqwest::multipart::Part::bytes(bytes)
        .file_name(actual_name)
        .mime_str(mime)
        .unwrap();
    let form = reqwest::multipart::Form::new()
        .part("image", part)
        .text("overwrite", "true");
    let resp = client
        .post(format!("{}/upload/image", comfy_url))
        .multipart(form)
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let v: Value = resp.json().await.ok()?;
    v["name"].as_str().map(|s| s.to_string())
}

/// Same model graph for Cinema generation and the editor shortcut.
pub(super) fn build_workflow(
    req: &CinemaRequest,
    uploaded_base_image: &Option<String>,
    uploaded_base_video: &Option<String>,
    seed: u64,
) -> Result<HashMap<String, Value>, ApiError> {
    let duration = req.duration.unwrap_or(5.0);
    let width = req.width.unwrap_or(1344);
    let height = req.height.unwrap_or(768);
    // Bundle workflows with Rust: the ComfyUI server may be on another PC.
    let is_inpaint = req.mode == "inpaint" || req.mode == "v2v";
    let workflow_json = if is_inpaint {
        include_str!(concat!(env!("CARGO_MANIFEST_DIR"), "/workflows/comfyui/minimax_h3_inpainting.json"))
    } else {
        include_str!(concat!(env!("CARGO_MANIFEST_DIR"), "/workflows/comfyui/minimax_fast.json"))
    };

    let graph_json: Value = serde_json::from_str(workflow_json)
        .map_err(|e| ApiError::internal(format!("Bundled Cinema workflow is invalid: {e}")))?;
    let mut prompt_map = graph_to_api_prompt(&graph_json);

    if matches!(req.mode.as_str(), "t2v" | "i2v") {
        // KJNodes PathchSageAttentionKJ in the bundled fast workflow
        // imports the optional Python sageattention package even when a
        // standalone SageAttention 3 kernel is installed. Use native ComfyUI
        // Kitchen attention instead, preserving all existing model links.
        if let Some(node) = prompt_map.get_mut("5493") {
            node["class_type"] = json!("ModelAttentionBackend");
            if let Some(inputs) = node["inputs"].as_object_mut() {
                inputs.remove("sage_attention");
                inputs.remove("allow_compile");
                inputs.insert("attention".into(), json!("comfy kitchen attention"));
            }
        }
    }

    if req.mode == "i2v" {
        // Reference-to-video conditioning uses the reference-trained H3
        // checkpoint instead of the first/last-frame FL2VA model.
        if let Some(inputs) = prompt_map.get_mut("5509")
            .and_then(|node| node.get_mut("inputs"))
            .and_then(Value::as_object_mut)
        {
            inputs.insert("unet_name".into(),
                json!("minimax/minimax_h3_ref2va_pruned_fp8_scaled.safetensors"));
        }
    }

    if req.mode == "t2v" || req.mode == "i2v" {
        // Both fast modes use MiniMaxH3ReferenceToVideo. The UI-only node
        // 5510 cannot run through the API, so replace its dependent links.
        // The image loader is only kept when a real reference is provided.
        for id in ["5510", "5491", "5492", "5508"] {
            prompt_map.remove(id);
        }
        if req.mode == "t2v" {
            prompt_map.remove("5506");
        }
        if let Some(inputs) = prompt_map
            .get_mut("5511")
            .and_then(|node| node.get_mut("inputs"))
            .and_then(Value::as_object_mut)
        {
            inputs.retain(|name, _| !name.starts_with("ref_images."));
            if req.mode == "i2v" {
                if uploaded_base_image.is_some() {
                    inputs.insert("ref_images.ref_image_0".into(), json!(["5506", 0]));
                }
            }
            inputs.insert("prompt".into(), json!(req.prompt));
            inputs.insert("width".into(), json!(width));
            inputs.insert("height".into(), json!(height));
            // MiniMax latent frame counts are 5 + 17*n at 24 FPS.
            let frames = (duration.max(0.2) * 24.0).round() as u32;
            let aligned = 5 + frames.saturating_sub(5).div_ceil(17) * 17;
            inputs.insert("length".into(), json!(aligned));
        }
        if req.mode == "i2v" {
            if let Some(image) = uploaded_base_image.as_ref() {
                if let Some(inputs) = prompt_map.get_mut("5506")
                    .and_then(|node| node.get_mut("inputs"))
                    .and_then(Value::as_object_mut)
                {
                    inputs.insert("image".into(), json!(image));
                }
            } else {
                return Err(ApiError::new(
                    axum::http::StatusCode::BAD_REQUEST,
                    "cinema.missing_reference_image: Upload an image for Image to Video.".to_string(),
                ));
            }
        }
        if let Some(inputs) = prompt_map
            .get_mut("5494")
            .and_then(|node| node.get_mut("inputs"))
            .and_then(Value::as_object_mut)
        {
            inputs.insert("noise_seed".into(), json!(seed));
        }
        if let Some(inputs) = prompt_map
            .get_mut("5498")
            .and_then(|node| node.get_mut("inputs"))
            .and_then(Value::as_object_mut)
        {
            inputs.insert("fps".into(), json!(24));
        }
        if let Some(inputs) = prompt_map
            .get_mut("5507")
            .and_then(|node| node.get_mut("inputs"))
            .and_then(Value::as_object_mut)
        {
            inputs.insert("filename_prefix".into(), json!(format!("vesper_cinema_{}", req.mode)));
        }
    }

    if is_inpaint {
        let video = uploaded_base_video.as_ref().ok_or_else(|| {
            ApiError::new(
                axum::http::StatusCode::BAD_REQUEST,
                "cinema.missing_source_video: Upload a source video.".to_string(),
            )
        })?;
        if req.mode == "inpaint" && uploaded_base_image.is_none() {
            return Err(ApiError::new(
                axum::http::StatusCode::BAD_REQUEST,
                "cinema.missing_replacement_image: Upload a replacement image.".to_string(),
            ));
        }

        let frames = (duration.max(0.2) * 24.0).ceil() as u32;
        let frames = 5 + frames.saturating_sub(5).div_ceil(17) * 17;
        let timeline = json!({
            "v": 1,
            "clips": [{"id":"source", "src":"media_0", "track":0, "start":0, "trimIn":0, "length":frames}],
            "masks":[], "tracks":[], "audio":[], "ui":{}
        }).to_string();
        if let Some(inputs) = prompt_map.get_mut("12")
            .and_then(|node| node.get_mut("inputs"))
            .and_then(Value::as_object_mut)
        {
            inputs.insert("timeline".into(), json!(timeline));
            inputs.insert("nkd_timeline".into(), json!(timeline));
            inputs.insert("width".into(), json!(width));
            inputs.insert("height".into(), json!(height));
            inputs.insert("frame_count".into(), json!(frames));
            inputs.insert("model".into(), json!("MiniMax H3 (17n+5)"));
        }
        if let Some(inputs) = prompt_map.get_mut("11")
            .and_then(|node| node.get_mut("inputs"))
            .and_then(Value::as_object_mut)
        {
            inputs.insert("file".into(), json!(video));
        }
        if let Some(inputs) = prompt_map.get_mut("89")
            .and_then(|node| node.get_mut("inputs"))
            .and_then(Value::as_object_mut)
        {
            inputs.insert("prompt".into(), json!(req.prompt));
        }
        if let Some(inputs) = prompt_map.get_mut("14")
            .and_then(|node| node.get_mut("inputs"))
            .and_then(Value::as_object_mut)
        {
            inputs.insert(
                "text".into(),
                json!(req.track_subject.as_deref().unwrap_or("person")),
            );
        }
        if let Some(inputs) = prompt_map.get_mut("28")
            .and_then(|node| node.get_mut("inputs"))
            .and_then(Value::as_object_mut)
        {
            inputs.insert("noise_seed".into(), json!(seed));
        }
        if let Some(inputs) = prompt_map.get_mut("103")
            .and_then(|node| node.get_mut("inputs"))
            .and_then(Value::as_object_mut)
        {
            // V2V is a full-scene transformation; inpaint tracks a subject.
            inputs.insert("value".into(), json!(req.mode == "v2v"));
        }
        if let Some(inputs) = prompt_map.get_mut("108")
            .and_then(|node| node.get_mut("inputs"))
            .and_then(Value::as_object_mut)
        {
            inputs.insert("value".into(), json!(if req.mode == "inpaint" { 1 } else { 0 }));
        }
        if req.mode == "v2v" {
            // Never condition V2V on the example pictures baked into the
            // reference workflow. Source video provides the motion reference.
            if let Some(inputs) = prompt_map.get_mut("25")
                .and_then(|node| node.get_mut("inputs"))
                .and_then(Value::as_object_mut)
            {
                inputs.retain(|name, _| !name.starts_with("ref_images."));
            }
        } else if let Some(image) = uploaded_base_image.as_ref() {
            for id in ["100", "102", "130", "134", "138"] {
                if let Some(inputs) = prompt_map.get_mut(id)
                    .and_then(|node| node.get_mut("inputs"))
                    .and_then(Value::as_object_mut)
                {
                    inputs.insert("image".into(), json!(image));
                }
            }
        }
        // The VHS output node requires an external FFmpeg binary on some
        // ComfyUI installations. Native CreateVideo + SaveVideo works with the
        // same MiniMax frame batch and preserves source/generated audio.
        let output = prompt_map.get("85").cloned().ok_or_else(|| {
            ApiError::internal("Advanced Cinema workflow is missing its output node".to_string())
        })?;
        let images = output["inputs"]["images"].clone();
        let audio = output["inputs"]["audio"].clone();
        let mut video_inputs = json!({"images":images, "fps":24, "bit_depth":8});
        if !audio.is_null() {
            video_inputs["audio"] = audio;
        }
        prompt_map.insert("vesper_video".into(), json!({
            "class_type":"CreateVideo", "inputs":video_inputs
        }));
        prompt_map.insert("vesper_save".into(), json!({
            "class_type":"SaveVideo",
            "inputs":{
                "video":["vesper_video",0],
                "filename_prefix":format!("vesper_cinema_{}", req.mode),
                "format":"auto"
            }
        }));
        prompt_map.remove("85");
        prune_to_output(&mut prompt_map, "vesper_save");
    } else {
        prune_to_output(&mut prompt_map, "5507");
    }

    Ok(prompt_map)
}

/// Editable diagram of the actual Cinema mode, without old media assets.
pub(super) fn workflow_preview(mode: &str) -> Result<Value, ApiError> {
    let request = CinemaRequest {
        mode: mode.to_string(),
        prompt: "%prompt%".into(),
        negative_prompt: Some("%negative_prompt%".into()),
        duration: Some(3.0),
        width: Some(896),
        height: Some(512),
        fps: Some(24),
        seed: Some(42),
        base_image: None,
        base_video: None,
        mask: None,
        track_subject: Some("%subject%".into()),
        client_id: None,
    };
    let image = if matches!(mode, "i2v" | "inpaint") {
        Some("%image%".to_string())
    } else { None };
    let video = if matches!(mode, "v2v" | "inpaint") {
        Some("%video%".to_string())
    } else { None };
    let mut graph = build_workflow(&request, &image, &video, 42)?;
    // Replace every example image/video from the bundled workflow.
    for node in graph.values_mut() {
        match node["class_type"].as_str().unwrap_or("") {
            "LoadImage" => { node["inputs"]["image"] = json!("%image%"); }
            "LoadVideo" => { node["inputs"]["file"] = json!("%video%"); }
            _ => {}
        }
    }
    Ok(json!(graph))
}

async fn generate(
    State(state): State<AppState>,
    caller: Option<Caller>,
    Json(req): Json<CinemaRequest>,
) -> Result<Json<CinemaResponse>, ApiError> {
    let comfy_url = comfyui::get_url(&state.db, caller.as_ref().map(|c| c.user_id)).await;
    let client = reqwest::Client::new();

    let client_id = req
        .client_id
        .clone()
        .unwrap_or_else(|| format!("cinema_{}", chrono::Utc::now().timestamp_millis()));

    let seed: u64 = req.seed.unwrap_or_else(|| {
        chrono::Utc::now().timestamp_millis() as u64 ^ (std::process::id() as u64 * 7919)
    });
    // Upload mask if provided for inpainting
    if let Some(ref m) = req.mask {
        if m.starts_with("data:") {
            let fname = format!("cinema_mask_{}.png", chrono::Utc::now().timestamp_millis());
            let _ = upload_base_to_comfy(&client, &comfy_url, m, &fname, false).await;
        }
    }

    // Upload base image if present
    let mut uploaded_base_image: Option<String> = None;
    if let Some(base_img) = &req.base_image {
        if base_img.starts_with("data:") {
            let fname = format!("cinema_base_{}.png", chrono::Utc::now().timestamp_millis());
            if let Some(up) = upload_base_to_comfy(&client, &comfy_url, base_img, &fname, false).await {
                uploaded_base_image = Some(up);
            }
        } else if base_img.starts_with("/api/comfyui/view?") {
            uploaded_base_image =
                upload_existing_output(&client, &comfy_url, base_img, false).await;
        } else {
            uploaded_base_image = Some(base_img.clone());
        }
    }

    // Upload base video if present as data URL
    let mut uploaded_base_video: Option<String> = None;
    if let Some(base_vid) = &req.base_video {
        if base_vid.starts_with("data:") {
            let fname = format!("cinema_src_{}.mp4", chrono::Utc::now().timestamp_millis());
            if let Some(up) = upload_base_to_comfy(&client, &comfy_url, base_vid, &fname, true).await {
                uploaded_base_video = Some(up);
            }
        } else if base_vid.starts_with("/api/comfyui/view?") {
            uploaded_base_video =
                upload_existing_output(&client, &comfy_url, base_vid, true).await;
        } else {
            uploaded_base_video = Some(base_vid.clone());
        }
    }

    let prompt_map = build_workflow(&req, &uploaded_base_image, &uploaded_base_video, seed)?;

    // Submit prompt to ComfyUI
    let body = json!({
        "prompt": prompt_map,
        "client_id": client_id
    });

    let resp = match client
        .post(format!("{}/prompt", comfy_url))
        .json(&body)
        .send()
        .await
    {
        Ok(r) => r,
        Err(e) => {
            return Err(ApiError::new(
                axum::http::StatusCode::BAD_GATEWAY,
                format!("comfy.unreachable: Cannot submit Cinema workflow to ComfyUI: {e}"),
            ));
        }
    };

    if !resp.status().is_success() {
        let err_txt = resp.text().await.unwrap_or_default();
        return Err(ApiError::new(
            axum::http::StatusCode::BAD_GATEWAY,
            format!(
                "cinema.comfy_rejected: {}",
                err_txt.chars().take(1800).collect::<String>()
            ),
        ));
    }

    let res_json: Value = resp.json().await.unwrap_or_default();
    let prompt_id = res_json["prompt_id"].as_str().map(|s| s.to_string());

    Ok(Json(CinemaResponse {
        status: "queued".into(),
        comfy_prompt_id: prompt_id,
        message: format!("Video forjándose con MiniMax H3 ({})", req.mode),
        mode: req.mode,
    }))
}
