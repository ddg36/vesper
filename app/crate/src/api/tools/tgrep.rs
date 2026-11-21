//! Indexed grep for the native MCP relay. Pi's grep remains the fallback
//! only when the real tgrep executable is unavailable.
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, BufReader};
use tokio::process::Command;

const MATCH_LIMIT: u64 = 100;
const OUTPUT_BYTES: usize = 50 * 1024;
const STREAM_BYTES: u64 = 2 * 1024 * 1024;

fn executable() -> Result<Option<PathBuf>, String> {
    let name = if cfg!(windows) { "tgrep.exe" } else { "tgrep" };
    let mut directories = vec![crate::core::paths::pi_home().join("bin")];
    if let Some(path) = std::env::var_os("PATH") {
        directories.extend(std::env::split_paths(&path));
    }
    for directory in directories.into_iter().filter(|path| path.is_absolute()) {
        let candidate = directory.join(name);
        match std::fs::metadata(&candidate) {
            Ok(meta) if meta.is_file() => return Ok(Some(candidate)),
            Ok(_) => continue,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
            Err(error) => return Err(format!("tgrep discovery: {error}")),
        }
    }
    Ok(None)
}

pub(super) async fn search(workspace: &Path, args: &Value) -> Result<Option<Value>, String> {
    let Some(program) = executable()? else {
        return Ok(None);
    };
    search_with(&program, workspace, args).await
}

async fn search_with(
    program: &Path,
    workspace: &Path,
    args: &Value,
) -> Result<Option<Value>, String> {
    let pattern = args["pattern"].as_str().ok_or("tool.invalid_arguments")?;
    let path = args["path"]
        .as_str()
        .filter(|p| !p.is_empty())
        .unwrap_or(".");
    let target = if path == "~" || path.starts_with("~/") || path.starts_with("~\\") {
        crate::core::paths::home_dir()
            .ok_or("tgrep.home_unavailable")?
            .join(path.get(2..).unwrap_or_default())
    } else {
        workspace.join(path)
    };
    let meta = tokio::fs::metadata(&target)
        .await
        .map_err(|error| format!("tgrep search path: {error}"))?;
    let limit = args["limit"].as_u64().unwrap_or(MATCH_LIMIT).clamp(1, 2000);
    let context = args["context"].as_u64().unwrap_or(0).min(12);

    let mut command = Command::new(program);
    crate::core::process::hide_console(&mut command);
    command
        .current_dir(workspace)
        .kill_on_drop(true)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .args([
            "--no-config",
            "--json",
            "--line-number",
            "--hidden",
            "--color",
            "never",
        ]);
    if args["ignoreCase"] == true {
        command.arg("--ignore-case");
    }
    if args["literal"] == true {
        command.arg("--fixed-strings");
    }
    if let Some(glob) = args["glob"].as_str() {
        command.args(["--glob", glob]);
    }
    if context > 0 {
        command.arg("--context").arg(context.to_string());
    }
    // The argument separator prevents patterns or paths from becoming CLI flags.
    command.arg("--").arg(pattern).arg(&target);
    let mut child = match command.spawn() {
        Ok(child) => child,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(format!("tgrep launch: {error}")),
    };

    let stdout = child.stdout.take().ok_or("tgrep.stdout")?;
    let mut stderr = child.stderr.take().ok_or("tgrep.stderr")?;
    let diagnostics = tokio::spawn(async move {
        let mut bytes = Vec::new();
        let _ = (&mut stderr).take(8192).read_to_end(&mut bytes).await;
        let _ = tokio::io::copy(&mut stderr, &mut tokio::io::sink()).await;
        String::from_utf8_lossy(&bytes).trim().to_owned()
    });
    let mut reader = BufReader::new(stdout.take(STREAM_BYTES));
    let mut buffer = Vec::new();
    let mut output = String::new();
    let mut matched = 0u64;
    let mut received = 0u64;
    let mut truncated = false;
    let mut stop = false;
    loop {
        buffer.clear();
        let size = reader
            .read_until(b'\n', &mut buffer)
            .await
            .map_err(|e| e.to_string())?;
        if size == 0 {
            break;
        }
        received += size as u64;
        if received >= STREAM_BYTES {
            truncated = true;
            stop = true;
            break;
        }
        let event: Value = serde_json::from_slice(&buffer)
            .map_err(|error| format!("tgrep invalid JSON output: {error}"))?;
        let kind = event["type"].as_str().unwrap_or_default();
        if !matches!(kind, "match" | "context") {
            continue;
        }
        if kind == "match" {
            if matched == limit {
                truncated = true;
                stop = true;
                break;
            }
            matched += 1;
        }
        let data = &event["data"];
        let file = data["path"]["text"].as_str().ok_or("tgrep.invalid_path")?;
        let file = Path::new(file);
        let display = if meta.is_dir() {
            file.strip_prefix(&target).unwrap_or(file).to_string_lossy()
        } else {
            file.file_name()
                .unwrap_or(file.as_os_str())
                .to_string_lossy()
        };
        let line = data["line_number"].as_u64().ok_or("tgrep.invalid_line")?;
        let text = data["lines"]["text"]
            .as_str()
            .ok_or("tgrep.invalid_text")?
            .trim_end_matches(['\r', '\n']);
        let short: String = text.chars().take(2000).collect();
        let sep = if kind == "match" { ':' } else { '-' };
        let row = format!("{}{sep}{line}{sep} {short}\n", display.replace('\\', "/"));
        if output.len() + row.len() > OUTPUT_BYTES {
            truncated = true;
            stop = true;
            break;
        }
        output.push_str(&row);
    }
    if stop {
        child
            .kill()
            .await
            .map_err(|error| format!("tgrep stop: {error}"))?;
    }
    let status = child
        .wait()
        .await
        .map_err(|error| format!("tgrep wait: {error}"))?;
    let stderr = diagnostics
        .await
        .map_err(|error| format!("tgrep diagnostic: {error}"))?;
    if !stop && !matches!(status.code(), Some(0 | 1)) {
        return Err(format!("tgrep failed ({status}): {stderr}"));
    }
    if output.is_empty() && !truncated {
        output.push_str("No matches found");
    }
    if truncated {
        output.push_str("\n[Search output limit reached. Refine the pattern or path.]");
    }
    Ok(Some(json!({
        "content":[{"type":"text","text":output.trim_end()}],
        "details":{"engine":"tgrep","matches":matched,"truncated":truncated},
        "isError":false
    })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn unavailable_executable_requests_grep_fallback() {
        let workspace = std::env::temp_dir();
        let missing = workspace.join(format!("no-tgrep-{}", uuid::Uuid::new_v4()));
        assert!(
            search_with(&missing, &workspace, &json!({"pattern":"test"}))
                .await
                .unwrap()
                .is_none()
        );
    }

    #[tokio::test]
    async fn real_tgrep_matches_and_does_not_fallback_for_no_matches_or_errors() {
        let Some(program) = executable().unwrap() else {
            return;
        };
        let root = std::env::temp_dir().join(format!("vesper-tgrep-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let path = root.join("fixture.txt");
        std::fs::write(&path, "before\nTgrepExample\nTgrepExample twice\nafter\n").unwrap();
        let result = search_with(&program, &root, &json!({"pattern":"tgrepexample","path":"fixture.txt","ignoreCase":true,"literal":true,"limit":1,"context":1})).await.unwrap().unwrap();
        assert_eq!(result["details"]["engine"], "tgrep");
        assert_eq!(result["details"]["matches"], 1);
        let output = result["content"][0]["text"].as_str().unwrap();
        assert!(output.contains("fixture.txt:2: TgrepExample") && output.contains("before"));
        let empty = search_with(
            &program,
            &root,
            &json!({"pattern":"missing","path":"fixture.txt"}),
        )
        .await
        .unwrap()
        .unwrap();
        assert_eq!(empty["content"][0]["text"], "No matches found");
        let invalid = search_with(
            &program,
            &root,
            &json!({"pattern":"[","path":"fixture.txt"}),
        )
        .await;
        assert!(invalid.is_err());
        std::fs::remove_dir_all(root).unwrap();
    }
}
