// vesper's extensions (browser relay, bold, YouTube, side panel, VS Code):
// each person's config in `user_extensions`, read and written key by key by
// the extension itself (what Aurora kept as loose `/db/ajustes/<key>` blobs),
// and the quick prompts of the relay HUD. Every change wakes the person's
// other clients (`extensions_changed`, `quick_prompts_changed`).
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Path, Query, State};
use axum::http::HeaderMap;
use axum::response::Response;
use futures_util::{SinkExt, StreamExt};
use axum::http::StatusCode;
use axum::routing::{get, put};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};

use super::ApiError;
use crate::core::auth::{AuthError, LOGIN_CLIENTS};
use crate::core::now_ms;
use crate::core::sessions::Caller;
use crate::state::AppState;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/extensions", get(list))
        .route("/extensions/:id", get(one).patch(set_enabled))
        .route("/extensions/:id/config", put(merge_config))
        .route("/extensions/:id/settings/:key", get(read_setting).put(write_setting))
        .route("/extension/ws", get(socket))
        .route("/quick-prompts", get(prompts).post(add_prompt))
        .route("/quick-prompts/:id", put(edit_prompt).delete(remove_prompt))
}

/// The person's own clients and the extensions they paired.
const CONFIG_CLIENTS: [&str; 4] = ["app", "sidebar", "extension", "vscode"];
const MAX_VALUE_BYTES: usize = 64 * 1024;

fn may_configure(caller: &Caller) -> Result<(), ApiError> {
    if CONFIG_CLIENTS.contains(&caller.client.as_str()) { Ok(()) } else { Err(AuthError::Forbidden.into()) }
}

fn valid_key(key: &str) -> Result<(), ApiError> {
    let ok = (1..=64).contains(&key.len()) && key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_');
    if ok { Ok(()) } else { Err(ApiError::new(StatusCode::BAD_REQUEST, "extension.bad_key")) }
}

async fn list(State(state): State<AppState>, caller: Caller) -> Result<Json<Vec<Value>>, ApiError> {
    may_configure(&caller)?;
    let rows: Vec<(String, String, String, String, bool, String)> = sqlx::query_as(
        "SELECT e.id, e.host, e.name, e.description, u.enabled, u.config FROM extensions e JOIN user_extensions u ON u.extension_id = e.id WHERE u.user_id = ? ORDER BY e.id",
    )
    .bind(caller.user_id)
    .fetch_all(&state.db)
    .await?;
    Ok(Json(rows.into_iter().map(|(id, host, name, description, enabled, config)| {
        json!({ "id": id, "host": host, "name": name, "description": description, "enabled": enabled, "config": serde_json::from_str::<Value>(&config).unwrap_or_default() })
    }).collect()))
}

async fn one(State(state): State<AppState>, caller: Caller, Path(id): Path<String>) -> Result<Json<Value>, ApiError> {
    may_configure(&caller)?;
    let row: Option<(bool, String)> = sqlx::query_as("SELECT enabled, config FROM user_extensions WHERE user_id = ? AND extension_id = ?")
        .bind(caller.user_id)
        .bind(&id)
        .fetch_optional(&state.db)
        .await?;
    let (enabled, config) = row.ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "extension.not_found"))?;
    Ok(Json(json!({ "id": id, "enabled": enabled, "config": serde_json::from_str::<Value>(&config).unwrap_or_default() })))
}

#[derive(Deserialize)]
struct ConfigPatch {
    config: serde_json::Map<String, Value>,
}

/// Merges keys into the extension's config (a null value removes the key).
async fn merge_config(State(state): State<AppState>, caller: Caller, Path(id): Path<String>, Json(body): Json<ConfigPatch>) -> Result<Json<Value>, ApiError> {
    may_configure(&caller)?;
    for key in body.config.keys() {
        valid_key(key)?;
    }
    let patch = Value::Object(body.config).to_string();
    if patch.len() > MAX_VALUE_BYTES {
        return Err(ApiError::new(StatusCode::PAYLOAD_TOO_LARGE, "extension.value_too_large"));
    }
    let done = sqlx::query("UPDATE user_extensions SET config = json_patch(config, ?), session_id = ?, updated_at = ? WHERE user_id = ? AND extension_id = ?")
        .bind(&patch)
        .bind(&caller.session_id)
        .bind(now_ms())
        .bind(caller.user_id)
        .bind(&id)
        .execute(&state.db)
        .await?;
    if done.rows_affected() == 0 {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "extension.not_found"));
    }
    state.hub.publish(caller.user_id, json!({ "type": "extensions_changed", "id": id }));
    one(State(state), caller, Path(id)).await
}

#[derive(Deserialize)]
struct Enabled {
    enabled: bool,
}

/// Turning an extension on or off is the person's call, from their app.
async fn set_enabled(State(state): State<AppState>, caller: Caller, Path(id): Path<String>, Json(body): Json<Enabled>) -> Result<StatusCode, ApiError> {
    if !LOGIN_CLIENTS.contains(&caller.client.as_str()) {
        return Err(AuthError::Forbidden.into());
    }
    let done = sqlx::query("UPDATE user_extensions SET enabled = ?, updated_at = ? WHERE user_id = ? AND extension_id = ?")
        .bind(body.enabled)
        .bind(now_ms())
        .bind(caller.user_id)
        .bind(&id)
        .execute(&state.db)
        .await?;
    if done.rows_affected() == 0 {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "extension.not_found"));
    }
    state.hub.publish(caller.user_id, json!({ "type": "extensions_changed", "id": id }));
    Ok(StatusCode::NO_CONTENT)
}

async fn read_setting(State(state): State<AppState>, caller: Caller, Path((id, key)): Path<(String, String)>) -> Result<Json<Value>, ApiError> {
    may_configure(&caller)?;
    valid_key(&key)?;
    // `->` answers JSON text for every type, so a string that holds JSON stays a string.
    let row: Option<(Option<String>,)> = sqlx::query_as("SELECT config -> ('$.\"' || ? || '\"') FROM user_extensions WHERE user_id = ? AND extension_id = ?")
        .bind(&key)
        .bind(caller.user_id)
        .bind(&id)
        .fetch_optional(&state.db)
        .await?;
    let Some((raw,)) = row else {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "extension.not_found"));
    };
    let value = raw.and_then(|r| serde_json::from_str::<Value>(&r).ok()).unwrap_or(Value::Null);
    Ok(Json(json!({ "key": key, "value": value })))
}

#[derive(Deserialize)]
struct Setting {
    value: Value,
}

async fn write_setting(State(state): State<AppState>, caller: Caller, Path((id, key)): Path<(String, String)>, Json(body): Json<Setting>) -> Result<Json<Value>, ApiError> {
    may_configure(&caller)?;
    valid_key(&key)?;
    let value = body.value.to_string();
    if value.len() > MAX_VALUE_BYTES {
        return Err(ApiError::new(StatusCode::PAYLOAD_TOO_LARGE, "extension.value_too_large"));
    }
    let done = sqlx::query("UPDATE user_extensions SET config = json_set(config, '$.\"' || ? || '\"', json(?)), session_id = ?, updated_at = ? WHERE user_id = ? AND extension_id = ?")
        .bind(&key)
        .bind(&value)
        .bind(&caller.session_id)
        .bind(now_ms())
        .bind(caller.user_id)
        .bind(&id)
        .execute(&state.db)
        .await?;
    if done.rows_affected() == 0 {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "extension.not_found"));
    }
    state.hub.publish(caller.user_id, json!({ "type": "extensions_changed", "id": id, "key": key }));
    Ok(Json(json!({ "key": key, "value": body.value })))
}

/// Built-in prompts (not hidden by the person) and the person's own, by tier and position.
async fn prompts(State(state): State<AppState>, caller: Caller) -> Result<Json<Vec<Value>>, ApiError> {
    may_configure(&caller)?;
    let rows: Vec<(String, Option<i64>, String, String, String, f64)> = sqlx::query_as(
        "SELECT q.id, q.user_id, q.label, q.prompt, q.tier, q.position FROM quick_prompts q
         WHERE (q.user_id = ?1 OR (q.user_id IS NULL AND q.id NOT IN (
           SELECT value FROM user_extensions u, json_each(u.config, '$.hidden_prompts') WHERE u.user_id = ?1 AND u.extension_id = 'relay')))
         ORDER BY q.tier DESC, q.position",
    )
    .bind(caller.user_id)
    .fetch_all(&state.db)
    .await?;
    Ok(Json(rows.into_iter().map(|(id, owner, label, prompt, tier, position)| {
        json!({ "id": id, "builtin": owner.is_none(), "label": label, "prompt": prompt, "tier": tier, "position": position })
    }).collect()))
}

#[derive(Deserialize)]
struct PromptBody {
    label: String,
    prompt: String,
    #[serde(default)]
    tier: Option<String>,
}

fn check_prompt(body: &PromptBody) -> Result<(String, String, String), ApiError> {
    let label = body.label.trim();
    let prompt = body.prompt.trim();
    let tier = body.tier.as_deref().unwrap_or("simple");
    if label.is_empty() || prompt.is_empty() || label.chars().count() > 200 || prompt.chars().count() > 12_000 || !matches!(tier, "simple" | "advanced") {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "quick_prompt.invalid"));
    }
    Ok((label.to_owned(), prompt.to_owned(), tier.to_owned()))
}

async fn add_prompt(State(state): State<AppState>, caller: Caller, Json(body): Json<PromptBody>) -> Result<Json<Value>, ApiError> {
    may_configure(&caller)?;
    let (label, prompt, tier) = check_prompt(&body)?;
    let id = uuid::Uuid::new_v4().to_string();
    sqlx::query(
        "INSERT INTO quick_prompts (id, user_id, label, prompt, tier, position, created_at)
         VALUES (?, ?, ?, ?, ?, (SELECT coalesce(max(position), 0) + 1 FROM quick_prompts WHERE user_id IS NULL OR user_id = ?), ?)",
    )
    .bind(&id)
    .bind(caller.user_id)
    .bind(&label)
    .bind(&prompt)
    .bind(&tier)
    .bind(caller.user_id)
    .bind(now_ms())
    .execute(&state.db)
    .await?;
    state.hub.publish(caller.user_id, json!({ "type": "quick_prompts_changed" }));
    Ok(Json(json!({ "id": id, "builtin": false, "label": label, "prompt": prompt, "tier": tier })))
}

/// Editing a built-in makes the person's own copy and hides the built-in.
async fn edit_prompt(State(state): State<AppState>, caller: Caller, Path(id): Path<String>, Json(body): Json<PromptBody>) -> Result<Json<Value>, ApiError> {
    may_configure(&caller)?;
    let (label, prompt, tier) = check_prompt(&body)?;
    let done = sqlx::query("UPDATE quick_prompts SET label = ?, prompt = ?, tier = ? WHERE id = ? AND user_id = ?")
        .bind(&label)
        .bind(&prompt)
        .bind(&tier)
        .bind(&id)
        .bind(caller.user_id)
        .execute(&state.db)
        .await?;
    if done.rows_affected() == 1 {
        state.hub.publish(caller.user_id, json!({ "type": "quick_prompts_changed" }));
        return Ok(Json(json!({ "id": id, "builtin": false, "label": label, "prompt": prompt, "tier": tier })));
    }
    if !hide_builtin(&state, caller.user_id, &id).await? {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "quick_prompt.not_found"));
    }
    add_prompt(State(state), caller, Json(body)).await
}

async fn remove_prompt(State(state): State<AppState>, caller: Caller, Path(id): Path<String>) -> Result<StatusCode, ApiError> {
    may_configure(&caller)?;
    let done = sqlx::query("DELETE FROM quick_prompts WHERE id = ? AND user_id = ?").bind(&id).bind(caller.user_id).execute(&state.db).await?;
    if done.rows_affected() == 0 && !hide_builtin(&state, caller.user_id, &id).await? {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "quick_prompt.not_found"));
    }
    state.hub.publish(caller.user_id, json!({ "type": "quick_prompts_changed" }));
    Ok(StatusCode::NO_CONTENT)
}

/// Built-ins are never edited in place: hiding lists the id in the relay config.
async fn hide_builtin(state: &AppState, user_id: i64, id: &str) -> Result<bool, sqlx::Error> {
    let builtin: Option<(i64,)> = sqlx::query_as("SELECT 1 FROM quick_prompts WHERE id = ? AND user_id IS NULL").bind(id).fetch_optional(&state.db).await?;
    if builtin.is_none() {
        return Ok(false);
    }
    sqlx::query(
        "UPDATE user_extensions SET config = json_set(config, '$.hidden_prompts', json_insert(coalesce(json_extract(config, '$.hidden_prompts'), json('[]')), '$[#]', ?)), updated_at = ?
         WHERE user_id = ? AND extension_id = 'relay' AND NOT EXISTS (SELECT 1 FROM json_each(config, '$.hidden_prompts') WHERE value = ?)",
    )
    .bind(id)
    .bind(now_ms())
    .bind(user_id)
    .bind(id)
    .execute(&state.db)
    .await?;
    Ok(true)
}

#[derive(Deserialize)]
struct SocketQuery {
    token: Option<String>,
}

/// The extension's command channel (crate::extension). A service worker
/// cannot set headers on a WebSocket: the token comes in the query. Only a
/// paired `extension` session; its page origin is the extension's own.
async fn socket(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<SocketQuery>, upgrade: WebSocketUpgrade) -> Result<Response, ApiError> {
    let bearer = headers.get(axum::http::header::AUTHORIZATION).and_then(|h| h.to_str().ok()).and_then(|h| h.strip_prefix("Bearer "));
    let token = q.token.as_deref().or(bearer).ok_or(AuthError::Required)?;
    let caller = crate::core::sessions::resolve(&state.db, token).await?.ok_or(AuthError::Required)?;
    let origin = headers.get(axum::http::header::ORIGIN).and_then(|o| o.to_str().ok()).unwrap_or("");
    let origin_ok = origin.is_empty() || origin.starts_with("chrome-extension://") || super::websocket_origin_ok(&headers);
    if caller.client != "extension" || !origin_ok {
        return Err(AuthError::Forbidden.into());
    }
    Ok(upgrade.on_upgrade(move |ws| serve_extension(caller.user_id, ws)))
}

async fn serve_extension(user_id: i64, ws: WebSocket) {
    let (conn, mut outbox) = crate::extension::connect(user_id);
    let (mut sink, mut stream) = ws.split();
    loop {
        tokio::select! {
            Some(text) = outbox.recv() => {
                if sink.send(Message::Text(text)).await.is_err() { break; }
            }
            incoming = stream.next() => {
                let Some(Ok(message)) = incoming else { break };
                let Message::Text(text) = message else { continue };
                let Ok(msg) = serde_json::from_str::<Value>(&text) else { continue };
                let reply = match msg["type"].as_str() {
                    Some("EXT_HELLO") => Some(json!({ "type": "EXT_ACK", "serverRuntimeId": (*crate::core::STARTED_AT).to_string() })),
                    Some("EXT_PING") => Some(json!({ "type": "EXT_PONG", "ts": msg["ts"] })),
                    Some("EXT_RESULT") => {
                        let id = msg["id"].as_str().unwrap_or_default();
                        crate::extension::answer(user_id, id, msg["ok"] == true, msg["data"].clone(), msg["error"].as_str().map(str::to_owned));
                        Some(json!({ "type": "EXT_RESULT_ACK", "id": id }))
                    }
                    _ => None,
                };
                if let Some(reply) = reply {
                    if sink.send(Message::Text(reply.to_string())).await.is_err() { break; }
                }
            }
        }
    }
    crate::extension::disconnect(user_id, conn);
}

#[cfg(test)]
mod tests {
    use crate::db::testing::TestDb;
    use serde_json::Value;

    #[tokio::test]
    async fn settings_are_keys_of_the_extension_config_and_builtins_hide() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0)").await;
        let set = |key: &'static str, value: &'static str| {
            sqlx::query("UPDATE user_extensions SET config = json_set(config, '$.\"' || ? || '\"', json(?)) WHERE user_id = 1 AND extension_id = 'relay'").bind(key).bind(value)
        };
        set("messageTiming", "{\"toolDelayMs\":5}").execute(&db.pool).await.unwrap();
        set("userTabAccess", "\"ask\"").execute(&db.pool).await.unwrap();
        set("surface", "\"{\\\"a\\\":1}\"").execute(&db.pool).await.unwrap();
        let raw: (String,) = sqlx::query_as("SELECT config -> '$.\"surface\"' FROM user_extensions WHERE user_id = 1 AND extension_id = 'relay'").fetch_one(&db.pool).await.unwrap();
        assert_eq!(serde_json::from_str::<Value>(&raw.0).unwrap(), Value::String("{\"a\":1}".into()), "a string holding JSON stays a string");
        assert_eq!(db.int("SELECT json_extract(config, '$.messageTiming.toolDelayMs') FROM user_extensions WHERE extension_id = 'relay'").await, 5);
        assert_eq!(db.int("SELECT json_extract(config, '$.tool_delay_ms') FROM user_extensions WHERE extension_id = 'relay'").await, 0, "defaults kept");
        let visible = || db.int("SELECT count(*) FROM quick_prompts q WHERE q.user_id IS NULL AND q.id NOT IN (SELECT value FROM user_extensions u, json_each(u.config, '$.hidden_prompts') WHERE u.user_id = 1 AND u.extension_id = 'relay')");
        let before = visible().await;
        for _ in 0..2 {
            sqlx::query("UPDATE user_extensions SET config = json_set(config, '$.hidden_prompts', json_insert(coalesce(json_extract(config, '$.hidden_prompts'), json('[]')), '$[#]', 'plan')) WHERE user_id = 1 AND extension_id = 'relay' AND NOT EXISTS (SELECT 1 FROM json_each(config, '$.hidden_prompts') WHERE value = 'plan')")
                .execute(&db.pool).await.unwrap();
        }
        assert_eq!(visible().await, before - 1, "hidden once, even twice");
        db.close().await;
    }
}
