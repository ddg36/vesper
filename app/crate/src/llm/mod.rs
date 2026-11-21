// LLM helpers (engine, no tab): one-shot completions from a model on this
// machine or its network — what the person listed in Pi's own `models.json`
// with a local base URL — so a document never leaves the machine. Pi stays
// the owner of models: this reads its file, never writes it.

use std::path::Path;
use std::time::Duration;

use serde_json::{json, Value};

/// (base URL, model id) of every OpenAI-compatible provider on a local address.
pub fn local_models(pi_home: &Path) -> Vec<(String, String)> {
    let text = std::fs::read_to_string(pi_home.join("models.json")).unwrap_or_default();
    let Ok(config) = serde_json::from_str::<Value>(&text) else {
        return vec![];
    };
    let mut found = vec![];
    for (_, provider) in config["providers"].as_object().into_iter().flatten() {
        let base = provider["baseUrl"]
            .as_str()
            .unwrap_or_default()
            .trim_end_matches('/');
        let openai = provider["api"]
            .as_str()
            .is_none_or(|a| a.starts_with("openai"));
        if !openai || !is_local(base) {
            continue;
        }
        for model in provider["models"].as_array().into_iter().flatten() {
            if let Some(id) = model["id"].as_str() {
                found.push((base.to_owned(), id.to_owned()));
            }
        }
    }
    found
}

/// Loopback, private network or `.local`: the same rule as the chat's bubbles.
pub fn is_local(url: &str) -> bool {
    let Ok(parsed) = reqwest::Url::parse(url) else {
        return false;
    };
    let host = parsed
        .host_str()
        .unwrap_or_default()
        .trim_matches(['[', ']']);
    host == "localhost"
        || host == "::1"
        || host.ends_with(".local")
        || host
            .parse::<std::net::Ipv4Addr>()
            .is_ok_and(|ip| ip.is_loopback() || ip.is_private())
}

/// A language tag from a client ("es", "pt-BR") for a prompt's "write in", English when it is not one.
pub fn language(raw: &str) -> &str {
    if !raw.is_empty()
        && raw.len() <= 16
        && raw.chars().all(|c| c.is_ascii_alphabetic() || c == '-')
    {
        raw
    } else {
        "en"
    }
}

/// The person's own pick among the local models (a model id; empty: none), kept beside Pi's `models.json`.
const PREFERRED: &str = "vesper-local-model";
/// The model that answered last: tried first next time, so a model that is down costs one miss, not one per call.
static LAST_GOOD: std::sync::Mutex<String> = std::sync::Mutex::new(String::new());

pub fn preferred(pi_home: &Path) -> String {
    std::fs::read_to_string(pi_home.join(PREFERRED))
        .unwrap_or_default()
        .trim()
        .to_owned()
}

pub fn set_preferred(pi_home: &Path, id: &str) -> std::io::Result<()> {
    std::fs::write(pi_home.join(PREFERRED), id.trim())
}

/// The local models in the order they are tried: `prefer` (a task's own), the person's pick, the last that answered, the rest.
pub fn in_order(pi_home: &Path, prefer: &str) -> Vec<(String, String)> {
    let mut models = local_models(pi_home);
    let (picked, last) = (
        preferred(pi_home),
        LAST_GOOD.lock().map(|l| l.clone()).unwrap_or_default(),
    );
    models.sort_by_key(|(_, id)| {
        (
            prefer.is_empty() || id.as_str() != prefer,
            picked.is_empty() || *id != picked,
            last.is_empty() || *id != last,
        )
    });
    models
}

/// Each local model: whether its server answers now, whether it sees pictures (when the server says), picked, answered last.
pub async fn status(pi_home: &Path) -> Vec<Value> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(2))
        .build()
        .unwrap_or_default();
    let (picked, last) = (
        preferred(pi_home),
        LAST_GOOD.lock().map(|l| l.clone()).unwrap_or_default(),
    );
    let mut listed: std::collections::HashMap<String, Option<Value>> =
        std::collections::HashMap::new();
    let mut out = vec![];
    let mut seen = std::collections::HashSet::new();
    for (base, id) in local_models(pi_home) {
        if !seen.insert((base.clone(), id.clone())) {
            continue;
        }
        if !listed.contains_key(&base) {
            let answer = match client.get(format!("{base}/models")).send().await {
                Ok(res) if res.status().is_success() => {
                    Some(res.json::<Value>().await.unwrap_or_default())
                }
                _ => None,
            };
            listed.insert(base.clone(), answer);
        }
        let answer = &listed[&base];
        // llama.cpp lists what a model can do ("multimodal"); other servers say nothing.
        let vision = answer
            .as_ref()
            .and_then(|a| a["models"].as_array())
            .map(|list| {
                list.iter().any(|m| {
                    m["capabilities"]
                        .as_array()
                        .is_some_and(|c| c.iter().any(|x| x == "multimodal"))
                })
            });
        out.push(json!({ "base": base, "id": id, "up": answer.is_some(), "vision": vision, "picked": id == picked, "last": id == last }));
    }
    out
}

/// The first local model that answers: (its answer, which model).
pub async fn complete_local(
    pi_home: &Path,
    system: &str,
    user: &str,
    timeout: Duration,
) -> Result<(String, String), String> {
    let messages =
        json!([{ "role": "system", "content": system }, { "role": "user", "content": user }]);
    complete_local_with(pi_home, messages, json!({ "temperature": 0 }), "", timeout).await
}

/// `complete_local` with any messages (a picture's too) and request fields, `prefer` (a model id) tried first; a model that cannot take them is skipped.
pub async fn complete_local_with(
    pi_home: &Path,
    messages: Value,
    fields: Value,
    prefer: &str,
    timeout: Duration,
) -> Result<(String, String), String> {
    let models = in_order(pi_home, prefer);
    if models.is_empty() {
        return Err("llm.no_local_model".into());
    }
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(2))
        .timeout(timeout)
        .build()
        .map_err(|e| e.to_string())?;
    let mut last = "llm.no_local_model".to_owned();
    for (base, model) in models {
        let mut body = json!({
            "model": model, "messages": messages,
            // No thinking: marking text needs none, and a reasoning model spends minutes on it.
            "chat_template_kwargs": { "enable_thinking": false },
        });
        for (k, v) in fields.as_object().into_iter().flatten() {
            body[k] = v.clone();
        }
        match client
            .post(format!("{base}/chat/completions"))
            .json(&body)
            .send()
            .await
        {
            Ok(res) if res.status().is_success() => {
                let answer: Value = res.json().await.unwrap_or_default();
                if let Some(text) = answer["choices"][0]["message"]["content"]
                    .as_str()
                    .filter(|t| !t.trim().is_empty())
                {
                    if let Ok(mut l) = LAST_GOOD.lock() {
                        l.clone_from(&model);
                    }
                    return Ok((text.to_owned(), model));
                }
                last = "llm.empty_answer".into();
            }
            Ok(res) => last = format!("llm.http_{}", res.status().as_u16()),
            Err(_) => last = "llm.unreachable".into(),
        }
    }
    Err(last)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_local_openai_models() {
        let home = std::env::temp_dir().join(format!("vesper-llm-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&home).unwrap();
        std::fs::write(home.join("models.json"), r#"{"providers":{
            "exl3":{"baseUrl":"http://127.0.0.1:8888/v1/","api":"openai-completions","models":[{"id":"qwen"}]},
            "lan":{"baseUrl":"http://192.168.1.9:8080/v1","models":[{"id":"llama"}]},
            "cloud":{"baseUrl":"https://api.example.com/v1","api":"openai-completions","models":[{"id":"big"}]},
            "other":{"baseUrl":"http://localhost:1/","api":"anthropic","models":[{"id":"x"}]}
        }}"#).unwrap();
        let mut found = local_models(&home);
        found.sort();
        assert_eq!(
            found,
            vec![
                ("http://127.0.0.1:8888/v1".into(), "qwen".into()),
                ("http://192.168.1.9:8080/v1".into(), "llama".into())
            ]
        );
        std::fs::write(home.join(PREFERRED), "llama").unwrap();
        assert_eq!(in_order(&home, "")[0].1, "llama", "the person's pick first");
        assert_eq!(
            in_order(&home, "qwen")[0].1,
            "qwen",
            "a task's own before it"
        );
        std::fs::remove_dir_all(home).unwrap();
    }
}
