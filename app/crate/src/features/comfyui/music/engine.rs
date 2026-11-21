// Talks to the person's ComfyUI (the address comes from the ComfyUI tab, so
// both see the same server). Vesper never installs it: it asks what is there
// and reports what is missing. The graphs themselves are in docs/musics/YUE2_ENGINE.md.

use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Value};

use crate::state::AppState;
use crate::tools::comfyui;

const TIMEOUT: Duration = Duration::from_secs(5);

/// A model file a loader must offer, matched by a piece of its name so the
/// person can keep their own folder layout (`minimax/` subfolders, `YUE/`...).
struct Model {
    loader: &'static str,
    field: &'static str,
    needle: &'static str,
    label: &'static str,
}

struct Engine {
    id: &'static str,
    label: &'static str,
    nodes: &'static [&'static str],
    models: &'static [Model],
    /// False when the engine only adds an extra ability, so the tab works without it.
    required: bool,
}

const ENGINES: &[Engine] = &[
    Engine {
        id: "yue2",
        label: "YuE2 3B",
        nodes: &[
            "YuE2GenerateABC",
            "YuE2GenerateMusic",
            "EmptyYuE2LatentAudio",
        ],
        models: &[Model {
            loader: "CheckpointLoaderSimple",
            field: "ckpt_name",
            needle: "yue2",
            label: "yue2_3b checkpoint",
        }],
        required: true,
    },
    Engine {
        id: "sheetsage2",
        label: "SheetSage2 (audio to score)",
        nodes: &["SheetSage2AudioToABC", "AudioEncoderLoader"],
        models: &[Model {
            loader: "AudioEncoderLoader",
            field: "audio_encoder_name",
            needle: "sheetsage",
            label: "sheetsage2 audio encoder",
        }],
        required: true,
    },
    Engine {
        id: "demucs4",
        label: "Demucs 4 stems",
        nodes: &["AudioSeparateDemucs"],
        models: &[Model {
            loader: "AudioSeparateDemucs",
            field: "model",
            needle: "hybrid transformer fine-tuned",
            label: "Demucs Hybrid Transformer fine-tuned model",
        }],
        required: false,
    },
    Engine {
        id: "demucs6",
        label: "Demucs 6 stems",
        nodes: &["AudioSeparateDemucs"],
        models: &[Model {
            loader: "AudioSeparateDemucs",
            field: "model",
            needle: "hybrid transformer 6 sources",
            label: "Demucs Hybrid Transformer 6 sources model",
        }],
        required: false,
    },
    Engine {
        id: "melband",
        label: "Mel-Band RoFormer",
        nodes: &["MelBandRoFormerModelLoader", "MelBandRoFormerSampler"],
        models: &[Model {
            loader: "MelBandRoFormerModelLoader",
            field: "model_name",
            needle: "melbandroformer_fp16",
            label: "Mel-Band RoFormer fp16 model",
        }],
        required: false,
    },
    Engine {
        id: "repaint",
        label: "Region repaint (vesper node)",
        nodes: &["VesperAudioTimeMask"],
        models: &[],
        required: false,
    },
];

#[derive(Serialize)]
pub struct EngineStatus {
    id: &'static str,
    label: &'static str,
    ready: bool,
    required: bool,
    missing: Vec<String>,
}

fn client() -> reqwest::Client {
    reqwest::Client::builder()
        .timeout(TIMEOUT)
        .build()
        .unwrap_or_default()
}

/// One node's schema, or None when ComfyUI does not know that node.
async fn node_info(http: &reqwest::Client, base: &str, name: &str) -> Option<Value> {
    let res = http
        .get(format!("{base}/object_info/{name}"))
        .send()
        .await
        .ok()?;
    let body: Value = res.json().await.ok()?;
    body.get(name).cloned()
}

/// The files a loader offers for one of its fields. ComfyUI gives them either
/// as a plain list or wrapped in an options object, depending on the node.
fn files_of(info: &Value, field: &str) -> Vec<String> {
    let spec = &info["input"]["required"][field][0];
    let list = if spec.is_array() {
        spec.as_array()
    } else {
        info["input"]["required"][field][1]["options"].as_array()
    };
    list.map(|items| {
        items
            .iter()
            .filter_map(|i| i.as_str().map(str::to_owned))
            .collect()
    })
    .unwrap_or_default()
}

/// What each engine needs and whether this machine has it.
pub async fn status(state: &AppState, user_id: i64) -> Value {
    let base = comfyui::get_url(&state.db, Some(user_id)).await;
    let http = client();

    let reachable = http
        .get(format!("{base}/system_stats"))
        .send()
        .await
        .is_ok_and(|r| r.status().is_success());
    if !reachable {
        return json!({ "url": base, "reachable": false, "engines": Vec::<EngineStatus>::new(), "formats": Vec::<Value>::new() });
    }

    let mut out = Vec::with_capacity(ENGINES.len());
    for engine in ENGINES {
        let mut missing = Vec::new();
        for node in engine.nodes {
            if node_info(&http, &base, node).await.is_none() {
                missing.push(format!("node {node}"));
            }
        }
        for model in engine.models {
            let has = match node_info(&http, &base, model.loader).await {
                Some(info) => files_of(&info, model.field)
                    .iter()
                    .any(|f| f.to_ascii_lowercase().contains(model.needle)),
                None => false,
            };
            if !has {
                missing.push(model.label.to_owned());
            }
        }
        out.push(EngineStatus {
            id: engine.id,
            label: engine.label,
            ready: missing.is_empty(),
            required: engine.required,
            missing,
        });
    }

    // Which formats this machine can really write: the engine's own save nodes
    // for three of them, ffmpeg for the two it has no node for. The panel
    // offers what works instead of a fixed list that fails at the last step.
    let has_ffmpeg = crate::core::discovery::find_binary("ffmpeg", &[]).is_some();
    let mut formats = Vec::with_capacity(super::graphs::FORMATS.len());
    for f in super::graphs::FORMATS {
        let ready = if f.convert.is_empty() {
            node_info(&http, &base, f.node).await.is_some()
        } else {
            has_ffmpeg && node_info(&http, &base, f.node).await.is_some()
        };
        formats.push(json!({
            "id": f.id,
            "ext": f.ext,
            "ready": ready,
            "lossless": f.convert.is_empty() && f.quality.is_empty() || f.id == "wav",
            "quality": f.quality,
        }));
    }

    json!({ "url": base, "reachable": true, "engines": out, "formats": formats })
}

#[cfg(test)]
mod tests {
    use super::files_of;
    use serde_json::json;

    #[test]
    fn reads_both_combo_shapes() {
        let plain = json!({ "input": { "required": { "ckpt_name": [["a.safetensors", "YUE/yue2_3b_bf16.safetensors"]] } } });
        assert!(files_of(&plain, "ckpt_name")
            .iter()
            .any(|f| f.contains("yue2")));

        let wrapped = json!({ "input": { "required": { "audio_encoder_name": ["COMBO", { "options": ["sheetsage2_bf16.safetensors"] }] } } });
        assert_eq!(
            files_of(&wrapped, "audio_encoder_name"),
            vec!["sheetsage2_bf16.safetensors"]
        );

        let no_models = json!({ "input": { "required": { "audio_encoder_name": ["COMBO", { "options": [] }] } } });
        assert!(files_of(&no_models, "audio_encoder_name").is_empty());

        let absent = json!({ "input": { "required": {} } });
        assert!(files_of(&absent, "ckpt_name").is_empty());
    }
}

/// Where the engines live for this person (shared with the ComfyUI tab).
pub async fn base_url(state: &AppState, user_id: i64) -> String {
    comfyui::get_url(&state.db, Some(user_id)).await
}

/// The first file a loader offers whose name contains `needle`, so the person
/// keeps their own folder layout instead of a path we dictate.
pub async fn model_named(base: &str, loader: &str, field: &str, needle: &str) -> Option<String> {
    let info = node_info(&client(), base, loader).await?;
    files_of(&info, field)
        .into_iter()
        .find(|f| f.to_ascii_lowercase().contains(needle))
}

/// Queues a graph and returns ComfyUI's id for it.
pub async fn submit(base: &str, graph: Value) -> Result<String, String> {
    let http = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| e.to_string())?;
    let res = http
        .post(format!("{base}/prompt"))
        .json(&json!({ "prompt": graph }))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let ok = res.status().is_success();
    let body: Value = res.json().await.map_err(|e| e.to_string())?;
    if !ok {
        let detail = body["error"]["message"]
            .as_str()
            .unwrap_or("comfyui refused the graph");
        return Err(detail.to_owned());
    }
    body["prompt_id"]
        .as_str()
        .map(str::to_owned)
        .ok_or_else(|| "comfyui gave no prompt id".to_owned())
}

/// The finished run, or None while it is still queued or running.
pub async fn history(base: &str, prompt_id: &str) -> Option<Value> {
    let res = client()
        .get(format!("{base}/history/{prompt_id}"))
        .send()
        .await
        .ok()?;
    let body: Value = res.json().await.ok()?;
    body.get(prompt_id).cloned()
}

/// The first output of a finished run that carries files under `key`.
pub fn output_file<'a>(run: &'a Value, key: &str) -> Option<&'a Value> {
    run["outputs"]
        .as_object()?
        .values()
        .find_map(|node| node[key].as_array()?.first())
}

/// The text a PreviewAny node showed: how a transcribed score comes back.
pub fn output_text(run: &Value) -> Option<String> {
    run["outputs"].as_object()?.values().find_map(|node| {
        node["text"]
            .as_array()?
            .first()?
            .as_str()
            .map(str::to_owned)
    })
}

/// Puts a file in ComfyUI's input folder so LoadAudio can name it. ComfyUI
/// takes any file through its image upload; the name it answers with is the
/// one the graph must use, because it renames on collision.
pub async fn upload(base: &str, filename: &str, bytes: Vec<u8>) -> Result<String, String> {
    let part = reqwest::multipart::Part::bytes(bytes).file_name(filename.to_owned());
    let form = reqwest::multipart::Form::new()
        .part("image", part)
        .text("type", "input")
        .text("subfolder", "");
    let http = reqwest::Client::builder()
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|e| e.to_string())?;
    let res = http
        .post(format!("{base}/upload/image"))
        .multipart(form)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !res.status().is_success() {
        return Err(format!("comfyui refused the upload ({})", res.status()));
    }
    let body: Value = res.json().await.map_err(|e| e.to_string())?;
    body["name"]
        .as_str()
        .map(str::to_owned)
        .ok_or_else(|| "comfyui gave the upload no name".to_owned())
}

/// One output file's bytes.
pub async fn fetch(base: &str, file: &Value) -> Option<Vec<u8>> {
    let http = reqwest::Client::builder()
        .timeout(Duration::from_secs(180))
        .build()
        .ok()?;
    let res = http
        .get(format!("{base}/view"))
        .query(&[
            ("filename", file["filename"].as_str()?),
            ("subfolder", file["subfolder"].as_str().unwrap_or("")),
            ("type", file["type"].as_str().unwrap_or("output")),
        ])
        .send()
        .await
        .ok()?;
    if !res.status().is_success() {
        return None;
    }
    res.bytes().await.ok().map(|b| b.to_vec())
}
