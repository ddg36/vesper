// File checkpoints are taken before edit/write tools, never before a
// conversational prompt. A shadow Git repository saves selected paths and
// their scope. Legacy full snapshots remain readable. Scoped restores and
// their undo may touch only the recorded paths.
// Routes: /api/ai-chat/chats/:id/checkpoints (list),
// …/checkpoints/:commit/changes (what a restore would change),
// …/checkpoints/:commit/restore.

use std::path::{Path, PathBuf};
use std::time::Duration;

use axum::extract::{Path as UrlPath, Query, State};
use axum::http::StatusCode;
use axum::Json;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tokio::process::Command;

use crate::api::ApiError;
use crate::core::auth::AuthError;
use crate::core::sessions::Caller;
use crate::core::{chats, paths};
use crate::state::AppState;

/// Bound the time spent saving files before a mutation.
const SNAPSHOT_TIMEOUT: Duration = Duration::from_secs(20);

/// Left out of every snapshot, besides what the folder's .gitignore leaves out.
const EXCLUDE: &str = "node_modules/\ntarget/\ndist/\nbuild/\n.venv/\nvenv/\n__pycache__/\n.cache/\n.next/\n*.AppImage\n*.gguf\n*.safetensors\n*.iso\n";

#[derive(Serialize, Debug, PartialEq, Clone)]
pub struct Checkpoint {
    pub id: String,
    /// When it was taken (ms).
    pub at: i64,
    pub label: String,
}

/// One file a restore would touch, as it is now against the checkpoint:
/// `A` created since (it goes away), `M` changed (it goes back), `D` deleted since (it returns).
#[derive(Serialize, Debug, PartialEq)]
pub struct Change {
    pub status: String,
    pub path: String,
}

/// Where the shadow repositories live: <data>/checkpoints.
pub fn store() -> PathBuf {
    paths::data_dir().join("checkpoints")
}

/// The shadow repository of a folder: <store>/<hash of its path>.git.
fn shadow(store: &Path, folder: &Path) -> PathBuf {
    let hash = Sha256::digest(folder.to_string_lossy().as_bytes());
    let name: String = hash.iter().take(8).map(|b| format!("{b:02x}")).collect();
    store.join(format!("{name}.git"))
}

/// git on the shadow repository with the folder as its work tree and this chat's own index.
async fn git(repo: &Path, folder: &Path, chat_id: &str, args: &[&str]) -> std::io::Result<String> {
    let mut command = Command::new("git");
    crate::core::process::hide_console(&mut command);
    let out = command
        .arg("--literal-pathspecs")
        .arg(format!("--git-dir={}", repo.display()))
        .arg(format!("--work-tree={}", folder.display()))
        .args(args)
        .current_dir(folder)
        .env("GIT_INDEX_FILE", repo.join(format!("index-{chat_id}")))
        .kill_on_drop(true)
        .output()
        .await?;
    if !out.status.success() {
        return Err(std::io::Error::other(
            String::from_utf8_lossy(&out.stderr).trim().to_string(),
        ));
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim_end().to_string())
}

/// git as above, fed `input` (a patch for `git apply`).
async fn git_with(
    repo: &Path,
    folder: &Path,
    chat_id: &str,
    args: &[&str],
    input: &str,
) -> std::io::Result<String> {
    use tokio::io::AsyncWriteExt;
    let mut command = Command::new("git");
    crate::core::process::hide_console(&mut command);
    let mut child = command
        .arg("--literal-pathspecs")
        .arg(format!("--git-dir={}", repo.display()))
        .arg(format!("--work-tree={}", folder.display()))
        .args(args)
        .current_dir(folder)
        .env("GIT_INDEX_FILE", repo.join(format!("index-{chat_id}")))
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true)
        .spawn()?;
    child
        .stdin
        .take()
        .expect("piped")
        .write_all(input.as_bytes())
        .await?;
    let out = child.wait_with_output().await?;
    if !out.status.success() {
        return Err(std::io::Error::other(
            String::from_utf8_lossy(&out.stderr).trim().to_string(),
        ));
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim_end().to_string())
}

async fn open(store: &Path, folder: &Path, chat_id: &str) -> std::io::Result<PathBuf> {
    let repo = shadow(store, folder);
    if !repo.join("HEAD").is_file() {
        tokio::fs::create_dir_all(&repo).await?;
        let mut command = Command::new("git");
        crate::core::process::hide_console(&mut command);
        let out = command
            .args(["init", "--quiet", "--bare"])
            .arg(&repo)
            .output()
            .await?;
        if !out.status.success() {
            return Err(std::io::Error::other(
                String::from_utf8_lossy(&out.stderr).trim().to_string(),
            ));
        }
        for (key, value) in [
            ("user.name", "vesper"),
            ("user.email", "vesper@localhost"),
            ("commit.gpgsign", "false"),
            ("core.autocrlf", "false"),
        ] {
            git(&repo, folder, chat_id, &["config", key, value]).await?;
        }
        tokio::fs::create_dir_all(repo.join("info")).await?;
        tokio::fs::write(repo.join("info").join("exclude"), EXCLUDE).await?;
    }
    seed_index(&repo, chat_id).await;
    Ok(repo)
}

/// A chat's first snapshot rehashes the whole folder (seconds); starting from
/// another chat's index of the same folder makes it as cheap as a later one.
async fn seed_index(repo: &Path, chat_id: &str) {
    let own = repo.join(format!("index-{chat_id}"));
    if own.exists() {
        return;
    }
    let Ok(mut dir) = tokio::fs::read_dir(repo).await else {
        return;
    };
    let mut newest: Option<(std::time::SystemTime, PathBuf)> = None;
    while let Ok(Some(entry)) = dir.next_entry().await {
        let is_index = entry.file_name().to_string_lossy().starts_with("index-");
        let modified = entry.metadata().await.ok().and_then(|m| m.modified().ok());
        if let (true, Some(modified)) = (is_index, modified) {
            if newest.as_ref().is_none_or(|(best, _)| modified > *best) {
                newest = Some((modified, entry.path()));
            }
        }
    }
    if let Some((_, from)) = newest {
        let _ = tokio::fs::copy(from, own).await;
    }
}

/// A chat id is a file name here (its index) and a ref name: only its own characters.
fn chat_key(chat_id: &str) -> std::io::Result<&str> {
    if !chat_id.is_empty()
        && chat_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        Ok(chat_id)
    } else {
        Err(std::io::Error::other("checkpoint.bad_chat"))
    }
}

/// A folder-relative path from what a tool names (absolute inside the folder,
/// or relative to it); none for a path outside it or climbing out of it.
pub fn inside(folder: &Path, raw: &str) -> Option<String> {
    let path = Path::new(raw);
    let rel = if path.is_absolute() {
        path.strip_prefix(folder).ok()?
    } else {
        path
    };
    let mut parts = Vec::new();
    for part in rel.components() {
        match part {
            std::path::Component::Normal(p) => parts.push(p.to_string_lossy().into_owned()),
            std::path::Component::CurDir => {}
            _ => return None,
        }
    }
    (!parts.is_empty()).then(|| parts.join("/"))
}

/// A scoped checkpoint refers to a regular file or a not-yet-created file
/// within the workspace, not a directory or a link to another location.
fn safe_file_target(folder: &Path, target: &Path) -> bool {
    let Ok(root) = folder.canonicalize() else { return false; };
    if let Ok(meta) = target.symlink_metadata() {
        if !meta.is_file() || meta.file_type().is_symlink() { return false; }
    }
    target.ancestors().find(|p| p.exists())
        .and_then(|p| p.canonicalize().ok())
        .is_some_and(|p| p.starts_with(&root))
}

/// The chat's index brought to the folder as it is: all of it, or only `paths`
/// (a path gone from the folder leaves the index too).
async fn stage(repo: &Path, folder: &Path, chat: &str, paths: &[String]) -> std::io::Result<()> {
    if paths.is_empty() {
        git(repo, folder, chat, &["add", "--all", "--ignore-errors"]).await?;
        return Ok(());
    }
    for path in paths {
        if folder.join(path).exists() {
            git(repo, folder, chat, &["add", "--all", "--", path]).await?;
        } else {
            git(
                repo,
                folder,
                chat,
                &["rm", "--cached", "--ignore-unmatch", "--quiet", "--", path],
            )
            .await?;
        }
    }
    Ok(())
}

/// The folder as it is now (all of it, or only `paths` on top of the last
/// checkpoint), as a commit on the chat's ref. Returns its id.
pub async fn snapshot(
    store: &Path,
    folder: &Path,
    chat_id: &str,
    paths: &[String],
    label: &str,
    now_ms: i64,
) -> std::io::Result<String> {
    let chat = chat_key(chat_id)?;
    let repo = open(store, folder, chat).await?;
    let reference = format!("refs/vesper/{chat}");
    stage(&repo, folder, chat, paths).await?;
    let tree = git(&repo, folder, chat, &["write-tree"]).await?;
    let parent = git(
        &repo,
        folder,
        chat,
        &["rev-parse", "--verify", "--quiet", &reference],
    )
    .await
    .ok();
    let line = label.lines().next().unwrap_or_default();
    // A tool label carries its path for the existing client. Do not truncate
    // that path; the authoritative scope is also stored in the commit body.
    let subject = if line.starts_with("tool ") { line.to_owned() } else { line.chars().take(160).collect() };
    let message = format!("{now_ms} {subject}");
    let scope = format!("vesper-scope-v1 {}", serde_json::to_string(paths).map_err(std::io::Error::other)?);
    let mut args = vec!["commit-tree", tree.as_str(), "-m", message.as_str(), "-m", scope.as_str()];
    if let Some(parent) = parent.as_deref().filter(|p| !p.is_empty()) {
        args.extend(["-p", parent]);
    }
    let commit = git(&repo, folder, chat, &args).await?;
    git(&repo, folder, chat, &["update-ref", &reference, &commit]).await?;
    Ok(commit)
}

/// Enforce the file scope even when a caller requests a whole-folder restore.
async fn scoped_paths(
    store: &Path, folder: &Path, chat: &str, commit: &str, requested: &[String],
) -> std::io::Result<Vec<String>> {
    let chat = chat_key(chat)?;
    let repo = shadow(store, folder);
    // Do not accept a commit from another chat's history, even in a shared repo.
    git(&repo, folder, chat, &["merge-base", "--is-ancestor", commit, &format!("refs/vesper/{chat}")]).await?;
    let body = git(&repo, folder, chat, &["show", "-s", "--format=%B", commit]).await?;
    let subject = body.lines().next().unwrap_or_default();
    let label = subject.split_once(' ').map(|(_, l)| l).unwrap_or_default();
    let recorded = if let Some(scope) = body.lines().skip(1).find_map(|line| line.strip_prefix("vesper-scope-v1 ")) {
        serde_json::from_str::<Vec<String>>(scope).map_err(std::io::Error::other)?
    } else if let Some(tool) = label.strip_prefix("tool ") {
        let (_, path) = tool.split_once(' ').ok_or_else(|| std::io::Error::other("checkpoint.bad_scope"))?;
        if label.chars().count() >= 160 {
            return Err(std::io::Error::other("checkpoint.legacy_scope_unknown"));
        }
        vec![path.to_owned()]
    } else if label.starts_with(RESTORING) && label.ends_with(" partly") {
        return Err(std::io::Error::other("checkpoint.legacy_scope_unknown"));
    } else {
        Vec::new()
    };
    for path in recorded.iter().chain(requested.iter()) {
        if inside(folder, path).as_deref() != Some(path.as_str()) || !safe_file_target(folder, &folder.join(path)) {
            return Err(std::io::Error::other("checkpoint.bad_scope"));
        }
    }
    if recorded.is_empty() { return Ok(requested.to_vec()); }
    if requested.is_empty() {
        return Ok(recorded);
    }
    if requested.iter().any(|path| !recorded.contains(path)) {
        return Err(std::io::Error::other("checkpoint.outside_scope"));
    }
    Ok(requested.to_vec())
}

pub(super) fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// `<commit>\t<ms> <label>` lines (git log) → checkpoints, newest first.
fn parse_log(log: &str) -> Vec<Checkpoint> {
    log.lines()
        .filter_map(|line| {
            let (id, subject) = line.split_once('\t')?;
            let (at, label) = subject.split_once(' ').unwrap_or((subject, ""));
            Some(Checkpoint {
                id: id.to_string(),
                at: at.parse().ok()?,
                label: label.to_string(),
            })
        })
        .collect()
}

/// `git diff --name-status` lines → changes.
fn parse_changes(diff: &str) -> Vec<Change> {
    diff.lines()
        .filter_map(|line| {
            let (status, path) = line.split_once('\t')?;
            Some(Change {
                status: status.chars().next()?.to_string(),
                path: path.to_string(),
            })
        })
        .collect()
}

pub async fn list(store: &Path, folder: &Path, chat_id: &str) -> std::io::Result<Vec<Checkpoint>> {
    let chat = chat_key(chat_id)?;
    let repo = shadow(store, folder);
    if !repo.join("HEAD").is_file() {
        return Ok(Vec::new());
    }
    // Empty history is a filesystem check, not a Git subprocess.
    let reference = format!("refs/vesper/{chat}");
    if !repo.join(&reference).is_file() {
        let packed = tokio::fs::read_to_string(repo.join("packed-refs")).await.unwrap_or_default();
        if !packed.lines().any(|line| line.split_once(' ').is_some_and(|(_, name)| name == reference)) {
            return Ok(Vec::new());
        }
    }
    let log = git(
        &repo,
        folder,
        chat,
        &[
            "log",
            &format!("refs/vesper/{chat}"),
            "--format=%H%x09%s",
            "-n",
            "500",
        ],
    )
    .await
    .unwrap_or_default();
    Ok(parse_log(&log))
}

/// What restoring `commit` would change in the folder as it is now (all of it, or `paths`).
pub async fn changes(
    store: &Path,
    folder: &Path,
    chat_id: &str,
    commit: &str,
    paths: &[String],
) -> std::io::Result<Vec<Change>> {
    let chat = chat_key(chat_id)?;
    let scope = scoped_paths(store, folder, chat, commit, paths).await?;
    let paths = scope.as_slice();
    let repo = open(store, folder, chat).await?;
    stage(&repo, folder, chat, paths).await?;
    let now = git(&repo, folder, chat, &["write-tree"]).await?;
    let mut args = vec![
        "diff",
        "--name-status",
        "--no-renames",
        commit,
        now.as_str(),
        "--",
    ];
    args.extend(paths.iter().map(String::as_str));
    Ok(parse_changes(&git(&repo, folder, chat, &args).await?))
}

/// A restore's diff is cut here: enough to decide, never a megabyte in a dialog.
const MAX_DIFF: usize = 64 * 1024;

/// What restoring `commit` does to the files (all, or `paths`), as a unified
/// diff from now to then: `-` lines are what the folder loses, `+` lines what
/// comes back.
pub async fn diff(
    store: &Path,
    folder: &Path,
    chat_id: &str,
    commit: &str,
    paths: &[String],
) -> std::io::Result<String> {
    let chat = chat_key(chat_id)?;
    let scope = scoped_paths(store, folder, chat, commit, paths).await?;
    let paths = scope.as_slice();
    let repo = open(store, folder, chat).await?;
    stage(&repo, folder, chat, paths).await?;
    let now = git(&repo, folder, chat, &["write-tree"]).await?;
    let mut args = vec![
        "diff",
        "--no-color",
        "--no-ext-diff",
        "--no-renames",
        now.as_str(),
        commit,
        "--",
    ];
    args.extend(paths.iter().map(String::as_str));
    let mut text = git(&repo, folder, chat, &args).await?;
    if text.len() > MAX_DIFF {
        let mut cut = MAX_DIFF;
        while !text.is_char_boundary(cut) {
            cut -= 1;
        }
        text.truncate(cut);
        text.push_str("\n… (cut)");
    }
    Ok(text)
}

/// What a turn changed: the diff from `commit` (its checkpoint) to `to` (the
/// next one), or to the folder now.
pub async fn changed_since(
    store: &Path,
    folder: &Path,
    chat_id: &str,
    commit: &str,
    to: Option<&str>,
) -> std::io::Result<String> {
    let chat = chat_key(chat_id)?;
    let scope = scoped_paths(store, folder, chat, commit, &[]).await?;
    let repo = open(store, folder, chat).await?;
    let end = match to {
        Some(to) => to.to_string(),
        None => {
            stage(&repo, folder, chat, &scope).await?;
            git(&repo, folder, chat, &["write-tree"]).await?
        }
    };
    let mut args = vec!["diff", "--no-color", "--no-ext-diff", "--no-renames", commit, end.as_str(), "--"];
    args.extend(scope.iter().map(String::as_str));
    git(&repo, folder, chat, &args).await
}

/// What the reviewer reads at most (the model's window, and a review stays quick).
const REVIEW_MAX: usize = 24 * 1024;

const REVIEW_PROMPT: &str = "You review a code change for a colleague. Report only real problems: bugs, security holes, broken logic, \
missed edge cases, clear breaks with the code around. At most 5 short bullet points, each naming the file and what to fix. \
If nothing is wrong, answer exactly: LGTM. Write in this language: ";

/// A restore's own snapshot (to undo it): `before restoring <commit>[ partly]`
/// (the chat's UI and the learning data read it).
pub const RESTORING: &str = "before restoring";

/// The folder (all of it, or only `paths`) back at `commit`; returns what
/// changed and the snapshot taken first (to undo it).
pub async fn restore(
    store: &Path,
    folder: &Path,
    chat_id: &str,
    commit: &str,
    paths: &[String],
) -> std::io::Result<(Vec<Change>, String)> {
    let chat = chat_key(chat_id)?;
    let scope = scoped_paths(store, folder, chat, commit, paths).await?;
    let paths = scope.as_slice();
    let label = format!(
        "{RESTORING} {commit}{}",
        if paths.is_empty() { "" } else { " partly" }
    );
    let before = snapshot(store, folder, chat, paths, &label, now_ms()).await?;
    let repo = shadow(store, folder);
    let mut args = vec![
        "diff",
        "--name-status",
        "--no-renames",
        commit,
        before.as_str(),
        "--",
    ];
    args.extend(paths.iter().map(String::as_str));
    let changed = parse_changes(&git(&repo, folder, chat, &args).await?);
    if paths.is_empty() {
        // The index holds the folder as it is (the snapshot); `-u --reset` rewrites
        // the work tree to the checkpoint: changed files back, new ones removed.
        git(&repo, folder, chat, &["read-tree", "-u", "--reset", commit]).await?;
    } else {
        for path in paths {
            if git(
                &repo,
                folder,
                chat,
                &["cat-file", "-e", &format!("{commit}:{path}")],
            )
            .await
            .is_ok()
            {
                git(&repo, folder, chat, &["checkout", commit, "--", path]).await?;
            } else {
                // It did not exist then: it goes away.
                let _ = tokio::fs::remove_file(folder.join(path)).await;
                git(
                    &repo,
                    folder,
                    chat,
                    &["rm", "--cached", "--ignore-unmatch", "--quiet", "--", path],
                )
                .await?;
            }
        }
    }
    Ok((changed, before))
}

/// git on a shadow repository alone (no folder): its refs and its packing.
async fn bare(repo: &Path, args: &[&str]) -> std::io::Result<String> {
    let mut command = Command::new("git");
    crate::core::process::hide_console(&mut command);
    let out = command
        .arg(format!("--git-dir={}", repo.display()))
        .args(args)
        .kill_on_drop(true)
        .output()
        .await?;
    if !out.status.success() {
        return Err(std::io::Error::other(
            String::from_utf8_lossy(&out.stderr).trim().to_string(),
        ));
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim_end().to_string())
}

/// Housekeeping (main.rs runs it while no Pi works): the refs and indexes of
/// chats that are gone, then git packs what is left and drops what nothing
/// reaches any more; a repository no chat uses goes whole. Returns the chats
/// forgotten.
pub async fn tidy(
    store: &Path,
    chats: &std::collections::HashSet<String>,
) -> std::io::Result<usize> {
    let Ok(mut dir) = tokio::fs::read_dir(store).await else {
        return Ok(0);
    };
    let mut forgotten = 0;
    while let Some(entry) = dir.next_entry().await? {
        let repo = entry.path();
        if !repo.join("HEAD").is_file() {
            continue;
        }
        let mut dropped = 0;
        for reference in bare(
            &repo,
            &["for-each-ref", "--format=%(refname)", "refs/vesper/"],
        )
        .await?
        .lines()
        {
            let chat = reference.trim_start_matches("refs/vesper/");
            if !chats.contains(chat) {
                bare(&repo, &["update-ref", "-d", reference]).await?;
                let _ = tokio::fs::remove_file(repo.join(format!("index-{chat}"))).await;
                dropped += 1;
            }
        }
        forgotten += dropped;
        if bare(&repo, &["for-each-ref", "refs/vesper/"])
            .await?
            .is_empty()
        {
            tokio::fs::remove_dir_all(&repo).await?;
        } else {
            // What only a forgotten chat reached goes now; otherwise git packs when it is due.
            bare(
                &repo,
                &[
                    "gc",
                    "--quiet",
                    if dropped > 0 { "--prune=now" } else { "--auto" },
                ],
            )
            .await?;
        }
    }
    Ok(forgotten)
}

/// A diff's file (from its `diff --git a/P b/P` line; renames are off).
fn diff_path(line: &str) -> Option<String> {
    let rest = line.strip_prefix("diff --git a/")?;
    let len = rest.len().checked_sub(3)? / 2;
    rest.is_char_boundary(len)
        .then(|| rest[..len].to_string())
        .filter(|_| rest[len..].starts_with(" b/"))
}

/// A patch of only the chosen hunks (by their order in each file) of a diff.
pub fn pick_hunks(diff: &str, chosen: &std::collections::HashMap<String, Vec<usize>>) -> String {
    let mut out = String::new();
    let (mut header, mut hunk, mut index) = (String::new(), String::new(), 0usize);
    let mut path: Option<String> = None;
    let mut kept_header = false;
    let flush = |path: &Option<String>,
                 header: &str,
                 hunk: &mut String,
                 index: usize,
                 kept_header: &mut bool,
                 out: &mut String| {
        if hunk.is_empty() {
            return;
        }
        if path
            .as_ref()
            .and_then(|p| chosen.get(p))
            .is_some_and(|picked| picked.contains(&index))
        {
            if !*kept_header {
                out.push_str(header);
                *kept_header = true;
            }
            out.push_str(hunk);
        }
        hunk.clear();
    };
    for line in diff.split_inclusive('\n') {
        if line.starts_with("diff --git ") {
            flush(&path, &header, &mut hunk, index, &mut kept_header, &mut out);
            path = diff_path(line.trim_end());
            header = line.to_string();
            index = 0;
            kept_header = false;
        } else if line.starts_with("@@") {
            if !hunk.is_empty() {
                flush(&path, &header, &mut hunk, index, &mut kept_header, &mut out);
                index += 1;
            }
            hunk.push_str(line);
        } else if hunk.is_empty() {
            header.push_str(line);
        } else {
            hunk.push_str(line);
        }
    }
    flush(&path, &header, &mut hunk, index, &mut kept_header, &mut out);
    out
}

/// Only some hunks of some files back at `commit` (the rest of each file as
/// it is now); returns the files touched and the snapshot taken first (to undo it).
pub async fn restore_hunks(
    store: &Path,
    folder: &Path,
    chat_id: &str,
    commit: &str,
    chosen: &std::collections::HashMap<String, Vec<usize>>,
) -> std::io::Result<(Vec<Change>, String)> {
    let chat = chat_key(chat_id)?;
    let paths: Vec<String> = chosen.keys().cloned().collect();
    if paths.is_empty() { return Err(std::io::Error::other("checkpoint.no_hunks")); }
    let paths = scoped_paths(store, folder, chat, commit, &paths).await?;
    let before = snapshot(
        store,
        folder,
        chat,
        &paths,
        &format!("{RESTORING} {commit} partly"),
        now_ms(),
    )
    .await?;
    let repo = shadow(store, folder);
    let mut args = vec![
        "diff",
        "--no-color",
        "--no-ext-diff",
        "--no-renames",
        before.as_str(),
        commit,
        "--",
    ];
    args.extend(paths.iter().map(String::as_str));
    let patch = pick_hunks(&git(&repo, folder, chat, &args).await?, chosen);
    if patch.is_empty() {
        return Err(std::io::Error::other("checkpoint.no_hunks"));
    }
    // The diff goes from now to then: applied, the chosen hunks go back.
    git_with(
        &repo,
        folder,
        chat,
        &["apply", "--whitespace=nowarn", "-"],
        &patch,
    )
    .await?;
    Ok((
        paths
            .into_iter()
            .map(|path| Change {
                status: "M".into(),
                path,
            })
            .collect(),
        before,
    ))
}

/// At most `max` bytes, cut on a character.
pub(super) fn clip(text: &mut String, max: usize) {
    if text.len() > max {
        let mut cut = max;
        while !text.is_char_boundary(cut) {
            cut -= 1;
        }
        text.truncate(cut);
    }
}

pub(super) use crate::llm::language;

pub(super) fn commit_id(commit: &str) -> Result<&str, ApiError> {
    if commit.len() == 40 && commit.chars().all(|c| c.is_ascii_hexdigit()) {
        Ok(commit)
    } else {
        Err(ApiError::new(StatusCode::BAD_REQUEST, "checkpoint.bad_id"))
    }
}

/// The chat's folder, once the chat is the caller's.
pub(super) async fn folder(
    state: &AppState,
    caller: &Caller,
    chat_id: &str,
) -> Result<PathBuf, ApiError> {
    if !chats::owned(&state.db, caller.user_id, chat_id).await? {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "chat.not_found"));
    }
    paths::workspace(&state.db, &paths::data_dir(), caller.user_id, Some(chat_id))
        .await
        .map_err(|e| ApiError::new(StatusCode::CONFLICT, e.to_string()))?
        .ok_or_else(|| ApiError::new(StatusCode::CONFLICT, "chat.no_workspace"))
}

pub async fn list_route(
    State(state): State<AppState>,
    caller: Caller,
    UrlPath(id): UrlPath<String>,
) -> Result<Json<Vec<Checkpoint>>, ApiError> {
    let dir = folder(&state, &caller, &id).await?;
    Ok(Json(
        list(&store(), &dir, &id)
            .await
            .map_err(ApiError::internal)?,
    ))
}

/// The paths a request names, each inside the folder; a bad one is refused.
fn named(folder: &Path, raw: &[String]) -> Result<Vec<String>, ApiError> {
    raw.iter()
        .map(|p| {
            inside(folder, p)
                .ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "checkpoint.bad_path"))
        })
        .collect()
}

#[derive(Deserialize)]
pub struct OnePath {
    path: Option<String>,
}

#[derive(Deserialize)]
pub struct Until {
    to: Option<String>,
}

/// What the turn after checkpoint `commit` changed: up to checkpoint `to`, or up to now.
pub async fn turn_route(
    State(state): State<AppState>,
    caller: Caller,
    UrlPath((id, commit)): UrlPath<(String, String)>,
    Query(q): Query<Until>,
) -> Result<Json<Value>, ApiError> {
    let dir = folder(&state, &caller, &id).await?;
    let to = q.to.as_deref().map(commit_id).transpose()?;
    let mut diff = changed_since(&store(), &dir, &id, commit_id(&commit)?, to)
        .await
        .map_err(ApiError::internal)?;
    clip(&mut diff, MAX_DIFF);
    Ok(Json(json!({ "diff": diff })))
}

pub async fn changes_route(
    State(state): State<AppState>,
    caller: Caller,
    UrlPath((id, commit)): UrlPath<(String, String)>,
    Query(q): Query<OnePath>,
) -> Result<Json<Vec<Change>>, ApiError> {
    let dir = folder(&state, &caller, &id).await?;
    let paths = named(&dir, &q.path.into_iter().collect::<Vec<_>>())?;
    Ok(Json(
        changes(&store(), &dir, &id, commit_id(&commit)?, &paths)
            .await
            .map_err(ApiError::internal)?,
    ))
}

pub async fn diff_route(
    State(state): State<AppState>,
    caller: Caller,
    UrlPath((id, commit)): UrlPath<(String, String)>,
    Query(q): Query<OnePath>,
) -> Result<Json<Value>, ApiError> {
    let dir = folder(&state, &caller, &id).await?;
    let paths = named(&dir, &q.path.into_iter().collect::<Vec<_>>())?;
    Ok(Json(
        json!({ "diff": diff(&store(), &dir, &id, commit_id(&commit)?, &paths).await.map_err(ApiError::internal)? }),
    ))
}

#[derive(Deserialize, Default)]
pub struct RestoreBody {
    /// Only these files (a tool's change); none = the whole folder.
    #[serde(default)]
    paths: Vec<String>,
    /// Only these hunks (their order in each file's diff), by file.
    #[serde(default)]
    hunks: std::collections::HashMap<String, Vec<usize>>,
}

pub async fn restore_route(
    State(state): State<AppState>,
    caller: Caller,
    UrlPath((id, commit)): UrlPath<(String, String)>,
    Json(body): Json<RestoreBody>,
) -> Result<Json<Value>, ApiError> {
    let dir = folder(&state, &caller, &id).await?;
    let commit = commit_id(&commit)?;
    let (changed, undo) = if body.hunks.is_empty() {
        let paths = named(&dir, &body.paths)?;
        restore(&store(), &dir, &id, commit, &paths).await
    } else {
        let hunks = body
            .hunks
            .into_iter()
            .map(|(p, h)| {
                Ok((
                    inside(&dir, &p).ok_or_else(|| {
                        ApiError::new(StatusCode::BAD_REQUEST, "checkpoint.bad_path")
                    })?,
                    h,
                ))
            })
            .collect::<Result<_, ApiError>>()?;
        restore_hunks(&store(), &dir, &id, commit, &hunks).await
    }
    .map_err(ApiError::internal)?;
    Ok(Json(json!({ "changed": changed, "undo": undo })))
}

#[derive(Deserialize)]
pub struct ReviewBody {
    /// The person's language (the review is written in it).
    #[serde(default)]
    pub(super) lang: String,
    /// Additional checkpoints for files first touched by this same turn.
    #[serde(default)]
    pub(super) tool_checkpoints: Vec<String>,
    #[serde(default)]
    pub(super) request: Option<String>,
}

/// Review a turn using the first saved state of each affected file, not a
/// workspace-wide snapshot. Existing callers with a legacy commit still work.
pub(super) async fn review_diff(
    store: &Path, folder: &Path, chat: &str, first: &str, extra: &[String],
) -> std::io::Result<String> {
    if extra.is_empty() {
        return changed_since(store, folder, chat, first, None).await;
    }
    if extra.len() > 499 {
        return Err(std::io::Error::other("checkpoint.too_many_tools"));
    }
    let mut seen = std::collections::HashSet::new();
    let mut out = String::new();
    for commit in std::iter::once(first).chain(extra.iter().map(String::as_str)) {
        if commit.len() != 40 || !commit.chars().all(|c| c.is_ascii_hexdigit()) {
            return Err(std::io::Error::other("checkpoint.bad_id"));
        }
        let scope = scoped_paths(store, folder, chat, commit, &[]).await?;
        if scope.len() != 1 {
            return Err(std::io::Error::other("checkpoint.bad_review_scope"));
        }
        if seen.insert(scope[0].clone()) {
            out.push_str(&changed_since(store, folder, chat, commit, None).await?);
            out.push('\n');
            if out.len() >= REVIEW_MAX { break; }
        }
    }
    Ok(out)
}

/// Only retry a transient concurrent Git-index lock, never a bad commit or
/// an unrelated Git failure. This is intentionally not a lock-file remover.
fn transient_index_lock(err: &std::io::Error) -> bool {
    let msg = err.to_string();
    msg.contains(".lock") && msg.contains("File exists")
}

/// A turn reviewed by the local model (nothing leaves the machine): its diff
/// since `commit`, with problems only, or "LGTM".
pub async fn review_route(
    State(state): State<AppState>,
    caller: Caller,
    UrlPath((id, commit)): UrlPath<(String, String)>,
    Json(body): Json<ReviewBody>,
) -> Result<Json<Value>, ApiError> {
    let dir = folder(&state, &caller, &id).await?;
    // Another checkpoint or a concurrent edit may hold the chat's shadow
    // Git index for a moment. A bounded retry avoids a spurious 500 without
    // ever deleting someone else's .lock file or concealing other failures.
    let commit = commit_id(&commit)?;
    let mut retries = 0u64;
    let mut diff = loop {
        match review_diff(&store(), &dir, &id, commit, &body.tool_checkpoints).await {
            Ok(diff) => break diff,
            Err(err) if retries < 3 && transient_index_lock(&err) => {
                retries += 1;
                tokio::time::sleep(Duration::from_millis(100 * retries)).await;
            }
            Err(err) => return Err(ApiError::internal(err)),
        }
    };
    if diff.trim().is_empty() {
        return Ok(Json(json!({ "review": "", "empty": true })));
    }
    clip(&mut diff, REVIEW_MAX);
    let (review, model) = crate::llm::complete_local(
        &state.pi.agent_dir(),
        &format!("{REVIEW_PROMPT}{}", language(&body.lang)),
        &diff,
        std::time::Duration::from_secs(120),
    )
    .await
    .map_err(|code| ApiError::new(StatusCode::SERVICE_UNAVAILABLE, code))?;
    Ok(Json(json!({ "review": review.trim(), "model": model })))
}

#[derive(Deserialize)]
pub struct ToolCall {
    tool_call_id: String,
    path: String,
}

/// Vesper's Pi extension, just before an edit / write runs: that file as it
/// is, saved under the tool call's id (`tool <id> <path>`), so that one change
/// can be reverted alone. Never fails the tool: a problem is only said.
pub async fn tool_route(
    State(state): State<AppState>,
    caller: Caller,
    Json(call): Json<ToolCall>,
) -> Result<Json<Value>, ApiError> {
    if caller.client != "pi" {
        return Err(AuthError::Forbidden.into());
    }
    let Some(chat_id) = crate::api::permissions::lane_chat(&state, &caller.session_id).await?
    else {
        return Ok(Json(json!({ "saved": false })));
    };
    let Ok(Some(dir)) = paths::workspace(
        &state.db,
        &paths::data_dir(),
        caller.user_id,
        Some(&chat_id),
    )
    .await
    else {
        return Ok(Json(json!({ "saved": false })));
    };
    let Some(path) = inside(&dir, &call.path) else {
        return Ok(Json(json!({ "saved": false })));
    };
    // A file tool must not turn a directory, junction, or symlink into a
    // recursive checkpoint. Resolve the closest existing ancestor as well.
    let target = dir.join(&path);
    if !safe_file_target(&dir, &target) {
        return Ok(Json(json!({ "saved": false })));
    }
    let id: String = call
        .tool_call_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-'))
        .take(80)
        .collect();
    let saved = tokio::time::timeout(
        SNAPSHOT_TIMEOUT,
        snapshot(
            &store(),
            &dir,
            &chat_id,
            &[path.clone()],
            &format!("tool {id} {path}"),
            now_ms(),
        ),
    )
    .await;
    if !matches!(saved, Ok(Ok(_))) {
        tracing::warn!(chat_id, path, "tool checkpoint skipped");
    }
    Ok(Json(json!({ "saved": matches!(saved, Ok(Ok(_))) })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn logs_and_diffs_parse() {
        let log = "aaa\t1790000000123 fix the header\nbbb\t1790000000000 \nbad line\n";
        assert_eq!(
            parse_log(log),
            vec![
                Checkpoint {
                    id: "aaa".into(),
                    at: 1790000000123,
                    label: "fix the header".into()
                },
                Checkpoint {
                    id: "bbb".into(),
                    at: 1790000000000,
                    label: String::new()
                },
            ]
        );
        assert_eq!(
            parse_changes("M\tsrc/a.rs\nA\tnew file.txt\n"),
            vec![
                Change {
                    status: "M".into(),
                    path: "src/a.rs".into()
                },
                Change {
                    status: "A".into(),
                    path: "new file.txt".into()
                },
            ]
        );
        assert!(chat_key("../evil").is_err());
        let root = std::env::temp_dir();
        let folder = root.join("work").join("app");
        let absolute = folder.join("src").join("a.rs");
        assert_eq!(
            inside(&folder, &absolute.to_string_lossy()).as_deref(),
            Some("src/a.rs")
        );
        assert_eq!(inside(&folder, "./src/a.rs").as_deref(), Some("src/a.rs"));
        assert_eq!(inside(&folder, &root.join("elsewhere").join("a.rs").to_string_lossy()), None);
        assert_eq!(inside(&folder, "src/../../etc/passwd"), None);
        assert!(chat_key("7f3a-b_2").is_ok());
    }

    #[tokio::test]
    async fn a_new_chat_starts_from_the_newest_index() {
        let repo = std::env::temp_dir().join(format!("vesper-seed-{}", now_ms()));
        std::fs::create_dir_all(&repo).unwrap();
        std::fs::write(repo.join("index-old"), "old").unwrap();
        std::thread::sleep(std::time::Duration::from_millis(20));
        std::fs::write(repo.join("index-new"), "new").unwrap();
        seed_index(&repo, "fresh").await;
        assert_eq!(
            std::fs::read_to_string(repo.join("index-fresh")).unwrap(),
            "new"
        );
        std::fs::write(repo.join("index-fresh"), "mine").unwrap();
        seed_index(&repo, "fresh").await;
        assert_eq!(
            std::fs::read_to_string(repo.join("index-fresh")).unwrap(),
            "mine",
            "an existing index is never replaced"
        );
        std::fs::remove_dir_all(&repo).ok();
    }

    /// A real folder: snapshot, change it (edit, create, delete), restore, and undo the restore.
    #[tokio::test]
    async fn restore_brings_the_folder_back_and_can_be_undone() {
        let root = std::env::temp_dir().join(format!("vesper-checkpoints-{}", now_ms()));
        let (store, folder) = (root.join("checkpoints"), root.join("work"));
        std::fs::create_dir_all(folder.join("node_modules")).unwrap();
        std::fs::write(folder.join("keep.txt"), "one").unwrap();
        std::fs::write(folder.join("gone.txt"), "bye").unwrap();
        std::fs::write(folder.join("node_modules/dep.js"), "ignored").unwrap();

        let first = snapshot(&store, &folder, "chat-1", &[], "first message", 1)
            .await
            .unwrap();
        std::fs::write(folder.join("keep.txt"), "two").unwrap();
        std::fs::remove_file(folder.join("gone.txt")).unwrap();
        std::fs::write(folder.join("new.txt"), "hi").unwrap();

        let mut seen = changes(&store, &folder, "chat-1", &first, &[])
            .await
            .unwrap();
        seen.sort_by(|a, b| a.path.cmp(&b.path));
        assert_eq!(
            seen.iter()
                .map(|c| format!("{} {}", c.status, c.path))
                .collect::<Vec<_>>(),
            ["D gone.txt", "M keep.txt", "A new.txt"]
        );

        let (_, undo) = restore(&store, &folder, "chat-1", &first, &[])
            .await
            .unwrap();
        assert_eq!(
            std::fs::read_to_string(folder.join("keep.txt")).unwrap(),
            "one"
        );
        assert_eq!(
            std::fs::read_to_string(folder.join("gone.txt")).unwrap(),
            "bye"
        );
        assert!(!folder.join("new.txt").exists());
        assert!(
            folder.join("node_modules/dep.js").exists(),
            "excluded folders are never touched"
        );

        restore(&store, &folder, "chat-1", &undo, &[])
            .await
            .unwrap();
        assert_eq!(
            std::fs::read_to_string(folder.join("keep.txt")).unwrap(),
            "two"
        );
        assert!(folder.join("new.txt").exists() && !folder.join("gone.txt").exists());
        assert_eq!(list(&store, &folder, "chat-1").await.unwrap().len(), 3);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// One tool's change reverted alone: its file back, the rest of the turn kept.
    #[tokio::test]
    async fn one_file_goes_back_the_rest_stays() {
        let root = std::env::temp_dir().join(format!("vesper-checkpoints-tool-{}", now_ms()));
        let (store, folder) = (root.join("checkpoints"), root.join("work"));
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("a.txt"), "a1").unwrap();
        std::fs::write(folder.join("b.txt"), "b1").unwrap();
        snapshot(&store, &folder, "chat-2", &[], "message", 1)
            .await
            .unwrap();
        // The tool edits a.txt, then another writes the new c.txt; b.txt changes too.
        let edit = snapshot(
            &store,
            &folder,
            "chat-2",
            &["a.txt".into()],
            "tool call_1 a.txt",
            2,
        )
        .await
        .unwrap();
        std::fs::write(folder.join("a.txt"), "a2").unwrap();
        let write = snapshot(
            &store,
            &folder,
            "chat-2",
            &["c.txt".into()],
            "tool call_2 c.txt",
            3,
        )
        .await
        .unwrap();
        std::fs::write(folder.join("c.txt"), "new").unwrap();
        std::fs::write(folder.join("b.txt"), "b2").unwrap();

        assert_eq!(
            changes(&store, &folder, "chat-2", &edit, &["a.txt".into()])
                .await
                .unwrap(),
            vec![Change {
                status: "M".into(),
                path: "a.txt".into()
            }]
        );
        // The diff says what a revert does: the tool's line goes, the old one comes back; nothing of b.txt.
        let shown = diff(&store, &folder, "chat-2", &edit, &["a.txt".into()])
            .await
            .unwrap();
        // What the turn changed, forward (then → now), is what a reviewer reads.
        let turn = changed_since(&store, &folder, "chat-2", &edit, None)
            .await
            .unwrap();
        assert!(turn.contains("-a1") && turn.contains("+a2"), "{turn}");
        let reviewed = review_diff(&store, &folder, "chat-2", &edit, &[write.clone(), edit.clone()]).await.unwrap();
        assert_eq!(reviewed.matches("diff --git a/a.txt b/a.txt").count(), 1, "{reviewed}");
        assert!(reviewed.contains("+a2") && reviewed.contains("+new") && !reviewed.contains("b.txt"), "{reviewed}");
        assert!(
            shown.contains("-a2") && shown.contains("+a1") && !shown.contains("b.txt"),
            "{shown}"
        );
        let (_, undo) = restore(&store, &folder, "chat-2", &edit, &["a.txt".into()])
            .await
            .unwrap();
        assert_eq!(std::fs::read_to_string(folder.join("a.txt")).unwrap(), "a1");
        assert_eq!(
            std::fs::read_to_string(folder.join("b.txt")).unwrap(),
            "b2",
            "the rest of the turn stays"
        );
        // Its undo covers that file only: the tool's version comes back, nothing else moves.
        restore(&store, &folder, "chat-2", &undo, &["a.txt".into()])
            .await
            .unwrap();
        assert_eq!(std::fs::read_to_string(folder.join("a.txt")).unwrap(), "a2");
        assert_eq!(std::fs::read_to_string(folder.join("b.txt")).unwrap(), "b2");
        assert!(folder.join("c.txt").exists());
        // The tool checkpoints are listed as `tool <id> <path>` (the chat's UI reads that label).
        let labels: Vec<String> = list(&store, &folder, "chat-2")
            .await
            .unwrap()
            .into_iter()
            .map(|c| c.label)
            .collect();
        assert!(
            labels.contains(&"tool call_1 a.txt".to_string())
                && labels.contains(&"tool call_2 c.txt".to_string()),
            "{labels:?}"
        );
        restore(&store, &folder, "chat-2", &write, &["c.txt".into()])
            .await
            .unwrap();
        assert!(
            !folder.join("c.txt").exists(),
            "a file the tool created goes away"
        );
        // One turn between two checkpoints (a film's diff), whatever came after.
        let next = snapshot(&store, &folder, "chat-2", &[], "next message", 4)
            .await
            .unwrap();
        std::fs::write(folder.join("b.txt"), "b3").unwrap();
        let between = changed_since(&store, &folder, "chat-2", &edit, Some(&next))
            .await
            .unwrap();
        assert!(
            between.contains("+a2") && !between.contains("b.txt") && !between.contains("b3"),
            "{between}"
        );
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn first_file_checkpoint_never_restores_untracked_neighbors() {
        let root = std::env::temp_dir().join(format!("vesper-scope-{}", uuid::Uuid::new_v4()));
        let (store, folder) = (root.join("checkpoints"), root.join("work"));
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("a.txt"), "old").unwrap();
        std::fs::write(folder.join("unrelated.txt"), "untouched").unwrap();
        assert!(list(&store, &folder, "conversation").await.unwrap().is_empty());
        assert!(!store.exists(), "listing a plain chat must not initialize Git");
        let id = snapshot(&store, &folder, "conversation", &["a.txt".into()], "tool call_1 a.txt", 1).await.unwrap();
        std::fs::write(folder.join("a.txt"), "new").unwrap();
        assert_eq!(changes(&store, &folder, "conversation", &id, &[]).await.unwrap(),
            vec![Change { status: "M".into(), path: "a.txt".into() }]);
        assert!(restore(&store, &folder, "conversation", &id, &["unrelated.txt".into()]).await.is_err());
        let (_, undo) = restore(&store, &folder, "conversation", &id, &[]).await.unwrap();
        assert_eq!(std::fs::read_to_string(folder.join("a.txt")).unwrap(), "old");
        assert_eq!(std::fs::read_to_string(folder.join("unrelated.txt")).unwrap(), "untouched");
        restore(&store, &folder, "conversation", &undo, &[]).await.unwrap();
        assert_eq!(std::fs::read_to_string(folder.join("a.txt")).unwrap(), "new");
        assert_eq!(std::fs::read_to_string(folder.join("unrelated.txt")).unwrap(), "untouched");
        let new = snapshot(&store, &folder, "conversation", &["created.txt".into()], "tool call_2 created.txt", 2).await.unwrap();
        std::fs::write(folder.join("created.txt"), "new file").unwrap();
        restore(&store, &folder, "conversation", &new, &[]).await.unwrap();
        assert!(!folder.join("created.txt").exists());
        assert!(folder.join("unrelated.txt").exists());
        std::fs::remove_dir_all(root).ok();
    }

    /// Two changes far apart in one file: only the first goes back.
    #[tokio::test]
    async fn one_hunk_goes_back_the_other_stays() {
        let root = std::env::temp_dir().join(format!("vesper-checkpoints-hunk-{}", now_ms()));
        let (store, folder) = (root.join("checkpoints"), root.join("work"));
        std::fs::create_dir_all(&folder).unwrap();
        let lines: Vec<String> = (1..=30).map(|n| format!("line {n}")).collect();
        std::fs::write(folder.join("f.txt"), lines.join("\n") + "\n").unwrap();
        let then = snapshot(&store, &folder, "chat-h", &[], "message", 1)
            .await
            .unwrap();
        let mut changed = lines.clone();
        changed[1] = "line 2 CHANGED".into();
        changed[27] = "line 28 CHANGED".into();
        std::fs::write(folder.join("f.txt"), changed.join("\n") + "\n").unwrap();

        let diff = diff(&store, &folder, "chat-h", &then, &[]).await.unwrap();
        assert_eq!(diff.matches("\n@@").count(), 2, "two hunks: {diff}");
        let chosen = std::collections::HashMap::from([("f.txt".to_string(), vec![0])]);
        let (_, undo) = restore_hunks(&store, &folder, "chat-h", &then, &chosen)
            .await
            .unwrap();
        let now = std::fs::read_to_string(folder.join("f.txt")).unwrap();
        assert!(
            now.contains("line 2\n") && now.contains("line 28 CHANGED"),
            "{now}"
        );
        restore(&store, &folder, "chat-h", &undo, &["f.txt".into()])
            .await
            .unwrap();
        assert!(
            std::fs::read_to_string(folder.join("f.txt"))
                .unwrap()
                .contains("line 2 CHANGED"),
            "and it can be undone"
        );
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn review_retries_only_git_index_lock_conflicts() {
        assert!(transient_index_lock(&std::io::Error::other(
            "Unable to create '/tmp/index-chat.lock': File exists."
        )));
        assert!(!transient_index_lock(&std::io::Error::other(
            "fatal: bad object abcdef"
        )));
        assert!(!transient_index_lock(&std::io::Error::other(
            "database is locked"
        )));
    }

    #[test]
    fn hunks_are_picked_by_file_and_order() {
        let diff = "diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1 +1 @@\n-x\n+y\n@@ -9 +9 @@\n-p\n+q\ndiff --git a/my b.txt b/my b.txt\n--- a/my b.txt\n+++ b/my b.txt\n@@ -1 +1 @@\n-m\n+n\n";
        let chosen = std::collections::HashMap::from([
            ("a".to_string(), vec![1]),
            ("my b.txt".to_string(), vec![0]),
        ]);
        assert_eq!(pick_hunks(diff, &chosen), "diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -9 +9 @@\n-p\n+q\ndiff --git a/my b.txt b/my b.txt\n--- a/my b.txt\n+++ b/my b.txt\n@@ -1 +1 @@\n-m\n+n\n");
        assert_eq!(pick_hunks(diff, &std::collections::HashMap::new()), "");
    }

    /// A chat that is gone leaves nothing behind; one that is still there keeps its checkpoints.
    #[tokio::test]
    async fn tidy_forgets_gone_chats() {
        let root = std::env::temp_dir().join(format!("vesper-checkpoints-tidy-{}", now_ms()));
        let (store, one, two) = (root.join("checkpoints"), root.join("one"), root.join("two"));
        for dir in [&one, &two] {
            std::fs::create_dir_all(dir).unwrap();
            std::fs::write(dir.join("f.txt"), "x").unwrap();
        }
        snapshot(&store, &one, "kept", &[], "m", 1).await.unwrap();
        snapshot(&store, &one, "gone", &[], "m", 2).await.unwrap();
        snapshot(&store, &two, "gone-too", &[], "m", 3)
            .await
            .unwrap();
        let alive = std::collections::HashSet::from(["kept".to_string()]);
        assert_eq!(tidy(&store, &alive).await.unwrap(), 2);
        assert_eq!(list(&store, &one, "kept").await.unwrap().len(), 1);
        assert!(list(&store, &one, "gone").await.unwrap().is_empty());
        assert!(
            !shadow(&store, &two).exists(),
            "a repository no chat uses goes whole"
        );
        let _ = std::fs::remove_dir_all(&root);
    }
}
