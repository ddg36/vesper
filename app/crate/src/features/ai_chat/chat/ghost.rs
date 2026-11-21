// Ghost tests: after an edit / write, the tests of that file run in the
// background in the chat's folder and the tool turns green or red. Which
// tests: the file itself when it is one, else the one next to it
// (`x.test.ts`, `test_x.py`, `tests/test_x.py`). Through the chat's
// permission gate, like the Canvas' ▶ (it runs the project's code).
// ponytail: JS/TS (node) and Python (pytest) only; Rust would fight `cargo
// watch` for the target dir, add with its own target dir when wanted.

use std::path::{Path, PathBuf};
use std::time::Instant;

use axum::extract::{Path as UrlPath, State};
use axum::http::StatusCode;
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};

use super::checkpoints::{folder, inside};
use crate::api::ApiError;
use crate::core::auth::{AuthError, LOGIN_CLIENTS};
use crate::core::discovery;
use crate::core::sessions::Caller;
use crate::features::scratchpad::runs;
use crate::state::AppState;

/// The end of the output is where a failure says what broke.
const OUTPUT_TAIL: usize = 4000;

fn is_test(name: &str) -> bool {
    name.contains(".test.")
        || (name.starts_with("test_") || name.ends_with("_test.py")) && name.ends_with(".py")
}

/// The test of a file (relative to the folder), when there is one.
pub fn test_of(folder: &Path, rel: &str) -> Option<String> {
    let file = Path::new(rel);
    if is_test(file.file_name()?.to_str()?) {
        return Some(rel.to_string());
    }
    let dir = file.parent().unwrap_or(Path::new(""));
    let (stem, ext) = (file.file_stem()?.to_str()?, file.extension()?.to_str()?);
    let candidates: Vec<PathBuf> = match ext {
        "ts" | "tsx" | "mjs" | "js" => ["ts", "mjs", "js"]
            .iter()
            .map(|e| dir.join(format!("{stem}.test.{e}")))
            .collect(),
        "py" => vec![
            dir.join(format!("test_{stem}.py")),
            dir.join("tests").join(format!("test_{stem}.py")),
            Path::new("tests").join(format!("test_{stem}.py")),
        ],
        _ => vec![],
    };
    candidates
        .into_iter()
        .find(|c| folder.join(c).is_file())
        .map(|c| c.to_string_lossy().into_owned())
}

/// The shell line that runs a test (`exec`: a timeout kills the runner itself).
pub fn command(folder: &Path, test: &str) -> Option<String> {
    let quoted = format!("'{}'", test.replace('\'', r"'\''"));
    if test.ends_with(".py") {
        let python = if folder.join(".venv/bin/python3").is_file() {
            ".venv/bin/python3"
        } else {
            "python3"
        };
        Some(format!("exec {python} -m pytest -q -x {quoted}"))
    } else if test.ends_with(".ts") {
        Some(format!("exec node --experimental-strip-types {quoted}"))
    } else if test.ends_with(".mjs") || test.ends_with(".js") {
        Some(format!("exec node {quoted}"))
    } else {
        None
    }
}

pub fn verdict(ok: bool, error: Option<&str>, output: &str) -> &'static str {
    match (ok, error) {
        (true, _) => "pass",
        (_, Some("notes.run_timeout")) => "timeout",
        _ if output.contains("No module named pytest") => "none",
        _ => "fail",
    }
}

fn tail(text: &str, max: usize) -> &str {
    let mut start = text.len().saturating_sub(max);
    while !text.is_char_boundary(start) {
        start += 1;
    }
    &text[start..]
}

#[derive(Deserialize)]
pub struct Edited {
    path: String,
}

pub async fn route(
    State(state): State<AppState>,
    caller: Caller,
    UrlPath(id): UrlPath<String>,
    Json(body): Json<Edited>,
) -> Result<Json<Value>, ApiError> {
    if !LOGIN_CLIENTS.contains(&caller.client.as_str()) {
        return Err(AuthError::Forbidden.into());
    }
    let dir = folder(&state, &caller, &id).await?;
    let none = || Ok(Json(json!({ "status": "none" })));
    let Some(test) = inside(&dir, &body.path).and_then(|rel| test_of(&dir, &rel)) else {
        return none();
    };
    let Some(line) = command(&dir, &test) else {
        return none();
    };
    let bash = discovery::find_binary("bash", &["sh"])
        .ok_or_else(|| ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "notes.run_unsupported"))?;
    let req = crate::core::permissions::Request {
        user_id: caller.user_id,
        scope: "tool".into(),
        target: "chat.tests".into(),
        resource: line.clone(),
        client: caller.client.clone(),
        chat_id: Some(id.clone()),
        risk: "medium".into(),
    };
    if !crate::core::permissions::check_and_wait(&state.db, &state.hub, &req, &caller.session_id)
        .await?
    {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "permission.denied"));
    }
    let started = Instant::now();
    let (ok, stdout, stderr, error) = runs::execute(&bash, &["-s"], &line, &dir).await;
    let output = format!("{stdout}{stderr}");
    Ok(Json(json!({
        "status": verdict(ok, error.as_deref(), &output),
        "test": test,
        "command": line,
        "output": tail(output.trim_end(), OUTPUT_TAIL),
        "duration_ms": started.elapsed().as_millis() as u64,
    })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_edit_finds_its_test_and_how_to_run_it() {
        let root = std::env::temp_dir().join(format!("vesper-ghost-{}", std::process::id()));
        for f in [
            "ui/a.ts",
            "ui/a.test.ts",
            "py/m.py",
            "py/tests/test_m.py",
            "py/.venv/bin/python3",
            "b.js",
            "c.rs",
            "it's.test.mjs",
        ] {
            std::fs::create_dir_all(root.join(f).parent().unwrap()).unwrap();
            std::fs::write(root.join(f), "").unwrap();
        }
        assert_eq!(test_of(&root, "ui/a.ts").as_deref(), Some("ui/a.test.ts"));
        assert_eq!(
            test_of(&root, "ui/a.test.ts").as_deref(),
            Some("ui/a.test.ts")
        );
        assert_eq!(
            test_of(&root, "py/m.py").as_deref(),
            Some("py/tests/test_m.py")
        );
        assert_eq!(test_of(&root, "b.js"), None);
        assert_eq!(test_of(&root, "c.rs"), None);

        assert_eq!(
            command(&root, "ui/a.test.ts").unwrap(),
            "exec node --experimental-strip-types 'ui/a.test.ts'"
        );
        assert_eq!(
            command(&root, "it's.test.mjs").unwrap(),
            r"exec node 'it'\''s.test.mjs'"
        );
        assert_eq!(
            command(&root, "py/tests/test_m.py").unwrap(),
            "exec python3 -m pytest -q -x 'py/tests/test_m.py'"
        );
        assert_eq!(
            command(&root.join("py"), "tests/test_m.py").unwrap(),
            "exec .venv/bin/python3 -m pytest -q -x 'tests/test_m.py'"
        );
        assert_eq!(command(&root, "x.test.tsx"), None);

        assert_eq!(verdict(true, None, ""), "pass");
        assert_eq!(verdict(false, Some("exit 1"), "AssertionError"), "fail");
        assert_eq!(verdict(false, Some("notes.run_timeout"), ""), "timeout");
        assert_eq!(
            verdict(false, Some("exit 1"), "No module named pytest"),
            "none"
        );
        assert_eq!(
            (tail("abcñ", 2), tail("abcñ", 3), tail("ab", 9)),
            ("ñ", "cñ", "ab")
        );
        std::fs::remove_dir_all(&root).unwrap();
    }
}
