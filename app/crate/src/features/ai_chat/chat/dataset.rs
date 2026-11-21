// Nightly learning data: every finished turn that changed files, as the
// person asked it and what the model did (the turn's diff), marked accepted,
// or rejected when the person restored the folder to before it. Built at
// night while no Pi works (and on demand), one JSONL per user under
// `<data>/training/u<id>/turns.jsonl`, in the chat format fine-tuning tools
// read. When VESPER_TRAIN_CMD is set (e.g. a LoRA script for the local
// model), it runs after, with VESPER_DATASET naming the file.
// ponytail: vesper gathers and hands off; the training is the command's.

use std::path::{Path, PathBuf};

use axum::extract::State;
use axum::Json;
use serde_json::{json, Value};

use super::checkpoints::{changed_since, clip, list, store, Checkpoint, RESTORING};
use crate::api::ApiError;
use crate::core::auth::{AuthError, LOGIN_CLIENTS};
use crate::core::paths;
use crate::core::sessions::Caller;
use crate::state::AppState;

/// What one example carries of a turn's diff at most.
const DIFF_MAX: usize = 24 * 1024;

#[derive(Debug, PartialEq)]
pub struct Turn {
    pub from: Checkpoint,
    pub to: Checkpoint,
    pub rejected: bool,
}

/// The chat's finished turns (from a message's checkpoint to the next one's),
/// each rejected when a later restore went back to before it: the whole
/// folder to a checkpoint at or before the turn, or part of it to a point
/// inside the turn (a tool's change, some hunks).
pub fn turns(all: &[Checkpoint]) -> Vec<Turn> {
    let mut sorted = all.to_vec();
    sorted.sort_by_key(|c| c.at);
    let at_of = |id: &str| sorted.iter().find(|c| c.id == id).map(|c| c.at);
    let restores: Vec<(i64, i64, bool)> = sorted
        .iter()
        .filter_map(|c| {
            let rest = c.label.strip_prefix(RESTORING)?.trim();
            let (target, partly) = rest
                .strip_suffix(" partly")
                .map_or((rest, false), |t| (t, true));
            Some((c.at, at_of(target)?, partly))
        })
        .collect();
    let messages: Vec<&Checkpoint> = sorted
        .iter()
        .filter(|c| !c.label.starts_with(RESTORING) && !c.label.starts_with("tool "))
        .collect();
    messages
        .windows(2)
        .map(|pair| {
            let (from, to) = (pair[0], pair[1]);
            let rejected = restores.iter().any(|&(when, target, partly)| {
                when > from.at
                    && if partly {
                        target >= from.at && target < to.at
                    } else {
                        target <= from.at
                    }
            });
            Turn {
                from: from.clone(),
                to: to.clone(),
                rejected,
            }
        })
        .collect()
}

/// One example in the chat format (with its label and where it came from).
pub fn example(turn: &Turn, diff: &str, chat_id: &str) -> Value {
    json!({
        "messages": [{ "role": "user", "content": turn.from.label }, { "role": "assistant", "content": diff }],
        "label": if turn.rejected { "rejected" } else { "accepted" },
        "chat": chat_id,
        "at": turn.from.at,
    })
}

pub fn file_of(user_id: i64) -> PathBuf {
    paths::data_dir()
        .join("training")
        .join(format!("u{user_id}"))
        .join("turns.jsonl")
}

/// The user's dataset written again from every chat's checkpoints: (file, accepted, rejected).
pub async fn build(
    db: &sqlx::SqlitePool,
    user_id: i64,
) -> std::io::Result<(PathBuf, usize, usize)> {
    let chat_ids: Vec<String> = sqlx::query_scalar("SELECT id FROM chats WHERE user_id = ?")
        .bind(user_id)
        .fetch_all(db)
        .await
        .map_err(std::io::Error::other)?;
    let (mut lines, mut accepted, mut rejected) = (Vec::new(), 0, 0);
    for chat_id in chat_ids {
        let Ok(Some(folder)) =
            paths::workspace(db, &paths::data_dir(), user_id, Some(&chat_id)).await
        else {
            continue;
        };
        let Ok(all) = list(&store(), &folder, &chat_id).await else {
            continue;
        };
        for turn in turns(&all) {
            let Ok(mut diff) = changed_since(
                &store(),
                &folder,
                &chat_id,
                &turn.from.id,
                Some(&turn.to.id),
            )
            .await
            else {
                continue;
            };
            if diff.trim().is_empty() || turn.from.label.trim().is_empty() {
                continue;
            }
            clip(&mut diff, DIFF_MAX);
            if turn.rejected {
                rejected += 1
            } else {
                accepted += 1
            }
            lines.push(example(&turn, &diff, &chat_id).to_string());
        }
    }
    let file = file_of(user_id);
    std::fs::create_dir_all(file.parent().unwrap_or(Path::new(".")))?;
    std::fs::write(
        &file,
        lines.join("\n") + if lines.is_empty() { "" } else { "\n" },
    )?;
    Ok((file, accepted, rejected))
}

/// The trainer, when one is set: detached, its output in `train.log` next to the data.
pub fn hand_off(file: &Path) -> bool {
    let Ok(command) = std::env::var("VESPER_TRAIN_CMD") else {
        return false;
    };
    let log = file.with_file_name("train.log");
    let Ok(out) = std::fs::File::create(&log) else {
        return false;
    };
    let err = out.try_clone();
    let mut trainer = std::process::Command::new("sh");
    crate::core::process::hide_console_sync(&mut trainer);
    trainer
        .args(["-c", &command])
        .env("VESPER_DATASET", file)
        .stdout(out)
        .stderr(
            err.map(std::process::Stdio::from)
                .unwrap_or_else(|_| std::process::Stdio::null()),
        )
        .spawn()
        .is_ok()
}

/// Nightly: every user's dataset, then the trainer (the reaper calls it while no Pi works).
pub async fn nightly(db: &sqlx::SqlitePool) {
    let users: Vec<i64> = sqlx::query_scalar("SELECT id FROM users")
        .fetch_all(db)
        .await
        .unwrap_or_default();
    for user_id in users {
        match build(db, user_id).await {
            Ok((file, accepted, rejected)) if accepted + rejected > 0 => {
                let trained = hand_off(&file);
                tracing::info!(
                    user_id,
                    accepted,
                    rejected,
                    trained,
                    "learning data written"
                );
            }
            Ok(_) => {}
            Err(err) => tracing::warn!(user_id, %err, "learning data failed"),
        }
    }
}

/// The person's dataset built now: what it holds and where.
pub async fn build_route(
    State(state): State<AppState>,
    caller: Caller,
) -> Result<Json<Value>, ApiError> {
    if !LOGIN_CLIENTS.contains(&caller.client.as_str()) {
        return Err(AuthError::Forbidden.into());
    }
    let (file, accepted, rejected) = build(&state.db, caller.user_id)
        .await
        .map_err(ApiError::internal)?;
    Ok(Json(
        json!({ "file": file, "accepted": accepted, "rejected": rejected, "trainer": std::env::var("VESPER_TRAIN_CMD").is_ok() }),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cp(id: &str, at: i64, label: &str) -> Checkpoint {
        Checkpoint {
            id: id.into(),
            at,
            label: label.into(),
        }
    }

    #[test]
    fn turns_are_kept_or_rejected_by_later_restores() {
        let all = vec![
            cp("m1", 100, "add a footer"),
            cp("t1", 110, "tool call_1 footer.tsx"),
            cp("m2", 200, "make it blue"),
            cp("m3", 300, "and a clock"),
            cp("r1", 350, "before restoring m3"),
            cp("m4", 400, "try a dark footer"),
            cp("r2", 450, "before restoring t1 partly"),
            cp("m5", 500, "last one, never finished"),
        ];
        let got: Vec<(String, bool)> = turns(&all)
            .into_iter()
            .map(|t| (t.from.label, t.rejected))
            .collect();
        assert_eq!(got, vec![
            ("add a footer".to_string(), true),
            ("make it blue".to_string(), false),
            ("and a clock".to_string(), true),
            ("try a dark footer".to_string(), false),
        ], "m1: a tool's change in it was put back; m3: the folder went back to before it; m5 is not finished");
        let one = example(&turns(&all)[1], "+blue", "c1");
        assert_eq!(one["label"], "accepted");
        assert_eq!(one["messages"][0]["content"], "make it blue");
        assert_eq!(one["messages"][1]["content"], "+blue");
    }
}
