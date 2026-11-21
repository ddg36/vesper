// vesper's extensions (browser relay, bold, YouTube, side panel, VS Code):
// each person's config in `user_extensions`, read and written key by key by
// the extension itself (what Aurora kept as loose `/db/ajustes/<key>` blobs),
// and the quick prompts of the relay HUD. Every change wakes the person's
// other clients (`extensions_changed`, `quick_prompts_changed`).
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Path, Query, State};
use axum::http::HeaderMap;
use axum::http::StatusCode;
use axum::response::Response;
use axum::routing::{get, put};
use axum::{Json, Router};
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::{json, Value};

use super::ApiError;
use crate::core::auth::{AuthError, LOGIN_CLIENTS};
use crate::core::mcp_workspace;
use crate::core::now_ms;
use crate::core::sessions::Caller;
use crate::state::AppState;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/extensions", get(list))
        .route("/extensions/:id", get(one).patch(set_enabled))
        .route("/extensions/:id/config", put(merge_config))
        .route(
            "/extensions/:id/settings/:key",
            get(read_setting).put(write_setting),
        )
        .route("/extension/ws", get(socket))
        .route("/extension/mcp-workspace", get(read_mcp_workspace).put(write_mcp_workspace))
        .route("/quick-prompts", get(prompts).post(add_prompt))
        .route("/quick-prompts/:id", put(edit_prompt).delete(remove_prompt))
}

/// The person's own clients and the extensions they paired.
const CONFIG_CLIENTS: [&str; 4] = ["app", "sidebar", "extension", "vscode"];
const MAX_VALUE_BYTES: usize = 64 * 1024;

fn may_configure(caller: &Caller) -> Result<(), ApiError> {
    if CONFIG_CLIENTS.contains(&caller.client.as_str()) {
        Ok(())
    } else {
        Err(AuthError::Forbidden.into())
    }
}

fn may_configure_mcp_workspace(caller: &Caller) -> Result<(), ApiError> {
    if caller.client == "extension" {
        Ok(())
    } else {
        Err(AuthError::Forbidden.into())
    }
}

async fn read_mcp_workspace(
    State(state): State<AppState>,
    caller: Caller,
) -> Result<Json<Value>, ApiError> {
    may_configure_mcp_workspace(&caller)?;
    let path = mcp_workspace::configured_path(&state.db, caller.user_id).await?;
    if let Some(path) = &path {
        if !mcp_workspace::is_available(path).await {
            return Ok(Json(json!({ "path": path, "available": false })));
        }
    }
    Ok(Json(json!({ "path": path })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct McpWorkspaceUpdate {
    path: Value,
}

async fn write_mcp_workspace(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<McpWorkspaceUpdate>,
) -> Result<Json<Value>, ApiError> {
    may_configure_mcp_workspace(&caller)?;
    let invalid = || ApiError::new(StatusCode::BAD_REQUEST, "mcp.workspace_invalid");
    let path = match &body.path {
        Value::Null => None,
        Value::String(path) => Some(path.as_str()),
        _ => return Err(invalid()),
    };
    let path = mcp_workspace::set(&state.db, caller.user_id, path)
        .await
        .map_err(|error| match error {
            mcp_workspace::Error::Invalid => invalid(),
            mcp_workspace::Error::Db(error) => ApiError::internal(error),
        })?;
    Ok(Json(json!({ "path": path })))
}

fn valid_key(key: &str) -> Result<(), ApiError> {
    let ok = (1..=64).contains(&key.len())
        && key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_');
    if ok {
        Ok(())
    } else {
        Err(ApiError::new(StatusCode::BAD_REQUEST, "extension.bad_key"))
    }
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

async fn one(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    may_configure(&caller)?;
    let row: Option<(bool, String)> = sqlx::query_as(
        "SELECT enabled, config FROM user_extensions WHERE user_id = ? AND extension_id = ?",
    )
    .bind(caller.user_id)
    .bind(&id)
    .fetch_optional(&state.db)
    .await?;
    let (enabled, config) =
        row.ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "extension.not_found"))?;
    Ok(Json(
        json!({ "id": id, "enabled": enabled, "config": serde_json::from_str::<Value>(&config).unwrap_or_default() }),
    ))
}

#[derive(Deserialize)]
struct ConfigPatch {
    config: serde_json::Map<String, Value>,
}

/// Merges keys into the extension's config (a null value removes the key).
async fn merge_config(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
    Json(body): Json<ConfigPatch>,
) -> Result<Json<Value>, ApiError> {
    may_configure(&caller)?;
    for key in body.config.keys() {
        valid_key(key)?;
    }
    let patch = Value::Object(body.config).to_string();
    if patch.len() > MAX_VALUE_BYTES {
        return Err(ApiError::new(
            StatusCode::PAYLOAD_TOO_LARGE,
            "extension.value_too_large",
        ));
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
    state.hub.publish(
        caller.user_id,
        json!({ "type": "extensions_changed", "id": id }),
    );
    one(State(state), caller, Path(id)).await
}

#[derive(Deserialize)]
struct Enabled {
    enabled: bool,
}

/// Turning an extension on or off is the person's call, from their app.
async fn set_enabled(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
    Json(body): Json<Enabled>,
) -> Result<StatusCode, ApiError> {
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
    state.hub.publish(
        caller.user_id,
        json!({ "type": "extensions_changed", "id": id }),
    );
    Ok(StatusCode::NO_CONTENT)
}

async fn read_setting(
    State(state): State<AppState>,
    caller: Caller,
    Path((id, key)): Path<(String, String)>,
) -> Result<Json<Value>, ApiError> {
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
    let value = raw
        .and_then(|r| serde_json::from_str::<Value>(&r).ok())
        .unwrap_or(Value::Null);
    Ok(Json(json!({ "key": key, "value": value })))
}

#[derive(Deserialize)]
struct Setting {
    value: Value,
}

async fn write_setting(
    State(state): State<AppState>,
    caller: Caller,
    Path((id, key)): Path<(String, String)>,
    Json(body): Json<Setting>,
) -> Result<Json<Value>, ApiError> {
    may_configure(&caller)?;
    valid_key(&key)?;
    let value = body.value.to_string();
    if value.len() > MAX_VALUE_BYTES {
        return Err(ApiError::new(
            StatusCode::PAYLOAD_TOO_LARGE,
            "extension.value_too_large",
        ));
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
    state.hub.publish(
        caller.user_id,
        json!({ "type": "extensions_changed", "id": id, "key": key }),
    );
    Ok(Json(json!({ "key": key, "value": body.value })))
}

/// Built-in prompts (not hidden by the person) and the person's own, by tier and position.
async fn prompts(
    State(state): State<AppState>,
    caller: Caller,
) -> Result<Json<Vec<Value>>, ApiError> {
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
    if label.is_empty()
        || prompt.is_empty()
        || label.chars().count() > 200
        || prompt.chars().count() > 12_000
        || !matches!(tier, "simple" | "advanced")
    {
        return Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            "quick_prompt.invalid",
        ));
    }
    Ok((label.to_owned(), prompt.to_owned(), tier.to_owned()))
}

async fn add_prompt(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<PromptBody>,
) -> Result<Json<Value>, ApiError> {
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
    state
        .hub
        .publish(caller.user_id, json!({ "type": "quick_prompts_changed" }));
    Ok(Json(
        json!({ "id": id, "builtin": false, "label": label, "prompt": prompt, "tier": tier }),
    ))
}

/// Editing a built-in makes the person's own copy and hides the built-in.
async fn edit_prompt(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
    Json(body): Json<PromptBody>,
) -> Result<Json<Value>, ApiError> {
    may_configure(&caller)?;
    let (label, prompt, tier) = check_prompt(&body)?;
    let done = sqlx::query(
        "UPDATE quick_prompts SET label = ?, prompt = ?, tier = ? WHERE id = ? AND user_id = ?",
    )
    .bind(&label)
    .bind(&prompt)
    .bind(&tier)
    .bind(&id)
    .bind(caller.user_id)
    .execute(&state.db)
    .await?;
    if done.rows_affected() == 1 {
        state
            .hub
            .publish(caller.user_id, json!({ "type": "quick_prompts_changed" }));
        return Ok(Json(
            json!({ "id": id, "builtin": false, "label": label, "prompt": prompt, "tier": tier }),
        ));
    }
    if !hide_builtin(&state, caller.user_id, &id).await? {
        return Err(ApiError::new(
            StatusCode::NOT_FOUND,
            "quick_prompt.not_found",
        ));
    }
    add_prompt(State(state), caller, Json(body)).await
}

async fn remove_prompt(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
    may_configure(&caller)?;
    let done = sqlx::query("DELETE FROM quick_prompts WHERE id = ? AND user_id = ?")
        .bind(&id)
        .bind(caller.user_id)
        .execute(&state.db)
        .await?;
    if done.rows_affected() == 0 && !hide_builtin(&state, caller.user_id, &id).await? {
        return Err(ApiError::new(
            StatusCode::NOT_FOUND,
            "quick_prompt.not_found",
        ));
    }
    state
        .hub
        .publish(caller.user_id, json!({ "type": "quick_prompts_changed" }));
    Ok(StatusCode::NO_CONTENT)
}

/// Built-ins are never edited in place: hiding lists the id in the relay config.
async fn hide_builtin(state: &AppState, user_id: i64, id: &str) -> Result<bool, sqlx::Error> {
    let builtin: Option<(i64,)> =
        sqlx::query_as("SELECT 1 FROM quick_prompts WHERE id = ? AND user_id IS NULL")
            .bind(id)
            .fetch_optional(&state.db)
            .await?;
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
async fn socket(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<SocketQuery>,
    upgrade: WebSocketUpgrade,
) -> Result<Response, ApiError> {
    let bearer = headers
        .get(axum::http::header::AUTHORIZATION)
        .and_then(|h| h.to_str().ok())
        .and_then(|h| h.strip_prefix("Bearer "));
    let token = q.token.as_deref().or(bearer).ok_or(AuthError::Required)?;
    let caller = crate::core::sessions::resolve(&state.db, token)
        .await?
        .ok_or(AuthError::Required)?;
    let origin_ok = headers.get(axum::http::header::ORIGIN).map_or(true, |header| {
        header.to_str().ok().is_some_and(|origin| {
            origin.strip_prefix("chrome-extension://").is_some_and(|id| {
                id.len() == 32 && id.bytes().all(|byte| (b'a'..=b'p').contains(&byte))
            }) || super::websocket_origin_ok(&headers)
        })
    });
    if caller.client != "extension" || !origin_ok {
        return Err(AuthError::Forbidden.into());
    }
    let token = token.to_owned();
    Ok(upgrade.on_upgrade(move |ws| serve_extension(state.db, caller, token, ws)))
}

async fn serve_extension(db: sqlx::SqlitePool, caller: Caller, token: String, ws: WebSocket) {
    let user_id = caller.user_id;
    let (conn, mut outbox) = crate::extension::connect(user_id);
    let (mut sink, mut stream) = ws.split();
    let session_live = || async {
        matches!(crate::core::sessions::resolve(&db, &token).await,
            Ok(Some(current)) if current.session_id == caller.session_id)
    };
    let mut recheck = tokio::time::interval(std::time::Duration::from_secs(30));
    loop {
        tokio::select! {
            _ = recheck.tick() => { if !session_live().await { break; } }
            Some(text) = outbox.recv() => {
                if !session_live().await { break; }
                if sink.send(Message::Text(text)).await.is_err() { break; }
            }
            incoming = stream.next() => {
                let Some(Ok(message)) = incoming else { break };
                let Message::Text(text) = message else { continue };
                let Ok(msg) = serde_json::from_str::<Value>(&text) else { continue };
                let reply = match msg["type"].as_str() {
                    Some("EXT_HELLO") => {
                        if msg["product"] == "aurora-hub" {
                            crate::extension::identify_aurora_hub(user_id, conn);
                        }
                        Some(json!({ "type": "EXT_ACK", "serverRuntimeId": (*crate::core::STARTED_AT).to_string() }))
                    }
                    Some("EXT_PING") => Some(json!({ "type": "EXT_PONG", "ts": msg["ts"] })),
                    Some("EXT_RESULT") => {
                        let id = msg["id"].as_str().unwrap_or_default();
                        crate::extension::answer(user_id, conn, id, msg["ok"] == true, msg["data"].clone(), msg["error"].as_str().map(str::to_owned));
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
    use super::*;
    use axum::body::{to_bytes, Body};
    use axum::http::Request;
    use crate::db::testing::TestDb;
    use tower::ServiceExt;

    #[tokio::test]
    async fn mcp_workspace_requires_a_paired_extension_and_persists_only_valid_directories() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0), (2, 'b', 0)").await;
        let pair = |user_id, client| crate::core::sessions::create(&db.pool, user_id, client, None, None);
        let owner = pair(1, "extension").await.unwrap();
        let other = pair(2, "extension").await.unwrap();
        let model = pair(1, "mcp").await.unwrap();
        let dir = std::env::temp_dir().join(format!("vesper-workspace-{}", uuid::Uuid::new_v4()));
        tokio::fs::create_dir(&dir).await.unwrap();
        let file = dir.join("AGENTS.md");
        tokio::fs::write(&file, "Project instructions").await.unwrap();
        let hub = std::sync::Arc::new(crate::core::hub::Hub::default());
        let app = routes().with_state(AppState {
            db: db.pool.clone(),
            pi: std::sync::Arc::new(crate::pi::PiManager::new(
                db.pool.clone(), dir.clone(), dir.clone(), hub.clone(),
            )),
            system_token_hash: "unused".into(),
            hub,
        });
        let request = |method: &str, token: &str, value: Value| {
            let request = Request::builder().method(method).uri("/extension/mcp-workspace")
                .header("content-type", "application/json")
                .header("authorization", format!("Bearer {token}"))
                .body(Body::from(value.to_string())).unwrap();
            app.clone().oneshot(request)
        };
        let body = |response: Response| async {
            assert_eq!(response.status(), StatusCode::OK);
            let bytes = to_bytes(response.into_body(), 64 * 1024).await.unwrap();
            serde_json::from_slice::<Value>(&bytes).unwrap()
        };

        assert_eq!(request("GET", "invalid", Value::Null).await.unwrap().status(), StatusCode::UNAUTHORIZED);
        assert_eq!(request("PUT", &model.token, json!({"path": dir})).await.unwrap().status(), StatusCode::FORBIDDEN);
        assert_eq!(body(request("GET", &owner.token, Value::Null).await.unwrap()).await, json!({"path": null}));

        let saved = request("PUT", &owner.token, json!({"path": dir})).await.unwrap();
        let saved = body(saved).await;
        let saved_path = saved["path"].as_str().unwrap();
        let expected = std::path::Path::new(saved_path);
        #[cfg(windows)]
        assert!(!saved_path.starts_with(r"\\?\"));
        assert_eq!(tokio::fs::canonicalize(expected).await.unwrap(), tokio::fs::canonicalize(&dir).await.unwrap());
        assert_eq!(mcp_workspace::resolve(&db.pool, 1).await.unwrap().as_deref(), Some(expected));
        assert_eq!(body(request("GET", &other.token, Value::Null).await.unwrap()).await, json!({"path": null}));

        for invalid in [json!("."), json!(file), json!(dir.join("missing")), json!(false)] {
            assert_eq!(request("PUT", &owner.token, json!({"path": invalid})).await.unwrap().status(), StatusCode::BAD_REQUEST);
        }
        assert_eq!(request("PUT", &owner.token, json!({})).await.unwrap().status(), StatusCode::UNPROCESSABLE_ENTITY);
        assert_eq!(body(request("GET", &owner.token, Value::Null).await.unwrap()).await, json!({"path": expected}));

        tokio::fs::remove_file(file).await.unwrap();
        tokio::fs::remove_dir(dir).await.unwrap();
        assert!(matches!(mcp_workspace::resolve(&db.pool, 1).await, Err(mcp_workspace::Error::Invalid)));
        assert_eq!(body(request("GET", &owner.token, Value::Null).await.unwrap()).await, json!({"path": expected, "available": false}));
        assert_eq!(body(request("PUT", &owner.token, json!({"path": null})).await.unwrap()).await, json!({"path": null}));
        assert!(mcp_workspace::resolve(&db.pool, 1).await.unwrap().is_none());
        crate::core::sessions::revoke(&db.pool, &owner.id).await.unwrap();
        assert_eq!(request("PUT", &owner.token, json!({"path": null})).await.unwrap().status(), StatusCode::UNAUTHORIZED);
        db.close().await;
    }

    #[tokio::test]
    async fn settings_are_keys_of_the_extension_config_and_builtins_hide() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0)")
            .await;
        let set = |key: &'static str, value: &'static str| {
            sqlx::query("UPDATE user_extensions SET config = json_set(config, '$.\"' || ? || '\"', json(?)) WHERE user_id = 1 AND extension_id = 'relay'").bind(key).bind(value)
        };
        set("messageTiming", "{\"toolDelayMs\":5}")
            .execute(&db.pool)
            .await
            .unwrap();
        set("userTabAccess", "\"ask\"")
            .execute(&db.pool)
            .await
            .unwrap();
        set("surface", "\"{\\\"a\\\":1}\"")
            .execute(&db.pool)
            .await
            .unwrap();
        let raw: (String,) = sqlx::query_as("SELECT config -> '$.\"surface\"' FROM user_extensions WHERE user_id = 1 AND extension_id = 'relay'").fetch_one(&db.pool).await.unwrap();
        assert_eq!(
            serde_json::from_str::<Value>(&raw.0).unwrap(),
            Value::String("{\"a\":1}".into()),
            "a string holding JSON stays a string"
        );
        assert_eq!(db.int("SELECT json_extract(config, '$.messageTiming.toolDelayMs') FROM user_extensions WHERE extension_id = 'relay'").await, 5);
        assert_eq!(db.int("SELECT json_extract(config, '$.tool_delay_ms') FROM user_extensions WHERE extension_id = 'relay'").await, 0, "defaults kept");
        let visible = || {
            db.int("SELECT count(*) FROM quick_prompts q WHERE q.user_id IS NULL AND q.id NOT IN (SELECT value FROM user_extensions u, json_each(u.config, '$.hidden_prompts') WHERE u.user_id = 1 AND u.extension_id = 'relay')")
        };
        let before = visible().await;
        for _ in 0..2 {
            sqlx::query("UPDATE user_extensions SET config = json_set(config, '$.hidden_prompts', json_insert(coalesce(json_extract(config, '$.hidden_prompts'), json('[]')), '$[#]', 'plan')) WHERE user_id = 1 AND extension_id = 'relay' AND NOT EXISTS (SELECT 1 FROM json_each(config, '$.hidden_prompts') WHERE value = 'plan')")
                .execute(&db.pool).await.unwrap();
        }
        assert_eq!(visible().await, before - 1, "hidden once, even twice");
        db.close().await;
    }
}
