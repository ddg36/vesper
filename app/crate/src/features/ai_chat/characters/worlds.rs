// Lorebooks (World Info): a world's entries and which of them wake up for a
// turn. An entry wakes when one of its keys is in the last messages (its
// world's scan depth), its secondary keys agree (AND any / AND all / NOT any /
// NOT all), and its probability roll passes; a constant one always does. A
// recursive world lets woken entries wake others. Each world spends at most
// its budget (characters of content): constants first, then by order.
// Routes: /api/ai-chat/worlds/:id/entries (add), …/entries/order (reorder),
// …/entries/:entry (patch, delete).

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::Json;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::SqlitePool;

use super::fields;
use super::only_the_app;
use crate::api::ApiError;
use crate::core::now_ms;
use crate::core::sessions::Caller;
use crate::state::AppState;

const ENTRIES_MAX: usize = 5000;
/// Woken entries may wake others this many times over.
const RECURSION_STEPS: usize = 3;

#[derive(Serialize, sqlx::FromRow, Debug)]
pub struct Entry {
    pub id: String,
    pub position: i64,
    pub data: sqlx::types::Json<Value>,
    pub created_at: i64,
    pub updated_at: i64,
}

pub async fn entries(db: &SqlitePool, world_id: &str) -> Result<Vec<Entry>, sqlx::Error> {
    sqlx::query_as("SELECT id, position, data, created_at, updated_at FROM world_entries WHERE world_id = ? ORDER BY position, created_at").bind(world_id).fetch_all(db).await
}

async fn theirs(db: &SqlitePool, user_id: i64, world_id: &str) -> Result<(), ApiError> {
    let row: Option<(i64,)> = sqlx::query_as("SELECT 1 FROM worlds WHERE id = ? AND user_id = ?")
        .bind(world_id)
        .bind(user_id)
        .fetch_optional(db)
        .await?;
    row.map(drop)
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "world.not_found"))
}

fn bad(detail: String) -> ApiError {
    ApiError::new(StatusCode::BAD_REQUEST, format!("world.{detail}"))
}

#[derive(Deserialize)]
pub struct NewEntries {
    entries: Vec<Value>,
}

/// Adds entries at the end (one, or a whole imported lorebook at once).
pub async fn add_entries(
    db: &SqlitePool,
    user_id: i64,
    world_id: &str,
    list: &[Value],
) -> Result<Vec<Entry>, ApiError> {
    theirs(db, user_id, world_id).await?;
    let (count,): (i64,) = sqlx::query_as("SELECT count(*) FROM world_entries WHERE world_id = ?")
        .bind(world_id)
        .fetch_one(db)
        .await?;
    if count as usize + list.len() > ENTRIES_MAX {
        return Err(bad("too_many_entries".into()));
    }
    let cleaned = list
        .iter()
        .map(|e| fields::clean(fields::ENTRY, e).map_err(bad))
        .collect::<Result<Vec<_>, _>>()?;
    let now = now_ms();
    let mut tx = db.begin().await?;
    for (i, data) in cleaned.iter().enumerate() {
        sqlx::query("INSERT INTO world_entries (id, world_id, position, data, created_at, updated_at) VALUES (?, ?, ?, json_patch('{}', ?), ?, ?)")
            .bind(uuid::Uuid::new_v4().to_string()).bind(world_id).bind(count + i as i64).bind(data.to_string()).bind(now).bind(now)
            .execute(&mut *tx)
            .await?;
    }
    sqlx::query("UPDATE worlds SET updated_at = ? WHERE id = ?")
        .bind(now)
        .bind(world_id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    let all = entries(db, world_id).await?;
    let skip = all.len().saturating_sub(cleaned.len());
    Ok(all.into_iter().skip(skip).collect())
}

pub async fn add(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
    Json(body): Json<NewEntries>,
) -> Result<Json<Vec<Entry>>, ApiError> {
    only_the_app(&caller)?;
    let added = add_entries(&state.db, caller.user_id, &id, &body.entries).await?;
    state.hub.publish(
        caller.user_id,
        json!({ "type": "characters_changed", "kind": "world", "id": id }),
    );
    Ok(Json(added))
}

#[derive(Deserialize)]
pub struct EntryPatch {
    data: Value,
}

pub async fn update(
    State(state): State<AppState>,
    caller: Caller,
    Path((id, entry)): Path<(String, String)>,
    Json(body): Json<EntryPatch>,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    theirs(&state.db, caller.user_id, &id).await?;
    let data = fields::clean(fields::ENTRY, &body.data).map_err(bad)?;
    let row: Option<(sqlx::types::Json<Value>,)> = sqlx::query_as("UPDATE world_entries SET data = json_patch(data, ?), updated_at = ? WHERE id = ? AND world_id = ? RETURNING data")
        .bind(data.to_string()).bind(now_ms()).bind(&entry).bind(&id)
        .fetch_optional(&state.db)
        .await?;
    let (data,) =
        row.ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "world.entry_not_found"))?;
    state.hub.publish(
        caller.user_id,
        json!({ "type": "characters_changed", "kind": "world", "id": id }),
    );
    Ok(Json(json!({ "id": entry, "data": data.0 })))
}

pub async fn remove(
    State(state): State<AppState>,
    caller: Caller,
    Path((id, entry)): Path<(String, String)>,
) -> Result<StatusCode, ApiError> {
    only_the_app(&caller)?;
    theirs(&state.db, caller.user_id, &id).await?;
    let gone = sqlx::query("DELETE FROM world_entries WHERE id = ? AND world_id = ?")
        .bind(&entry)
        .bind(&id)
        .execute(&state.db)
        .await?
        .rows_affected();
    if gone == 0 {
        return Err(ApiError::new(
            StatusCode::NOT_FOUND,
            "world.entry_not_found",
        ));
    }
    state.hub.publish(
        caller.user_id,
        json!({ "type": "characters_changed", "kind": "world", "id": id }),
    );
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
pub struct Order {
    ids: Vec<String>,
}

/// The entries in this order (the ones not named keep theirs, after).
pub async fn reorder(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
    Json(body): Json<Order>,
) -> Result<StatusCode, ApiError> {
    only_the_app(&caller)?;
    theirs(&state.db, caller.user_id, &id).await?;
    let mut tx = state.db.begin().await?;
    for (i, entry) in body.ids.iter().enumerate() {
        sqlx::query("UPDATE world_entries SET position = ? WHERE id = ? AND world_id = ?")
            .bind(i as i64)
            .bind(entry)
            .bind(&id)
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    state.hub.publish(
        caller.user_id,
        json!({ "type": "characters_changed", "kind": "world", "id": id }),
    );
    Ok(StatusCode::NO_CONTENT)
}

/// A world's scan settings (data.scan_depth / budget / recursive, with defaults).
#[derive(Clone, Copy, Debug)]
pub struct Scan {
    pub depth: usize,
    pub budget: usize,
    pub recursive: bool,
}

impl Scan {
    pub fn of(data: &Value) -> Self {
        Scan {
            depth: data["scan_depth"].as_u64().unwrap_or(4) as usize,
            budget: data["budget"].as_u64().unwrap_or(8000) as usize,
            recursive: data["recursive"].as_bool().unwrap_or(false),
        }
    }
}

/// A woken entry, ready for the prompt.
#[derive(Debug, Clone, PartialEq)]
pub struct Woken {
    pub position: String,
    pub depth: u32,
    pub role: String,
    pub order: i64,
    pub content: String,
}

/// `/pattern/flags` is a regex (flags i, m, s, x); anything else is plain text.
fn regex_key(key: &str) -> Option<regex::Regex> {
    let rest = key.strip_prefix('/')?;
    let end = rest.rfind('/')?;
    let (pattern, flags) = (&rest[..end], &rest[end + 1..]);
    if pattern.is_empty() || !flags.chars().all(|f| "imsxgu".contains(f)) {
        return None;
    }
    let inline: String = flags.chars().filter(|f| "imsx".contains(*f)).collect();
    let full = if inline.is_empty() {
        pattern.to_owned()
    } else {
        format!("(?{inline}){pattern}")
    };
    regex::RegexBuilder::new(&full)
        .size_limit(1 << 20)
        .build()
        .ok()
}

/// `key` in `text` (`lower` = text lowercased once, for case-insensitive keys).
pub fn key_in(key: &str, text: &str, lower: &str, case_sensitive: bool, whole_words: bool) -> bool {
    if let Some(re) = regex_key(key) {
        return re.is_match(text);
    }
    let key = key.trim();
    if key.is_empty() {
        return false;
    }
    let (needle, hay) = if case_sensitive {
        (key.to_owned(), text)
    } else {
        (key.to_lowercase(), lower)
    };
    if !whole_words {
        return hay.contains(&needle);
    }
    let word = |c: Option<char>| c.is_some_and(|c| c.is_alphanumeric() || c == '_');
    hay.match_indices(&needle).any(|(at, m)| {
        !word(hay[..at].chars().next_back()) && !word(hay[at + m.len()..].chars().next())
    })
}

fn strings(v: &Value) -> Vec<&str> {
    v.as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .filter(|s| !s.trim().is_empty())
        .collect()
}

/// The entry's keys agree with `text` (primary keys, then secondary keys by its logic).
fn matches(entry: &Value, text: &str, lower: &str) -> bool {
    let case = entry["case_sensitive"].as_bool().unwrap_or(false);
    let whole = entry["whole_words"].as_bool().unwrap_or(true);
    let found = |k: &str| key_in(k, text, lower, case, whole);
    if !strings(&entry["keys"]).into_iter().any(found) {
        return false;
    }
    let secondary = strings(&entry["secondary_keys"]);
    if secondary.is_empty() {
        return true;
    }
    let hits = secondary.iter().filter(|k| found(k)).count();
    match entry["logic"].as_str().unwrap_or("and_any") {
        "and_all" => hits == secondary.len(),
        "not_any" => hits == 0,
        "not_all" => hits < secondary.len(),
        _ => hits > 0,
    }
}

/// The entries of every world that wake for these messages (newest last),
/// in insertion order (lowest `order` first). `roll` gives 0..100 for an
/// entry's probability.
pub fn wake(
    worlds: &[(Scan, Vec<Value>)],
    recent: &[String],
    roll: &mut dyn FnMut() -> u32,
) -> Vec<Woken> {
    let mut all = vec![];
    for (scan, list) in worlds {
        let live: Vec<&Value> = list
            .iter()
            .filter(|e| {
                e["enabled"].as_bool().unwrap_or(true)
                    && !e["content"].as_str().unwrap_or("").trim().is_empty()
            })
            .collect();
        let mut text = recent[recent.len().saturating_sub(scan.depth)..].join("\n");
        let mut woken: Vec<usize> = vec![];
        for step in 0..=RECURSION_STEPS {
            let lower = text.to_lowercase();
            let new: Vec<usize> = live
                .iter()
                .enumerate()
                .filter(|(i, e)| {
                    !woken.contains(i)
                        && (e["constant"].as_bool().unwrap_or(false) || matches(e, &text, &lower))
                })
                .map(|(i, _)| i)
                .collect();
            let passed: Vec<usize> = new
                .into_iter()
                .filter(|i| live[*i]["probability"].as_u64().unwrap_or(100) as u32 > roll())
                .collect();
            if passed.is_empty() {
                break;
            }
            for i in &passed {
                text.push('\n');
                text.push_str(live[*i]["content"].as_str().unwrap_or(""));
            }
            woken.extend(passed);
            if !scan.recursive || step == RECURSION_STEPS {
                break;
            }
        }
        let order = |e: &Value| e["order"].as_i64().unwrap_or(100);
        // The budget goes to constants first, then to the highest order.
        woken.sort_by_key(|i| {
            (
                !live[*i]["constant"].as_bool().unwrap_or(false),
                -order(live[*i]),
            )
        });
        let mut spent = 0;
        for i in woken {
            let e = live[i];
            let content = e["content"].as_str().unwrap_or("").trim().to_owned();
            let size = content.chars().count();
            if scan.budget > 0 && spent + size > scan.budget {
                continue;
            }
            spent += size;
            all.push(Woken {
                position: e["position"].as_str().unwrap_or("after_char").to_owned(),
                depth: e["depth"].as_u64().unwrap_or(4) as u32,
                role: e["role"].as_str().unwrap_or("system").to_owned(),
                order: order(e),
                content,
            });
        }
    }
    all.sort_by_key(|w| w.order);
    all
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scan(depth: usize) -> Scan {
        Scan {
            depth,
            budget: 0,
            recursive: false,
        }
    }

    #[test]
    fn keys_match_as_words_unless_told_otherwise() {
        let text = "Misaka Mikoto smiled. The railgun fired.";
        let lower = text.to_lowercase();
        assert!(key_in("misaka", text, &lower, false, true));
        assert!(
            !key_in("Misa", text, &lower, false, true),
            "a part of a word is not the word"
        );
        assert!(
            key_in("Misa", text, &lower, false, false),
            "unless whole words is off"
        );
        assert!(
            !key_in("misaka", text, &lower, true, true),
            "case sensitive"
        );
        assert!(
            key_in("/rail\\w+/i", text, &lower, true, true),
            "a regex key"
        );
        assert!(
            key_in("Mikoto smiled", text, &lower, false, true),
            "several words"
        );
        assert!(!key_in("  ", text, &lower, false, true));
        let accents = "La niña llegó al castillo";
        assert!(
            key_in("niña", accents, &accents.to_lowercase(), false, true),
            "unicode words"
        );
        assert!(!key_in(
            "niñ",
            accents,
            &accents.to_lowercase(),
            false,
            true
        ));
    }

    #[test]
    fn entries_wake_by_keys_logic_depth_and_budget() {
        let entries = vec![
            json!({ "keys": ["castle"], "content": "The castle has seven towers.", "order": 10 }),
            json!({ "keys": ["dragon"], "secondary_keys": ["fire", "ice"], "logic": "and_all", "content": "Dragons breathe both.", "order": 5 }),
            json!({ "keys": ["dragon"], "secondary_keys": ["ice"], "logic": "not_any", "content": "A fire dragon.", "order": 6 }),
            json!({ "constant": true, "content": "Magic is rare.", "order": 1 }),
            json!({ "keys": ["castle"], "content": "Disabled.", "enabled": false }),
            json!({ "keys": ["old"], "content": "Too far back." }),
        ];
        let recent = vec![
            "an old tale".to_owned(),
            "the castle".to_owned(),
            "a dragon with fire".to_owned(),
        ];
        let woken = wake(&[(scan(2), entries.clone())], &recent, &mut || 0);
        let texts: Vec<&str> = woken.iter().map(|w| w.content.as_str()).collect();
        assert_eq!(
            texts,
            vec![
                "Magic is rare.",
                "A fire dragon.",
                "The castle has seven towers."
            ],
            "by order; not_any passes, and_all fails, depth 2 misses 'old'"
        );

        let mut never = || 100;
        let chancy = vec![json!({ "keys": ["castle"], "content": "Rare.", "probability": 50 })];
        assert!(
            wake(&[(scan(4), chancy)], &recent, &mut never).is_empty(),
            "a failed roll"
        );

        let tight = Scan {
            depth: 4,
            budget: 20,
            recursive: false,
        };
        let woken = wake(&[(tight, entries)], &recent, &mut || 0);
        assert_eq!(
            woken.iter().map(|w| w.content.as_str()).collect::<Vec<_>>(),
            vec!["Magic is rare."],
            "the constant first, the rest past the budget"
        );
    }

    #[test]
    fn a_recursive_world_lets_entries_wake_entries() {
        let entries = vec![
            json!({ "keys": ["Seraphina"], "content": "Seraphina guards the Eldoria forest." }),
            json!({ "keys": ["Eldoria"], "content": "Eldoria is ancient." }),
        ];
        let recent = vec!["Hello Seraphina".to_owned()];
        assert_eq!(
            wake(&[(scan(4), entries.clone())], &recent, &mut || 0).len(),
            1
        );
        let deep = Scan {
            depth: 4,
            budget: 0,
            recursive: true,
        };
        assert_eq!(wake(&[(deep, entries)], &recent, &mut || 0).len(), 2);
    }
}
