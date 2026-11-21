mod workflow_bindings;

use crate::api::ApiError;
use crate::core::sessions::Caller;
use crate::state::AppState;
use crate::tools::comfyui;
use axum::extract::{DefaultBodyLimit, Path, Query, RawQuery, State};
use axum::{
    body::{Body, Bytes},
    http::{header, HeaderMap, Method, StatusCode},
    response::Response,
    routing::{any, get, post},
    Json, Router,
};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[derive(Deserialize, Clone, Debug)]
struct ZoneInput {
    name: String,
    prompt: String,
    #[serde(default)]
    strokes: Vec<Vec<f32>>,
    #[serde(default = "default_strength")]
    strength: f32,
    #[serde(default)]
    brush: Option<f32>,
    #[serde(default)]
    mask: Option<String>,
    #[serde(default)]
    blend: Option<String>,
    #[serde(default)]
    feather: Option<u32>,
    #[serde(default)]
    invert: Option<bool>,
    #[serde(default)]
    lora: Option<String>,
    #[serde(default)]
    lora_strength: Option<f32>,
}
fn default_strength() -> f32 {
    1.0
}

#[derive(Deserialize, Serialize, Clone, Debug)]
pub(super) struct OutpaintInput {
    #[serde(default)] left: u32,
    #[serde(default)] right: u32,
    #[serde(default)] top: u32,
    #[serde(default)] bottom: u32,
    #[serde(default = "default_outpaint_feather")] feather: u32,
}
fn default_outpaint_feather() -> u32 { 24 }

#[derive(Deserialize, Debug)]
struct AtelierRequest {
    #[serde(default)]
    base_image: Option<String>,
    #[serde(default)]
    base_video: Option<String>,
    mode: String,
    global_prompt: String,
    #[serde(default)]
    negative_prompt: Option<String>,
    #[serde(default)]
    model: Option<String>,
    #[serde(default)]
    sampler: Option<String>,
    #[serde(default)]
    scheduler: Option<String>,
    #[serde(default)]
    steps: Option<u32>,
    #[serde(default)]
    cfg: Option<f32>,
    #[serde(default)]
    width: Option<u32>,
    #[serde(default)]
    height: Option<u32>,
    #[serde(default)]
    denoise: Option<f32>,
    #[serde(default)]
    motion_strength: Option<f32>,
    #[serde(default)]
    frames: Option<u32>,
    #[serde(default)]
    fps: Option<u32>,
    #[serde(default)]
    motion_model: Option<String>,
    #[serde(default)]
    loras: Option<Vec<LoraInput>>,
    #[serde(default)]
    zones: Vec<ZoneInput>,
    #[serde(default)]
    backend_workflow: Option<String>,
    #[serde(default)]
    imported_workflow: Option<Value>,
    #[serde(default)]
    outpaint: Option<OutpaintInput>,
    #[serde(default)]
    seed: Option<u64>,
    #[serde(default)]
    clip_skip: Option<i32>,
    #[serde(default)]
    client_id: Option<String>,
}
#[derive(Deserialize, Debug, Clone)]
struct LoraInput {
    name: String,
    strength: Option<f32>,
    #[serde(default)]
    clip_strength: Option<f32>,
}
#[derive(Serialize)]
struct AtelierResponse {
    status: String,
    comfy_prompt_id: Option<String>,
    message: String,
    zones_processed: usize,
    mode: String,
    masks_uploaded: usize,
    base_uploaded: Option<String>,
    version: String,
}

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/comfyui/atelier/generate", post(generate).layer(DefaultBodyLimit::max(64 * 1024 * 1024)))
        .route("/comfyui/atelier/workflow/inspect", post(inspect_imported_workflow).layer(DefaultBodyLimit::max(10 * 1024 * 1024)))
        .route("/comfyui/atelier/workflow/preview", post(preview_imported_workflow).layer(DefaultBodyLimit::max(10 * 1024 * 1024)))
        .route("/comfyui/atelier/models", get(list_models))
        .route("/comfyui/atelier/lora-prompt", get(lora_prompt))
        .route("/comfyui/atelier/manager/*path", any(manager_proxy)
            .layer(DefaultBodyLimit::max(64 * 1024 * 1024)))
        .route("/comfyui/atelier/i2i-status", get(i2i_status))
}

#[derive(Deserialize)]
struct InspectWorkflowRequest { workflow: Value }

async fn inspect_imported_workflow(Json(body): Json<InspectWorkflowRequest>)
    -> Json<workflow_bindings::WorkflowInspection>
{
    Json(workflow_bindings::inspect(&body.workflow))
}

#[derive(Deserialize)]
struct PreviewWorkflowRequest {
    workflow: Value,
    positive: String,
    negative: Option<String>,
    model: Option<String>,
}

async fn preview_imported_workflow(Json(body): Json<PreviewWorkflowRequest>)
    -> Result<Json<Value>, ApiError>
{
    let graph = workflow_bindings::bind(&body.workflow, &body.positive,
        body.negative.as_deref(), body.model.as_deref())
        .map_err(|reason| ApiError::new(StatusCode::BAD_REQUEST, reason))?;
    Ok(Json(graph))
}

fn walk_files(base: &std::path::Path, prefix: &str) -> Vec<String> {
    let mut out = Vec::new();
    let dir = if prefix.is_empty() {
        base.to_path_buf()
    } else {
        base.join(prefix)
    };
    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().to_string();
            let rel = if prefix.is_empty() {
                name.clone()
            } else {
                format!("{prefix}/{name}")
            };
            if path.is_dir() {
                out.extend(walk_files(base, &rel));
            } else if rel.ends_with(".safetensors") || rel.ends_with(".ckpt") || rel.ends_with(".gguf") {
                out.push(rel);
            }
        }
    }
    out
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

    let mut checkpoints = Vec::new();
    let mut diffusion_models = Vec::new();
    let mut loras = Vec::new();

    if let Ok(resp) = client
        .get(format!("{}/object_info/CheckpointLoaderSimple", url))
        .send()
        .await
    {
        if let Ok(v) = resp.json::<Value>().await {
            if let Some(arr) = v["CheckpointLoaderSimple"]["input"]["required"]["ckpt_name"][0].as_array() {
                for item in arr {
                    if let Some(s) = item.as_str() {
                        checkpoints.push(s.to_string());
                    }
                }
            }
        }
    }

    if let Ok(resp) = client
        .get(format!("{}/object_info/UNETLoader", url))
        .send()
        .await
    {
        if let Ok(v) = resp.json::<Value>().await {
            if let Some(arr) = v["UNETLoader"]["input"]["required"]["unet_name"][0].as_array() {
                for item in arr {
                    if let Some(s) = item.as_str() {
                        diffusion_models.push(s.to_string());
                    }
                }
            }
        }
    }

    if let Ok(resp) = client
        .get(format!("{}/object_info/LoraLoader", url))
        .send()
        .await
    {
        if let Ok(v) = resp.json::<Value>().await {
            if let Some(arr) = v["LoraLoader"]["input"]["required"]["lora_name"][0].as_array() {
                for item in arr {
                    if let Some(s) = item.as_str() {
                        loras.push(s.to_string());
                    }
                }
            }
        }
    }

    // Linux-only local filesystem fallback for a co-located ComfyUI server.
    // Windows uses the live ComfyUI HTTP catalog above; this path does not
    // launch WSL and remains available to a future native Linux build.
    if checkpoints.is_empty() {
        for dir in ["/home/deml/models/comfyui/models/checkpoints"] {
            checkpoints.extend(walk_files(std::path::Path::new(dir), ""));
        }
    }
    if diffusion_models.is_empty() {
        for dir in ["/home/deml/models/comfyui/models/diffusion_models"] {
            diffusion_models.extend(walk_files(std::path::Path::new(dir), ""));
        }
    }

    checkpoints.sort();
    diffusion_models.sort();
    loras.sort();

    Ok(Json(json!({
        "checkpoints": checkpoints,
        "diffusion_models": diffusion_models,
        "loras": loras,
    })))
}

// Preserve the original LoRA Manager page and its node-registration protocol.
// A narrowly scoped reverse proxy serves the manager under Vesper's origin so
// its existing Send to Workflow button can discover Atelier as a receiver.
// The bridge is injected only into the manager HTML, not into ComfyUI itself.
const LORA_MANAGER_BRIDGE: &str = include_str!(
    "../../../../../ui/src/modules/comfyui/scripts/atelier-manager-bridge.ts"
);

async fn manager_proxy(
    State(state): State<AppState>,
    caller: Option<Caller>,
    Path(path): Path<String>,
    RawQuery(query): RawQuery,
    method: Method,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Response, ApiError> {
    let allowed = [
        "loras", "checkpoints", "embeddings", "other", "statistics",
        "loras/", "checkpoints/", "embeddings/", "other/", "statistics/",
        "loras_static/", "api/lm/",
    ];
    if path.len() > 1024
        || path.contains("..")
        || path.contains('\\')
        || path.contains('#')
        || !allowed.iter().any(|prefix| path == *prefix || (prefix.ends_with('/') && path.starts_with(prefix)))
    {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "atelier.manager_path_not_found"));
    }
    let comfy = comfyui::get_url(&state.db, caller.as_ref().map(|c| c.user_id)).await;
    let mut upstream_url = format!("{}/{}", comfy.trim_end_matches('/'), path);
    if let Some(query) = query {
        if query.len() > 8192 || query.contains('#') {
            return Err(ApiError::new(StatusCode::BAD_REQUEST, "atelier.manager_invalid_query"));
        }
        upstream_url.push('?');
        upstream_url.push_str(&query);
    }
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(45))
        .redirect(reqwest::redirect::Policy::none())
        .build().map_err(ApiError::internal)?;
    let mut request = client.request(method, upstream_url);
    if let Some(content_type) = headers.get(header::CONTENT_TYPE) {
        request = request.header(header::CONTENT_TYPE, content_type);
    }
    if let Some(accept) = headers.get(header::ACCEPT) {
        request = request.header(header::ACCEPT, accept);
    }
    if !body.is_empty() {
        request = request.body(body);
    }
    let upstream = request.send().await.map_err(ApiError::internal)?;
    let status = upstream.status();
    let content_type = upstream.headers().get(header::CONTENT_TYPE).cloned();
    let cache_control = upstream.headers().get(header::CACHE_CONTROL).cloned();
    let is_manager_html = path == "loras" && status.is_success();
    if is_manager_html {
        let html = upstream.text().await.map_err(ApiError::internal)?;
        if !html.contains("</body>") {
            return Err(ApiError::new(StatusCode::BAD_GATEWAY, "atelier.manager_html_invalid"));
        }
        let injected = html.replacen(
            "</body>",
            &format!("<script>{LORA_MANAGER_BRIDGE}</script></body>"),
            1,
        );
        return Response::builder().status(status)
            .header(header::CONTENT_TYPE, "text/html; charset=utf-8")
            .header(header::CACHE_CONTROL, "no-store")
            .body(Body::from(injected))
            .map_err(ApiError::internal);
    }
    let mut result = Response::builder().status(status);
    if let Some(v) = content_type { result = result.header(header::CONTENT_TYPE, v); }
    if let Some(v) = cache_control { result = result.header(header::CACHE_CONTROL, v); }
    result.body(Body::from_stream(upstream.bytes_stream()))
        .map_err(ApiError::internal)
}

#[derive(Deserialize)]
struct LoraPromptQuery {
    name: String,
}

/// Resolve the selected LoRA's real LoRA Manager metadata. Trigger words are
/// kept separate from the person's handwritten prompt in the Atelier UI.
async fn lora_prompt(
    State(state): State<AppState>,
    caller: Option<Caller>,
    Query(query): Query<LoraPromptQuery>,
) -> Result<Json<Value>, ApiError> {
    let name = query.name.trim().replace('\\', "/");
    if name.is_empty() || name.len() > 512 || name.contains("..") {
        return Err(ApiError::new(axum::http::StatusCode::BAD_REQUEST, "atelier.invalid_lora_name"));
    }
    let basename = name.rsplit('/').next().unwrap_or(&name)
        .strip_suffix(".safetensors")
        .unwrap_or_else(|| name.rsplit('/').next().unwrap_or(&name));
    let url = comfyui::get_url(&state.db, caller.as_ref().map(|c| c.user_id)).await;
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(12))
        .build()
        .map_err(ApiError::internal)?;
    let response = client.get(format!("{url}/api/lm/loras/list"))
        .query(&[("search", basename), ("limit", "100")])
        .send().await.map_err(ApiError::internal)?;
    if !response.status().is_success() {
        return Err(ApiError::new(axum::http::StatusCode::BAD_GATEWAY, "atelier.lora_manager_unavailable"));
    }
    let data: Value = response.json().await.map_err(ApiError::internal)?;
    let normalized = |s: &str| s.replace('\\', "/").trim_end_matches(".safetensors").to_lowercase();
    let matched: Vec<&Value> = data["items"].as_array().into_iter()
        .flatten()
        .filter(|item| {
            let folder = item["folder"].as_str().unwrap_or("");
            let file_name = item["file_name"].as_str().unwrap_or("");
            let relative = if folder.is_empty() { file_name.to_owned() }
                else { format!("{folder}/{file_name}") };
            normalized(&relative) == normalized(&name)
        }).collect();
    if matched.len() != 1 {
        return Err(ApiError::new(axum::http::StatusCode::NOT_FOUND, "atelier.lora_metadata_not_found"));
    }
    let item = matched[0];
    let tips: Value = item["usage_tips"].as_str()
        .and_then(|s| serde_json::from_str(s).ok())
        .unwrap_or_else(|| item["usage_tips"].clone());
    let mut triggers: Vec<String> = Vec::new();
    for entry in [
        &tips["trainedWords"], &tips["trigger_words"], &tips["triggerWords"],
        &tips["activation_text"], &tips["activationText"],
        &item["civitai"]["trainedWords"], &item["trainedWords"], &item["trigger_words"],
    ] {
        let entries: Vec<&Value> = if let Some(array) = entry.as_array() {
            array.iter().collect()
        } else {
            vec![entry]
        };
        for value in entries {
            if let Some(word) = value.as_str() {
                let word = word.trim();
                if !word.is_empty() && !triggers.iter().any(|v| v == word) {
                    triggers.push(word.to_string());
                }
            }
        }
    }
    Ok(Json(json!({
        "name": name,
        "prompt": triggers.join(", "),
        "triggers": triggers,
        "base_model": item["base_model"].as_str().unwrap_or(""),
    })))
}

pub(super) async fn upload_dataurl_to_comfy(
    client: &reqwest::Client,
    comfy_url: &str,
    data_url: &str,
    filename: &str,
) -> Option<String> {
    let parts: Vec<&str> = data_url.split(',').collect();
    if parts.len() < 2 {
        return None;
    }
    let bytes = BASE64.decode(parts[1]).ok()?;
    let part = reqwest::multipart::Part::bytes(bytes)
        .file_name(filename.to_string())
        .mime_str("image/png")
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

// The same Qwen Image Edit 2.1 pipeline used by I2I, with masked
// latent sampling and pixel compositing to preserve untouched regions.
// ComfyUI masks are not passed as extra image references to the text encoder.
fn build_qwen_canvas(
    req: &AtelierRequest,
    base: &Option<String>,
    masks: &[String],
    prompt: &str,
    negative: &str,
    seed: u64,
    width: u32,
    height: u32,
) -> Value {
    let outpaint = req.mode == "qwen_outpaint";
    let padded = req.outpaint.as_ref();
    let padding = |value: Option<u32>| value.unwrap_or(0).min(1024) / 8 * 8;
    let (left, right, top, bottom, feather) = if outpaint {
        (
            padding(padded.map(|p| p.left)),
            padding(padded.map(|p| p.right)),
            padding(padded.map(|p| p.top)),
            padding(padded.map(|p| p.bottom)),
            padded.map_or(24, |p| p.feather.min(128)),
        )
    } else { (0, 0, 0, 0, 0) };
    let target_w = width + left + right;
    let target_h = height + top + bottom;
    let source = if outpaint { "9" } else { "4" };
    let mask_source = if outpaint { "9" } else { "11" };
    let mask_slot = if outpaint { 1 } else { 0 };
    let mut nodes = serde_json::Map::new();
    nodes.insert("1".into(), json!({ "class_type":"UNETLoader", "inputs":{
        "unet_name":"qwen_image_2.1_nvfp4.safetensors", "weight_dtype":"default"
    }}));
    nodes.insert("2".into(), json!({ "class_type":"CLIPLoader", "inputs":{
        "clip_name":"qwen3vl_8b_nvfp4.safetensors", "type":"qwen_image", "device":"default"
    }}));
    nodes.insert("3".into(), json!({ "class_type":"VAELoader", "inputs":{
        "vae_name":"qwen_image_2.1_vae_bf16.safetensors"
    }}));
    nodes.insert("4".into(), json!({ "class_type":"LoadImage", "inputs":{
        "image":base.as_deref().unwrap_or_default()
    }}));
    if outpaint {
        nodes.insert("9".into(), json!({ "class_type":"ImagePadForOutpaint", "inputs":{
            "image":["4",0], "left":left, "right":right, "top":top, "bottom":bottom,
            "feathering":feather
        }}));
    } else {
        nodes.insert("10".into(), json!({ "class_type":"LoadImage", "inputs":{
            "image":masks.first().map(String::as_str).unwrap_or_default()
        }}));
        nodes.insert("11".into(), json!({ "class_type":"ImageToMask", "inputs":{
            "image":["10",0], "channel":"red"
        }}));
    }
    nodes.insert("5".into(), json!({ "class_type":"TextEncodeQwenImage21", "inputs":{
        "clip":["2",0], "vae":["3",0],
        "prompt":if prompt.contains("<image1>") { prompt.to_owned() }
            else { format!("<image1> {prompt}") },
        "negative_prompt":negative,
        "resolution":0,
        "images.image_1":[source,0]
    }}));
    nodes.insert("12".into(), json!({ "class_type":"SetLatentNoiseMask", "inputs":{
        "samples":["5",2], "mask":[mask_source,mask_slot]
    }}));
    nodes.insert("6".into(), json!({ "class_type":"KSampler", "inputs":{
        "model":["1",0], "positive":["5",0], "negative":["5",1],
        "latent_image":["12",0], "seed":seed,
        "steps":req.steps.unwrap_or(25),
        "cfg":req.cfg.unwrap_or(1.0).clamp(0.0, 4.0),
        "sampler_name":req.sampler.as_deref().unwrap_or("euler"),
        "scheduler":req.scheduler.as_deref().unwrap_or("simple"),
        "denoise":1.0
    }}));
    nodes.insert("7".into(), json!({ "class_type":"VAEDecode", "inputs":{
        "samples":["6",0], "vae":["3",0]
    }}));
    nodes.insert("13".into(), json!({ "class_type":"ImageScale", "inputs":{
        "image":["7",0], "upscale_method":"lanczos",
        "width":target_w, "height":target_h, "crop":"disabled"
    }}));
    nodes.insert("14".into(), json!({ "class_type":"ImageCompositeMasked", "inputs":{
        "destination":[source,0], "source":["13",0],
        "x":0, "y":0, "resize_source":false,
        "mask":[mask_source,mask_slot]
    }}));
    nodes.insert("8".into(), json!({ "class_type":"SaveImage", "inputs":{
        "images":["14",0], "filename_prefix":if outpaint {
            "vesper_atelier_qwen_outpaint"
        } else { "vesper_atelier_qwen_inpaint" }
    }}));
    Value::Object(nodes)
}

fn build_workflow(
    req: &AtelierRequest,
    base_uploaded: &Option<String>,
    uploaded_masks: &[String],
) -> Value {
    if let Some(custom) = &req.backend_workflow {
        if let Ok(mut val) = serde_json::from_str::<Value>(custom) {
            if let Some(obj) = val.as_object_mut() {
                // The override's positive prompt is node 2 for SDXL, but
                // node 2 is CLIPLoader in the Anima branch. Never inject a
                // text input into a different ComfyUI node class.
                if let Some(node2) = obj.get_mut("2") {
                    if node2["class_type"] == "CLIPTextEncode" {
                        if let Some(inputs) = node2.get_mut("inputs").and_then(Value::as_object_mut) {
                            inputs.insert("text".into(), json!(req.global_prompt));
                        }
                    }
                }
                tracing::info!(
                    "atelier: using backend_workflow override ({} nodes)",
                    obj.len()
                );
            }
            return val;
        }
    }
    let seed: u64 = req.seed.unwrap_or_else(|| {
        chrono::Utc::now().timestamp_millis() as u64 ^ (std::process::id() as u64 * 7919)
    });
    let model_name = req
        .model
        .clone()
        .unwrap_or_else(|| "Pony/ponyMadness_v30.safetensors".into());
    let sampler_name = req.sampler.clone().unwrap_or_else(|| "dpmpp_2m".into());
    let scheduler = req.scheduler.clone().unwrap_or_else(|| "normal".into());
    let steps = req.steps.unwrap_or(28);
    let cfg = req.cfg.unwrap_or(6.5);
    let width = req.width.unwrap_or(896);
    let height = req.height.unwrap_or(1280);
    let denoise = req
        .denoise
        .unwrap_or_else(|| if req.mode == "i2i" { 1.0 } else { 1.0 });
    let negative = req
        .negative_prompt
        .clone()
        .unwrap_or_else(|| "low quality, blurry, bad anatomy".into());
    let mut active_zones: Vec<&ZoneInput> =
        req.zones.iter().filter(|z| z.strength > 0.05).collect();
    active_zones.sort_by(|a, b| {
        b.strength
            .partial_cmp(&a.strength)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    let mut final_prompt = req.global_prompt.clone();
    if !active_zones.is_empty() {
        let zone_texts: Vec<String> = active_zones
            .iter()
            .filter(|z| !z.prompt.trim().is_empty())
            .map(|z| {
                let s = z.strength.clamp(0.1, 1.8);
                let blend_hint = z.blend.clone().unwrap_or_else(|| "normal".into());
                let brush_hint = z.brush.map(|b| format!(" brush:{}", b)).unwrap_or_default();
                let lora_hint = z
                    .lora
                    .as_ref()
                    .map(|l| format!(" lora:{}:{}", l, z.lora_strength.unwrap_or(0.8)))
                    .unwrap_or_default();
                let stroke_info = if !z.strokes.is_empty() {
                    format!(" pts:{}", z.strokes.len())
                } else {
                    String::new()
                };
                if (s - 1.0).abs() > 0.05 {
                    format!(
                        "({}: {:.2}) [{}|{}]{}{}{}",
                        z.prompt, s, z.name, blend_hint, brush_hint, lora_hint, stroke_info
                    )
                } else {
                    format!(
                        "{} ({}) [{}]{}{}",
                        z.prompt, z.name, blend_hint, brush_hint, lora_hint
                    )
                }
            })
            .collect();
        if !zone_texts.is_empty() {
            final_prompt = format!("{}, {}", final_prompt, zone_texts.join(", "));
        }
    }

    if matches!(req.mode.as_str(), "qwen_inpaint" | "qwen_outpaint") {
        return build_qwen_canvas(
            req, base_uploaded, uploaded_masks, &final_prompt, &negative, seed, width, height,
        );
    }

    // ── 1. MOTOR I2I: QWEN IMAGE EDIT 2.1 (Instrucción y transformación de imagen) ──
    if req.mode == "i2i" {
        let base_file = base_uploaded.as_deref().unwrap_or_default();
        let unet = "qwen_image_2.1_nvfp4.safetensors";
        let clip = "qwen3vl_8b_nvfp4.safetensors";
        let vae = "qwen_image_2.1_vae_bf16.safetensors";
        let qwen_steps = req.steps.unwrap_or(25);
        let qwen_cfg = req.cfg.unwrap_or(1.0);
        let qwen_sampler = req.sampler.as_deref().unwrap_or("euler");
        let qwen_scheduler = req.scheduler.as_deref().unwrap_or("simple");
        // Qwen Image Edit 2.1 always uses a complete reference with full denoise.
        let qwen_denoise = 1.0;
        let resolution = width.max(height);
        let qwen_prompt = if final_prompt.contains("<image1>") {
            final_prompt.clone()
        } else {
            format!("<image1> {}", final_prompt)
        };

        let mut nodes = serde_json::Map::new();
        nodes.insert("1".into(), json!({
            "class_type": "UNETLoader",
            "inputs": { "unet_name": unet, "weight_dtype": "default" }
        }));
        nodes.insert("2".into(), json!({
            "class_type": "CLIPLoader",
            "inputs": { "clip_name": clip, "type": "qwen_image", "device": "default" }
        }));
        nodes.insert("3".into(), json!({
            "class_type": "VAELoader",
            "inputs": { "vae_name": vae }
        }));
        nodes.insert("4".into(), json!({
            "class_type": "LoadImage",
            "inputs": { "image": base_file }
        }));
        nodes.insert("5".into(), json!({
            "class_type": "TextEncodeQwenImage21",
            "inputs": {
                "clip": ["2", 0],
                "vae": ["3", 0],
                "prompt": qwen_prompt,
                "negative_prompt": negative,
                "resolution": resolution,
                "images.image_1": ["4", 0]
            }
        }));
        let mut model_ref = json!(["1", 0]);
        if let Some(loras) = &req.loras {
            for (idx, l) in loras.iter().enumerate() {
                let lid = format!("{}", 50 + idx);
                let strength = l.strength.unwrap_or(0.8);
                nodes.insert(lid.clone(), json!({
                    "class_type": "LoraLoader",
                    "inputs": {
                        "lora_name": l.name,
                        "strength_model": strength,
                        "strength_clip": l.clip_strength.unwrap_or(strength),
                        "model": model_ref,
                        "clip": ["2", 0]
                    }
                }));
                model_ref = json!([lid, 0]);
            }
        }
        nodes.insert("6".into(), json!({
            "class_type": "KSampler",
            "inputs": {
                "model": model_ref,
                "positive": ["5", 0],
                "negative": ["5", 1],
                "latent_image": ["5", 2],
                "seed": seed,
                "steps": qwen_steps,
                "cfg": qwen_cfg,
                "sampler_name": qwen_sampler,
                "scheduler": qwen_scheduler,
                "denoise": qwen_denoise
            }
        }));
        nodes.insert("7".into(), json!({
            "class_type": "VAEDecode",
            "inputs": { "samples": ["6", 0], "vae": ["3", 0] }
        }));
        nodes.insert("8".into(), json!({
            "class_type": "SaveImage",
            "inputs": { "images": ["7", 0], "filename_prefix": "vesper_atelier_i2i" }
        }));
        return Value::Object(nodes);
    }

    // ── 2. MOTOR T2I: QWEN 2.1 (SI EL MODELO SELECCIONADO ES QWEN) ──
    if model_name.to_lowercase().contains("qwen") {
        let unet = if model_name.ends_with(".safetensors") || model_name.ends_with(".gguf") {
            model_name.clone()
        } else {
            "qwen_image_2.1_nvfp4.safetensors".into()
        };
        let clip = "qwen3vl_8b_nvfp4.safetensors";
        let vae = "qwen_image_2.1_vae_bf16.safetensors";
        let qwen_steps = req.steps.unwrap_or(28);
        let qwen_cfg = req.cfg.unwrap_or(1.0);
        let qwen_sampler = req.sampler.as_deref().unwrap_or("euler");
        let qwen_scheduler = req.scheduler.as_deref().unwrap_or("simple");
        let resolution = width.max(height);

        let mut nodes = serde_json::Map::new();
        nodes.insert("1".into(), json!({
            "class_type": "UNETLoader",
            "inputs": { "unet_name": unet, "weight_dtype": "default" }
        }));
        nodes.insert("2".into(), json!({
            "class_type": "CLIPLoader",
            "inputs": { "clip_name": clip, "type": "qwen_image", "device": "default" }
        }));
        nodes.insert("3".into(), json!({
            "class_type": "VAELoader",
            "inputs": { "vae_name": vae }
        }));
        nodes.insert("5".into(), json!({
            "class_type": "TextEncodeQwenImage21",
            "inputs": {
                "clip": ["2", 0],
                "vae": ["3", 0],
                "prompt": final_prompt,
                "negative_prompt": negative,
                "resolution": resolution
            }
        }));
        nodes.insert("6".into(), json!({
            "class_type": "KSampler",
            "inputs": {
                "model": ["1", 0],
                "positive": ["5", 0],
                "negative": ["5", 1],
                "latent_image": ["5", 2],
                "seed": seed,
                "steps": qwen_steps,
                "cfg": qwen_cfg,
                "sampler_name": qwen_sampler,
                "scheduler": qwen_scheduler,
                "denoise": 1.0
            }
        }));
        nodes.insert("7".into(), json!({
            "class_type": "VAEDecode",
            "inputs": { "samples": ["6", 0], "vae": ["3", 0] }
        }));
        nodes.insert("8".into(), json!({
            "class_type": "SaveImage",
            "inputs": { "images": ["7", 0], "filename_prefix": "vesper_atelier_t2i_qwen" }
        }));
        return Value::Object(nodes);
    }

    // ── 3. MOTOR T2I: ANIMA (DIFFUSION MODEL UNET) ──
    if model_name.to_lowercase().contains("anima")
        || model_name.to_lowercase().contains("exanime")
    {
        let unet = model_name.clone();
        let clip = "waiANIMA_v10Base10_txt.safetensors";
        let vae = "anima/qwenImage_qwenImageVAE.safetensors";
        let mut nodes = serde_json::Map::new();
        nodes.insert("1".into(), json!({
            "class_type": "UNETLoader",
            "inputs": { "unet_name": unet, "weight_dtype": "default" }
        }));
        nodes.insert("2".into(), json!({
            "class_type": "CLIPLoader",
            "inputs": { "clip_name": clip, "type": "stable_diffusion", "device": "default" }
        }));
        nodes.insert("3".into(), json!({
            "class_type": "VAELoaderKJ",
            "inputs": { "vae_name": vae, "device": "main_device", "weight_dtype": "bf16" }
        }));
        // Mirror the MODEL -> LoRA -> sampler and CLIP -> LoRA -> prompts
        // wiring used by the installed Illustrious/Pony/Anima reference.
        let mut model_ref = json!(["1", 0]);
        let mut clip_ref = json!(["2", 0]);
        if let Some(loras) = &req.loras {
            for (idx, lora) in loras.iter().enumerate() {
                let id = format!("{}", 50 + idx);
                let strength = lora.strength.unwrap_or(0.8);
                nodes.insert(id.clone(), json!({
                    "class_type": "LoraLoader",
                    "inputs": {
                        "lora_name": lora.name,
                        "strength_model": strength,
                        "strength_clip": lora.clip_strength.unwrap_or(strength),
                        "model": model_ref,
                        "clip": clip_ref
                    }
                }));
                model_ref = json!([id, 0]);
                clip_ref = json!([id, 1]);
            }
        }
        nodes.insert("4".into(), json!({
            "class_type": "CLIPTextEncode",
            "inputs": { "text": final_prompt, "clip": clip_ref }
        }));
        nodes.insert("5".into(), json!({
            "class_type": "CLIPTextEncode",
            "inputs": { "text": negative, "clip": clip_ref }
        }));
        nodes.insert("6".into(), json!({
            "class_type": "EmptyLatentImage",
            "inputs": { "width": width, "height": height, "batch_size": 1 }
        }));
        nodes.insert("7".into(), json!({
            "class_type": "KSampler",
            "inputs": {
                "seed": seed, "steps": steps, "cfg": cfg,
                "sampler_name": sampler_name, "scheduler": scheduler,
                "denoise": 1.0, "model": model_ref,
                "positive": ["4", 0], "negative": ["5", 0],
                "latent_image": ["6", 0]
            }
        }));
        nodes.insert("8".into(), json!({
            "class_type": "VAEDecodeTiled",
            "inputs": {
                "samples": ["7", 0], "vae": ["3", 0],
                "tile_size": 512, "overlap": 64,
                "temporal_size": 64, "temporal_overlap": 8
            }
        }));
        nodes.insert("9".into(), json!({
            "class_type": "SaveImage",
            "inputs": { "images": ["8", 0], "filename_prefix": "vesper_atelier_t2i_anima" }
        }));
        return Value::Object(nodes);
    }

    // ── 4. PIPELINE ESTÁNDAR CHECKPOINT (PONY, ILLUSTRIOUS, SDXL, REGIONAL CANVAS) ──
    let mut nodes = serde_json::Map::new();
    nodes.insert(
        "1".into(),
        json!({ "class_type": "CheckpointLoaderSimple", "inputs": { "ckpt_name": model_name } }),
    );
    let (model_ref_base, clip_ref_base) = if let Some(cs) = req.clip_skip {
        nodes.insert("1b".into(), json!({ "class_type": "CLIPSetLastLayer", "inputs": { "clip": ["1", 1], "stop_at_clip_layer": cs } }));
        (json!(["1", 0]), json!(["1b", 0]))
    } else {
        (json!(["1", 0]), json!(["1", 1]))
    };
    // MODEL and CLIP must pass through the LoRA chain BEFORE CLIPTextEncode.
    // A CLIPTextEncode output is CONDITIONING, never valid as LoraLoader.clip.
    let mut model_ref = model_ref_base.clone();
    let mut clip_ref = clip_ref_base.clone();
    // global loras
    if let Some(loras) = &req.loras {
        for (idx, l) in loras.iter().enumerate() {
            let lid = format!("{}", 50 + idx);
            let strength = l.strength.unwrap_or(0.8);
            nodes.insert(lid.clone(), json!({ "class_type": "LoraLoader", "inputs": { "lora_name": l.name, "strength_model": strength, "strength_clip": l.clip_strength.unwrap_or(strength), "model": model_ref, "clip": clip_ref } }));
            model_ref = json!([lid, 0]);
            clip_ref = json!([lid, 1]);
        }
    }
    // per-zone loras
    for (idx, zone) in active_zones.iter().filter(|z| z.lora.is_some()).enumerate() {
        if let Some(lora_name) = &zone.lora {
            let lid = format!("{}", 70 + idx);
            let s = zone.lora_strength.unwrap_or(0.8) * zone.strength.clamp(0.2, 1.5);
            nodes.insert(lid.clone(), json!({ "class_type": "LoraLoader", "inputs": { "lora_name": lora_name, "strength_model": s, "strength_clip": s, "model": model_ref, "clip": clip_ref } }));
            model_ref = json!([lid, 0]);
            clip_ref = json!([lid, 1]);
        }
    }
    nodes.insert("2".into(), json!({
        "class_type": "CLIPTextEncode", "inputs": { "text": final_prompt, "clip": clip_ref }
    }));
    nodes.insert("3".into(), json!({
        "class_type": "CLIPTextEncode", "inputs": { "text": negative, "clip": clip_ref }
    }));
    let latent_node_id: String;
    if let Some(base_file) = base_uploaded {
        nodes.insert(
            "10".into(),
            json!({ "class_type": "LoadImage", "inputs": { "image": base_file } }),
        );
        nodes.insert(
            "11".into(),
            json!({ "class_type": "VAEEncode", "inputs": { "pixels": ["10",0], "vae": ["1",2] } }),
        );
        latent_node_id = "11".to_string();
    } else {
        nodes.insert("4".into(), json!({ "class_type": "EmptyLatentImage", "inputs": { "width": width, "height": height, "batch_size": 1 } }));
        latent_node_id = "4".to_string();
    }
    let mut final_latent_ref: Value = json!([latent_node_id, 0]);
    if req.mode == "regional" && !uploaded_masks.is_empty() {
        let mut current_latent = latent_node_id.clone();
        for (i, mask_file) in uploaded_masks.iter().enumerate() {
            let zone = active_zones.get(i);
            let blend = zone
                .and_then(|z| z.blend.clone())
                .unwrap_or_else(|| "normal".into());
            let brush = zone.and_then(|z| z.brush).unwrap_or(20.0);
            let feather = zone
                .and_then(|z| z.feather)
                .map(|f| f as f32)
                .unwrap_or(brush / 2.0)
                .clamp(0.0, 100.0) as u32;
            let invert = zone.and_then(|z| z.invert).unwrap_or(false);
            let load_id = format!("{}", 20 + i);
            nodes.insert(
                load_id.clone(),
                json!({ "class_type": "LoadImage", "inputs": { "image": mask_file } }),
            );
            // Canvas strokes are red on a transparent background. The
            // LoadImage MASK output is *inverse alpha* and would edit the
            // area outside the brush. Convert the red image channel instead.
            let channel_id = format!("{}", 320 + i);
            nodes.insert(channel_id.clone(), json!({
                "class_type": "ImageToMask",
                "inputs": { "image": [load_id, 0], "channel": "red" }
            }));
            let mut mask_ref = json!([channel_id, 0]);
            if feather > 0 || blend != "hard" {
                let blur_id = format!("{}", 120 + i);
                // These names match the installed GrowMaskWithBlur node schema.
                nodes.insert(blur_id.clone(), json!({
                    "class_type": "GrowMaskWithBlur",
                    "inputs": {
                        "mask": mask_ref,
                        "expand": 0,
                        "incremental_expandrate": 0.0,
                        "tapered_corners": true,
                        "flip_input": false,
                        "blur_radius": feather as f32,
                        "lerp_alpha": 1.0,
                        "decay_factor": 1.0
                    }
                }));
                mask_ref = json!([blur_id, 0]);
            }
            if invert {
                let inv_id = format!("{}", 220 + i);
                nodes.insert(
                    inv_id.clone(),
                    json!({ "class_type": "InvertMask", "inputs": { "mask": mask_ref } }),
                );
                mask_ref = json!([inv_id, 0]);
            }
            let set_id = format!("{}", 30 + i);
            nodes.insert(set_id.clone(), json!({ "class_type": "SetLatentNoiseMask", "inputs": { "samples": [current_latent,0], "mask": mask_ref } }));
            current_latent = set_id;
        }
        final_latent_ref = json!([current_latent, 0]);
    }
    nodes.insert("5".into(), json!({ "class_type": "KSampler", "inputs": { "seed": seed, "steps": steps, "cfg": cfg, "sampler_name": sampler_name, "scheduler": scheduler, "denoise": denoise, "model": model_ref, "positive": ["2", 0], "negative": ["3", 0], "latent_image": final_latent_ref } }));
    if req.mode.contains("video")
        || req.motion_strength.is_some()
        || req.frames.is_some()
        || req.fps.is_some()
    {
        let ms = req.motion_strength.unwrap_or(0.8);
        let frames = req.frames.unwrap_or(16);
        let fps = req.fps.unwrap_or(8);
        let mm = req
            .motion_model
            .clone()
            .unwrap_or_else(|| "mm_sd_v15_v2.ckpt".into());
        nodes.insert("100".into(), json!({ "class_type": "VesperAtelierVideoMeta", "inputs": { "motion_strength": ms, "frames": frames, "fps": fps, "motion_model": mm } }));
    }
    nodes.insert(
        "6".into(),
        json!({ "class_type": "VAEDecode", "inputs": { "samples": ["5",0], "vae": ["1",2] } }),
    );
    nodes.insert("7".into(), json!({ "class_type": "SaveImage", "inputs": { "images": ["6",0], "filename_prefix": format!("vesper_atelier_{}", req.mode) } }));
    Value::Object(nodes)
}
/// Return the same API graph that Atelier submits, with editable inputs
/// instead of arbitrary prompts or images from a saved example workflow.
pub(super) fn workflow_preview(mode: &str, model: Option<String>) -> Value {
    let base = if mode == "i2i" { Some("%image%".to_owned()) } else { None };
    workflow_preview_with_inputs(mode, model, base, None)
}

pub(super) fn workflow_preview_with_inputs(
    mode: &str,
    model: Option<String>,
    base_image: Option<String>,
    mask_image: Option<String>,
) -> Value {
    let is_canvas = mode == "canvas";
    let is_masked = is_canvas && mask_image.is_some();
    let is_image_edit = mode == "i2i"
        || (is_canvas && !is_masked && base_image.is_some()
            && model.as_deref().unwrap_or("").to_lowercase().contains("qwen"));
    let actual_mode = if is_masked { "regional" } else if is_image_edit { "i2i" } else { "t2i" };
    let request: AtelierRequest = serde_json::from_value(json!({
        "mode": actual_mode,
        "global_prompt": "%prompt%",
        "negative_prompt": "%negative_prompt%",
        "model": if is_image_edit { None } else { model },
        "seed": 42,
        "width": 896,
        "height": 1280,
        "steps": if is_image_edit { 25 } else { 28 },
        "cfg": if is_image_edit { 1.0 } else { 6.5 },
        "denoise": 1.0,
        "zones": if is_masked {
            json!([{"name":"Canvas region", "prompt":"%zone_prompt%", "strength":1.0,
                    "blend":"replace", "brush":20.0}])
        } else { json!([]) }
    }))
    .expect("Atelier preview uses valid built-in request fields");
    let masks: Vec<String> = mask_image.into_iter().collect();
    build_workflow(&request, &base_image, &masks)
}

/// Canvas shortcuts use the same Qwen/SDXL generation constructor and
/// live uploaded reference assets, rather than saved example workflows.
pub(super) fn workflow_preview_canvas(
    base: Option<String>,
    mask: Option<String>,
    model: Option<String>,
    operation: &str,
    engine: &str,
    outpaint: Option<OutpaintInput>,
    width: u32,
    height: u32,
) -> Value {
    let masked = operation == "inpaint" && mask.is_some();
    let mode = if operation == "outpaint" {
        "qwen_outpaint"
    } else if masked && engine == "sdxl" {
        "regional"
    } else if masked {
        "qwen_inpaint"
    } else if base.is_some() {
        "i2i"
    } else {
        "t2i"
    };
    let selected_model = if matches!(mode, "qwen_inpaint" | "qwen_outpaint" | "i2i") {
        None
    } else if engine == "qwen" && mode == "t2i" {
        Some("qwen_image_2.1_nvfp4.safetensors".to_string())
    } else {
        model
    };
    let request: AtelierRequest = serde_json::from_value(json!({
        "mode":mode,
        "global_prompt":"%prompt%",
        "negative_prompt":"%negative_prompt%",
        "model":selected_model,
        "seed":42,
        "steps":25,
        "cfg":if mode == "regional" { 6.5 } else { 1.0 },
        "width":width,
        "height":height,
        "denoise":1.0,
        "outpaint":outpaint,
        "zones":if masked {
            json!([{
                "name":"Canvas region", "prompt":"%zone_prompt%",
                "strength":1.0, "brush":20.0, "blend":"replace"
            }])
        } else { json!([]) }
    })).expect("Built-in Canvas preview is a valid Atelier request");
    let masks: Vec<String> = if masked { mask.into_iter().collect() } else { Vec::new() };
    build_workflow(&request, &base, &masks)
}

// ComfyUI model menus reflect files available to the remote server. Check the
// exact encoder required by Qwen Image 2.1 before uploading any input images.
// A MiniMax Qwen3-VL encoder is not interchangeable with this Qwen encoder.
fn model_is_available(info: &Value, node: &str, input: &str, filename: &str) -> bool {
    info[node]["input"]["required"][input][0]
        .as_array()
        .is_some_and(|options| options.iter().any(|v| v.as_str() == Some(filename)))
}

/// Read-only readiness check: an online ComfyUI server does not necessarily
/// have the model files and Qwen Image 2.1 encoder needed by Image-to-Image.
async fn i2i_status(State(state): State<AppState>, caller: Option<Caller>) -> Json<Value> {
    let url = comfyui::get_url(&state.db, caller.as_ref().map(|c| c.user_id)).await;
    let client = reqwest::Client::new();
    match verify_qwen_models(&client, &url, "qwen_image_2.1_nvfp4.safetensors").await {
        Ok(()) => Json(json!({ "ready": true, "reachable": true })),
        Err(err) => Json(json!({
            "ready": false,
            "reachable": err.code() != "comfy.unreachable",
            "error": err.code(),
        })),
    }
}

async fn verify_qwen_models(
    client: &reqwest::Client,
    comfy_url: &str,
    diffusion_model: &str,
) -> Result<(), ApiError> {
    const CLIP: &str = "qwen3vl_8b_nvfp4.safetensors";
    const VAE: &str = "qwen_image_2.1_vae_bf16.safetensors";
    let required = [
        ("CLIPLoader", "clip_name", CLIP),
        ("UNETLoader", "unet_name", diffusion_model),
        ("VAELoader", "vae_name", VAE),
    ];
    let mut missing = Vec::new();
    for (node, input, filename) in required {
        let info: Value = client
            .get(format!("{comfy_url}/object_info/{node}"))
            .timeout(std::time::Duration::from_secs(12))
            .send()
            .await
            .and_then(|response| response.error_for_status())
            .map_err(|err| {
                ApiError::new(
                    axum::http::StatusCode::BAD_GATEWAY,
                    format!("comfy.unreachable: Could not inspect ComfyUI {node}: {err}"),
                )
            })?
            .json()
            .await
            .map_err(ApiError::internal)?;
        if !model_is_available(&info, node, input, filename) {
            missing.push(filename);
        }
    }
    let encoder_ready = match client
        .get(format!("{comfy_url}/object_info/TextEncodeQwenImage21"))
        .timeout(std::time::Duration::from_secs(12))
        .send()
        .await
    {
        Ok(response) if response.status().is_success() => response
            .json::<Value>()
            .await
            .ok()
            .is_some_and(|info| info["TextEncodeQwenImage21"].is_object()),
        _ => false,
    };
    if !encoder_ready {
        missing.push("nodo TextEncodeQwenImage21");
    }
    if !missing.is_empty() {
        return Err(ApiError::new(
            axum::http::StatusCode::SERVICE_UNAVAILABLE,
            format!(
                "atelier.qwen_components_missing: Install the required Qwen Image 2.1 files on the ComfyUI PC: {}",
                missing.join(", ")
            ),
        ));
    }
    Ok(())
}

async fn generate(
    State(state): State<AppState>,
    caller: Option<Caller>,
    Json(mut req): Json<AtelierRequest>,
) -> Result<Json<AtelierResponse>, ApiError> {
    let user_id = caller.as_ref().map(|c| c.user_id);
    if req.imported_workflow.is_none() && req.model.as_deref().map_or(true, |m| m.trim().is_empty()) {
        if let Some(uid) = user_id {
            if let Ok(s) = crate::features::ai_chat::characters::binding::settings(&state.db, uid).await {
                req.model = s["images"]["comfy_model"]
                    .as_str()
                    .filter(|m| !m.trim().is_empty())
                    .map(str::to_owned);
            }
        }
    }
    tracing::info!(
        "atelier 0.5.1 mode={} zones={} motion={:?} scheduler={:?} loras={}",
        req.mode,
        req.zones.len(),
        req.motion_strength,
        req.scheduler,
        req.loras.as_ref().map(|l| l.len()).unwrap_or(0)
    );
    // Enforce Qwen Image Edit full denoise even for API clients that send a
    // smaller value; keep the logged request and generated workflow consistent.
    if matches!(req.mode.as_str(), "i2i" | "qwen_inpaint" | "qwen_outpaint") {
        req.denoise = Some(1.0);
    }
    let comfy_url = comfyui::get_url(&state.db, user_id).await;
    let client = reqwest::Client::new();
    // Qwen Image Edit uses its own Qwen3-VL encoder, not the text encoders
    // installed for MiniMax Music. Fail with a clear error if any is missing.
    let qwen_model = if matches!(req.mode.as_str(), "i2i" | "qwen_inpaint" | "qwen_outpaint") {
        Some("qwen_image_2.1_nvfp4.safetensors".to_owned())
    } else {
        req.model.as_deref().filter(|m| m.to_lowercase().contains("qwen")).map(str::to_owned)
    };
    if req.imported_workflow.is_none() {
        if let Some(model) = qwen_model.as_deref() {
            verify_qwen_models(&client, &comfy_url, model).await?;
        }
    }
    let mut uploaded_masks: Vec<String> = Vec::new();
    let mut base_uploaded: Option<String> = None;
    if let Some(base) = &req.base_image {
        if base.starts_with("data:") {
            let fname = format!("vesper_base_{}.png", chrono::Utc::now().timestamp_millis());
            if let Some(up) = upload_dataurl_to_comfy(&client, &comfy_url, base, &fname).await {
                base_uploaded = Some(up);
            }
        } else if base.contains("filename=") {
            let is_output = base.contains("type=output") || !base.contains("type=input");
            let fname = base
                .split('?')
                .nth(1)
                .and_then(|q| {
                    q.split('&')
                        .find(|p| p.starts_with("filename="))
                        .map(|p| p.trim_start_matches("filename="))
                })
                .map(|f| f.replace("%20", " ").replace("%2B", "+").replace("%2b", "+"));
            if let Some(f) = fname {
                if is_output && !f.ends_with(" [output]") {
                    base_uploaded = Some(format!("{} [output]", f));
                } else {
                    base_uploaded = Some(f);
                }
            }
        } else if !base.contains('/') {
            base_uploaded = Some(base.clone());
        }
    }
    if let Some(base_v) = &req.base_video {
        if base_v.len() > 100 {
            let fname = format!("vesper_base_{}.mp4", chrono::Utc::now().timestamp_millis());
            if let Some(up) = upload_dataurl_to_comfy(&client, &comfy_url, base_v, &fname).await {
                base_uploaded = Some(up);
            }
        }
    }
    for (i, zone) in req.zones.iter().enumerate() {
        if zone.strength <= 0.05 {
            continue;
        }
        if let Some(mask_data) = &zone.mask {
            if mask_data.len() > 100 {
                let fname = format!(
                    "vesper_mask_{}_{}_{}.png",
                    i,
                    zone.name,
                    chrono::Utc::now().timestamp_millis()
                );
                if let Some(uploaded) =
                    upload_dataurl_to_comfy(&client, &comfy_url, mask_data, &fname).await
                {
                    uploaded_masks.push(uploaded);
                }
            }
        }
    }

    if matches!(req.mode.as_str(), "i2i" | "qwen_inpaint" | "qwen_outpaint") && base_uploaded.is_none() {
        return Err(ApiError::new(
            axum::http::StatusCode::BAD_REQUEST,
            "Se requiere una imagen base para Image-to-Image (I2I). Sube una imagen o usa una del historial.",
        ));
    }
    // A painted region must have a real image and a successfully uploaded
    // mask. The UI creates a blank image automatically for a blank canvas.
    if req.mode == "regional" && (base_uploaded.is_none() || uploaded_masks.is_empty()) {
        return Err(ApiError::new(
            axum::http::StatusCode::BAD_REQUEST,
            "atelier.canvas_upload_failed: The canvas base or painted mask could not be uploaded to ComfyUI.",
        ));
    }

    // Validate specialized Canvas modes before constructing or submitting a graph.
    if req.mode == "qwen_inpaint" && uploaded_masks.is_empty() {
        return Err(ApiError::new(
            axum::http::StatusCode::BAD_REQUEST,
            "atelier.canvas_mask_missing: Paint the area to edit before generating.",
        ));
    }
    if req.mode == "qwen_outpaint" && !req.outpaint.as_ref().is_some_and(
        |p| [p.left, p.right, p.top, p.bottom].iter().any(|side| *side >= 8)
    ) {
        return Err(ApiError::new(
            axum::http::StatusCode::BAD_REQUEST,
            "atelier.outpaint_sides_missing: Expand at least one side.",
        ));
    }

    if matches!(req.mode.as_str(), "qwen_inpaint" | "qwen_outpaint") {
        let width = req.width.unwrap_or(896);
        let height = req.height.unwrap_or(1280);
        let padding = req.outpaint.as_ref();
        let xpad = padding.map_or(0, |p| p.left.min(1024) + p.right.min(1024));
        let ypad = padding.map_or(0, |p| p.top.min(1024) + p.bottom.min(1024));
        if width < 64 || height < 64 || width.saturating_add(xpad) > 3072
            || height.saturating_add(ypad) > 3072
        {
            return Err(ApiError::new(
                axum::http::StatusCode::BAD_REQUEST,
                "atelier.canvas_dimensions_invalid: Canvas must be between 64 and 3072 pixels per side.",
            ));
        }
    }

    let workflow = if let Some(source) = req.imported_workflow.as_ref() {
        if req.mode != "t2i" || req.base_image.is_some() || !req.zones.is_empty() {
            return Err(ApiError::new(StatusCode::BAD_REQUEST, "workflow_t2i_only"));
        }
        workflow_bindings::bind(source, &req.global_prompt,
            req.negative_prompt.as_deref(), req.model.as_deref())
            .map_err(|reason| ApiError::new(StatusCode::BAD_REQUEST, reason))?
    } else {
        build_workflow(&req, &base_uploaded, &uploaded_masks)
    };

    // Release unused model families before loading Qwen or SDXL.
    let is_qwen = matches!(req.mode.as_str(), "i2i" | "qwen_inpaint" | "qwen_outpaint")
        || req.model.as_deref().unwrap_or("").to_lowercase().contains("qwen");
    let family = if is_qwen { "edit" } else { "draw" };
    comfyui::use_family(&comfy_url, family).await;

    let client_id = req.client_id.clone().unwrap_or_else(|| {
        format!("vesper-atelier-{}-{}", req.mode, chrono::Utc::now().timestamp_millis())
    });
    let prompt_id = match client.post(format!("{}/prompt", comfy_url)).json(&json!({ "prompt": workflow, "client_id": client_id })).send().await {
        Ok(resp) => { let status = resp.status(); let txt = resp.text().await.unwrap_or_default(); if !status.is_success() { tracing::warn!("comfy /prompt failed {}: {}", status, txt.chars().take(500).collect::<String>()); return Err(ApiError::new(axum::http::StatusCode::BAD_GATEWAY, format!("comfy.rejected: {}", txt.chars().take(1000).collect::<String>()))); } serde_json::from_str::<Value>(&txt).ok().and_then(|v| v["prompt_id"].as_str().map(|s| s.to_string())) },
        Err(e) => { tracing::warn!("comfy unreachable: {}", e); return Err(ApiError::new(axum::http::StatusCode::BAD_GATEWAY, format!("comfy.unreachable: {}", e))); }
    };
    Ok(Json(AtelierResponse { status: "queued".into(), comfy_prompt_id: prompt_id, message: format!("Vesper 0.5.1 {}: {} zona(s) active {} | base:{} masks:{} | {}x{} | denoise:{:.2} scheduler:{} | motion:{:?} f:{:?} fps:{:?} | model:{} loras:{}", req.mode.to_uppercase(), req.zones.len(), req.zones.iter().filter(|z| z.strength>0.05).count(), if base_uploaded.is_some() { "yes" } else { "no" }, uploaded_masks.len(), req.width.unwrap_or(896), req.height.unwrap_or(1280), req.denoise.unwrap_or(if req.mode=="i2i" {1.0} else {1.0}), req.scheduler.clone().unwrap_or_else(|| if is_qwen { "simple" } else { "normal" }.into()), req.motion_strength, req.frames, req.fps, if req.mode == "i2i" { "qwen_image_2.1_nvfp4.safetensors" } else { req.model.as_deref().unwrap_or("?").split('/').last().unwrap_or("?") }, req.loras.as_ref().map(|l| l.len()).unwrap_or(0)+req.zones.iter().filter(|z| z.lora.is_some()).count()), zones_processed: req.zones.len(), mode: req.mode, masks_uploaded: uploaded_masks.len(), base_uploaded, version: "0.5.1".into() }))
}

#[cfg(test)]
mod lora_workflow_tests {
    use super::{build_workflow, AtelierRequest};
    use serde_json::{json, Value};

    fn request(model: &str) -> AtelierRequest {
        serde_json::from_value(json!({
            "mode": "t2i",
            "global_prompt": "test prompt",
            "negative_prompt": "blur",
            "model": model,
            "loras": [
                { "name": "Illustrious/character/PanDBGT.safetensors", "strength": 0.8, "clip_strength": 1.0 },
                { "name": "Illustrious/concept/Ohogao_illustrious_v1.safetensors", "strength": 0.5, "clip_strength": 0.25 }
            ]
        })).unwrap()
    }

    #[test]
    fn checkpoint_lora_chain_routes_model_and_clip_before_conditioning() {
        let req = request("Illustrious/waiIllustriousSDXL_v170.safetensors");
        let graph = build_workflow(&req, &None, &[]);
        assert_eq!(graph["1"]["class_type"], "CheckpointLoaderSimple");
        assert_eq!(graph["50"]["inputs"]["model"], json!(["1", 0]));
        assert_eq!(graph["50"]["inputs"]["clip"], json!(["1", 1]));
        assert_eq!(graph["51"]["inputs"]["model"], json!(["50", 0]));
        assert_eq!(graph["51"]["inputs"]["clip"], json!(["50", 1]));
        assert_eq!(graph["51"]["inputs"]["strength_clip"], 0.25);
        assert_eq!(graph["2"]["inputs"]["clip"], json!(["51", 1]));
        assert_eq!(graph["3"]["inputs"]["clip"], json!(["51", 1]));
        assert_eq!(graph["5"]["inputs"]["model"], json!(["51", 0]));
    }

    #[test]
    fn exanime_diffusion_uses_separate_reference_loaders() {
        let req = request("novaExanimeAM_v2029B.safetensors");
        let graph = build_workflow(&req, &None, &[]);
        assert_eq!(graph["1"]["class_type"], "UNETLoader");
        assert_eq!(graph["2"]["class_type"], "CLIPLoader");
        assert_eq!(graph["3"]["class_type"], "VAELoaderKJ");
        assert_eq!(graph["8"]["class_type"], "VAEDecodeTiled");
        assert_eq!(graph["50"]["inputs"]["clip"], json!(["2", 0]));
        assert_eq!(graph["51"]["inputs"]["clip"], json!(["50", 1]));
        assert_eq!(graph["4"]["inputs"]["clip"], json!(["51", 1]));
        assert_eq!(graph["7"]["inputs"]["model"], json!(["51", 0]));
    }

    #[test]
    fn override_does_not_inject_prompt_text_into_clip_loader() {
        let mut req = request("novaExanimeAM_v2029B.safetensors");
        let original = json!({
            "2": { "class_type": "CLIPLoader", "inputs": { "clip_name": "waiANIMA_v10Base10_txt.safetensors" } },
            "4": { "class_type": "CLIPTextEncode", "inputs": { "text": "test prompt", "clip": ["2", 0] } }
        });
        req.backend_workflow = Some(original.to_string());
        let graph: Value = build_workflow(&req, &None, &[]);
        assert_eq!(graph, original);
    }
}
