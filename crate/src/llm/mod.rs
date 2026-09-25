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
    let Ok(config) = serde_json::from_str::<Value>(&text) else { return vec![] };
    let mut found = vec![];
    for (_, provider) in config["providers"].as_object().into_iter().flatten() {
        let base = provider["baseUrl"].as_str().unwrap_or_default().trim_end_matches('/');
        let openai = provider["api"].as_str().is_none_or(|a| a.starts_with("openai"));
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
    let Ok(parsed) = reqwest::Url::parse(url) else { return false };
    let host = parsed.host_str().unwrap_or_default().trim_matches(['[', ']']);
    host == "localhost" || host == "::1" || host.ends_with(".local")
        || host.parse::<std::net::Ipv4Addr>().is_ok_and(|ip| ip.is_loopback() || ip.is_private())
}

/// The first local model that answers: (its answer, which model).
pub async fn complete_local(pi_home: &Path, system: &str, user: &str, timeout: Duration) -> Result<(String, String), String> {
    let models = local_models(pi_home);
    if models.is_empty() {
        return Err("llm.no_local_model".into());
    }
    let client = reqwest::Client::builder().connect_timeout(Duration::from_secs(2)).timeout(timeout).build().map_err(|e| e.to_string())?;
    let mut last = "llm.no_local_model".to_owned();
    for (base, model) in models {
        let body = json!({
            "model": model, "temperature": 0,
            "messages": [{ "role": "system", "content": system }, { "role": "user", "content": user }],
            // No thinking: marking text needs none, and a reasoning model spends minutes on it.
            "chat_template_kwargs": { "enable_thinking": false },
        });
        match client.post(format!("{base}/chat/completions")).json(&body).send().await {
            Ok(res) if res.status().is_success() => {
                let answer: Value = res.json().await.map_err(|e| e.to_string())?;
                if let Some(text) = answer["choices"][0]["message"]["content"].as_str() {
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
        assert_eq!(found, vec![("http://127.0.0.1:8888/v1".into(), "qwen".into()), ("http://192.168.1.9:8080/v1".into(), "llama".into())]);
        std::fs::remove_dir_all(home).unwrap();
    }
}
