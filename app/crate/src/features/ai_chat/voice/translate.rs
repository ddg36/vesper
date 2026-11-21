// Offline English <-> Spanish neural translation with Candle/MarianMT.
// All inference and SentencePiece tokenization execute in Rust; no Python or shell.
// Model revisions, sizes and SHA256 digests are pinned. Files are cached per user.
use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use std::time::Duration;

use anyhow::{bail, ensure, Context, Result};
use candle_core::{DType, Device, Tensor};
use candle_nn::VarBuilder;
use candle_transformers::models::marian;
use futures_util::StreamExt;
use sha2::{Digest, Sha256};
use tokenizers::Tokenizer;
use tokio::io::AsyncWriteExt;

use super::spm;

#[derive(Clone, Copy)]
struct Asset {
    name: &'static str,
    bytes: u64,
    sha256: &'static str,
}

#[derive(Clone, Copy)]
struct ModelSpec {
    pair: &'static str,
    revision: &'static str,
    assets: [Asset; 5],
}

const ES_EN: ModelSpec = ModelSpec {
    pair: "es-en",
    revision: "d7a4e7e03d08f8aa6ed2948f8f52d0285bed7cce",
    assets: [
        Asset {
            name: "config.json",
            bytes: 1438,
            sha256: "374443eacf8986c21386503e2fcd52eae6952ac09c87fd36695f5c12259a4cd1",
        },
        Asset {
            name: "source.spm",
            bytes: 825924,
            sha256: "e236ee6d866b635c0142114f8647f39831f9d92534aa2aad75c942f6a78ad0e3",
        },
        Asset {
            name: "target.spm",
            bytes: 801636,
            sha256: "4dd547c24816a335e7b0b2e63376a8f1b3cbfc671eda5ab808dd44fdadaa8791",
        },
        Asset {
            name: "vocab.json",
            bytes: 1590040,
            sha256: "257f346d7a6b2ecceafcca8ba05648ce2fd68dfaf105fb0e913dca7198f3f6d5",
        },
        Asset {
            name: "model.safetensors",
            bytes: 312062468,
            sha256: "be17813aa5fbfa8a0f3c78e441c0461a76c68c9e63461bbbfe3ee12296fad3f1",
        },
    ],
};
const EN_ES: ModelSpec = ModelSpec {
    pair: "en-es",
    revision: "8a8ff40364ed947066045b4f2504f58f029c7040",
    assets: [
        Asset {
            name: "config.json",
            bytes: 1473,
            sha256: "666ad3c2943674b6a789e311d221e44ec23e27f1bd9727930754bf773ec8e464",
        },
        Asset {
            name: "source.spm",
            bytes: 801636,
            sha256: "4dd547c24816a335e7b0b2e63376a8f1b3cbfc671eda5ab808dd44fdadaa8791",
        },
        Asset {
            name: "target.spm",
            bytes: 825924,
            sha256: "e236ee6d866b635c0142114f8647f39831f9d92534aa2aad75c942f6a78ad0e3",
        },
        Asset {
            name: "vocab.json",
            bytes: 1590040,
            sha256: "257f346d7a6b2ecceafcca8ba05648ce2fd68dfaf105fb0e913dca7198f3f6d5",
        },
        Asset {
            name: "model.safetensors",
            bytes: 312062468,
            sha256: "b3ecbf954573c2fd95d05d3ad4618baf961793db0da07c2add2e8a3a6cd78d0b",
        },
    ],
};

static DOWNLOAD: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
static MODELS: LazyLock<Mutex<HashMap<&'static str, Translator>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

pub(super) async fn run(text: String, source: String, target: String) -> Result<String> {
    let spec = match (source.as_str(), target.as_str()) {
        ("es", "en") => ES_EN,
        ("en", "es") => EN_ES,
        _ => bail!("translation language pair not supported"),
    };
    // Serializing the first fetch avoids races creating and renaming the same files.
    let folder = ensure_model(spec).await?;
    tokio::task::spawn_blocking(move || {
        let mut cache = MODELS
            .lock()
            .map_err(|_| anyhow::anyhow!("translation model lock poisoned"))?;
        if !cache.contains_key(spec.pair) {
            cache.insert(spec.pair, Translator::load(&folder)?);
        }
        cache
            .get_mut(spec.pair)
            .expect("model inserted")
            .translate(&text)
    })
    .await
    .context("native translation worker failed")?
}

fn verified(path: &Path, asset: Asset) -> bool {
    let Ok(mut f) = std::fs::File::open(path) else {
        return false;
    };
    if f.metadata().map(|m| m.len()).ok() != Some(asset.bytes) {
        return false;
    }
    let mut digest = Sha256::new();
    let mut buf = [0; 128 * 1024];
    loop {
        let Ok(n) = f.read(&mut buf) else {
            return false;
        };
        if n == 0 {
            break;
        }
        digest.update(&buf[..n]);
    }
    format!("{:x}", digest.finalize()) == asset.sha256
}

struct PartialFile(PathBuf);
impl Drop for PartialFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

async fn ensure_model(spec: ModelSpec) -> Result<PathBuf> {
    let _lock = DOWNLOAD.lock().await;
    let root = std::env::var_os("VESPER_TRANSLATE_MODEL_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| crate::core::paths::data_dir().join("voice").join("marian"));
    let directory = root.join(spec.pair);
    tokio::fs::create_dir_all(&directory).await?;
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(15 * 60))
        .build()?;
    for asset in spec.assets {
        let path = directory.join(asset.name);
        let verified_path = path.clone();
        if tokio::task::spawn_blocking(move || verified(&verified_path, asset)).await? {
            continue;
        }
        let url = format!(
            "https://huggingface.co/Helsinki-NLP/opus-mt-{}/resolve/{}/{}",
            spec.pair, spec.revision, asset.name
        );
        let response = client.get(url).send().await?.error_for_status()?;
        let partial = PartialFile(path.with_extension(format!("{}.partial", uuid::Uuid::new_v4())));
        let mut f = tokio::fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&partial.0)
            .await?;
        let mut stream = response.bytes_stream();
        let mut digest = Sha256::new();
        let mut size = 0u64;
        while let Some(chunk) = stream.next().await {
            let chunk = chunk?;
            size += chunk.len() as u64;
            ensure!(size <= asset.bytes, "oversized translation model asset");
            digest.update(&chunk);
            f.write_all(&chunk).await?;
        }
        ensure!(
            size == asset.bytes && format!("{:x}", digest.finalize()) == asset.sha256,
            "translation model asset integrity check failed: {}",
            asset.name
        );
        f.flush().await?;
        f.sync_all().await?;
        drop(f);
        tokio::fs::rename(&partial.0, &path).await?;
        // PartialFile removes a missing file here; the validated final path remains.
    }
    Ok(directory)
}

struct Translator {
    config: marian::Config,
    model: marian::MTModel,
    encoder: Tokenizer,
    decoder: Tokenizer,
    device: Device,
}
impl Translator {
    fn load(folder: &Path) -> Result<Self> {
        let config: marian::Config =
            serde_json::from_slice(&std::fs::read(folder.join("config.json"))?)?;
        let encoder = spm::tokenizer(folder.join("source.spm"), folder.join("vocab.json"))?;
        let decoder = spm::tokenizer(folder.join("target.spm"), folder.join("vocab.json"))?;
        let device = Device::Cpu;
        let vb = unsafe {
            VarBuilder::from_mmaped_safetensors(
                &[folder.join("model.safetensors")],
                DType::F32,
                &device,
            )?
        };
        let model = marian::MTModel::new(&config, vb)?;
        Ok(Self {
            config,
            model,
            encoder,
            decoder,
            device,
        })
    }

    fn source_ids(&self, text: &str) -> Result<Vec<u32>> {
        Ok(self
            .encoder
            .encode(text, true)
            .map_err(anyhow::Error::msg)?
            .get_ids()
            .to_vec())
    }

    fn chunks(&self, text: &str) -> Result<Vec<String>> {
        // Marian has a bounded encoder context. Split long user drafts without truncating.
        const LIMIT: usize = 320;
        let mut result = Vec::new();
        let mut current = String::new();
        for word in text.split_whitespace() {
            let next = if current.is_empty() {
                word.to_owned()
            } else {
                format!("{current} {word}")
            };
            if self.source_ids(&next)?.len() <= LIMIT {
                current = next;
                continue;
            }
            ensure!(!current.is_empty(), "one word exceeds Marian context limit");
            result.push(std::mem::take(&mut current));
            ensure!(
                self.source_ids(word)?.len() <= LIMIT,
                "one word exceeds Marian context limit"
            );
            current.push_str(word);
        }
        if !current.is_empty() {
            result.push(current);
        }
        ensure!(!result.is_empty(), "empty translation input");
        Ok(result)
    }

    fn translate(&mut self, text: &str) -> Result<String> {
        let chunks = self.chunks(text)?;
        let mut parts = Vec::with_capacity(chunks.len());
        for piece in chunks {
            self.model.reset_kv_cache();
            let mut ids = self.source_ids(&piece)?;
            ids.push(self.config.eos_token_id);
            ensure!(
                ids.len() <= self.config.max_position_embeddings,
                "source context too long"
            );
            let encoder_input = Tensor::new(ids.as_slice(), &self.device)?.unsqueeze(0)?;
            let context = self.model.encoder().forward(&encoder_input, 0)?;
            let mut generated = vec![self.config.decoder_start_token_id];
            for index in 0..self.config.max_position_embeddings.min(512) {
                let start = if index == 0 { 0 } else { generated.len() - 1 };
                let input = Tensor::new(&generated[start..], &self.device)?.unsqueeze(0)?;
                let logits = self.model.decode(&input, &context, start)?;
                let logits = logits.squeeze(0)?;
                let logits = logits.get(logits.dim(0)? - 1)?;
                let token = logits.argmax(0)?.to_scalar::<u32>()?;
                if token == self.config.eos_token_id || token == self.config.forced_eos_token_id {
                    break;
                }
                generated.push(token);
            }
            let text = self
                .decoder
                .decode(&generated[1..], true)
                .map_err(anyhow::Error::msg)?;
            ensure!(
                !text.trim().is_empty(),
                "Marian model generated no translation"
            );
            parts.push(text.trim().to_owned());
        }
        Ok(parts.join(" "))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn translation_assets_are_pinned_and_scoped() {
        for spec in [ES_EN, EN_ES] {
            assert_eq!(spec.revision.len(), 40);
            assert_eq!(spec.assets.len(), 5);
            assert_eq!(
                spec.assets
                    .iter()
                    .filter(|a| a.name == "model.safetensors")
                    .count(),
                1
            );
            assert!(spec
                .assets
                .iter()
                .all(|a| a.sha256.len() == 64 && a.bytes > 0));
        }
    }

    #[test]
    fn corrupted_model_assets_are_rejected() {
        let root = std::env::temp_dir().join(format!("vesper-voice-test-{}", uuid::Uuid::new_v4()));
        std::fs::write(&root, b"invalid model").unwrap();
        assert!(!verified(&root, ES_EN.assets[0]));
        std::fs::remove_file(root).unwrap();
    }

    // Network and model downloads only when explicitly selected for integration testing.
    #[tokio::test]
    #[ignore = "downloads two pinned 312 MB Marian models"]
    async fn translates_actual_es_en_and_en_es_models() {
        let english = run("Hola mundo.".into(), "es".into(), "en".into())
            .await
            .expect("Spanish to English inference");
        assert!(english.to_lowercase().contains("hello"), "{english}");

        let spanish = run("Hello world.".into(), "en".into(), "es".into())
            .await
            .expect("English to Spanish inference");
        assert!(spanish.to_lowercase().contains("hola"), "{spanish}");
    }
}
