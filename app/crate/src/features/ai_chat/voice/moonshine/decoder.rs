use anyhow::{ensure, Result};
use candle_core::{Device, Tensor};
use candle_nn::{self as nn, Module, VarBuilder};

use super::{Attention, Config, FeedForward, KeyValue, Norm};

struct Layer {
    before_self: Norm,
    self_attention: Attention,
    before_cross: Norm,
    cross_attention: Attention,
    before_mlp: Norm,
    mlp: FeedForward,
}

pub(super) struct LayerCache {
    previous: Option<KeyValue>,
    context: KeyValue,
}

pub(super) struct Decoder {
    tokens: nn::Embedding,
    positions: nn::Embedding,
    project_encoder: Option<nn::Linear>,
    layers: Vec<Layer>,
    norm: Norm,
    logits: nn::Linear,
    rotary_frequencies: Vec<f32>,
    rotary_dim: usize,
    head_dim: usize,
}

impl Decoder {
    pub(super) fn load(config: &Config, weights: VarBuilder) -> Result<Self> {
        let shape = &config.decoder;
        let width = shape.hidden_size;
        let encoder_width = config.encoder_config.dimensions.hidden_size;
        let decoder = weights.pp("model.decoder");
        let embeddings = decoder.get((config.vocab_size, width), "embed_tokens.weight")?;
        let logits = if config.tie_word_embeddings {
            nn::Linear::new(embeddings.clone(), None)
        } else {
            nn::linear_no_bias(width, config.vocab_size, weights.pp("proj_out"))?
        };
        let project_encoder = if encoder_width == width {
            None
        } else {
            Some(nn::linear_no_bias(encoder_width, width, decoder.pp("proj"))?)
        };
        let mut layers = Vec::with_capacity(shape.num_hidden_layers);
        for index in 0..shape.num_hidden_layers {
            let layer = decoder.pp(format!("layers.{index}"));
            layers.push(Layer {
                before_self: Norm::load(width, false, layer.pp("input_layernorm"))?,
                self_attention: Attention::load(shape, layer.pp("self_attn"))?,
                before_cross: Norm::load(width, false, layer.pp("post_attention_layernorm"))?,
                cross_attention: Attention::load(shape, layer.pp("encoder_attn"))?,
                before_mlp: Norm::load(width, false, layer.pp("final_layernorm"))?,
                mlp: FeedForward::load(shape, true, layer.pp("mlp"))?,
            });
        }
        let rotary_dim = (shape.head_dim as f64 * config.rope_parameters.partial_rotary_factor) as usize;
        ensure!(rotary_dim > 0 && rotary_dim % 2 == 0 && rotary_dim <= shape.head_dim, "invalid Moonshine rotary dimension");
        let rotary_frequencies = (0..rotary_dim / 2).map(|index| {
            config.rope_parameters.rope_theta.powf(-2.0 * index as f64 / rotary_dim as f64) as f32
        }).collect();
        Ok(Self {
            tokens: nn::Embedding::new(embeddings, width),
            positions: nn::embedding(config.max_position_embeddings, encoder_width, decoder.pp("pos_emb"))?,
            project_encoder,
            layers,
            norm: Norm::load(width, false, decoder.pp("norm"))?,
            logits,
            rotary_frequencies,
            rotary_dim,
            head_dim: shape.head_dim,
        })
    }

    pub(super) fn context(&self, encoded: &Tensor) -> candle_core::Result<Vec<LayerCache>> {
        let positions = Tensor::arange(0u32, encoded.dim(1)? as u32, &Device::Cpu)?;
        let positioned = encoded.broadcast_add(&self.positions.forward(&positions)?)?;
        let memory = match &self.project_encoder {
            Some(projection) => projection.forward(&positioned)?,
            None => positioned,
        };
        self.layers.iter().map(|layer| {
            Ok(LayerCache { previous: None, context: layer.cross_attention.key_value(&memory)? })
        }).collect()
    }

    pub(super) fn step(&self, token: u32, position: usize, cache: &mut [LayerCache]) -> candle_core::Result<Tensor> {
        let token = Tensor::from_vec(vec![token], (1, 1), &Device::Cpu)?;
        let mut output = self.tokens.forward(&token)?;
        let (sin, cos): (Vec<_>, Vec<_>) = self.rotary_frequencies.iter()
            .map(|frequency| (frequency * position as f32).sin_cos()).unzip();
        let shape = (1, self.rotary_dim / 2);
        let cos = Tensor::from_vec(cos, shape, &Device::Cpu)?;
        let sin = Tensor::from_vec(sin, shape, &Device::Cpu)?;
        for (layer, cache) in self.layers.iter().zip(cache) {
            let normalized = layer.before_self.forward(&output)?;
            let query = self.rotate(&layer.self_attention.query(&normalized)?, &cos, &sin)?;
            let mut pair = layer.self_attention.key_value(&normalized)?;
            pair.keys = self.rotate(&pair.keys, &cos, &sin)?;
            let pair = match &cache.previous {
                Some(previous) => pair.append(previous)?,
                None => pair,
            };
            let attended = layer.self_attention.forward(&query, &pair, None)?;
            cache.previous = Some(pair);
            output = (&output + attended)?;
            let normalized = layer.before_cross.forward(&output)?;
            let query = layer.cross_attention.query(&normalized)?;
            output = (&output + layer.cross_attention.forward(&query, &cache.context, None)?)?;
            let normalized = layer.before_mlp.forward(&output)?;
            output = (&output + layer.mlp.forward(&normalized)?)?;
        }
        self.logits.forward(&self.norm.forward(&output)?)
    }

    fn rotate(&self, input: &Tensor, cos: &Tensor, sin: &Tensor) -> candle_core::Result<Tensor> {
        let part = input.narrow(3, 0, self.rotary_dim)?.contiguous()?;
        let rotated = nn::rotary_emb::rope_i(&part, cos, sin)?;
        if self.rotary_dim == self.head_dim {
            return Ok(rotated);
        }
        let rest = input.narrow(3, self.rotary_dim, self.head_dim - self.rotary_dim)?;
        Tensor::cat(&[&rotated, &rest], 3)
    }
}
