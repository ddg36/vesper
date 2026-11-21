// Tags on characters and groups: a name, a color, a place in the filter row,
// and whether the tag also shows as a folder in the list (open: its cards
// show too; closed: only inside it). Routes: /api/ai-chat/tags (list,
// create or find by name), …/tags/:id (patch, delete), …/tags/order,
// …/tags/links (bulk tagging) and …/tags/restore (a backup back in).

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::Json;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::SqlitePool;

use super::library::all_theirs;
use super::only_the_app;
use crate::api::ApiError;
use crate::core::sessions::Caller;
use crate::core::{now_ms, truncate_chars};
use crate::state::AppState;

const FOLDERS: [&str; 3] = ["none", "open", "closed"];

#[derive(Serialize, sqlx::FromRow, Debug)]
pub struct Tag {
    pub id: String,
    pub name: String,
    pub color: String,
    pub folder: String,
    pub position: i64,
}

#[derive(Deserialize, Default)]
pub struct TagBody {
    name: Option<String>,
    color: Option<String>,
    folder: Option<String>,
}

fn bad(code: &str) -> ApiError {
    ApiError::new(StatusCode::BAD_REQUEST, format!("tag.{code}"))
}

fn color_ok(c: &str) -> bool {
    c.is_empty()
        || (c.len() == 7 && c.starts_with('#') && c[1..].chars().all(|h| h.is_ascii_hexdigit()))
}

fn checked(body: &TagBody) -> Result<(Option<String>, Option<String>, Option<String>), ApiError> {
    let name = body
        .name
        .as_deref()
        .map(|n| truncate_chars(n.trim(), 100).to_owned());
    if name.as_deref() == Some("") {
        return Err(bad("name_required"));
    }
    if body.color.as_deref().is_some_and(|c| !color_ok(c)) {
        return Err(bad("bad_color"));
    }
    if body
        .folder
        .as_deref()
        .is_some_and(|f| !FOLDERS.contains(&f))
    {
        return Err(bad("bad_folder"));
    }
    Ok((name, body.color.clone(), body.folder.clone()))
}

pub async fn list_tags(db: &SqlitePool, user_id: i64) -> Result<Vec<Tag>, sqlx::Error> {
    sqlx::query_as("SELECT id, name, color, folder, position FROM tags WHERE user_id = ? ORDER BY position, name COLLATE NOCASE").bind(user_id).fetch_all(db).await
}

/// The tag by that name: the one there is, or a new one at the end.
pub async fn find_or_create(
    db: &SqlitePool,
    user_id: i64,
    name: &str,
    color: &str,
    folder: &str,
) -> Result<Tag, sqlx::Error> {
    sqlx::query(
        "INSERT INTO tags (id, user_id, name, color, folder, position, created_at)
         VALUES (?, ?, ?, ?, ?, (SELECT coalesce(max(position), -1) + 1 FROM tags WHERE user_id = ?), ?) ON CONFLICT (user_id, name) DO NOTHING",
    )
    .bind(uuid::Uuid::new_v4().to_string()).bind(user_id).bind(name).bind(color).bind(folder).bind(user_id).bind(now_ms())
    .execute(db)
    .await?;
    sqlx::query_as(
        "SELECT id, name, color, folder, position FROM tags WHERE user_id = ? AND name = ?",
    )
    .bind(user_id)
    .bind(name)
    .fetch_one(db)
    .await
}

pub async fn list(
    State(state): State<AppState>,
    caller: Caller,
) -> Result<Json<Vec<Tag>>, ApiError> {
    only_the_app(&caller)?;
    Ok(Json(list_tags(&state.db, caller.user_id).await?))
}

pub async fn create(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<TagBody>,
) -> Result<Json<Tag>, ApiError> {
    only_the_app(&caller)?;
    let (name, color, folder) = checked(&body)?;
    let tag = find_or_create(
        &state.db,
        caller.user_id,
        &name.ok_or_else(|| bad("name_required"))?,
        color.as_deref().unwrap_or(""),
        folder.as_deref().unwrap_or("none"),
    )
    .await?;
    state.hub.publish(
        caller.user_id,
        json!({ "type": "characters_changed", "kind": "tag" }),
    );
    Ok(Json(tag))
}

pub async fn update(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
    Json(body): Json<TagBody>,
) -> Result<Json<Tag>, ApiError> {
    only_the_app(&caller)?;
    let (name, color, folder) = checked(&body)?;
    let tag: Option<Tag> = sqlx::query_as(
        "UPDATE tags SET name = COALESCE(?, name), color = COALESCE(?, color), folder = COALESCE(?, folder) WHERE id = ? AND user_id = ?
         RETURNING id, name, color, folder, position",
    )
    .bind(name).bind(color).bind(folder).bind(&id).bind(caller.user_id)
    .fetch_optional(&state.db)
    .await
    .map_err(|e| if e.as_database_error().is_some_and(|d| d.is_unique_violation()) { bad("exists") } else { e.into() })?;
    state.hub.publish(
        caller.user_id,
        json!({ "type": "characters_changed", "kind": "tag" }),
    );
    tag.map(Json)
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "tag.not_found"))
}

pub async fn remove(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
    only_the_app(&caller)?;
    let gone = sqlx::query("DELETE FROM tags WHERE id = ? AND user_id = ?")
        .bind(&id)
        .bind(caller.user_id)
        .execute(&state.db)
        .await?
        .rows_affected();
    if gone == 0 {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "tag.not_found"));
    }
    state.hub.publish(
        caller.user_id,
        json!({ "type": "characters_changed", "kind": "tag" }),
    );
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
pub struct Order {
    ids: Vec<String>,
}

pub async fn reorder(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<Order>,
) -> Result<StatusCode, ApiError> {
    only_the_app(&caller)?;
    let mut tx = state.db.begin().await?;
    for (i, id) in body.ids.iter().enumerate() {
        sqlx::query("UPDATE tags SET position = ? WHERE id = ? AND user_id = ?")
            .bind(i as i64)
            .bind(id)
            .bind(caller.user_id)
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    state.hub.publish(
        caller.user_id,
        json!({ "type": "characters_changed", "kind": "tag" }),
    );
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
pub struct Links {
    /// add: these tags on all of them; remove: these tags off; clear: every tag off them.
    action: String,
    #[serde(default)]
    tags: Vec<String>,
    #[serde(default)]
    characters: Vec<String>,
    #[serde(default)]
    groups: Vec<String>,
}

pub async fn apply_links(db: &SqlitePool, user_id: i64, body: &Links) -> Result<(), ApiError> {
    if !["add", "remove", "clear"].contains(&body.action.as_str()) {
        return Err(bad("bad_action"));
    }
    if !all_theirs(db, "tags", user_id, &body.tags).await?
        || !all_theirs(db, "characters", user_id, &body.characters).await?
        || !all_theirs(db, "character_groups", user_id, &body.groups).await?
    {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "tag.not_found"));
    }
    let mut tx = db.begin().await?;
    for (column, ids) in [
        ("character_id", &body.characters),
        ("group_id", &body.groups),
    ] {
        for target in ids {
            match body.action.as_str() {
                "clear" => {
                    sqlx::query(&format!("DELETE FROM tag_links WHERE {column} = ?"))
                        .bind(target)
                        .execute(&mut *tx)
                        .await?;
                }
                action => {
                    for tag in &body.tags {
                        let sql = if action == "add" {
                            format!(
                                "INSERT OR IGNORE INTO tag_links (tag_id, {column}) VALUES (?, ?)"
                            )
                        } else {
                            format!("DELETE FROM tag_links WHERE tag_id = ? AND {column} = ?")
                        };
                        sqlx::query(&sql)
                            .bind(tag)
                            .bind(target)
                            .execute(&mut *tx)
                            .await?;
                    }
                }
            }
        }
    }
    tx.commit().await?;
    Ok(())
}

pub async fn links(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<Links>,
) -> Result<StatusCode, ApiError> {
    only_the_app(&caller)?;
    apply_links(&state.db, caller.user_id, &body).await?;
    state.hub.publish(
        caller.user_id,
        json!({ "type": "characters_changed", "kind": "tag" }),
    );
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
pub struct Backup {
    tags: Vec<Value>,
    /// {tag: <name>, character?: <id>, group?: <id>}; links to cards that are gone are skipped.
    #[serde(default)]
    links: Vec<Value>,
}

/// A tags backup back in: tags by name (kept if they exist, their look
/// updated), then the links to cards that still exist.
pub async fn restore(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<Backup>,
) -> Result<Json<Vec<Tag>>, ApiError> {
    only_the_app(&caller)?;
    let db = &state.db;
    for t in &body.tags {
        let body = TagBody {
            name: t["name"].as_str().map(str::to_owned),
            color: t["color"].as_str().map(str::to_owned),
            folder: t["folder"].as_str().map(str::to_owned),
        };
        let (Some(name), color, folder) = checked(&body)? else {
            continue;
        };
        let tag = find_or_create(db, caller.user_id, &name, "", "none").await?;
        sqlx::query("UPDATE tags SET color = COALESCE(?, color), folder = COALESCE(?, folder), position = COALESCE(?, position) WHERE id = ?")
            .bind(color).bind(folder).bind(t["position"].as_i64()).bind(&tag.id)
            .execute(db)
            .await?;
    }
    for link in &body.links {
        let Some(name) = link["tag"].as_str() else {
            continue;
        };
        let tag: Option<(String,)> =
            sqlx::query_as("SELECT id FROM tags WHERE user_id = ? AND name = ?")
                .bind(caller.user_id)
                .bind(name)
                .fetch_optional(db)
                .await?;
        let Some((tag,)) = tag else { continue };
        for (column, table, key) in [
            ("character_id", "characters", "character"),
            ("group_id", "character_groups", "group"),
        ] {
            if let Some(id) = link[key].as_str() {
                sqlx::query(&format!("INSERT OR IGNORE INTO tag_links (tag_id, {column}) SELECT ?, id FROM {table} WHERE id = ? AND user_id = ?"))
                    .bind(&tag).bind(id).bind(caller.user_id)
                    .execute(db)
                    .await?;
            }
        }
    }
    state.hub.publish(
        caller.user_id,
        json!({ "type": "characters_changed", "kind": "tag" }),
    );
    Ok(Json(list_tags(db, caller.user_id).await?))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::testing::TestDb;

    #[tokio::test]
    async fn tags_by_name_and_bulk_links() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0), (2, 'b', 0)")
            .await;
        db.ok("INSERT INTO characters (id, user_id, name, created_at, updated_at) VALUES ('c1', 1, 'A', 0, 0), ('c2', 1, 'B', 0, 0), ('cx', 2, 'X', 0, 0)").await;
        let fantasy = find_or_create(&db.pool, 1, "fantasy", "#aa00ff", "none")
            .await
            .unwrap();
        let again = find_or_create(&db.pool, 1, "fantasy", "", "open")
            .await
            .unwrap();
        assert_eq!(fantasy.id, again.id, "one tag per name");
        assert_eq!(again.color, "#aa00ff", "finding does not change it");
        let other = find_or_create(&db.pool, 1, "oc", "", "none").await.unwrap();
        assert_eq!(other.position, 1);

        let add = Links {
            action: "add".into(),
            tags: vec![fantasy.id.clone(), other.id.clone()],
            characters: vec!["c1".into(), "c2".into()],
            groups: vec![],
        };
        apply_links(&db.pool, 1, &add).await.ok().unwrap();
        apply_links(&db.pool, 1, &add).await.ok().unwrap();
        assert_eq!(
            db.int("SELECT count(*) FROM tag_links").await,
            4,
            "adding twice changes nothing"
        );
        let remove = Links {
            action: "remove".into(),
            tags: vec![other.id.clone()],
            characters: vec!["c1".into()],
            groups: vec![],
        };
        apply_links(&db.pool, 1, &remove).await.ok().unwrap();
        assert_eq!(
            db.int("SELECT count(*) FROM tag_links WHERE character_id = 'c1'")
                .await,
            1
        );
        let clear = Links {
            action: "clear".into(),
            tags: vec![],
            characters: vec!["c2".into()],
            groups: vec![],
        };
        apply_links(&db.pool, 1, &clear).await.ok().unwrap();
        assert_eq!(
            db.int("SELECT count(*) FROM tag_links WHERE character_id = 'c2'")
                .await,
            0
        );
        let theirs = Links {
            action: "add".into(),
            tags: vec![fantasy.id.clone()],
            characters: vec!["cx".into()],
            groups: vec![],
        };
        assert!(
            apply_links(&db.pool, 1, &theirs).await.is_err(),
            "another person's character"
        );
        assert!(color_ok("#A0b1C2") && !color_ok("red") && !color_ok("#12345g"));
    }
}
