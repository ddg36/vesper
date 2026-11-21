// A chat played with a character or a group (chat_characters), the person's
// defaults for such chats (user_settings `roleplay`), and starting one.
// Routes: /api/ai-chat/chats/:id/character (get, put), /api/ai-chat/roleplay
// (get, put) and /api/ai-chat/{characters,groups}/:id/chat (a new chat).

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::Json;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::SqlitePool;

use super::fields;
use super::library::{self, all_theirs, Kind, Record};
use super::only_the_app;
use crate::api::ApiError;
use crate::core::chats::{self, Chat};
use crate::core::now_ms;
use crate::core::sessions::Caller;
use crate::state::AppState;

#[derive(Serialize, sqlx::FromRow, Debug)]
pub struct Binding {
    pub chat_id: String,
    pub character_id: Option<String>,
    pub group_id: Option<String>,
    pub persona_id: Option<String>,
    pub world_id: Option<String>,
    pub data: sqlx::types::Json<Value>,
    pub updated_at: i64,
}

/// What every character chat starts from, until the person changes it.
pub fn defaults() -> Value {
    json!({
        "main_prompt": "Write {{char}}'s next reply in a fictional chat between {{char}} and {{user}}.",
        "post_history": "",
        "group_nudge": "[Write the next reply only as {{char}}.]",
        "note": { "text": "", "position": "in_chat", "depth": 4, "frequency": 1, "role": "system" },
        "bank": { "chunk_size": 1500, "overlap": 10, "retrieve": 5, "query_messages": 2, "template": "Related information:\n{{text}}", "position": "in_prompt", "depth": 2, "boundary": "" },
        "tags_import": "ask",
        "hotswap": true,
        // "auto": the language the person writes in; "off": nothing said; else a language's name.
        "language": "auto",
        // Several personas may be locked to one character (the chat asks which); a chosen one locks to the chat.
        "persona_multi": false,
        "persona_autolock": false,
        "vn": { "style": "off", "focus": true, "letterbox": false, "reader": "model", "blips": true, "music": false, "choices": true },
        "images": super::images::defaults(),
    })
}

/// Who {{user}} is in a chat: the one locked to it, else the one locked to
/// its character / group, else the default.
pub fn persona_for<'a>(
    personas: &'a [Record],
    locked: Option<&str>,
    target: Option<&str>,
) -> Option<&'a Record> {
    let linked = |p: &&Record| {
        target.is_some_and(|t| {
            p.data["links"]
                .as_array()
                .is_some_and(|l| l.iter().any(|x| x.as_str() == Some(t)))
        })
    };
    locked
        .and_then(|id| personas.iter().find(|p| p.id == id))
        .or_else(|| personas.iter().find(linked))
        .or_else(|| personas.iter().find(|p| p.favorite))
}

/// RFC 7396 merge: `patch` over `base`, null removes.
pub fn merge(base: &mut Value, patch: &Value) {
    match (base.as_object_mut(), patch.as_object()) {
        (Some(base), Some(patch)) => {
            for (k, v) in patch {
                if v.is_null() {
                    base.remove(k);
                } else {
                    merge(base.entry(k.clone()).or_insert(Value::Null), v);
                }
            }
        }
        _ => *base = patch.clone(),
    }
}

pub async fn settings(db: &SqlitePool, user_id: i64) -> Result<Value, sqlx::Error> {
    let row: Option<(String,)> =
        sqlx::query_as("SELECT value FROM user_settings WHERE user_id = ? AND key = 'roleplay'")
            .bind(user_id)
            .fetch_optional(db)
            .await?;
    let mut all = defaults();
    if let Some(stored) = row.and_then(|(v,)| serde_json::from_str::<Value>(&v).ok()) {
        merge(&mut all, &stored);
    }
    Ok(all)
}

pub async fn get_settings(
    State(state): State<AppState>,
    caller: Caller,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    Ok(Json(settings(&state.db, caller.user_id).await?))
}

/// `patch` merged into the person's settings (RFC 7396: a null removes). Bound twice: the
/// conflict's `excluded.value` is the new row, already patched over '{}', its nulls gone.
pub async fn patch_settings(
    db: &SqlitePool,
    user_id: i64,
    patch: &Value,
) -> Result<(), sqlx::Error> {
    let patch = patch.to_string();
    sqlx::query(
        "INSERT INTO user_settings (user_id, key, value, updated_at) VALUES (?, 'roleplay', json_patch('{}', ?), ?)
         ON CONFLICT (user_id, key) DO UPDATE SET value = json_patch(value, ?), updated_at = excluded.updated_at",
    )
    .bind(user_id).bind(&patch).bind(now_ms()).bind(&patch)
    .execute(db)
    .await?;
    Ok(())
}

pub async fn put_settings(
    State(state): State<AppState>,
    caller: Caller,
    Json(patch): Json<Value>,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    let patch = fields::clean(fields::SETTINGS, &patch)
        .map_err(|e| ApiError::new(StatusCode::BAD_REQUEST, format!("roleplay.{e}")))?;
    patch_settings(&state.db, caller.user_id, &patch).await?;
    // Every open chat and device follows (visual novel, persona locks).
    state.hub.publish(
        caller.user_id,
        json!({ "type": "characters_changed", "kind": "settings" }),
    );
    Ok(Json(settings(&state.db, caller.user_id).await?))
}

pub async fn load(
    db: &SqlitePool,
    user_id: i64,
    chat_id: &str,
) -> Result<Option<Binding>, sqlx::Error> {
    sqlx::query_as("SELECT chat_id, character_id, group_id, persona_id, world_id, data, updated_at FROM chat_characters WHERE chat_id = ? AND user_id = ?")
        .bind(chat_id).bind(user_id)
        .fetch_optional(db)
        .await
}

pub async fn get(
    State(state): State<AppState>,
    caller: Caller,
    Path(chat_id): Path<String>,
) -> Result<Json<Option<Binding>>, ApiError> {
    only_the_app(&caller)?;
    if !chats::owned(&state.db, caller.user_id, &chat_id).await? {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "chat.not_found"));
    }
    Ok(Json(load(&state.db, caller.user_id, &chat_id).await?))
}

#[derive(Deserialize, Default)]
pub struct BindingBody {
    #[serde(default, deserialize_with = "some_value")]
    pub character_id: Option<Value>,
    #[serde(default, deserialize_with = "some_value")]
    pub group_id: Option<Value>,
    #[serde(default, deserialize_with = "some_value")]
    pub persona_id: Option<Value>,
    #[serde(default, deserialize_with = "some_value")]
    pub world_id: Option<Value>,
    pub data: Option<Value>,
}

fn some_value<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<Value>, D::Error> {
    Value::deserialize(d).map(Some)
}

/// One link of the body: absent = unchanged, null = none, an id = one of the person's.
async fn link(
    db: &SqlitePool,
    user_id: i64,
    table: &str,
    v: &Option<Value>,
) -> Result<Option<Option<String>>, ApiError> {
    match v {
        None => Ok(None),
        Some(Value::Null) => Ok(Some(None)),
        Some(Value::String(id))
            if all_theirs(db, table, user_id, std::slice::from_ref(id)).await? =>
        {
            Ok(Some(Some(id.clone())))
        }
        Some(_) => Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            format!("binding.bad_field: {table}"),
        )),
    }
}

/// Binds the chat (a row made on first use); a character and a group exclude each other.
pub async fn save(
    db: &SqlitePool,
    user_id: i64,
    chat_id: &str,
    body: &BindingBody,
) -> Result<Binding, ApiError> {
    let character = link(db, user_id, "characters", &body.character_id).await?;
    let group = link(db, user_id, "character_groups", &body.group_id).await?;
    let persona = link(db, user_id, "personas", &body.persona_id).await?;
    let world = link(db, user_id, "worlds", &body.world_id).await?;
    let data = match &body.data {
        Some(d) => Some(
            fields::clean(fields::BINDING, d)
                .map_err(|e| ApiError::new(StatusCode::BAD_REQUEST, format!("binding.{e}")))?
                .to_string(),
        ),
        None => None,
    };
    // Choosing a character drops the group, and the other way round.
    let (character, group) = match (&character, &group) {
        (Some(Some(_)), _) => (character, Some(None)),
        (_, Some(Some(_))) => (Some(None), group),
        _ => (character, group),
    };
    let mut tx = db.begin().await?;
    sqlx::query("INSERT INTO chat_characters (chat_id, user_id, updated_at) VALUES (?, ?, ?) ON CONFLICT (chat_id) DO NOTHING").bind(chat_id).bind(user_id).bind(now_ms()).execute(&mut *tx).await?;
    for (column, value) in [
        ("character_id", character),
        ("group_id", group),
        ("persona_id", persona),
        ("world_id", world),
    ] {
        if let Some(value) = value {
            sqlx::query(&format!(
                "UPDATE chat_characters SET {column} = ? WHERE chat_id = ? AND user_id = ?"
            ))
            .bind(value)
            .bind(chat_id)
            .bind(user_id)
            .execute(&mut *tx)
            .await?;
        }
    }
    sqlx::query("UPDATE chat_characters SET data = CASE WHEN ? IS NULL THEN data ELSE json_patch(data, ?) END, updated_at = ? WHERE chat_id = ? AND user_id = ?")
        .bind(&data).bind(&data).bind(now_ms()).bind(chat_id).bind(user_id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    load(db, user_id, chat_id)
        .await?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "chat.not_found"))
}

pub async fn put(
    State(state): State<AppState>,
    caller: Caller,
    Path(chat_id): Path<String>,
    Json(body): Json<BindingBody>,
) -> Result<Json<Binding>, ApiError> {
    only_the_app(&caller)?;
    if !chats::owned(&state.db, caller.user_id, &chat_id).await? {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "chat.not_found"));
    }
    let binding = save(&state.db, caller.user_id, &chat_id, &body).await?;
    state.hub.publish(
        caller.user_id,
        json!({ "type": "chat_character_changed", "chat_id": chat_id }),
    );
    Ok(Json(binding))
}

/// A new chat with a character or a group: named after it, with the person's
/// default Author's Note; its persona locked to it when they asked for that.
pub async fn start_chat(
    db: &SqlitePool,
    user_id: i64,
    kind: Kind,
    id: &str,
) -> Result<Chat, ApiError> {
    let record = library::get_record(db, kind, user_id, id)
        .await?
        .ok_or_else(|| {
            ApiError::new(StatusCode::NOT_FOUND, format!("{}.not_found", kind.code()))
        })?;
    let chat = chats::create(db, user_id, &record.name).await?;
    let all = settings(db, user_id).await?;
    let persona = if all["persona_autolock"].as_bool().unwrap_or(false) {
        let personas = library::list_records(db, Kind::Persona, user_id).await?;
        persona_for(&personas, None, Some(id)).map(|p| json!(p.id))
    } else {
        None
    };
    let body = BindingBody {
        character_id: (kind == Kind::Character).then(|| json!(id)),
        group_id: (kind == Kind::Group).then(|| json!(id)),
        persona_id: persona,
        data: Some(json!({ "note": all["note"].clone() })),
        ..Default::default()
    };
    save(db, user_id, &chat.id, &body).await?;
    library::touch(db, kind, user_id, id).await?;
    Ok(chat)
}

pub async fn start(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
    kind: Kind,
) -> Result<Json<Chat>, ApiError> {
    only_the_app(&caller)?;
    let chat = start_chat(&state.db, caller.user_id, kind, &id).await?;
    state.hub.publish(
        caller.user_id,
        json!({ "type": "chats_changed", "chat_id": chat.id, "draft_only": false }),
    );
    Ok(Json(chat))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::testing::TestDb;

    #[test]
    fn settings_merge_over_the_defaults() {
        let mut all = defaults();
        merge(
            &mut all,
            &json!({ "note": { "depth": 2 }, "post_history": "Stay in character.", "hotswap": null }),
        );
        assert_eq!(all["note"]["depth"], 2);
        assert_eq!(all["note"]["frequency"], 1, "the rest of the note stays");
        assert_eq!(all["post_history"], "Stay in character.");
        assert!(all.get("hotswap").is_none());
    }

    #[tokio::test]
    async fn a_null_in_a_settings_patch_removes_what_was_kept() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0)")
            .await;
        patch_settings(
            &db.pool,
            1,
            &json!({ "images": { "workflows": { "face": "F", "me": "M" } } }),
        )
        .await
        .unwrap();
        patch_settings(
            &db.pool,
            1,
            &json!({ "images": { "workflows": { "face": null } } }),
        )
        .await
        .unwrap();
        let s = settings(&db.pool, 1).await.unwrap();
        assert!(
            s["images"]["workflows"].get("face").is_none(),
            "the null removed it"
        );
        assert_eq!(s["images"]["workflows"]["me"], "M", "the rest stays");
    }

    #[tokio::test]
    async fn a_character_chat_starts_with_the_defaults() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0), (2, 'b', 0)")
            .await;
        db.ok("INSERT INTO characters (id, user_id, name, created_at, updated_at) VALUES ('c1', 1, 'Seraphina', 0, 0)").await;
        db.ok("INSERT INTO character_groups (id, user_id, name, created_at, updated_at) VALUES ('g1', 1, 'Party', 0, 0)").await;
        db.ok("INSERT INTO personas (id, user_id, name, favorite, created_at, updated_at) VALUES ('p1', 1, 'Knight', 1, 0, 0)").await;
        db.ok(r#"INSERT INTO user_settings (user_id, key, value, updated_at) VALUES (1, 'roleplay', '{"note":{"text":"[Keep it short]"}}', 0)"#).await;
        let chat = start_chat(&db.pool, 1, Kind::Character, "c1")
            .await
            .ok()
            .expect("started");
        assert_eq!(chat.title, "Seraphina");
        let b = load(&db.pool, 1, &chat.id).await.unwrap().unwrap();
        assert_eq!(
            (b.character_id.as_deref(), b.persona_id),
            (Some("c1"), None),
            "the persona follows the locks"
        );
        db.ok(r#"UPDATE user_settings SET value = json_set(value, '$.persona_autolock', json('true')) WHERE user_id = 1"#).await;
        let locked = start_chat(&db.pool, 1, Kind::Character, "c1")
            .await
            .ok()
            .unwrap();
        assert_eq!(
            load(&db.pool, 1, &locked.id)
                .await
                .unwrap()
                .unwrap()
                .persona_id
                .as_deref(),
            Some("p1"),
            "auto-lock"
        );
        assert_eq!(b.data.0["note"]["text"], "[Keep it short]");
        assert_eq!(b.data.0["note"]["depth"], 4, "the default's other fields");
        assert!(
            start_chat(&db.pool, 2, Kind::Character, "c1")
                .await
                .is_err(),
            "another person's character"
        );

        let to_group = BindingBody {
            group_id: Some(json!("g1")),
            data: Some(json!({ "scenario": "A tavern" })),
            ..Default::default()
        };
        let b = save(&db.pool, 1, &chat.id, &to_group).await.ok().unwrap();
        assert_eq!(
            (b.character_id, b.group_id.as_deref()),
            (None, Some("g1")),
            "a group replaces the character"
        );
        assert_eq!(
            b.data.0["note"]["text"], "[Keep it short]",
            "the note stays"
        );
        assert_eq!(b.data.0["scenario"], "A tavern");
        let theirs = BindingBody {
            persona_id: Some(json!("nope")),
            ..Default::default()
        };
        assert!(save(&db.pool, 1, &chat.id, &theirs).await.is_err());
    }

    #[test]
    fn the_persona_comes_from_the_chat_then_the_character_then_the_default() {
        let rec = |id: &str, favorite: bool, links: Value| Record {
            id: id.into(),
            name: id.into(),
            favorite,
            avatar: None,
            data: sqlx::types::Json(json!({ "links": links })),
            created_at: 0,
            updated_at: 0,
            last_used_at: None,
            uses: 0,
            tags: sqlx::types::Json(json!([])),
        };
        let all = [
            rec("default", true, json!([])),
            rec("knight", false, json!(["c1", "g1"])),
            rec("bard", false, json!([])),
        ];
        let pick = |locked: Option<&str>, target: Option<&str>| {
            persona_for(&all, locked, target).map(|p| p.id.as_str())
        };
        assert_eq!(
            pick(Some("bard"), Some("c1")),
            Some("bard"),
            "the chat's lock wins"
        );
        assert_eq!(pick(None, Some("c1")), Some("knight"));
        assert_eq!(pick(None, Some("g1")), Some("knight"), "a group's");
        assert_eq!(pick(None, Some("c2")), Some("default"));
        assert_eq!(pick(Some("gone"), None), Some("default"), "a deleted one");
        assert!(persona_for(&all[1..], None, Some("c2")).is_none());
    }
}
