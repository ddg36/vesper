// Model duel: one ask, 2–3 models (or one, a sandbox), each in its own git worktree of the
// chat's repository (`<data>/duels/<duel>/<n>`, the folder as it is now:
// uncommitted changes and untracked files included, node_modules / .venv
// linked, never copied). Each contestant is a chat of its own; the person
// compares what each one changed and applies the winner to the real folder
// (a checkpoint first, so it can be undone), then the worktrees go.
// Routes: POST /ai-chat/chats/:id/duel (start from that chat),
// GET /ai-chat/chats/:id/duel (a contestant: every contestant's diff),
// POST /ai-chat/chats/:id/duel/finish (a contestant: apply it or not, end).

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use axum::extract::{Path as UrlPath, State};
use axum::http::StatusCode;
use axum::Json;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::io::AsyncWriteExt;
use tokio::process::Command;

use super::checkpoints::{clip, folder, now_ms, snapshot, store};
use crate::api::ApiError;
use crate::core::auth::{AuthError, LOGIN_CLIENTS};
use crate::core::chats::{self, ChatPatch};
use crate::core::paths;
use crate::core::sessions::Caller;
use crate::state::AppState;

const GIT_TIMEOUT: Duration = Duration::from_secs(120);
const MAX_CONTESTANTS: usize = 3;
/// What the comparison shows of each diff.
const SHOWN_MAX: usize = 96 * 1024;
/// Untracked files bigger than this stay out of the worktrees.
const COPY_MAX: u64 = 20 * 1024 * 1024;
/// Linked into every worktree, never part of a contestant's change.
const LINKED: [&str; 3] = ["node_modules", ".venv", "venv"];
const KEEP_OUT: [&str; 4] = [
    ".",
    ":(exclude,glob)**/node_modules",
    ":(exclude,glob)**/.venv",
    ":(exclude,glob)**/venv",
];

pub fn duels_root() -> PathBuf {
    paths::data_dir().join("duels")
}

async fn git(dir: &Path, args: &[&str], input: Option<&[u8]>) -> Result<String, String> {
    let mut command = Command::new("git");
    crate::core::process::hide_console(&mut command);
    let mut child = command
        .arg("-C")
        .arg(dir)
        .args(args)
        .stdin(if input.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| e.to_string())?;
    if let (Some(bytes), Some(mut stdin)) = (input, child.stdin.take()) {
        stdin.write_all(bytes).await.map_err(|e| e.to_string())?;
    }
    let out = tokio::time::timeout(GIT_TIMEOUT, child.wait_with_output())
        .await
        .map_err(|_| "git timed out".to_string())?
        .map_err(|e| e.to_string())?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

/// Where a duel came from, kept in its folder.
#[derive(Serialize, Deserialize, Clone)]
pub struct Origin {
    /// The repository's top folder, and the chat's folder inside it.
    pub top: PathBuf,
    pub rel: PathBuf,
    pub chat_id: String,
}

/// `count` worktrees of `top` as it is now, in `duel/1..=count`.
pub async fn open_worktrees(top: &Path, duel: &Path, count: usize) -> Result<Vec<PathBuf>, String> {
    let stash = git(top, &["stash", "create"], None).await?;
    let base = if stash.trim().is_empty() {
        "HEAD".to_string()
    } else {
        stash.trim().to_string()
    };
    let untracked = git(
        top,
        &["ls-files", "--others", "--exclude-standard", "-z"],
        None,
    )
    .await?;
    let ignored = git(
        top,
        &[
            "ls-files",
            "--others",
            "--ignored",
            "--exclude-standard",
            "--directory",
            "-z",
        ],
        None,
    )
    .await?;
    let links: Vec<&str> = ignored
        .split('\0')
        .map(|p| p.trim_end_matches('/'))
        .filter(|p| {
            Path::new(p)
                .file_name()
                .is_some_and(|n| LINKED.iter().any(|l| n == *l))
        })
        .collect();
    let mut made = Vec::new();
    for n in 1..=count {
        let tree = duel.join(n.to_string());
        git(
            top,
            &[
                "worktree",
                "add",
                "--detach",
                &tree.to_string_lossy(),
                &base,
            ],
            None,
        )
        .await?;
        for file in untracked.split('\0').filter(|f| !f.is_empty()) {
            let (from, to) = (top.join(file), tree.join(file));
            if from
                .metadata()
                .is_ok_and(|m| m.is_file() && m.len() <= COPY_MAX)
            {
                let _ = std::fs::create_dir_all(to.parent().unwrap_or(&tree));
                let _ = std::fs::copy(&from, &to);
            }
        }
        for link in &links {
            let to = tree.join(link);
            let _ = std::fs::create_dir_all(to.parent().unwrap_or(&tree));
            #[cfg(unix)]
            let _ = std::os::unix::fs::symlink(top.join(link), &to);
        }
        stage(&tree).await?;
        git(
            &tree,
            &[
                "-c",
                "user.name=vesper",
                "-c",
                "user.email=vesper@localhost",
                "commit",
                "-q",
                "--no-verify",
                "--allow-empty",
                "-m",
                "duel base",
            ],
            None,
        )
        .await?;
        made.push(tree);
    }
    Ok(made)
}

async fn stage(tree: &Path) -> Result<String, String> {
    let mut args = vec!["add", "-A", "--"];
    args.extend(KEEP_OUT);
    git(tree, &args, None).await
}

/// What a contestant changed since its worktree was made (`binary`: whole, to apply).
pub async fn changed(tree: &Path, binary: bool) -> Result<String, String> {
    stage(tree).await?;
    let mut args = vec![
        "diff",
        "--cached",
        "--no-color",
        "--no-ext-diff",
        "--no-renames",
    ];
    if binary {
        args.push("--binary");
    }
    args.extend(["HEAD", "--"]);
    args.extend(KEEP_OUT);
    git(tree, &args, None).await
}

/// A contestant's change put on the real repository.
pub async fn apply(top: &Path, patch: &str) -> Result<(), String> {
    if patch.trim().is_empty() {
        return Ok(());
    }
    git(
        top,
        &["apply", "--whitespace=nowarn", "-"],
        Some(patch.as_bytes()),
    )
    .await
    .map(|_| ())
}

/// The duel's worktrees gone, from the repository and the disk.
pub async fn close(top: &Path, duel: &Path) {
    for entry in std::fs::read_dir(duel).into_iter().flatten().flatten() {
        if entry.path().is_dir() {
            let _ = git(
                top,
                &[
                    "worktree",
                    "remove",
                    "--force",
                    &entry.path().to_string_lossy(),
                ],
                None,
            )
            .await;
        }
    }
    let _ = std::fs::remove_dir_all(duel);
    let _ = git(top, &["worktree", "prune"], None).await;
}

fn origin(duel: &Path) -> Option<Origin> {
    serde_json::from_slice(&std::fs::read(duel.join("origin.json")).ok()?).ok()
}

/// The duel a contestant's folder belongs to: its folder, its origin and the contestant's worktree.
fn duel_of(folder: &Path) -> Result<(PathBuf, Origin, PathBuf), ApiError> {
    let missing = || ApiError::new(StatusCode::NOT_FOUND, "duel.not_found");
    let root = duels_root().canonicalize().map_err(|_| missing())?;
    let mut parts = folder
        .strip_prefix(&root)
        .map_err(|_| missing())?
        .components();
    let duel = root.join(parts.next().ok_or_else(missing)?);
    let tree = duel.join(parts.next().ok_or_else(missing)?);
    let from = origin(&duel).ok_or_else(missing)?;
    Ok((duel, from, tree))
}

#[derive(Deserialize)]
pub struct Start {
    /// One per contestant: the model each one will use (its chat's title).
    models: Vec<String>,
    /// One contestant, no rival: a turn tried aside, applied only when it is good.
    #[serde(default)]
    sandbox: bool,
    /// On vesper's own code (its source repository) instead of the chat's folder.
    #[serde(default)]
    vesper: bool,
}

/// Vesper's own source repository, when this build can see it (a dev build, or the app on the machine that built it).
pub fn vesper_source() -> Option<PathBuf> {
    let repo = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()?
        .parent()?
        .to_path_buf();
    repo.join(".git").exists().then_some(repo)
}

pub async fn self_route(caller: Caller) -> Result<Json<Value>, ApiError> {
    if !LOGIN_CLIENTS.contains(&caller.client.as_str()) {
        return Err(AuthError::Forbidden.into());
    }
    Ok(Json(json!({ "folder": vesper_source() })))
}

pub async fn start_route(
    State(state): State<AppState>,
    caller: Caller,
    UrlPath(id): UrlPath<String>,
    Json(body): Json<Start>,
) -> Result<Json<Value>, ApiError> {
    if !LOGIN_CLIENTS.contains(&caller.client.as_str()) {
        return Err(AuthError::Forbidden.into());
    }
    let wanted = if body.sandbox {
        1..=1
    } else {
        2..=MAX_CONTESTANTS
    };
    if !wanted.contains(&body.models.len()) {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "duel.bad_count"));
    }
    // On vesper itself, the change comes back to a chat of its own (its checkpoints undo it).
    let (id, dir) = if body.vesper {
        let source = vesper_source()
            .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "duel.no_source"))?;
        let chat = chats::create(&state.db, caller.user_id, "Vesper").await?;
        chats::update(
            &state.db,
            caller.user_id,
            &chat.id,
            &ChatPatch {
                workspace: Some(source.display().to_string()),
                ..Default::default()
            },
        )
        .await?;
        (chat.id, source)
    } else {
        let dir = folder(&state, &caller, &id).await?;
        (id, dir)
    };
    let top = PathBuf::from(
        git(&dir, &["rev-parse", "--show-toplevel"], None)
            .await
            .map_err(|_| ApiError::new(StatusCode::CONFLICT, "duel.not_git"))?
            .trim(),
    );
    let rel = dir
        .strip_prefix(&top)
        .unwrap_or(Path::new(""))
        .to_path_buf();
    let duel = duels_root().join(format!(
        "{}-{}",
        id.chars().take(8).collect::<String>(),
        now_ms()
    ));
    std::fs::create_dir_all(&duel).map_err(ApiError::internal)?;
    let from = Origin {
        top: top.clone(),
        rel: rel.clone(),
        chat_id: id.clone(),
    };
    std::fs::write(
        duel.join("origin.json"),
        serde_json::to_vec(&from).map_err(ApiError::internal)?,
    )
    .map_err(ApiError::internal)?;
    let trees = match open_worktrees(&top, &duel, body.models.len()).await {
        Ok(trees) => trees,
        Err(e) => {
            close(&top, &duel).await;
            return Err(ApiError::new(
                StatusCode::CONFLICT,
                format!("duel.failed: {e}"),
            ));
        }
    };
    let mut contestants = Vec::new();
    for (tree, model) in trees.iter().zip(&body.models) {
        let title: String = format!("{} {model}", if body.sandbox { "🧪" } else { "⚔" })
            .chars()
            .take(80)
            .collect();
        let chat = chats::create(&state.db, caller.user_id, &title).await?;
        let folder = tree
            .join(&rel)
            .canonicalize()
            .map_err(ApiError::internal)?
            .display()
            .to_string();
        chats::update(
            &state.db,
            caller.user_id,
            &chat.id,
            &ChatPatch {
                workspace: Some(folder.clone()),
                ..Default::default()
            },
        )
        .await?;
        contestants.push(json!({ "chat_id": chat.id, "model": model, "folder": folder }));
    }
    state
        .hub
        .publish(caller.user_id, json!({ "type": "chats_changed" }));
    Ok(Json(
        json!({ "origin_chat": id, "contestants": contestants }),
    ))
}

/// The duel's contestants: each one's chat and what it changed.
pub async fn compare_route(
    State(state): State<AppState>,
    caller: Caller,
    UrlPath(id): UrlPath<String>,
) -> Result<Json<Value>, ApiError> {
    let dir = folder(&state, &caller, &id).await?;
    let (duel, from, _) = duel_of(&dir)?;
    let mut trees: Vec<PathBuf> = std::fs::read_dir(&duel)
        .map_err(ApiError::internal)?
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_dir())
        .collect();
    trees.sort();
    let mut out = Vec::new();
    for tree in trees {
        let folder = tree
            .join(&from.rel)
            .canonicalize()
            .unwrap_or_else(|_| tree.join(&from.rel))
            .display()
            .to_string();
        let chat: Option<(String, String)> = sqlx::query_as("SELECT id, title FROM chats WHERE user_id = ? AND workspace = ? AND archived_at IS NULL")
            .bind(caller.user_id)
            .bind(&folder)
            .fetch_optional(&state.db)
            .await?;
        let Some((chat_id, title)) = chat else {
            continue;
        };
        let mut diff = changed(&tree, false)
            .await
            .map_err(|e| ApiError::new(StatusCode::CONFLICT, format!("duel.failed: {e}")))?;
        clip(&mut diff, SHOWN_MAX);
        out.push(json!({ "chat_id": chat_id, "title": title, "diff": diff }));
    }
    Ok(Json(
        json!({ "origin_chat": from.chat_id, "contestants": out }),
    ))
}

#[derive(Deserialize)]
pub struct Finish {
    apply: bool,
}

/// The duel ends: this contestant's change goes on the real folder (when
/// `apply`), the worktrees go, every contestant's chat is archived.
pub async fn finish_route(
    State(state): State<AppState>,
    caller: Caller,
    UrlPath(id): UrlPath<String>,
    Json(body): Json<Finish>,
) -> Result<Json<Value>, ApiError> {
    let dir = folder(&state, &caller, &id).await?;
    let (duel, from, tree) = duel_of(&dir)?;
    let mut undo = None;
    if body.apply {
        let patch = changed(&tree, true)
            .await
            .map_err(|e| ApiError::new(StatusCode::CONFLICT, format!("duel.failed: {e}")))?;
        let origin_folder = from.top.join(&from.rel);
        undo = snapshot(
            &store(),
            &origin_folder,
            &from.chat_id,
            &[],
            "before applying a duel",
            now_ms(),
        )
        .await
        .ok();
        apply(&from.top, &patch)
            .await
            .map_err(|e| ApiError::new(StatusCode::CONFLICT, format!("duel.apply_failed: {e}")))?;
    }
    let folders: Vec<String> = std::fs::read_dir(&duel)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_dir())
        .map(|t| {
            t.join(&from.rel)
                .canonicalize()
                .unwrap_or_else(|_| t.join(&from.rel))
                .display()
                .to_string()
        })
        .collect();
    for folder in &folders {
        let ids: Vec<(String,)> =
            sqlx::query_as("SELECT id FROM chats WHERE user_id = ? AND workspace = ?")
                .bind(caller.user_id)
                .bind(folder)
                .fetch_all(&state.db)
                .await?;
        for (chat_id,) in ids {
            let _ = state.pi.stop(caller.user_id, Some(&chat_id)).await;
            chats::update(
                &state.db,
                caller.user_id,
                &chat_id,
                &ChatPatch {
                    archived: Some(true),
                    ..Default::default()
                },
            )
            .await?;
        }
    }
    close(&from.top, &duel).await;
    state
        .hub
        .publish(caller.user_id, json!({ "type": "chats_changed" }));
    Ok(Json(
        json!({ "applied": body.apply, "origin_chat": from.chat_id, "undo": undo }),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn sh(dir: &Path, args: &[&str]) {
        git(dir, args, None).await.unwrap();
    }

    /// Worktrees start from the folder as it is (uncommitted and untracked
    /// work included, node_modules linked); the winner's change lands on the
    /// real folder; nothing of the duel is left behind.
    #[tokio::test]
    async fn two_contestants_one_winner() {
        let root = std::env::temp_dir().join(format!("vesper-duel-{}", now_ms()));
        let (top, duel) = (root.join("repo"), root.join("duel"));
        std::fs::create_dir_all(top.join("app/node_modules/lib")).unwrap();
        sh(&root, &["init", "-q", &top.to_string_lossy()]).await;
        std::fs::write(top.join(".gitignore"), "node_modules/\n").unwrap();
        std::fs::write(top.join("app/main.ts"), "one\n").unwrap();
        sh(&top, &["add", "-A"]).await;
        sh(
            &top,
            &[
                "-c",
                "user.name=t",
                "-c",
                "user.email=t@t",
                "commit",
                "-q",
                "-m",
                "init",
            ],
        )
        .await;
        std::fs::write(top.join("app/main.ts"), "one\ntwo\n").unwrap();
        std::fs::write(top.join("app/notes.md"), "draft\n").unwrap();
        std::fs::write(top.join("app/node_modules/lib/index.js"), "x").unwrap();

        let trees = open_worktrees(&top, &duel, 2).await.unwrap();
        for tree in &trees {
            assert_eq!(
                std::fs::read_to_string(tree.join("app/main.ts")).unwrap(),
                "one\ntwo\n",
                "uncommitted work is there"
            );
            assert!(tree.join("app/notes.md").is_file(), "untracked files too");
            assert!(
                tree.join("app/node_modules").is_symlink(),
                "node_modules linked"
            );
            assert_eq!(
                changed(tree, false).await.unwrap(),
                "",
                "nothing changed yet"
            );
        }
        std::fs::write(trees[0].join("app/main.ts"), "one\ntwo\nthree\n").unwrap();
        std::fs::write(trees[1].join("app/main.ts"), "ONE\n").unwrap();
        std::fs::write(trees[1].join("app/new.ts"), "fresh\n").unwrap();
        let second = changed(&trees[1], false).await.unwrap();
        assert!(
            second.contains("+ONE")
                && second.contains("app/new.ts")
                && !second.contains("node_modules"),
            "{second}"
        );

        apply(&top, &changed(&trees[1], true).await.unwrap())
            .await
            .unwrap();
        assert_eq!(
            std::fs::read_to_string(top.join("app/main.ts")).unwrap(),
            "ONE\n"
        );
        assert_eq!(
            std::fs::read_to_string(top.join("app/new.ts")).unwrap(),
            "fresh\n"
        );
        assert_eq!(
            std::fs::read_to_string(top.join("app/notes.md")).unwrap(),
            "draft\n"
        );

        close(&top, &duel).await;
        assert!(!duel.exists());
        assert_eq!(
            git(&top, &["worktree", "list", "--porcelain"], None)
                .await
                .unwrap()
                .matches("worktree ")
                .count(),
            1
        );
        let _ = std::fs::remove_dir_all(&root);
    }
}
