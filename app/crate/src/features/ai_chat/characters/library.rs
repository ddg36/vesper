// The person's characters, groups, personas and worlds (lorebooks): four
// tables of one shape (name, favorite, avatar, data JSON), one set of routes
// each, one code. Routes: /api/ai-chat/{characters,groups,personas,worlds}
// (list, create) and …/:id (get, patch, delete); a character or group also
// has …/:id/duplicate, …/:id/chat (a new chat with it) and …/:id/stats.

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::Json;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::SqlitePool;

use super::fields::{self, F};
use super::only_the_app;
use crate::api::ApiError;
use crate::core::sessions::Caller;
use crate::core::{now_ms, truncate_chars};
use crate::state::AppState;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    Character,
    Group,
    Persona,
    World,
}

impl Kind {
    pub fn table(self) -> &'static str {
        match self {
            Kind::Character => "characters",
            Kind::Group => "character_groups",
            Kind::Persona => "personas",
            Kind::World => "worlds",
        }
    }

    /// The prefix of its error codes (`character.not_found`…).
    pub fn code(self) -> &'static str {
        match self {
            Kind::Character => "character",
            Kind::Group => "group",
            Kind::Persona => "persona",
            Kind::World => "world",
        }
    }

    pub fn spec(self) -> &'static [(&'static str, F)] {
        match self {
            Kind::Character => fields::CHARACTER,
            Kind::Group => fields::GROUP,
            Kind::Persona => fields::PERSONA,
            Kind::World => fields::WORLD,
        }
    }

    /// What `uses` counts: a character's or group's chats, a persona's chats, a world's entries.
    fn uses(self) -> &'static str {
        match self {
            Kind::Character => {
                "(SELECT count(*) FROM chat_characters x WHERE x.character_id = t.id)"
            }
            Kind::Group => "(SELECT count(*) FROM chat_characters x WHERE x.group_id = t.id)",
            Kind::Persona => "(SELECT count(*) FROM chat_characters x WHERE x.persona_id = t.id)",
            Kind::World => "(SELECT count(*) FROM world_entries x WHERE x.world_id = t.id)",
        }
    }

    fn tags(self) -> &'static str {
        match self {
            Kind::Character => "COALESCE((SELECT json_group_array(tag_id) FROM tag_links x WHERE x.character_id = t.id), '[]')",
            Kind::Group => "COALESCE((SELECT json_group_array(tag_id) FROM tag_links x WHERE x.group_id = t.id), '[]')",
            _ => "'[]'",
        }
    }

    fn columns(self) -> String {
        format!("t.id, t.name, t.favorite, t.avatar, t.data, t.created_at, t.updated_at, t.last_used_at, {} AS uses, {} AS tags", self.uses(), self.tags())
    }
}

#[derive(Serialize, sqlx::FromRow, Debug, Clone)]
pub struct Record {
    pub id: String,
    pub name: String,
    pub favorite: bool,
    pub avatar: Option<String>,
    pub data: sqlx::types::Json<Value>,
    pub created_at: i64,
    pub updated_at: i64,
    pub last_used_at: Option<i64>,
    /// Chats with it (a world: its entries).
    pub uses: i64,
    /// Its tags' ids (characters and groups).
    pub tags: sqlx::types::Json<Value>,
}

#[derive(Deserialize, Default)]
pub struct Body {
    pub name: Option<String>,
    pub favorite: Option<bool>,
    /// A file id, or null to take the picture away.
    #[serde(default, deserialize_with = "some_value")]
    pub avatar: Option<Value>,
    pub data: Option<Value>,
}

/// Keeps "absent" (None) apart from "null" (Some(Null)).
fn some_value<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<Value>, D::Error> {
    Value::deserialize(d).map(Some)
}

fn bad(kind: Kind, detail: impl std::fmt::Display) -> ApiError {
    ApiError::new(StatusCode::BAD_REQUEST, format!("{}.{detail}", kind.code()))
}

fn not_found(kind: Kind) -> ApiError {
    ApiError::new(StatusCode::NOT_FOUND, format!("{}.not_found", kind.code()))
}

/// Every id is one of the person's rows in `table`.
pub async fn all_theirs(
    db: &SqlitePool,
    table: &str,
    user_id: i64,
    ids: &[String],
) -> Result<bool, sqlx::Error> {
    for id in ids {
        let row: Option<(i64,)> = sqlx::query_as(&format!(
            "SELECT 1 FROM {table} WHERE id = ? AND user_id = ?"
        ))
        .bind(id)
        .bind(user_id)
        .fetch_optional(db)
        .await?;
        if row.is_none() {
            return Ok(false);
        }
    }
    Ok(true)
}

/// The cleaned data patch, its references checked as the person's.
async fn checked_data(
    db: &SqlitePool,
    kind: Kind,
    user_id: i64,
    data: &Value,
) -> Result<Value, ApiError> {
    let data = fields::clean(kind.spec(), data).map_err(|e| bad(kind, e))?;
    let (worlds, files, members) = fields::references(&data);
    if !all_theirs(db, "worlds", user_id, &worlds).await? {
        return Err(bad(kind, "bad_field: world"));
    }
    if !all_theirs(db, "note_files", user_id, &files).await? {
        return Err(bad(kind, "bad_field: gallery"));
    }
    if !all_theirs(db, "characters", user_id, &members).await? {
        return Err(bad(kind, "bad_field: members"));
    }
    Ok(data)
}

fn clean_name(kind: Kind, name: &str) -> Result<String, ApiError> {
    let name = truncate_chars(name.trim(), 200).to_owned();
    if name.is_empty() {
        Err(bad(kind, "name_required"))
    } else {
        Ok(name)
    }
}

async fn checked_avatar(
    db: &SqlitePool,
    kind: Kind,
    user_id: i64,
    avatar: &Option<Value>,
) -> Result<Option<Option<String>>, ApiError> {
    match avatar {
        None => Ok(None),
        Some(Value::Null) => Ok(Some(None)),
        Some(Value::String(id))
            if all_theirs(db, "note_files", user_id, std::slice::from_ref(id)).await? =>
        {
            Ok(Some(Some(id.clone())))
        }
        Some(_) => Err(bad(kind, "bad_field: avatar")),
    }
}

pub async fn list_records(
    db: &SqlitePool,
    kind: Kind,
    user_id: i64,
) -> Result<Vec<Record>, sqlx::Error> {
    sqlx::query_as(&format!(
        "SELECT {} FROM {} t WHERE t.user_id = ? ORDER BY t.name COLLATE NOCASE",
        kind.columns(),
        kind.table()
    ))
    .bind(user_id)
    .fetch_all(db)
    .await
}

pub async fn get_record(
    db: &SqlitePool,
    kind: Kind,
    user_id: i64,
    id: &str,
) -> Result<Option<Record>, sqlx::Error> {
    sqlx::query_as(&format!(
        "SELECT {} FROM {} t WHERE t.id = ? AND t.user_id = ?",
        kind.columns(),
        kind.table()
    ))
    .bind(id)
    .bind(user_id)
    .fetch_optional(db)
    .await
}

pub async fn create_record(
    db: &SqlitePool,
    kind: Kind,
    user_id: i64,
    body: &Body,
) -> Result<Record, ApiError> {
    let name = clean_name(kind, body.name.as_deref().unwrap_or_default())?;
    let data = checked_data(db, kind, user_id, body.data.as_ref().unwrap_or(&json!({}))).await?;
    let avatar = checked_avatar(db, kind, user_id, &body.avatar)
        .await?
        .flatten();
    let id = uuid::Uuid::new_v4().to_string();
    let now = now_ms();
    // json_patch drops the nulls a create may carry.
    sqlx::query(&format!("INSERT INTO {} (id, user_id, name, favorite, avatar, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, json_patch('{{}}', ?), ?, ?)", kind.table()))
        .bind(&id).bind(user_id).bind(&name).bind(body.favorite.unwrap_or(false)).bind(avatar).bind(data.to_string()).bind(now).bind(now)
        .execute(db)
        .await?;
    if kind == Kind::Persona && body.favorite == Some(true) {
        only_default_persona(db, user_id, &id).await?;
    }
    get_record(db, kind, user_id, &id)
        .await?
        .ok_or_else(|| not_found(kind))
}

/// One default persona: choosing one unchooses the rest.
async fn only_default_persona(db: &SqlitePool, user_id: i64, id: &str) -> Result<(), sqlx::Error> {
    sqlx::query("UPDATE personas SET favorite = 0 WHERE user_id = ? AND id <> ?")
        .bind(user_id)
        .bind(id)
        .execute(db)
        .await
        .map(drop)
}

/// What the body names changes; data merges in one statement (json_patch), so
/// two devices editing different fields never undo each other.
pub async fn update_record(
    db: &SqlitePool,
    kind: Kind,
    user_id: i64,
    id: &str,
    body: &Body,
) -> Result<Record, ApiError> {
    let name = body
        .name
        .as_deref()
        .map(|n| clean_name(kind, n))
        .transpose()?;
    let data = match &body.data {
        Some(d) => Some(checked_data(db, kind, user_id, d).await?.to_string()),
        None => None,
    };
    let avatar = checked_avatar(db, kind, user_id, &body.avatar).await?;
    let changed = sqlx::query(&format!(
        "UPDATE {} SET name = COALESCE(?, name), favorite = COALESCE(?, favorite), avatar = CASE WHEN ? THEN ? ELSE avatar END,
         data = CASE WHEN ? IS NULL THEN data ELSE json_patch(data, ?) END, updated_at = ? WHERE id = ? AND user_id = ?",
        kind.table()
    ))
    .bind(name)
    .bind(body.favorite)
    .bind(avatar.is_some())
    .bind(avatar.flatten())
    .bind(&data)
    .bind(&data)
    .bind(now_ms())
    .bind(id)
    .bind(user_id)
    .execute(db)
    .await?
    .rows_affected();
    if changed == 0 {
        return Err(not_found(kind));
    }
    if kind == Kind::Persona && body.favorite == Some(true) {
        only_default_persona(db, user_id, id).await?;
    }
    get_record(db, kind, user_id, id)
        .await?
        .ok_or_else(|| not_found(kind))
}

pub async fn touch(db: &SqlitePool, kind: Kind, user_id: i64, id: &str) -> Result<(), sqlx::Error> {
    sqlx::query(&format!(
        "UPDATE {} SET last_used_at = ? WHERE id = ? AND user_id = ?",
        kind.table()
    ))
    .bind(now_ms())
    .bind(id)
    .bind(user_id)
    .execute(db)
    .await
    .map(drop)
}

pub async fn list(
    State(state): State<AppState>,
    caller: Caller,
    kind: Kind,
) -> Result<Json<Vec<Record>>, ApiError> {
    only_the_app(&caller)?;
    Ok(Json(list_records(&state.db, kind, caller.user_id).await?))
}

pub async fn get(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
    kind: Kind,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    let record = get_record(&state.db, kind, caller.user_id, &id)
        .await?
        .ok_or_else(|| not_found(kind))?;
    let mut out = serde_json::to_value(&record).map_err(ApiError::internal)?;
    if kind == Kind::World {
        out["entries"] = serde_json::to_value(super::worlds::entries(&state.db, &id).await?)
            .map_err(ApiError::internal)?;
    }
    Ok(Json(out))
}

pub async fn create(
    State(state): State<AppState>,
    caller: Caller,
    kind: Kind,
    Json(body): Json<Body>,
) -> Result<Json<Record>, ApiError> {
    only_the_app(&caller)?;
    let record = create_record(&state.db, kind, caller.user_id, &body).await?;
    state.hub.publish(
        caller.user_id,
        json!({ "type": "characters_changed", "kind": kind.code(), "id": record.id }),
    );
    Ok(Json(record))
}

pub async fn update(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
    kind: Kind,
    Json(body): Json<Body>,
) -> Result<Json<Record>, ApiError> {
    only_the_app(&caller)?;
    let record = update_record(&state.db, kind, caller.user_id, &id, &body).await?;
    state.hub.publish(
        caller.user_id,
        json!({ "type": "characters_changed", "kind": kind.code(), "id": id }),
    );
    Ok(Json(record))
}

/// Its chats stay (Pi's sessions): they lose the card, not the conversation.
pub async fn remove(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
    kind: Kind,
) -> Result<StatusCode, ApiError> {
    only_the_app(&caller)?;
    let gone = sqlx::query(&format!(
        "DELETE FROM {} WHERE id = ? AND user_id = ?",
        kind.table()
    ))
    .bind(&id)
    .bind(caller.user_id)
    .execute(&state.db)
    .await?
    .rows_affected();
    if gone == 0 {
        return Err(not_found(kind));
    }
    state.hub.publish(
        caller.user_id,
        json!({ "type": "characters_changed", "kind": kind.code(), "id": id }),
    );
    Ok(StatusCode::NO_CONTENT)
}

/// A copy with its tags, named "<name> (copy)".
pub async fn duplicate(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
    kind: Kind,
) -> Result<Json<Record>, ApiError> {
    only_the_app(&caller)?;
    let source = get_record(&state.db, kind, caller.user_id, &id)
        .await?
        .ok_or_else(|| not_found(kind))?;
    let new_id = uuid::Uuid::new_v4().to_string();
    let now = now_ms();
    sqlx::query(&format!("INSERT INTO {} (id, user_id, name, favorite, avatar, data, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?, ?, ?)", kind.table()))
        .bind(&new_id).bind(caller.user_id).bind(format!("{} (copy)", truncate_chars(&source.name, 190))).bind(&source.avatar).bind(source.data.0.to_string()).bind(now).bind(now)
        .execute(&state.db)
        .await?;
    let link = match kind {
        Kind::Character => Some("character_id"),
        Kind::Group => Some("group_id"),
        _ => None,
    };
    if let Some(column) = link {
        sqlx::query(&format!("INSERT INTO tag_links (tag_id, {column}) SELECT tag_id, ? FROM tag_links WHERE {column} = ?")).bind(&new_id).bind(&id).execute(&state.db).await?;
    }
    if kind == Kind::World {
        sqlx::query("INSERT INTO world_entries (id, world_id, position, data, created_at, updated_at) SELECT lower(hex(randomblob(16))), ?, position, data, ?, ? FROM world_entries WHERE world_id = ?")
            .bind(&new_id).bind(now).bind(now).bind(&id)
            .execute(&state.db)
            .await?;
    }
    state.hub.publish(
        caller.user_id,
        json!({ "type": "characters_changed", "kind": kind.code(), "id": new_id }),
    );
    Ok(Json(
        get_record(&state.db, kind, caller.user_id, &new_id)
            .await?
            .ok_or_else(|| not_found(kind))?,
    ))
}

#[derive(Serialize, sqlx::FromRow)]
pub struct Stats {
    chats: i64,
    runs: i64,
    input_tokens: i64,
    output_tokens: i64,
    cost_usd: f64,
    first_at: Option<i64>,
    last_at: Option<i64>,
}

/// What its chats have used (pi_usage of every chat bound to it).
pub async fn stats(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
    kind: Kind,
) -> Result<Json<Stats>, ApiError> {
    only_the_app(&caller)?;
    get_record(&state.db, kind, caller.user_id, &id)
        .await?
        .ok_or_else(|| not_found(kind))?;
    let column = if kind == Kind::Group {
        "group_id"
    } else {
        "character_id"
    };
    Ok(Json(
        sqlx::query_as(&format!(
            "SELECT (SELECT count(*) FROM chat_characters WHERE {column} = ?1 AND user_id = ?2) AS chats, count(u.chat_id) AS runs,
               coalesce(sum(u.input_tokens), 0) AS input_tokens, coalesce(sum(u.output_tokens), 0) AS output_tokens,
               coalesce(sum(u.cost_usd), 0.0) AS cost_usd, min(u.created_at) AS first_at, max(u.created_at) AS last_at
             FROM pi_usage u JOIN chat_characters c ON c.chat_id = u.chat_id WHERE c.{column} = ?1 AND u.user_id = ?2"
        ))
        .bind(&id)
        .bind(caller.user_id)
        .fetch_one(&state.db)
        .await?,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::testing::TestDb;

    #[tokio::test]
    async fn records_are_the_persons_and_patches_merge() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0), (2, 'b', 0)")
            .await;
        let body = Body {
            name: Some("  Seraphina ".into()),
            data: Some(json!({ "description": "guardian", "personality": "kind" })),
            ..Default::default()
        };
        let c = create_record(&db.pool, Kind::Character, 1, &body)
            .await
            .ok()
            .expect("created");
        assert_eq!(c.name, "Seraphina");
        let patch = Body {
            data: Some(json!({ "personality": null, "scenario": "a forest" })),
            ..Default::default()
        };
        let c = update_record(&db.pool, Kind::Character, 1, &c.id, &patch)
            .await
            .ok()
            .expect("updated");
        assert_eq!(
            c.data.0,
            json!({ "description": "guardian", "scenario": "a forest" }),
            "merged: null removes, the rest stays"
        );
        assert!(
            update_record(&db.pool, Kind::Character, 2, &c.id, &patch)
                .await
                .is_err(),
            "another person's"
        );
        let world_of_b = Body {
            data: Some(json!({ "world": "nope" })),
            ..Default::default()
        };
        assert!(
            update_record(&db.pool, Kind::Character, 1, &c.id, &world_of_b)
                .await
                .is_err(),
            "a world that is not theirs"
        );
        assert!(
            create_record(
                &db.pool,
                Kind::Character,
                1,
                &Body {
                    name: Some(" ".into()),
                    ..Default::default()
                }
            )
            .await
            .is_err(),
            "a name is required"
        );

        let p1 = create_record(
            &db.pool,
            Kind::Persona,
            1,
            &Body {
                name: Some("Me".into()),
                favorite: Some(true),
                ..Default::default()
            },
        )
        .await
        .ok()
        .unwrap();
        let p2 = create_record(
            &db.pool,
            Kind::Persona,
            1,
            &Body {
                name: Some("Knight".into()),
                favorite: Some(true),
                ..Default::default()
            },
        )
        .await
        .ok()
        .unwrap();
        let personas = list_records(&db.pool, Kind::Persona, 1).await.unwrap();
        assert_eq!(
            personas
                .iter()
                .filter(|p| p.favorite)
                .map(|p| p.id.clone())
                .collect::<Vec<_>>(),
            vec![p2.id.clone()],
            "one default persona"
        );
        assert_ne!(p1.id, p2.id);

        let group = Body {
            name: Some("Party".into()),
            data: Some(json!({ "members": [{ "id": c.id }] })),
            ..Default::default()
        };
        assert!(create_record(&db.pool, Kind::Group, 1, &group)
            .await
            .is_ok());
        assert!(
            create_record(&db.pool, Kind::Group, 2, &group)
                .await
                .is_err(),
            "members must be the person's characters"
        );
    }
}
