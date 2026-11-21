//! CPU inference for Moonshine V2 streaming checkpoints distributed by Moonshine AI.
//! The waveform frontend and attention follow the published Transformers model.
//! https://github.com/huggingface/transformers/tree/main/src/transformers/models/moonshine_streaming

use std::path::Path;

use anyhow::{anyhow, ensure, Result};
use candle_core::{DType, Device, IndexOp, Tensor, D};
use candle_nn::{self as nn, Module, VarBuilder};
use serde::Deserialize;
use tokenizers::Tokenizer;

pub(super) const SAMPLE_RATE: usize = 16_000;

#[derive(Deserialize)]
struct TransformerConfig {
    hidden_size: usize,
    intermediate_size: usize,
    num_hidden_layers: usize,
    num_attention_heads: usize,
    num_key_value_heads: usize,
    head_dim: usize,
}

#[derive(Deserialize)]
struct EncoderConfig {
    #[serde(flatten)]
    dimensions: TransformerConfig,
    frame_ms: f64,
    sample_rate: usize,
    sliding_windows: Vec<[usize; 2]>,
}

#[derive(Deserialize)]
struct RopeConfig {
    partial_rotary_factor: f64,
    rope_theta: f64,
}

#[derive(Deserialize)]
struct Config {
    #[serde(flatten)]
    decoder: TransformerConfig,
    encoder_config: EncoderConfig,
    decoder_start_token_id: u32,
    eos_token_id: u32,
    max_position_embeddings: usize,
    vocab_size: usize,
    tie_word_embeddings: bool,
    rope_parameters: RopeConfig,
}

struct AudioFrontend {
    frame_len: usize,
    projection: nn::Linear,
    log_k: Tensor,
    conv1: nn::Conv1d,
    conv2: nn::Conv1d,
}

impl AudioFrontend {
    fn load(config: &EncoderConfig, weights: VarBuilder) -> Result<Self> {
        let hidden = config.dimensions.hidden_size;
        let frame_len = (config.sample_rate as f64 * config.frame_ms / 1000.0).round() as usize;
        ensure!(frame_len > 0 && config.sample_rate == SAMPLE_RATE, "invalid model sample rate");
        let conv = nn::Conv1dConfig { stride: 2, ..Default::default() };
        Ok(Self {
            frame_len,
            projection: nn::linear_no_bias(frame_len, hidden, weights.pp("linear"))?,
            log_k: weights.get((), "comp.log_k")?,
            conv1: nn::conv1d(hidden, 2 * hidden, 5, conv, weights.pp("conv1"))?,
            conv2: nn::conv1d(2 * hidden, hidden, 5, conv, weights.pp("conv2"))?,
        })
    }

    fn forward(&self, samples: &[f32]) -> candle_core::Result<Tensor> {
        let len = samples.len().div_ceil(self.frame_len).max(1) * self.frame_len;
        let mut audio = samples.to_vec();
        audio.resize(len, 0.0);
        let frames = Tensor::from_vec(audio, (1, len / self.frame_len, self.frame_len), &Device::Cpu)?;
        let centered = frames.broadcast_sub(&frames.mean_keepdim(D::Minus1)?)?;
        let variance = centered.sqr()?.mean_keepdim(D::Minus1)?;
        let normalized = centered.broadcast_div(&(variance + 1e-6)?.sqrt()?)?;
        let scaled = normalized.broadcast_mul(&self.log_k.exp()?)?;
        // Compute |x| before the logarithm to avoid cancellation for negative values.
        let magnitude = (scaled.abs()? + (scaled.sqr()? + 1.0)?.sqrt()?)?.log()?;
        let compressed = magnitude.mul(&scaled.sign()?)?;
        let projected = nn::ops::silu(&self.projection.forward(&compressed)?)?.transpose(1, 2)?;
        let convolved = self.conv1.forward(&projected.pad_with_zeros(2, 4, 0)?)?;
        self.conv2
            .forward(&nn::ops::silu(&convolved)?.pad_with_zeros(2, 4, 0)?)?
            .transpose(1, 2)
    }
}

struct Norm(Tensor);

impl Norm {
    fn load(width: usize, encoder: bool, weights: VarBuilder) -> candle_core::Result<Self> {
        let weight = if encoder {
            (weights.get(width, "gamma")? + 1.0)?
        } else {
            weights.get(width, "weight")?
        };
        Ok(Self(weight))
    }

    fn forward(&self, input: &Tensor) -> candle_core::Result<Tensor> {
        let centered = input.broadcast_sub(&input.mean_keepdim(D::Minus1)?)?;
        let variance = centered.sqr()?.mean_keepdim(D::Minus1)?;
        centered.broadcast_div(&(variance + 1e-5)?.sqrt()?)?.broadcast_mul(&self.0)
    }
}

struct FeedForward {
    up: nn::Linear,
    down: nn::Linear,
    gated: bool,
}

impl FeedForward {
    fn load(config: &TransformerConfig, gated: bool, weights: VarBuilder) -> candle_core::Result<Self> {
        let expanded = if gated { config.intermediate_size * 2 } else { config.intermediate_size };
        Ok(Self {
            up: nn::linear(config.hidden_size, expanded, weights.pp("fc1"))?,
            down: nn::linear(config.intermediate_size, config.hidden_size, weights.pp("fc2"))?,
            gated,
        })
    }

    fn forward(&self, input: &Tensor) -> candle_core::Result<Tensor> {
        let activation = self.up.forward(input)?;
        let activated = if self.gated {
            let width = activation.dim(D::Minus1)? / 2;
            let value = activation.narrow(D::Minus1, 0, width)?;
            let gate = nn::ops::silu(&activation.narrow(D::Minus1, width, width)?)?;
            value.mul(&gate)?
        } else {
            activation.gelu_erf()?
        };
        self.down.forward(&activated)
    }
}

struct KeyValue {
    keys: Tensor,
    values: Tensor,
}

impl KeyValue {
    fn append(self, previous: &Self) -> candle_core::Result<Self> {
        Ok(Self {
            keys: Tensor::cat(&[&previous.keys, &self.keys], 2)?,
            values: Tensor::cat(&[&previous.values, &self.values], 2)?,
        })
    }
}

struct Attention {
    query: nn::Linear,
    key: nn::Linear,
    value: nn::Linear,
    output: nn::Linear,
    heads: usize,
    head_dim: usize,
}

impl Attention {
    fn load(config: &TransformerConfig, weights: VarBuilder) -> Result<Self> {
        ensure!(config.num_attention_heads == config.num_key_value_heads, "unexpected grouped attention");
        let heads = config.num_attention_heads;
        let head_dim = config.head_dim;
        let width = heads * head_dim;
        let hidden = config.hidden_size;
        Ok(Self {
            query: nn::linear_no_bias(hidden, width, weights.pp("q_proj"))?,
            key: nn::linear_no_bias(hidden, width, weights.pp("k_proj"))?,
            value: nn::linear_no_bias(hidden, width, weights.pp("v_proj"))?,
            output: nn::linear_no_bias(width, hidden, weights.pp("o_proj"))?,
            heads,
            head_dim,
        })
    }

    fn heads(&self, tensor: Tensor) -> candle_core::Result<Tensor> {
        let (batch, time, _) = tensor.dims3()?;
        tensor.reshape((batch, time, self.heads, self.head_dim))?.transpose(1, 2)?.contiguous()
    }

    fn query(&self, input: &Tensor) -> candle_core::Result<Tensor> {
        self.heads(self.query.forward(input)?)
    }

    fn key_value(&self, input: &Tensor) -> candle_core::Result<KeyValue> {
        Ok(KeyValue {
            keys: self.heads(self.key.forward(input)?)?,
            values: self.heads(self.value.forward(input)?)?,
        })
    }

    fn forward(&self, query: &Tensor, pair: &KeyValue, mask: Option<&Tensor>) -> candle_core::Result<Tensor> {
        let (batch, _, time, _) = query.dims4()?;
        let scores = (query.matmul(&pair.keys.transpose(2, 3)?.contiguous()?)?
            * (self.head_dim as f64).sqrt().recip())?;
        let scores = match mask {
            Some(mask) => scores.broadcast_add(mask)?,
            None => scores,
        };
        let joined = nn::ops::softmax_last_dim(&scores)?.matmul(&pair.values)?
            .transpose(1, 2)?.contiguous()?.reshape((batch, time, self.heads * self.head_dim))?;
        self.output.forward(&joined)
    }
}

#[path = "moonshine/encoder.rs"]
mod encoder;
#[path = "moonshine/decoder.rs"]
mod decoder;

pub(super) struct Moonshine {
    frontend: AudioFrontend,
    encoder: encoder::Encoder,
    decoder: decoder::Decoder,
    tokenizer: Tokenizer,
    start_token: u32,
    end_token: u32,
}

impl Moonshine {
    pub(super) fn load(directory: &Path) -> Result<Self> {
        let config: Config = serde_json::from_slice(&std::fs::read(directory.join("config.json"))?)?;
        let tokenizer = Tokenizer::from_file(directory.join("tokenizer.json"))
            .map_err(|error| anyhow!("invalid Moonshine tokenizer: {error}"))?;
        let model = std::fs::read(directory.join("model.safetensors"))?;
        let weights = VarBuilder::from_buffered_safetensors(model, DType::F32, &Device::Cpu)?;
        let frontend = AudioFrontend::load(&config.encoder_config, weights.pp("model.encoder.embedder"))?;
        let encoder = encoder::Encoder::load(&config.encoder_config, weights.pp("model.encoder"))?;
        let decoder = decoder::Decoder::load(&config, weights)?;
        Ok(Self {
            frontend,
            encoder,
            decoder,
            tokenizer,
            start_token: config.decoder_start_token_id,
            end_token: config.eos_token_id,
        })
    }

    pub(super) fn transcribe(&self, samples: &[f32], check: &impl Fn() -> Result<()>) -> Result<String> {
        check()?;
        let waveform = self.frontend.forward(samples)?;
        let encoded = self.encoder.forward(&waveform, check)?;
        let mut cache = self.decoder.context(&encoded)?;
        let token_limit = samples.len().saturating_mul(13).div_ceil(SAMPLE_RATE * 2) + 10;
        let mut next = self.start_token;
        let mut tokens = Vec::new();
        for position in 0..token_limit {
            check()?;
            let logits = self.decoder.step(next, position, &mut cache)?;
            next = logits.i((0, 0))?.argmax(0)?.to_scalar::<u32>()?;
            if next == self.end_token {
                break;
            }
            tokens.push(next);
        }
        self.tokenizer.decode(&tokens, true).map_err(|error| anyhow!("Moonshine decoding failed: {error}"))
    }
}
