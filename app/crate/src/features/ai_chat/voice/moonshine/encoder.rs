use std::collections::{hash_map::Entry, HashMap};

use anyhow::{ensure, Result};
use candle_core::{Device, Tensor};
use candle_nn::VarBuilder;

use super::{Attention, EncoderConfig, FeedForward, Norm};

struct Layer {
    before_attention: Norm,
    attention: Attention,
    before_mlp: Norm,
    mlp: FeedForward,
}

pub(super) struct Encoder {
    layers: Vec<Layer>,
    windows: Vec<[usize; 2]>,
    norm: Norm,
}

impl Encoder {
    pub(super) fn load(config: &EncoderConfig, weights: VarBuilder) -> Result<Self> {
        let dimensions = &config.dimensions;
        let width = dimensions.hidden_size;
        ensure!(
            config.sliding_windows.len() == dimensions.num_hidden_layers,
            "invalid Moonshine encoder attention windows"
        );
        let mut layers = Vec::with_capacity(dimensions.num_hidden_layers);
        for index in 0..dimensions.num_hidden_layers {
            let layer = weights.pp(format!("layers.{index}"));
            layers.push(Layer {
                before_attention: Norm::load(width, true, layer.pp("input_layernorm"))?,
                attention: Attention::load(dimensions, layer.pp("self_attn"))?,
                before_mlp: Norm::load(width, true, layer.pp("post_attention_layernorm"))?,
                mlp: FeedForward::load(dimensions, false, layer.pp("mlp"))?,
            });
        }
        Ok(Self {
            layers,
            windows: config.sliding_windows.clone(),
            norm: Norm::load(width, true, weights.pp("final_norm"))?,
        })
    }

    pub(super) fn forward(&self, input: &Tensor, check: &impl Fn() -> Result<()>) -> Result<Tensor> {
        let length = input.dim(1)?;
        let mut masks = HashMap::new();
        let mut output = input.clone();
        for (layer, &bounds) in self.layers.iter().zip(&self.windows) {
            check()?;
            let [left, right] = bounds;
            let mask = match masks.entry(bounds) {
                Entry::Occupied(entry) => entry.into_mut(),
                Entry::Vacant(entry) => entry.insert(window_mask(length, left, right)?),
            };
            let normalized = layer.before_attention.forward(&output)?;
            let query = layer.attention.query(&normalized)?;
            let pair = layer.attention.key_value(&normalized)?;
            output = (&output + layer.attention.forward(&query, &pair, Some(mask))?)?;
            let normalized = layer.before_mlp.forward(&output)?;
            output = (&output + layer.mlp.forward(&normalized)?)?;
        }
        Ok(self.norm.forward(&output)?)
    }
}

fn window_mask(length: usize, left: usize, right: usize) -> candle_core::Result<Tensor> {
    let mut values = vec![f32::NEG_INFINITY; length * length];
    for position in 0..length {
        let begin = position.saturating_sub(left.saturating_sub(1));
        let end = (position + right.max(1)).min(length);
        let row = position * length;
        values[row + begin..row + end].fill(0.0);
    }
    Tensor::from_vec(values, (1, 1, length, length), &Device::Cpu)
}
