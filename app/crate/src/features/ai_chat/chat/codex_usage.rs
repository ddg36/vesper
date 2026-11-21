// Codex account quota, not Pi's per-conversation context. Read via the
// authenticated local Codex app-server; never touch or expose OAuth tokens.
use std::{sync::OnceLock, time::{Duration, Instant}};
use axum::{extract::Query, http::StatusCode, Json};
use serde::Deserialize;
use serde_json::{json, Value};
use tokio::{io::{AsyncBufReadExt, AsyncWriteExt, BufReader, Lines}, process::{ChildStdout, Command}, sync::Mutex};

use crate::{api::ApiError, core::sessions::Caller, features::ai_chat::characters::only_the_app};

const CACHE_TTL: Duration = Duration::from_secs(120);
const QUERY_TIMEOUT: Duration = Duration::from_secs(22);
struct Snapshot { at: Instant, value: Value }
static LAST: OnceLock<Mutex<Option<Snapshot>>> = OnceLock::new();

#[derive(Deserialize)]
pub(super) struct QuotaQuery {
    #[serde(default)]
    refresh: bool,
}

pub(super) async fn get(caller: Caller, Query(query): Query<QuotaQuery>) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    let cache = LAST.get_or_init(|| Mutex::new(None));
    let mut slot = cache.lock().await;
    if !query.refresh {
        if let Some(saved) = slot.as_ref().filter(|entry| entry.at.elapsed() < CACHE_TTL) {
            return Ok(Json(saved.value.clone()));
        }
    }
    let result = tokio::time::timeout(QUERY_TIMEOUT, query_cli()).await;
    let value = match result {
        Ok(Ok(value)) => value,
        Ok(Err(kind)) => {
            tracing::warn!(kind, "Codex quota read failed");
            return Err(ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "codex.quota_unavailable"));
        }
        Err(_) => {
            tracing::warn!("Codex quota read timed out");
            return Err(ApiError::new(StatusCode::GATEWAY_TIMEOUT, "codex.quota_timeout"));
        }
    };
    *slot = Some(Snapshot { at: Instant::now(), value: value.clone() });
    Ok(Json(value))
}

async fn send(stdin: &mut tokio::process::ChildStdin, request: Value) -> Result<(), &'static str> {
    let payload = request.to_string() + "\n";
    stdin.write_all(payload.as_bytes()).await.map_err(|_| "write")?;
    stdin.flush().await.map_err(|_| "flush")
}

async fn reply(lines: &mut Lines<BufReader<ChildStdout>>, id: i64) -> Result<Value, &'static str> {
    for _ in 0..100 {
        let line = lines.next_line().await.map_err(|_| "read")?.ok_or("closed")?;
        let Ok(value) = serde_json::from_str::<Value>(&line) else { continue; };
        if value["id"].as_i64() != Some(id) { continue; }
        if !value["error"].is_null() { return Err("rpc"); }
        return value.get("result").cloned().ok_or("missing_result");
    }
    Err("too_many_notifications")
}

async fn query_cli() -> Result<Value, &'static str> {
    // Share the same CLI resolution used by the Codex image generator.
    let executable = crate::tools::codex_images::codex_executable();
    let mut command = Command::new(executable);
    #[cfg(windows)]
    command.creation_flags(0x08000000);
    let mut child = command.arg("app-server").arg("--stdio")
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null())
        .kill_on_drop(true)
        .spawn().map_err(|_| "spawn")?;
    let mut stdin = child.stdin.take().ok_or("stdin")?;
    let mut stdout = BufReader::new(child.stdout.take().ok_or("stdout")?).lines();
    send(&mut stdin, json!({
        "id": 1, "method": "initialize",
        "params": {
            "clientInfo": { "name": "vesper", "title": "Vesper", "version": "0.6" },
            "capabilities": null
        }
    })).await?;
    reply(&mut stdout, 1).await?;
    send(&mut stdin, json!({ "method": "initialized", "params": {} })).await?;
    // Read-only: no generation and no subscription usage consumed.
    send(&mut stdin, json!({
        "id": 2, "method": "account/rateLimits/read",
        "params": { "excludeResetCreditDetails": true }
    })).await?;
    let response = reply(&mut stdout, 2).await?;
    let normalized = normalize_limits(&response).ok_or("missing_limits")?;
    drop(stdin);
    let _ = child.start_kill();
    let _ = tokio::time::timeout(Duration::from_secs(2), child.wait()).await;
    Ok(normalized)
}

fn window(value: &Value) -> Option<Value> {
    let used = value.get("usedPercent")?.as_f64().filter(|p| p.is_finite())?.clamp(0.0, 100.0);
    Some(json!({
        "usedPercent": used,
        "remainingPercent": 100.0 - used,
        "windowMinutes": value.get("windowDurationMins").and_then(Value::as_i64),
        "resetsAt": value.get("resetsAt").and_then(Value::as_i64),
    }))
}

fn normalize_limits(result: &Value) -> Option<Value> {
    let limits = result.pointer("/rateLimitsByLimitId/codex")
        .filter(|limit| limit.is_object())
        .or_else(|| result.get("rateLimits"))?;
    let primary = limits.get("primary").and_then(window);
    let secondary = limits.get("secondary").and_then(window);
    if primary.is_none() && secondary.is_none() { return None; }
    Some(json!({
        "primary": primary,
        "secondary": secondary,
        "ordinaryUsageAllowed": result.get("ordinaryUsageAllowed").and_then(Value::as_bool),
        "fetchedAt": chrono::Utc::now().timestamp(),
        "source": "codex_app_server"
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn converts_usage_and_preserves_resets_without_account_data() {
        let input = json!({
            "accountId": "private-account", "ordinaryUsageAllowed": true,
            "rateLimitsByLimitId": { "codex": {
                "primary": { "usedPercent": 19, "windowDurationMins": 300, "resetsAt": 1793739570 },
                "secondary": { "usedPercent": 36, "windowDurationMins": 10080, "resetsAt": 1794075555 }
            }}
        });
        let out = normalize_limits(&input).unwrap();
        assert_eq!(out["primary"]["remainingPercent"], 81.0);
        assert_eq!(out["secondary"]["remainingPercent"], 64.0);
        assert_eq!(out["primary"]["resetsAt"], 1793739570);
        assert_eq!(out["ordinaryUsageAllowed"], true);
        assert!(!out.to_string().contains("private-account"));
    }
    #[test]
    fn missing_window_is_unknown_and_legacy_snapshot_supported() {
        let out = normalize_limits(&json!({"rateLimits": {
            "primary": { "usedPercent": 100.0, "windowDurationMins": null, "resetsAt": null },
            "secondary": null
        }})).unwrap();
        assert_eq!(out["primary"]["remainingPercent"], 0.0);
        assert!(out["secondary"].is_null());
        assert!(out["primary"]["resetsAt"].is_null());
        assert!(normalize_limits(&json!({"rateLimits": {"primary": null, "secondary": null}})).is_none());
    }
    #[test]
    fn invalid_percent_is_not_invented() {
        assert_eq!(window(&json!({"usedPercent": 120.0})).unwrap()["remainingPercent"], 0.0);
        assert_eq!(window(&json!({"usedPercent": -5.0})).unwrap()["remainingPercent"], 100.0);
        assert!(window(&json!({"usedPercent": null})).is_none());
    }
}
