// Living project memory: after a turn that changed files, the local model
// writes down what was decided, why and the key files, one entry appended to
// a Wiki page per project folder (`<workspace>/wiki/Project memory/<folder>.md`,
// read and edited in the Wiki tab). Vesper's Pi extension puts the page's
// newest entries in the system prompt before each turn (pi-extension/memory.ts).

use std::path::{Path, PathBuf};
use std::time::Duration;

use axum::extract::{Path as UrlPath, State};
use axum::http::StatusCode;
use axum::Json;
use serde_json::{json, Value};

use super::checkpoints::{
    review_diff, clip, commit_id, folder, language, list, store, ReviewBody,
};
use crate::api::ApiError;
use crate::core::auth::AuthError;
use crate::core::paths;
use crate::core::sessions::Caller;
use crate::state::AppState;

const MEMORY_DIR: &str = "Project memory";
/// What a turn's change the model reads.
const DIFF_MAX: usize = 16 * 1024;
/// What Pi reads: the newest entries up to this size.
const RECALL_MAX: usize = 6 * 1024;

const MEMORY_PROMPT: &str = "You keep a project's decision log. From the request and the code change below, write 1 to 3 short \
bullet points: what was decided or built, why, and the key files. Only facts the change shows. No preamble, no headings. \
Write in this language: ";

const INTRO: &str = "What was decided in this project and why, one entry per turn that changed files. Edit freely: Pi reads the newest entries.";

/// The project's page: named after its folder.
// ponytail: two projects with the same folder name share a page; key by a path hash if that bites.
pub fn page(wiki: &Path, folder: &Path) -> PathBuf {
    let name = folder
        .file_name()
        .map(|n| n.to_string_lossy().trim_start_matches('.').to_string())
        .filter(|n| !n.is_empty())
        .unwrap_or_else(|| "workspace".into());
    wiki.join(MEMORY_DIR).join(format!("{name}.md"))
}

/// Marks the turn an entry came from, so a second window ending the same turn adds nothing.
fn mark(commit: &str) -> String {
    format!("<!-- turn {commit} -->")
}

pub fn entry(day: &str, request: &str, notes: &str, commit: &str) -> String {
    let title: String = request
        .lines()
        .find(|l| !l.trim().is_empty())
        .unwrap_or("")
        .trim()
        .chars()
        .take(80)
        .collect();
    format!(
        "\n### {day} — {title}\n{}\n{}\n",
        mark(commit),
        notes.trim()
    )
}

/// What Pi reads: the page without its turn marks and intro (the person's own
/// notes stay), at most `max` bytes, the newest, starting on an entry when cut.
pub fn recent(page: &str, max: usize) -> String {
    let clean = page
        .lines()
        .filter(|l| !l.starts_with("<!-- turn ") && *l != INTRO)
        .collect::<Vec<_>>()
        .join("\n");
    if clean.len() <= max {
        return clean.trim().to_string();
    }
    let mut cut = clean.len() - max;
    while !clean.is_char_boundary(cut) {
        cut += 1;
    }
    let tail = &clean[cut..];
    tail.find("\n### ")
        .map_or(tail, |at| &tail[at + 1..])
        .trim()
        .to_string()
}

async fn wiki(state: &AppState, user_id: i64) -> Result<PathBuf, ApiError> {
    let workspace = paths::user_workspace(&state.db, &paths::data_dir(), user_id)
        .await
        .map_err(ApiError::internal)?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "auth.user_not_found"))?;
    Ok(workspace.join("wiki"))
}

/// The turn after checkpoint `commit`, remembered on the project's page.
pub async fn remember_route(
    State(state): State<AppState>,
    caller: Caller,
    UrlPath((id, commit)): UrlPath<(String, String)>,
    Json(body): Json<ReviewBody>,
) -> Result<Json<Value>, ApiError> {
    let dir = folder(&state, &caller, &id).await?;
    let commit = commit_id(&commit)?;
    let file = page(&wiki(&state, caller.user_id).await?, &dir);
    let before = std::fs::read_to_string(&file).unwrap_or_default();
    if before.contains(&mark(commit)) {
        return Ok(Json(json!({ "saved": false })));
    }
    let mut diff = review_diff(&store(), &dir, &id, commit, &body.tool_checkpoints)
        .await
        .map_err(ApiError::internal)?;
    if diff.trim().is_empty() {
        return Ok(Json(json!({ "saved": false })));
    }
    clip(&mut diff, DIFF_MAX);
    let request = match body.request {
        Some(text) => text.chars().take(2000).collect(),
        None => list(&store(), &dir, &id)
            .await
            .map_err(ApiError::internal)?
            .into_iter()
            .find(|c| c.id == commit)
            .map(|c| c.label)
            .unwrap_or_default(),
    };
    let (notes, _) = crate::llm::complete_local(
        &state.pi.agent_dir(),
        &format!("{MEMORY_PROMPT}{}", language(&body.lang)),
        &format!("Request:\n{request}\n\nChange:\n{diff}"),
        Duration::from_secs(120),
    )
    .await
    .map_err(|code| ApiError::new(StatusCode::SERVICE_UNAVAILABLE, code))?;
    if notes.trim().is_empty() {
        return Ok(Json(json!({ "saved": false })));
    }
    let day = chrono::Local::now().format("%Y-%m-%d").to_string();
    let head = if before.is_empty() {
        format!(
            "# {}\n\n{INTRO}\n",
            file.file_stem().unwrap_or_default().to_string_lossy()
        )
    } else {
        String::new()
    };
    std::fs::create_dir_all(file.parent().unwrap_or(&file)).map_err(ApiError::internal)?;
    std::fs::write(
        &file,
        format!("{before}{head}{}", entry(&day, &request, &notes, commit)),
    )
    .map_err(ApiError::internal)?;
    Ok(Json(
        json!({ "saved": true, "page": format!("{MEMORY_DIR}/{}", file.file_name().unwrap_or_default().to_string_lossy()) }),
    ))
}

/// Vesper's Pi extension, before a turn: the newest entries of the chat's project page.
pub async fn recall_route(
    State(state): State<AppState>,
    caller: Caller,
) -> Result<Json<Value>, ApiError> {
    if caller.client != "pi" {
        return Err(AuthError::Forbidden.into());
    }
    let Some(chat_id) = crate::api::permissions::lane_chat(&state, &caller.session_id).await?
    else {
        return Ok(Json(json!({ "memory": "" })));
    };
    let Ok(Some(dir)) = paths::workspace(
        &state.db,
        &paths::data_dir(),
        caller.user_id,
        Some(&chat_id),
    )
    .await
    else {
        return Ok(Json(json!({ "memory": "" })));
    };
    let text = std::fs::read_to_string(page(&wiki(&state, caller.user_id).await?, &dir))
        .unwrap_or_default();
    Ok(Json(json!({ "memory": recent(&text, RECALL_MAX) })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_project_page_keeps_turns_and_pi_reads_the_newest() {
        let wiki = Path::new("/w/wiki");
        assert_eq!(
            page(wiki, Path::new("/home/a/vesper")),
            PathBuf::from("/w/wiki/Project memory/vesper.md")
        );
        assert_eq!(
            page(wiki, Path::new("/home/a/.hidden")),
            PathBuf::from("/w/wiki/Project memory/hidden.md")
        );
        assert_eq!(
            page(wiki, Path::new("/")),
            PathBuf::from("/w/wiki/Project memory/workspace.md")
        );

        let one = entry(
            "2026-09-28",
            "\n  add dark mode to the footer\nmore",
            "- Footer reads the theme tokens",
            "a".repeat(40).as_str(),
        );
        assert!(one.starts_with("\n### 2026-09-28 — add dark mode to the footer\n<!-- turn aaaa"));
        assert!(one.ends_with("- Footer reads the theme tokens\n"));

        let page_text = format!(
            "# vesper\n\n{INTRO}\nNever touch the db by hand.\n{}{}",
            entry("d1", "first", &"x".repeat(300), "1"),
            entry("d2", "second", "- small", "2")
        );
        assert_eq!(recent(&page_text, 120), "### d2 — second\n- small");
        let whole = recent(&page_text, 4096);
        assert!(
            whole.starts_with("# vesper\n\nNever touch the db by hand.")
                && !whole.contains("<!--")
                && !whole.contains(INTRO),
            "{whole}"
        );
        assert_eq!(recent("# short", 120), "# short");
        assert!(recent(&"ñ".repeat(100), 51).chars().all(|c| c == 'ñ'));
    }
}
