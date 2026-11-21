// Missions: the chat grid's Mission Control. An objective split into steps,
// each step for one of the person's chats, with its status and what came of
// it. One row per mission, its steps a JSON list (only the person's app
// writes them). Routes: /api/ai-chat/missions (list, create) and
// /api/ai-chat/missions/:id (update, delete).

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::Json;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::SqlitePool;

use crate::api::ApiError;
use crate::core::auth::{AuthError, LOGIN_CLIENTS};
use crate::core::sessions::Caller;
use crate::core::{now_ms, truncate_chars};
use crate::state::AppState;

const STEPS_MAX: usize = 50;
const STATUSES: [&str; 4] = ["todo", "doing", "done", "blocked"];
const COLUMNS: &str = "id, title, objective, steps, created_at, updated_at";

#[derive(Serialize, sqlx::FromRow, Debug)]
pub struct Mission {
    id: String,
    title: String,
    objective: String,
    steps: sqlx::types::Json<Value>,
    created_at: i64,
    updated_at: i64,
}

#[derive(Deserialize, Default)]
pub struct MissionBody {
    title: Option<String>,
    objective: Option<String>,
    steps: Option<Value>,
}

/// Steps as they are kept: at most 50, each {id, title, chat_id, status, result}
/// with a known status; long text is cut, anything else is dropped.
pub fn clean_steps(steps: &Value) -> Result<Value, &'static str> {
    let list = steps.as_array().ok_or("mission.bad_steps")?;
    if list.len() > STEPS_MAX {
        return Err("mission.too_many_steps");
    }
    list.iter()
        .map(|s| {
            let text = |k: &str, max: usize| truncate_chars(s[k].as_str().unwrap_or_default(), max);
            let status = s["status"].as_str().unwrap_or("todo");
            if !STATUSES.contains(&status) || s["id"].as_str().is_none_or(str::is_empty) {
                return Err("mission.bad_steps");
            }
            Ok(json!({
                "id": text("id", 64),
                "title": text("title", 2000),
                "chat_id": s["chat_id"].as_str().map(|c| truncate_chars(c, 64)),
                "status": status,
                "result": text("result", 20000),
            }))
        })
        .collect::<Result<Vec<_>, _>>()
        .map(Value::Array)
}

fn only_the_app(caller: &Caller) -> Result<(), ApiError> {
    if LOGIN_CLIENTS.contains(&caller.client.as_str()) {
        Ok(())
    } else {
        Err(AuthError::Forbidden.into())
    }
}

pub async fn list_missions(db: &SqlitePool, user_id: i64) -> Result<Vec<Mission>, sqlx::Error> {
    sqlx::query_as(&format!(
        "SELECT {COLUMNS} FROM missions WHERE user_id = ? ORDER BY updated_at DESC LIMIT 50"
    ))
    .bind(user_id)
    .fetch_all(db)
    .await
}

pub async fn create_mission(
    db: &SqlitePool,
    user_id: i64,
    title: &str,
    objective: &str,
) -> Result<Mission, sqlx::Error> {
    let now = now_ms();
    sqlx::query_as(&format!("INSERT INTO missions (id, user_id, title, objective, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING {COLUMNS}"))
        .bind(uuid::Uuid::new_v4().to_string()).bind(user_id).bind(truncate_chars(title.trim(), 200)).bind(truncate_chars(objective, 20000)).bind(now).bind(now)
        .fetch_one(db).await
}

/// What the body names changes; the rest stays. None when it is not the person's.
pub async fn update_mission(
    db: &SqlitePool,
    user_id: i64,
    id: &str,
    body: &MissionBody,
) -> Result<Option<Mission>, ApiError> {
    let steps = match &body.steps {
        Some(s) => Some(
            clean_steps(s)
                .map_err(|code| ApiError::new(StatusCode::BAD_REQUEST, code))?
                .to_string(),
        ),
        None => None,
    };
    Ok(sqlx::query_as(&format!(
        "UPDATE missions SET title = COALESCE(?, title), objective = COALESCE(?, objective), steps = COALESCE(?, steps), updated_at = ?
         WHERE id = ? AND user_id = ? RETURNING {COLUMNS}"
    ))
    .bind(body.title.as_deref().map(|t| truncate_chars(t.trim(), 200)))
    .bind(body.objective.as_deref().map(|o| truncate_chars(o, 20000)))
    .bind(steps)
    .bind(now_ms())
    .bind(id)
    .bind(user_id)
    .fetch_optional(db)
    .await?)
}

pub async fn list(
    State(state): State<AppState>,
    caller: Caller,
) -> Result<Json<Vec<Mission>>, ApiError> {
    only_the_app(&caller)?;
    Ok(Json(list_missions(&state.db, caller.user_id).await?))
}

pub async fn create(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<MissionBody>,
) -> Result<Json<Mission>, ApiError> {
    only_the_app(&caller)?;
    Ok(Json(
        create_mission(
            &state.db,
            caller.user_id,
            body.title.as_deref().unwrap_or_default(),
            body.objective.as_deref().unwrap_or_default(),
        )
        .await?,
    ))
}

pub async fn update(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
    Json(body): Json<MissionBody>,
) -> Result<Json<Mission>, ApiError> {
    only_the_app(&caller)?;
    update_mission(&state.db, caller.user_id, &id, &body)
        .await?
        .map(Json)
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "mission.not_found"))
}

pub async fn remove(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
    only_the_app(&caller)?;
    let gone = sqlx::query("DELETE FROM missions WHERE id = ? AND user_id = ?")
        .bind(&id)
        .bind(caller.user_id)
        .execute(&state.db)
        .await?
        .rows_affected();
    if gone == 0 {
        Err(ApiError::new(StatusCode::NOT_FOUND, "mission.not_found"))
    } else {
        Ok(StatusCode::NO_CONTENT)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::testing::TestDb;

    #[test]
    fn steps_are_checked_and_trimmed() {
        let ok = clean_steps(&json!([{ "id": "s1", "title": "Write the parser", "chat_id": "c1", "status": "doing", "extra": 1 }])).unwrap();
        assert_eq!(
            ok,
            json!([{ "id": "s1", "title": "Write the parser", "chat_id": "c1", "status": "doing", "result": "" }]),
            "unknown fields go, result defaults"
        );
        assert_eq!(
            clean_steps(&json!([{ "id": "s1", "status": "flying" }])),
            Err("mission.bad_steps")
        );
        assert_eq!(
            clean_steps(&json!([{ "title": "no id" }])),
            Err("mission.bad_steps")
        );
        assert_eq!(clean_steps(&json!({})), Err("mission.bad_steps"));
        assert_eq!(
            clean_steps(&Value::Array(vec![json!({ "id": "x" }); 51])),
            Err("mission.too_many_steps")
        );
    }

    #[tokio::test]
    async fn a_mission_belongs_to_its_person() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0), (2, 'b', 0)")
            .await;
        let m = create_mission(&db.pool, 1, "  Port UML  ", "Bring the UML studio")
            .await
            .unwrap();
        assert_eq!(m.title, "Port UML");
        let body = MissionBody {
            steps: Some(json!([{ "id": "s1", "title": "Engine", "status": "todo" }])),
            ..Default::default()
        };
        let m = update_mission(&db.pool, 1, &m.id, &body)
            .await
            .ok()
            .flatten()
            .expect("updated");
        assert_eq!(m.steps.0[0]["title"], "Engine");
        assert_eq!(
            m.objective, "Bring the UML studio",
            "what the body does not name stays"
        );
        assert!(
            update_mission(&db.pool, 2, &m.id, &body)
                .await
                .ok()
                .flatten()
                .is_none(),
            "another person's mission is not found"
        );
        assert_eq!(list_missions(&db.pool, 2).await.unwrap().len(), 0);
        assert_eq!(list_missions(&db.pool, 1).await.unwrap().len(), 1);
    }
}
