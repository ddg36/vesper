// ComfyUI operations and curated workflow shortcuts.
// The URL always comes from the user's configured ComfyUI connection.
use axum::extract::{Query, State};
use axum::{Json, http::StatusCode};
use serde::Deserialize;
use serde_json::{json, Value};
use std::net::IpAddr;
use std::time::Duration;

use crate::api::ApiError;
use crate::core::sessions::Caller;
use crate::features::ai_chat::characters::only_the_app;
use crate::state::AppState;

use super::base_of;

#[derive(Deserialize)]
pub(super) struct ControlRequest {
    action: String,
}

pub(super) async fn control(
    State(state): State<AppState>,
    caller: Caller,
    Json(request): Json<ControlRequest>,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    let base = base_of(&state, &caller).await;
    match request.action.as_str() {
        "unload" | "clear_cache" => {
            let client = reqwest::Client::builder()
                .timeout(Duration::from_secs(25))
                .build()
                .map_err(ApiError::internal)?;
            let request_body = if request.action == "unload" {
                json!({"unload_models": true, "free_memory": true})
            } else {
                json!({"free_memory": true})
            };
            let response = client.post(format!("{base}/free"))
                .json(&request_body)
                .send().await
                .map_err(|e| ApiError::new(StatusCode::BAD_GATEWAY,
                    format!("comfyui.control_unreachable: {e}")))?;
            if !response.status().is_success() {
                return Err(ApiError::new(StatusCode::BAD_GATEWAY,
                    format!("comfyui.control_rejected: ComfyUI returned {}", response.status())));
            }
            Ok(Json(json!({"ok": true, "action": request.action})))
        }
        "start" | "restart" | "shutdown" => {
            // ComfyUI-Manager's reboot endpoint is optional. Our remote server
            // runs without it, so use an explicitly installed SSH control
            // script on the configured private-LAN host. The command is fixed
            // and the only accepted actions are start/restart/shutdown.
            let url = reqwest::Url::parse(&base).map_err(ApiError::internal)?;
            let host = url.host_str().ok_or_else(|| {
                ApiError::new(StatusCode::BAD_REQUEST, "comfyui.invalid_host")
            })?;
            let ip: IpAddr = host.parse().map_err(|_| {
                ApiError::new(StatusCode::BAD_REQUEST, "comfyui.control_private_ip_required")
            })?;
            let on_lan = match ip {
                IpAddr::V4(ip) => ip.is_private(),
                IpAddr::V6(ip) => ip.is_unique_local(),
            };
            if !on_lan {
                return Err(ApiError::new(StatusCode::BAD_REQUEST,
                    "comfyui.control_private_ip_required"));
            }
            let username = std::env::var("VESPER_COMFYUI_SSH_USER")
                .unwrap_or_else(|_| "deml".to_owned());
            if !username.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') {
                return Err(ApiError::new(StatusCode::BAD_REQUEST,
                    "comfyui.invalid_ssh_user"));
            }
            let target = format!("{username}@{host}");
            // WSL-only compatibility path; native Windows uses ssh on PATH.
            // The /home/... script below runs on the remote Linux PC via SSH.
            let windows_ssh = "/mnt/c/Windows/System32/OpenSSH/ssh.exe";
            let executable = if std::path::Path::new(windows_ssh).exists() {
                windows_ssh
            } else {
                "ssh"
            };
            let remote_action = request.action.as_str();
            let mut command = tokio::process::Command::new(executable);
            crate::core::process::hide_console(&mut command);
            command.args([
                "-o", "BatchMode=yes",
                "-o", "ConnectTimeout=7",
                "-o", "StrictHostKeyChecking=yes",
                &target,
                "bash",
                "/home/deml/models/comfyui/vesper-control.sh",
                remote_action,
            ]);
            let output = tokio::time::timeout(Duration::from_secs(30), command.output())
                .await
                .map_err(|_| ApiError::new(StatusCode::GATEWAY_TIMEOUT,
                    "comfyui.control_timeout"))?
                .map_err(|e| ApiError::new(StatusCode::BAD_GATEWAY,
                    format!("comfyui.control_ssh_unavailable: {e}")))?;
            if !output.status.success() {
                return Err(ApiError::new(StatusCode::BAD_GATEWAY,
                    format!("comfyui.control_failed: {}",
                        String::from_utf8_lossy(&output.stderr).trim())));
            }
            let result = String::from_utf8_lossy(&output.stdout).trim().to_owned();
            Ok(Json(json!({
                "ok": true,
                "action": request.action,
                "result": result,
                "already_running": result == "ALREADY_RUNNING",
            })))
        }
        _ => Err(ApiError::new(StatusCode::BAD_REQUEST, "comfyui.invalid_action")),
    }
}

/// Accept only output URLs generated by Atelier. Never delete uploads, other
/// tools' outputs, subfolders or arbitrary filesystem paths.
fn atelier_output_filename(raw_url: &str) -> Option<String> {
    generated_output_filename(raw_url, "vesper_atelier_", &["png"])
}

fn cinema_output_filename(raw_url: &str) -> Option<String> {
    generated_output_filename(raw_url, "vesper_cinema_", &["mp4", "webm", "mov", "mkv"])
}

fn generated_output_filename(raw_url: &str, prefix: &str, extensions: &[&str]) -> Option<String> {
    if !raw_url.starts_with("/api/comfyui/view?") { return None; }
    let url = reqwest::Url::parse(&format!("http://localhost{raw_url}")).ok()?;
    if url.path() != "/api/comfyui/view" { return None; }
    let mut filename = None;
    let mut folder = None;
    let mut kind = None;
    for (key, value) in url.query_pairs() {
        match key.as_ref() {
            "filename" => filename = Some(value.into_owned()),
            "subfolder" => folder = Some(value.into_owned()),
            "type" => kind = Some(value.into_owned()),
            _ => {}
        }
    }
    let name = filename?;
    if kind.as_deref().unwrap_or("output") != "output"
        || folder.as_deref().is_some_and(|folder| !folder.is_empty())
        || !name.starts_with(prefix)
        || !extensions.iter().any(|extension| name.ends_with(&format!(".{extension}")))
        || name.len() > 180
        || name.contains("..")
        || !name.bytes().all(|b| b.is_ascii_alphanumeric()
            || matches!(b, b'_' | b'-' | b'.'))
    {
        return None;
    }
    Some(name)
}

#[derive(Deserialize)]
pub(super) struct DeleteAtelierOutputRequest {
    url: String,
}

/// Delete a single Atelier-generated image from the ComfyUI output directory.
/// The SSH connection and fixed output path use the same configured private-LAN
/// host as restart/shutdown; the validated filename cannot escape that folder.
pub(super) async fn delete_atelier_output(
    State(state): State<AppState>,
    caller: Caller,
    Json(request): Json<DeleteAtelierOutputRequest>,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    let filename = atelier_output_filename(&request.url).ok_or_else(|| {
        ApiError::new(StatusCode::BAD_REQUEST, "comfyui.delete_invalid_atelier_output")
    })?;
    delete_generated_output(&state, &caller, filename).await
}

pub(super) async fn delete_cinema_output(
    State(state): State<AppState>,
    caller: Caller,
    Json(request): Json<DeleteAtelierOutputRequest>,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    let filename = cinema_output_filename(&request.url).ok_or_else(|| {
        ApiError::new(StatusCode::BAD_REQUEST, "comfyui.delete_invalid_cinema_output")
    })?;
    delete_generated_output(&state, &caller, filename).await
}

async fn delete_generated_output(
    state: &AppState, caller: &Caller, filename: String,
) -> Result<Json<Value>, ApiError> {
    let base = base_of(state, caller).await;
    let url = reqwest::Url::parse(&base).map_err(ApiError::internal)?;
    let host = url.host_str().ok_or_else(|| {
        ApiError::new(StatusCode::BAD_REQUEST, "comfyui.invalid_host")
    })?;
    let ip: IpAddr = host.parse().map_err(|_| {
        ApiError::new(StatusCode::BAD_REQUEST, "comfyui.delete_private_ip_required")
    })?;
    let private = match ip {
        IpAddr::V4(ip) => ip.is_private(),
        IpAddr::V6(ip) => ip.is_unique_local(),
    };
    if !private {
        return Err(ApiError::new(
            StatusCode::BAD_REQUEST, "comfyui.delete_private_ip_required",
        ));
    }
    let username = std::env::var("VESPER_COMFYUI_SSH_USER")
        .unwrap_or_else(|_| "deml".to_owned());
    if !username.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "comfyui.invalid_ssh_user"));
    }
    let target = format!("{username}@{host}");
    // WSL-only SSH shim; the remote /home/... path belongs to the Linux PC,
    // not this Windows laptop. Preserve it for native Linux deployments.
    let ssh_exe = "/mnt/c/Windows/System32/OpenSSH/ssh.exe";
    let executable = if std::path::Path::new(ssh_exe).exists() { ssh_exe } else { "ssh" };
    // Only a checked, flat, alphanumeric filename is interpolated here.
    let path = format!("/home/deml/models/comfyui/output/{filename}");
    let command = format!("test -f {path} && test ! -L {path} && rm -- {path}");
    let mut process = tokio::process::Command::new(executable);
    crate::core::process::hide_console(&mut process);
    process.args([
        "-o", "BatchMode=yes", "-o", "ConnectTimeout=7",
        "-o", "StrictHostKeyChecking=yes", &target, &command,
    ]);
    let output = tokio::time::timeout(Duration::from_secs(20), process.output())
        .await
        .map_err(|_| ApiError::new(StatusCode::GATEWAY_TIMEOUT,
            "comfyui.delete_timeout"))?
        .map_err(|error| ApiError::new(StatusCode::BAD_GATEWAY,
            format!("comfyui.delete_ssh_unavailable: {error}")))?;
    if !output.status.success() {
        return Err(ApiError::new(StatusCode::BAD_GATEWAY,
            "comfyui.delete_failed_or_missing"));
    }
    Ok(Json(json!({"ok": true, "filename": filename})))
}

/// Load the live Canvas inputs into the workflow editor. References are
/// uploaded to ComfyUI automatically, so Run needs no additional file picker.
#[derive(Deserialize)]
pub(super) struct CanvasWorkflowRequest {
    #[serde(default)]
    model: String,
    #[serde(default)]
    operation: String,
    #[serde(default)]
    engine: String,
    #[serde(default)]
    outpaint: Option<super::atelier::OutpaintInput>,
    #[serde(default)]
    width: Option<u32>,
    #[serde(default)]
    height: Option<u32>,
    #[serde(default)]
    base: Option<String>,
    #[serde(default)]
    mask: Option<String>,
}

pub(super) async fn canvas_workflow(
    State(state): State<AppState>,
    caller: Caller,
    Json(request): Json<CanvasWorkflowRequest>,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    let base_url = base_of(&state, &caller).await;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(35))
        .build().map_err(ApiError::internal)?;
    let base = if let Some(image) = request.base.as_deref().filter(|s| !s.is_empty()) {
        if image.starts_with("data:image/") {
            super::atelier::upload_dataurl_to_comfy(
                &client, &base_url, image,
                &format!("vesper_canvas_base_{}.png", chrono::Utc::now().timestamp_millis()),
            ).await
        } else if image.starts_with("/api/comfyui/view?") {
            let uri = reqwest::Url::parse(&format!("http://localhost{image}"))
                .map_err(ApiError::internal)?;
            let filename = uri.query_pairs().find(|(key, _)| key == "filename")
                .map(|(_, value)| value.to_string()).unwrap_or_default();
            let folder = uri.query_pairs().find(|(key, _)| key == "subfolder")
                .map(|(_, value)| value.to_string()).unwrap_or_default();
            let kind = uri.query_pairs().find(|(key, _)| key == "type")
                .map(|(_, value)| value.to_string()).unwrap_or_else(|| "output".into());
            if filename.is_empty() || !matches!(kind.as_str(), "output" | "input") {
                None
            } else {
                let path = if folder.is_empty() { filename } else { format!("{folder}/{filename}") };
                Some(if kind == "output" { format!("{path} [output]") } else { path })
            }
        } else if !image.contains('/') && !image.contains('\\') {
            Some(image.to_owned())
        } else {
            None
        }
    } else { None };
    if request.base.as_deref().is_some_and(|v| !v.is_empty()) && base.is_none() {
        return Err(ApiError::new(StatusCode::BAD_GATEWAY, "atelier.canvas_base_upload_failed"));
    }
    let mask = if let Some(image) = request.mask.as_deref().filter(|s|
        request.operation != "outpaint" && !s.is_empty()) {
        super::atelier::upload_dataurl_to_comfy(
            &client, &base_url, image,
            &format!("vesper_canvas_mask_{}.png", chrono::Utc::now().timestamp_millis()),
        ).await
    } else { None };
    if request.mask.as_deref().is_some_and(|v| !v.is_empty()) && mask.is_none() {
        return Err(ApiError::new(StatusCode::BAD_GATEWAY, "atelier.canvas_mask_upload_failed"));
    }
    if mask.is_some() && base.is_none() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "atelier.canvas_base_missing"));
    }
    let mut model = request.model;
    if request.operation == "outpaint" && base.is_none() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST,
            "atelier.outpaint_base_missing: Select an image to expand."));
    }
    if mask.is_some() && request.engine == "sdxl" && (model.is_empty()
        || model.to_lowercase().contains("qwen")
        || model.to_lowercase().contains("anima")) {
        let info: Value = client.get(format!("{base_url}/object_info/CheckpointLoaderSimple"))
            .send().await.map_err(ApiError::internal)?
            .json().await.map_err(ApiError::internal)?;
        model = info["CheckpointLoaderSimple"]["input"]["required"]["ckpt_name"][0]
            .as_array()
            .and_then(|models| models.iter().filter_map(Value::as_str)
                .find(|name| {
                    let name = name.to_lowercase();
                    name.contains("pony") || name.contains("illustrious")
                }))
            .unwrap_or("").to_owned();
        if model.is_empty() {
            return Err(ApiError::new(StatusCode::SERVICE_UNAVAILABLE,
                "atelier.canvas_checkpoint_missing"));
        }
    }
    let name = if request.operation == "outpaint" { "Atelier - Qwen Outpaint" }
        else if mask.is_some() { "Atelier - Canvas Inpaint" }
        else if base.is_some() { "Atelier - Qwen Image Edit" }
        else { "Atelier - Qwen Text to Image" };
    let workflow = super::atelier::workflow_preview_canvas(
        base, mask,
        if model.is_empty() { None } else { Some(model) },
        &request.operation,
        if request.engine == "sdxl" { "sdxl" } else { "qwen" },
        request.outpaint,
        request.width.unwrap_or(896),
        request.height.unwrap_or(1280),
    );
    Ok(Json(json!({
        "name": name,
        "workflow": workflow,
        "source": "vesper_canvas",
    })))
}

#[derive(Deserialize)]
pub(super) struct WorkflowQuery {
    area: String,
    mode: String,
    #[serde(default)]
    model: String,
}

pub(super) async fn workflow_template(
    State(state): State<AppState>,
    caller: Caller,
    Query(query): Query<WorkflowQuery>,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    // These graphs come from exactly the builders used by the generation
    // endpoints. Never open a saved example workflow with someone else's
    // prompt or reference images in its input widgets.
    let (name, workflow): (&str, Value) = match (query.area.as_str(), query.mode.as_str()) {
        ("atelier", mode @ ("t2i" | "i2i" | "canvas")) => {
            let model = if !query.model.trim().is_empty() {
                Some(query.model.clone())
            } else {
                crate::features::ai_chat::characters::binding::settings(
                    &state.db, caller.user_id,
                )
                .await
                .ok()
                .and_then(|settings| settings["images"]["comfy_model"]
                    .as_str().map(str::to_owned))
            };
            let name = match mode {
                "i2i" => "Atelier - Qwen Image Edit",
                "canvas" => "Atelier - Canvas",
                _ => "Atelier - Text to Image",
            };
            (name, super::atelier::workflow_preview(mode, model))
        }
        ("cinema", mode @ ("t2v" | "i2v" | "v2v" | "inpaint")) => {
            let name = match mode {
                "t2v" => "Cinema - Text to Video",
                "i2v" => "Cinema - Image to Video",
                "v2v" => "Cinema - Video to Video",
                _ => "Cinema - Inpaint",
            };
            (name, super::cinema::workflow_preview(mode)?)
        }
        ("music", mode @ ("create" | "remix" | "mix" | "compose" | "stems")) => {
            let base = base_of(&state, &caller).await;
            let name = match mode {
                "create" => "Music - Create",
                "remix" => "Music - Remix",
                "mix" => "Music - Render Mixed Score",
                "compose" => "Music - Compose",
                _ => "Music - Stems",
            };
            (name, super::music::workflow_preview(&base, mode).await?)
        }
        _ => return Err(ApiError::new(
            StatusCode::BAD_REQUEST, "comfyui.workflow_shortcut_unavailable",
        )),
    };
    Ok(Json(json!({
        "name": name,
        "workflow": workflow,
        "template": true,
        "source": "vesper_generator",
    })))
}
#[cfg(test)]
mod tests {
    use super::super::{atelier, cinema};
    use serde_json::json;

    #[test]
    fn only_atelier_output_pngs_can_be_deleted() {
        assert_eq!(
            super::atelier_output_filename(
                "/api/comfyui/view?filename=vesper_atelier_i2i_00003_.png&subfolder=&type=output"
            ).as_deref(),
            Some("vesper_atelier_i2i_00003_.png"),
        );
        assert_eq!(
            super::atelier_output_filename(
                "/api/comfyui/view?filename=vesper_atelier_qwen_outpaint_00001_.png"
            ).as_deref(),
            Some("vesper_atelier_qwen_outpaint_00001_.png"),
        );
        for url in [
            "/api/comfyui/view?filename=somebody_else.png&type=output",
            "/api/comfyui/view?filename=vesper_atelier_i2i_00003_.png&type=input",
            "/api/comfyui/view?filename=vesper_atelier_i2i_00003_.png&subfolder=private&type=output",
            "/api/comfyui/view?filename=..%2Fvesper_atelier_i2i_00003_.png&type=output",
            "/api/comfyui/view?filename=vesper_atelier_i2i_00003_.jpg&type=output",
            "/api/comfyui/view?filename=vesper_atelier_i2i_00003_.png%3Bwhoami&type=output",
            "https://other.example/api/comfyui/view?filename=vesper_atelier_i2i_00003_.png&type=output",
        ] {
            assert!(super::atelier_output_filename(url).is_none(), "{url}");
        }
    }

    #[test]
    fn only_cinema_generated_videos_can_be_deleted() {
        assert_eq!(
            super::cinema_output_filename(
                "/api/comfyui/view?filename=vesper_cinema_i2v_00001_.mp4&subfolder=&type=output"
            ).as_deref(),
            Some("vesper_cinema_i2v_00001_.mp4"),
        );
        for url in [
            "/api/comfyui/view?filename=external_video.mp4&type=output",
            "/api/comfyui/view?filename=vesper_atelier_i2i_00001_.png&type=output",
            "/api/comfyui/view?filename=vesper_cinema_i2v_00001_.mp4&type=input",
            "/api/comfyui/view?filename=vesper_cinema_i2v_00001_.mp4&subfolder=other&type=output",
            "/api/comfyui/view?filename=..%2Fvesper_cinema_i2v_00001_.mp4&type=output",
            "/api/comfyui/view?filename=vesper_cinema_i2v_00001_.exe&type=output",
            "/api/comfyui/view?filename=vesper_cinema_i2v_00001_.mp4%3Brm&type=output",
            "https://example.org/api/comfyui/view?filename=vesper_cinema_i2v_00001_.mp4",
        ] {
            assert!(super::cinema_output_filename(url).is_none(), "{url}");
        }
    }

    #[test]
    fn atelier_edit_preview_matches_generator_without_example_media() {
        let graph = atelier::workflow_preview("i2i", None);
        assert_eq!(graph["4"]["class_type"], "LoadImage");
        assert_eq!(graph["4"]["inputs"]["image"], "%image%");
        assert_eq!(graph["5"]["class_type"], "TextEncodeQwenImage21");
        assert_eq!(graph["5"]["inputs"]["prompt"], "<image1> %prompt%");
        assert_eq!(graph["6"]["class_type"], "KSampler");
        assert_eq!(graph["6"]["inputs"]["denoise"], 1.0);
    }

    #[test]
    fn canvas_blank_does_not_require_an_input_image() {
        let graph = atelier::workflow_preview("canvas", Some("Pony/anitoonPonyXL_v50.safetensors".into()));
        let nodes = graph.as_object().expect("API workflow object");
        assert!(nodes.values().all(|node| node["class_type"] != "LoadImage"));
        assert!(nodes.values().any(|node| node["class_type"] == "EmptyLatentImage"));
    }

    #[test]
    fn canvas_inpaint_uses_valid_mask_conversion_and_blur_inputs() {
        let graph = atelier::workflow_preview_with_inputs(
            "canvas",
            Some("Pony/anitoonPonyXL_v50.safetensors".into()),
            Some("canvas_base.png".into()),
            Some("canvas_mask.png".into()),
        );
        assert_eq!(graph["10"]["inputs"]["image"], "canvas_base.png");
        assert_eq!(graph["20"]["inputs"]["image"], "canvas_mask.png");
        assert_eq!(graph["320"]["class_type"], "ImageToMask");
        assert_eq!(graph["320"]["inputs"]["channel"], "red");
        assert_eq!(graph["120"]["class_type"], "GrowMaskWithBlur");
        assert_eq!(graph["120"]["inputs"]["mask"][0], "320");
        assert_eq!(graph["120"]["inputs"]["expand"], 0);
        assert_eq!(graph["120"]["inputs"]["blur_radius"], 10.0);
        assert!(graph["120"]["inputs"].get("grow").is_none());
        assert!(graph["120"]["inputs"].get("blur").is_none());
        assert_eq!(graph["30"]["inputs"]["mask"][0], "120");
    }

    #[test]
    fn qwen_canvas_supports_blank_image_edit_and_masked_inpaint() {
        let blank = atelier::workflow_preview_canvas(
            None, None, None, "edit", "qwen", None, 512, 512,
        );
        assert_eq!(blank["5"]["class_type"], "TextEncodeQwenImage21");
        assert!(blank.get("4").is_none());

        let masked = atelier::workflow_preview_canvas(
            Some("canvas_base.png".into()),
            Some("canvas_mask.png".into()),
            None, "inpaint", "qwen", None, 512, 512,
        );
        assert_eq!(masked["4"]["inputs"]["image"], "canvas_base.png");
        assert_eq!(masked["10"]["inputs"]["image"], "canvas_mask.png");
        assert_eq!(masked["11"]["class_type"], "ImageToMask");
        assert_eq!(masked["12"]["inputs"]["mask"][0], "11");
        assert_eq!(masked["14"]["class_type"], "ImageCompositeMasked");
        assert_eq!(masked["8"]["inputs"]["images"][0], "14");
    }

    #[test]
    fn qwen_outpaint_expands_only_requested_sides() {
        let sides = serde_json::from_value(serde_json::json!({
            "left":64, "right":128, "top":32, "bottom":0, "feather":24
        })).expect("valid outpaint settings");
        let graph = atelier::workflow_preview_canvas(
            Some("source.png".into()), None, None, "outpaint", "qwen",
            Some(sides), 512, 512,
        );
        assert_eq!(graph["9"]["class_type"], "ImagePadForOutpaint");
        assert_eq!(graph["9"]["inputs"]["left"], 64);
        assert_eq!(graph["9"]["inputs"]["right"], 128);
        assert_eq!(graph["9"]["inputs"]["top"], 32);
        assert_eq!(graph["5"]["inputs"]["images.image_1"][0], "9");
        assert_eq!(graph["12"]["inputs"]["mask"][0], "9");
        assert_eq!(graph["12"]["inputs"]["mask"][1], 1);
        assert_eq!(graph["13"]["inputs"]["width"], 704);
        assert_eq!(graph["14"]["class_type"], "ImageCompositeMasked");
    }

    #[test]
    fn cinema_previews_use_executable_graphs_with_input_placeholders() {
        let text = cinema::workflow_preview("t2v").unwrap_or_else(|_| panic!("text-to-video preview"));
        assert_eq!(text["5511"]["inputs"]["prompt"], "%prompt%");
        assert!(text.get("5510").is_none());
        assert!(text.get("5506").is_none());

        let image = cinema::workflow_preview("i2v").unwrap_or_else(|_| panic!("image-to-video preview"));
        assert_eq!(image["5506"]["inputs"]["image"], "%image%");
        assert_eq!(image["5511"]["inputs"]["ref_images.ref_image_0"][0], "5506");
        // Cinema must not invoke the KJ sageattention Python import: the
        // server may have SageAttention3 but not the sageattention package.
        for graph in [&text, &image] {
            assert_eq!(graph["5493"]["class_type"], "ModelAttentionBackend");
            assert_eq!(graph["5493"]["inputs"]["attention"], "comfy kitchen attention");
            assert_eq!(graph["5493"]["inputs"]["model"], json!(["5509", 0]));
            assert!(graph["5493"]["inputs"].get("sage_attention").is_none());
            assert_eq!(graph["5495"]["inputs"]["model"], json!(["5493", 0]));
        }
        assert_eq!(image["5509"]["inputs"]["unet_name"],
            "minimax/minimax_h3_ref2va_pruned_fp8_scaled.safetensors");
        assert_eq!(text["5509"]["inputs"]["unet_name"],
            "minimax/minimax_h3_fl2va_pruned_fp8_scaled.safetensors");
        assert_eq!(image["5507"]["inputs"]["filename_prefix"], "vesper_cinema_i2v");

        let video = cinema::workflow_preview("v2v").unwrap_or_else(|_| panic!("video-to-video preview"));
        assert_eq!(video["11"]["inputs"]["file"], "%video%");
        assert_eq!(video["vesper_save"]["class_type"], "SaveVideo");
    }
}

