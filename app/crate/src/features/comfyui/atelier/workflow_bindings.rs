// First-stage dynamic bindings for imported ComfyUI API graphs.
// Only unambiguous positive/negative text and model-loader inputs are updated.
// Original nodes, links, samplers, dimensions and LoRA topology are preserved.
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashSet};

#[derive(Clone, Debug, Serialize)]
pub(super) struct InputBinding {
    pub node_id: String,
    pub input: String,
    pub value: String,
}

#[derive(Clone, Debug, Serialize)]
pub(super) struct WorkflowInspection {
    pub format: &'static str,
    pub node_count: usize,
    pub positive: Option<InputBinding>,
    pub negative: Option<InputBinding>,
    pub model: Option<InputBinding>,
    pub model_kind: Option<&'static str>,
    pub warnings: Vec<&'static str>,
    pub can_generate: bool,
}

fn api_graph(value: &Value) -> Option<&serde_json::Map<String, Value>> {
    let record = value.as_object()?;
    let graph = match record.get("prompt") {
        Some(Value::Object(prompt)) => prompt,
        _ => match record.get("workflow") {
            Some(Value::Object(workflow)) if workflow.values().all(|v| v.get("class_type").is_some()) => workflow,
            _ => record,
        },
    };
    if graph.is_empty() || !graph.iter().all(|(id, node)|
        id.parse::<u64>().is_ok()
        && node.get("class_type").and_then(Value::as_str).is_some()
        && node.get("inputs").and_then(Value::as_object).is_some())
    {
        return None;
    }
    Some(graph)
}

fn input_text(graph: &serde_json::Map<String, Value>, id: &str, name: &str) -> Option<InputBinding> {
    let text = graph.get(id)?.get("inputs")?.get(name)?.as_str()?;
    Some(InputBinding { node_id: id.to_owned(), input: name.to_owned(), value: text.to_owned() })
}

fn traversed_text(
    graph: &serde_json::Map<String, Value>,
    current: &Value,
    visited: &mut HashSet<String>,
    depth: usize,
) -> Vec<InputBinding> {
    if depth > 40 { return Vec::new(); }
    let Some(refs) = current.as_array() else { return Vec::new() };
    let Some(id) = refs.first().and_then(Value::as_str) else { return Vec::new() };
    if !visited.insert(id.to_owned()) { return Vec::new(); }
    let Some(node) = graph.get(id) else { return Vec::new() };
    let class = node["class_type"].as_str().unwrap_or_default();
    let Some(inputs) = node["inputs"].as_object() else { return Vec::new() };
    // Text values on an encoder are precise; never edit a string on a model loader.
    if class.contains("TextEncode") || class.contains("PromptEncode") {
        for key in ["text", "prompt", "positive_prompt", "negative_prompt"] {
            if let Some(binding) = input_text(graph, id, key) { return vec![binding]; }
        }
    }
    let mut found = Vec::new();
    for value in inputs.values() {
        if value.is_array() {
            found.extend(traversed_text(graph, value, visited, depth + 1));
        }
    }
    found
}

fn unique(items: Vec<InputBinding>) -> Option<InputBinding> {
    let mut distinct = BTreeMap::<(String, String), InputBinding>::new();
    for item in items {
        distinct.insert((item.node_id.clone(), item.input.clone()), item);
    }
    if distinct.len() == 1 { distinct.into_values().next() } else { None }
}

pub(super) fn inspect(source: &Value) -> WorkflowInspection {
    let mut warnings = Vec::new();
    let Some(graph) = api_graph(source) else {
        let visual = source.get("nodes").and_then(Value::as_array).is_some();
        return WorkflowInspection {
            format: if visual { "visual" } else { "invalid" },
            node_count: source.get("nodes").and_then(Value::as_array).map_or(0, Vec::len),
            positive: None, negative: None, model: None, model_kind: None,
            warnings: vec![if visual { "workflow_api_export_required" } else { "workflow_invalid_graph" }],
            can_generate: false,
        };
    };

    let mut positive = Vec::new();
    let mut negative = Vec::new();
    let mut has_prompt_routes = false;
    for node in graph.values() {
        let class = node["class_type"].as_str().unwrap_or_default();
        if !class.contains("Sampler") { continue; }
        let Some(inputs) = node["inputs"].as_object() else { continue };
        for (key, collector) in [("positive", &mut positive), ("negative", &mut negative)] {
            if let Some(value) = inputs.get(key) {
                has_prompt_routes = true;
                collector.extend(traversed_text(graph, value, &mut HashSet::new(), 0));
            }
        }
    }
    // An encoder without samplers is safe to treat as positive only if it is the
    // sole text encoder in the graph. Never guess a negative by node number.
    if !has_prompt_routes {
        let encoders = graph.iter().filter_map(|(id, node)| {
            let class = node["class_type"].as_str()?;
            if !class.contains("TextEncode") && !class.contains("PromptEncode") { return None; }
            ["text", "prompt", "positive_prompt"].iter().find_map(|key| input_text(graph, id, key))
        }).collect::<Vec<_>>();
        if encoders.len() == 1 { positive = encoders; }
    }

    let mut models = Vec::new();
    for (id, node) in graph {
        let class = node["class_type"].as_str().unwrap_or_default();
        let (field, kind) = if class.contains("CheckpointLoader") {
            ("ckpt_name", "checkpoint")
        } else if class == "UNETLoader" || class == "UNETLoaderKJ" || class == "DiffusionModelLoader" {
            ("unet_name", "diffusion")
        } else { continue };
        if let Some(binding) = input_text(graph, id, field) { models.push((binding, kind)); }
    }
    let (model, model_kind) = if models.len() == 1 {
        let (binding, kind) = models.remove(0);
        (Some(binding), Some(kind))
    } else { (None, None) };

    let pos = unique(positive);
    let neg = unique(negative);
    if pos.is_none() { warnings.push("workflow_positive_not_unique"); }
    if has_prompt_routes && neg.is_none() && graph.values().any(|node|
        node.get("inputs").and_then(|v| v.get("negative")).is_some())
    {
        warnings.push("workflow_negative_not_unique");
    }
    if models.len() > 1 || (model.is_none() && graph.values().any(|node| {
        node["class_type"].as_str().unwrap_or_default().contains("CheckpointLoader")
    })) { warnings.push("workflow_model_not_unique"); }
    if let (Some(p), Some(n)) = (&pos, &neg) {
        if p.node_id == n.node_id && p.input == n.input {
            warnings.push("workflow_shared_conditioning");
            return WorkflowInspection {
                format: "api", node_count: graph.len(), positive: None,
                negative: None, model, model_kind, warnings, can_generate: false,
            };
        }
    }
    WorkflowInspection {
        format: "api", node_count: graph.len(), can_generate: pos.is_some(),
        positive: pos, negative: neg, model, model_kind, warnings,
    }
}

pub(super) fn bind(
    source: &Value,
    positive: &str,
    negative: Option<&str>,
    selected_model: Option<&str>,
) -> Result<Value, &'static str> {
    let schema = inspect(source);
    if !schema.can_generate { return Err("workflow_bindings_incomplete"); }
    let mut graph = match source.get("prompt") {
        Some(Value::Object(prompt)) => Value::Object(prompt.clone()),
        _ => match source.get("workflow") {
            Some(Value::Object(inner)) if api_graph(source) == Some(inner) => Value::Object(inner.clone()),
            _ => source.clone(),
        },
    };
    let mut update = |binding: &InputBinding, value: &str| -> Result<(), &'static str> {
        let entry = graph.get_mut(&binding.node_id)
            .and_then(|node| node.get_mut("inputs"))
            .and_then(Value::as_object_mut)
            .and_then(|inputs| inputs.get_mut(&binding.input))
            .ok_or("workflow_binding_missing")?;
        if !entry.is_string() { return Err("workflow_binding_type_changed"); }
        *entry = json!(value);
        Ok(())
    };
    update(schema.positive.as_ref().ok_or("workflow_positive_not_unique")?, positive)?;
    if let (Some(binding), Some(value)) = (schema.negative.as_ref(), negative) { update(binding, value)?; }
    if let (Some(binding), Some(value)) = (schema.model.as_ref(), selected_model) {
        update(binding, value)?;
    }
    Ok(graph)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn sample() -> Value {
        json!({
          "15": {"class_type":"CheckpointLoaderSimple","inputs":{"ckpt_name":"original.safetensors"}},
          "3": {"class_type":"CLIPTextEncode","inputs":{"text":"good","clip":["15",1]}},
          "8": {"class_type":"CLIPTextEncode","inputs":{"text":"bad","clip":["15",1]}},
          "10": {"class_type":"ConditioningCombine","inputs":{"conditioning_1":["3",0]}},
          "7": {"class_type":"KSampler","inputs":{"positive":["10",0],"negative":["8",0],"seed":7,"steps":25}},
          "20": {"class_type":"SaveImage","inputs":{"images":["7",0]}}
        })
    }

    #[test]
    fn recognizes_semantic_positive_negative_and_checkpoint() {
        let inspected = inspect(&sample());
        assert!(inspected.can_generate);
        assert_eq!(inspected.positive.as_ref().unwrap().node_id, "3");
        assert_eq!(inspected.negative.as_ref().unwrap().node_id, "8");
        assert_eq!(inspected.model.as_ref().unwrap().value, "original.safetensors");
    }
    #[test]
    fn modifies_only_bound_fields_and_preserves_original() {
        let original = sample();
        let changed = bind(&original, "new positive", Some("new negative"), Some("new.ckpt")).unwrap();
        assert_eq!(changed["3"]["inputs"]["text"], "new positive");
        assert_eq!(changed["8"]["inputs"]["text"], "new negative");
        assert_eq!(changed["15"]["inputs"]["ckpt_name"], "new.ckpt");
        assert_eq!(changed["7"]["inputs"]["steps"], 25);
        assert_eq!(original["3"]["inputs"]["text"], "good");
    }
    #[test]
    fn absent_negative_is_not_fabricated() {
        let source = json!({
          "1":{"class_type":"CLIPTextEncode","inputs":{"text":"yes"}},
          "2":{"class_type":"KSampler","inputs":{"positive":["1",0]}}
        });
        let bound = bind(&source, "edit", Some("not used"), None).unwrap();
        assert_eq!(bound["1"]["inputs"]["text"], "edit");
        assert!(bound["2"]["inputs"].get("negative").is_none());
    }
    #[test]
    fn ambiguous_prompts_reject_automatic_binding() {
        let mut graph = sample();
        graph["9"] = json!({"class_type":"CLIPTextEncode","inputs":{"text":"other"}});
        graph["11"] = json!({"class_type":"ConditioningCombine","inputs":{"conditioning_1":["9",0]}});
        graph["10"]["inputs"]["conditioning_2"] = json!(["11",0]);
        assert!(!inspect(&graph).can_generate);
        assert!(bind(&graph, "edited", None, None).is_err());
    }
    #[test]
    fn ui_graph_must_not_be_queued_as_api() {
        let visual = json!({"nodes":[{"id":1,"type":"CLIPTextEncode"}],"links":[]});
        assert_eq!(inspect(&visual).format,"visual");
        assert!(!inspect(&visual).can_generate);
    }
}
