use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::Duration;

use anyhow::{bail, ensure, Result};
use sha2::{Digest, Sha256};
use tokio::io::AsyncWriteExt;

// Pinned MIT-licensed releases from https://huggingface.co/moonshine-ai.
// Model data belongs in the user cache and is fetched only on first use.
const ES_TOKENIZER: &str = "e8dae7af9c2b6e5a1f413819db1eb70837ff4cf53b5a482a37f2ffc608b8b977";
const EN_TOKENIZER: &str = "28bbc54a47dfa33673affa26010f23ac452685b18c76e81451d9b3ea25a54d54";

pub(super) struct Model {
    pub name: &'static str,
    slug: &'static str,
    revision: &'static str,
    config_size: u64,
    config_sha: &'static str,
    weights_size: u64,
    weights_sha: &'static str,
    spanish: bool,
}

const SPANISH_FAST: Model = Model {
    name: "moonshine-v2-tiny-streaming-es",
    slug: "moonshine-streaming-tiny-es",
    revision: "215dc49e20d2efcfc438cd788b02920639bd85a0",
    config_size: 1495,
    config_sha: "6c49ec398e57e1c3146c77772089287746fe3f6209ad2579c70bc8e8eb304424",
    weights_size: 108079716,
    weights_sha: "27b02469b6de2f2ba2f7c6fb6712061a59f00ad1ea3d807d26f60d82bb701ccf",
    spanish: true,
};
const SPANISH_ACCURATE: Model = Model {
    name: "moonshine-v2-small-streaming-es",
    slug: "moonshine-streaming-small-es",
    revision: "8cb0974f29ca24d6b645518c430efc8c57cd0073",
    config_size: 1653,
    config_sha: "bfd932c804df9cde662468a8f933763cd5174bfed2c043b2440b4daaa702efbd",
    weights_size: 451519204,
    weights_sha: "1ee1bc5a07ff032114a1842c07cb4f7620270eca555a5369660e35efefa7d653",
    spanish: true,
};
const ENGLISH_FAST: Model = Model {
    name: "moonshine-v2-tiny-streaming-en",
    slug: "moonshine-streaming-tiny",
    revision: "f8e9dfd8c562c257c151a907b7b7f2fe8ff8511a",
    config_size: 1421,
    config_sha: "166861753adaf928ae99b3709bfb1da47cb76319be58f37c6f9b7a539ce371f0",
    weights_size: 176237308,
    weights_sha: "0ab3443dabd95a4afb35f0a26155428c03b7c3c450fa6923ffdac4510ba3d040",
    spanish: false,
};
const ENGLISH_SMALL: Model = Model {
    name: "moonshine-v2-small-streaming-en",
    slug: "moonshine-streaming-small",
    revision: "2c036506f23a09c18df5a50057599ba6d9280999",
    config_size: 1579,
    config_sha: "9196efd60b559dc4dc4e9fab08a7b0fce3501d0373b995158c6c6d3ab9b58461",
    weights_size: 560571228,
    weights_sha: "003635df57b9a47771fd94a6290ab517d7487d0026c165ca9f2ac90411802646",
    spanish: false,
};
const ENGLISH_ACCURATE: Model = Model {
    name: "moonshine-v2-medium-streaming-en",
    slug: "moonshine-streaming-medium",
    revision: "57b843633a8c183cadf6699ffa761377a933a866",
    config_size: 1739,
    config_sha: "a7dced612603dc81ee2604242ccc69cb81131077b92a9a32eef8d6976b5d0efa",
    weights_size: 1063634564,
    weights_sha: "1b431906c919f373c671ffe8516a0125a4e3ffca4a69255c7fd05782abf6a103",
    spanish: false,
};

pub(super) fn select(locale: &str, profile: &str) -> Result<&'static Model> {
    Ok(match (locale, profile) {
        ("es-ES", "fast") => &SPANISH_FAST,
        ("en-US", "fast") => &ENGLISH_FAST,
        ("es-ES", "accurate") => match std::env::var("VESPER_MOONSHINE_ES_MODEL").ok().as_deref() {
            None => &SPANISH_ACCURATE,
            Some(value) if value.eq_ignore_ascii_case("small") => &SPANISH_ACCURATE,
            Some(value) if value.eq_ignore_ascii_case("tiny") => &SPANISH_FAST,
            Some(_) => bail!("invalid Spanish Moonshine model size"),
        },
        ("en-US", "accurate") => match std::env::var("VESPER_MOONSHINE_EN_MODEL").ok().as_deref() {
            None => &ENGLISH_ACCURATE,
            Some(value) if value.eq_ignore_ascii_case("medium") => &ENGLISH_ACCURATE,
            Some(value) if value.eq_ignore_ascii_case("small") => &ENGLISH_SMALL,
            Some(value) if value.eq_ignore_ascii_case("tiny") => &ENGLISH_FAST,
            Some(_) => bail!("invalid English Moonshine model size"),
        },
        _ => bail!("invalid Moonshine language or profile"),
    })
}

#[derive(Clone, Copy)]
struct Asset {
    file: &'static str,
    bytes: u64,
    sha: &'static str,
}

impl Model {
    fn assets(&self) -> [Asset; 3] {
        let (tokenizer_size, tokenizer_sha) = if self.spanish {
            (476245, ES_TOKENIZER)
        } else {
            (1676069, EN_TOKENIZER)
        };
        [
            Asset { file: "config.json", bytes: self.config_size, sha: self.config_sha },
            Asset { file: "tokenizer.json", bytes: tokenizer_size, sha: tokenizer_sha },
            Asset { file: "model.safetensors", bytes: self.weights_size, sha: self.weights_sha },
        ]
    }

    pub(super) async fn ensure_cached(&self) -> Result<PathBuf> {
        let root = std::env::var_os("VESPER_MOONSHINE_MODEL_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|| crate::core::paths::data_dir().join("voice").join("moonshine"));
        let directory = root.join(self.slug);
        tokio::fs::create_dir_all(&directory).await?;
        for asset in self.assets() {
            let path = directory.join(asset.file);
            let verified = path.clone();
            if tokio::task::spawn_blocking(move || asset.matches(&verified)).await? {
                continue;
            }
            self.download(asset, &path).await?;
        }
        Ok(directory)
    }

    async fn download(&self, asset: Asset, destination: &Path) -> Result<()> {
        let url = format!(
            "https://huggingface.co/moonshine-ai/{}/resolve/{}/{}",
            self.slug, self.revision, asset.file
        );
        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(15))
            .read_timeout(Duration::from_secs(30))
            .timeout(Duration::from_secs(12 * 60))
            .build()?;
        let mut response = client.get(url).send().await
            .and_then(reqwest::Response::error_for_status)
            .map_err(reqwest::Error::without_url)?;
        let mut partial = PartialAsset(Some(destination.with_extension(format!("{}.partial", uuid::Uuid::new_v4()))));
        let path = partial.0.as_ref().expect("partial path assigned");
        let mut file = tokio::fs::OpenOptions::new().write(true).create_new(true).open(path).await?;
        let mut digest = Sha256::new();
        let mut bytes = 0;
        while let Some(chunk) = response.chunk().await.map_err(reqwest::Error::without_url)? {
            bytes += chunk.len() as u64;
            ensure!(bytes <= asset.bytes, "oversized Moonshine asset");
            digest.update(&chunk);
            file.write_all(&chunk).await?;
        }
        ensure!(bytes == asset.bytes && format!("{:x}", digest.finalize()) == asset.sha, "Moonshine asset integrity check failed");
        file.flush().await?;
        file.sync_all().await?;
        drop(file);
        tokio::fs::rename(path, destination).await?;
        partial.0 = None;
        Ok(())
    }
}

impl Asset {
    fn matches(self, path: &Path) -> bool {
        let Ok(mut file) = std::fs::File::open(path) else { return false };
        if file.metadata().map(|m| m.len()).ok() != Some(self.bytes) {
            return false;
        }
        let mut digest = Sha256::new();
        let mut buffer = vec![0u8; 128 * 1024];
        let mut remaining = self.bytes;
        while remaining > 0 {
            let len = buffer.len().min(remaining as usize);
            if file.read_exact(&mut buffer[..len]).is_err() {
                return false;
            }
            digest.update(&buffer[..len]);
            remaining -= len as u64;
        }
        format!("{:x}", digest.finalize()) == self.sha
    }
}

struct PartialAsset(Option<PathBuf>);

impl Drop for PartialAsset {
    fn drop(&mut self) {
        if let Some(path) = &self.0 {
            let _ = std::fs::remove_file(path);
        }
    }
}
