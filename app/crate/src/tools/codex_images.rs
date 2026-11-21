// Subscription-backed image generation via the official Codex CLI.
// This is a Vesper tool, not an OpenAI Images API client. Codex uses the
// user's existing ChatGPT login and its built-in $imagegen tool; no API key.
// Each invocation works in an isolated folder, never the user's project.
use std::path::PathBuf;
use std::time::Duration;

use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use serde_json::{json, Value};
use tokio::process::Command;

use super::{BoxRun, Tool, ToolCtx};
use crate::core::paths;
use crate::features::scratchpad::files;

pub const GENERATE: Tool = Tool {
    name: "codex.image_generate",
    description: "Generate an actual raster image using Codex's built-in image generation and the user's ChatGPT subscription (not the separately billed OpenAI API). Returns the picture as an image and saves it in Vesper. Use when the person asks to create an illustration, artwork or new image; do not simulate an image with SVG or ASCII. This consumes Codex usage quota.",
    input_schema: || json!({
        "type": "object", "additionalProperties": false, "required": ["prompt"],
        "properties": { "prompt": { "type": "string", "minLength": 3, "maxLength": 2500 } }
    }),
    // Generation consumes a limited account quota. A separate, revocable
    // approval is appropriate; Pi cannot spend it without Vesper's gate.
    risk: |args| ("medium", args["prompt"].as_str().unwrap_or_default().chars().take(100).collect()),
    run: generate,
};

/// Prefer a native binary, not a Windows .cmd script interpreted by a shell.
/// CODEX_CLI_PATH allows portable/custom installations.
pub(crate) fn codex_executable() -> PathBuf {
    if let Some(path) = std::env::var_os("CODEX_CLI_PATH") {
        return PathBuf::from(path);
    }
    #[cfg(windows)]
    {
        if let Some(appdata) = std::env::var_os("APPDATA") {
            let npm = PathBuf::from(appdata).join("npm").join("node_modules")
                .join("@openai").join("codex").join("node_modules")
                .join("@openai").join("codex-win32-x64").join("vendor")
                .join("x86_64-pc-windows-msvc").join("bin").join("codex.exe");
            if npm.is_file() {
                return npm;
            }
        }
    }
    PathBuf::from("codex")
}

/// Resolve the command as the child process would, without invoking a shell.
fn resolve_command(command: &std::path::Path) -> Option<PathBuf> {
    if command.components().count() > 1 {
        return Some(command.to_owned());
    }
    std::env::split_paths(&std::env::var_os("PATH")?)
        .map(|dir| dir.join(command))
        .find(|path| path.is_file())
}

/// The Windows npm shim can be invoked from WSL, but its Codex process needs
/// Windows paths. Do not convert paths for a native Linux Codex installation.
fn is_windows_codex_shim(path: &std::path::Path, contents: &str) -> bool {
    path.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("exe"))
        || (contents.contains("node.exe") && contents.contains("@openai/codex/bin/codex.js"))
}

async fn codex_job_argument(executable: &std::path::Path, job: &std::path::Path) -> Result<std::ffi::OsString, String> {
    // Linux-only WSL interoperability for Windows Codex shims. Native Windows
    // passes native paths directly and never launches wslpath or Debian.
    if !cfg!(target_os = "linux") || std::env::var_os("WSL_DISTRO_NAME").is_none() {
        return Ok(job.as_os_str().to_owned());
    }
    let resolved = resolve_command(executable).unwrap_or_else(|| executable.to_owned());
    let contents = std::fs::read_to_string(&resolved).unwrap_or_default();
    if !is_windows_codex_shim(&resolved, &contents) {
        return Ok(job.as_os_str().to_owned());
    }
    let output = Command::new("wslpath").arg("-w").arg(job).output().await
        .map_err(|_| "codex.image_wsl_path_conversion_failed".to_string())?;
    if !output.status.success() {
        return Err("codex.image_wsl_path_conversion_failed".into());
    }
    let path = String::from_utf8(output.stdout).map_err(|_| "codex.image_wsl_path_conversion_failed".to_string())?;
    let path = path.trim_end_matches(['\r', '\n']);
    if path.is_empty() { return Err("codex.image_wsl_path_conversion_failed".into()); }
    Ok(path.into())
}

async fn generate_image(ctx: ToolCtx, prompt: &str) -> Result<Value, String> {
    let job = paths::data_dir().join("codex-image-jobs").join(uuid::Uuid::new_v4().to_string());
    tokio::fs::create_dir_all(&job).await.map_err(|_| "codex.image_storage_failed")?;
    let result = generate_into(&ctx, prompt, &job).await;
    // Saved originals live in note_files; never retain Codex's temporary agent files.
    let _ = tokio::fs::remove_dir_all(&job).await;
    result
}

/// Return a safe diagnostic code, not the private Codex transcript.
fn classify_cli_failure(stderr: &[u8], stdout: &[u8]) -> &'static str {
    let text = format!("{}\n{}", String::from_utf8_lossy(stderr), String::from_utf8_lossy(stdout)).to_lowercase();
    let has = |terms: &[&str]| terms.iter().any(|term| text.contains(term));
    if has(&["the system cannot find the path specified", "the system cannot find the file specified",
        "el sistema no puede encontrar la ruta", "no such file or directory", "enoent",
        "os error 2", "os error 3", "winerror 2", "winerror 3"]) { return "codex.image_path_not_found"; }
    if has(&["login required", "not logged in", "please sign in", "please log in",
        "not authenticated", "authentication required", "token expired", "401 unauthorized"]) { return "codex.image_login_required"; }
    if has(&["quota exceeded", "rate limit exceeded", "usage limit reached", "too many requests"]) { return "codex.image_quota_or_rate_limit"; }
    if has(&["image_gen is unavailable", "image generation is unavailable", "unknown tool image_gen"]) { return "codex.image_tool_unavailable"; }
    if has(&["access is denied", "permission denied", "sandbox initialization failed"]) { return "codex.image_permission_denied"; }
    if has(&["network error", "connection refused", "connection timed out"]) { return "codex.image_network_error"; }
    "codex.image_generation_failed"
}

/// Recover only images from the *current* Codex run, not the latest image
/// in the profile (which could belong to another chat). Codex's built-in
/// image_gen stores them in CODEX_HOME/generated_images/<session-id>/.
fn codex_session_id(stderr: &[u8], stdout: &[u8]) -> Option<uuid::Uuid> {
    for output in [stderr, stdout] {
        for line in String::from_utf8_lossy(output).lines() {
            if let Some(id) = line.trim().strip_prefix("session id: ") {
                if let Ok(id) = uuid::Uuid::parse_str(id.trim()) { return Some(id); }
            }
        }
    }
    None
}

/// The npm shim under WSL launches *Windows* node.exe, whose CODEX_HOME is
/// the Windows user's profile, not the backend's /home/<linux-user>/.codex.
fn codex_generated_root(executable: &std::path::Path) -> Option<PathBuf> {
    let resolved = resolve_command(executable).unwrap_or_else(|| executable.to_owned());
    let contents = std::fs::read_to_string(&resolved).unwrap_or_default();
    if is_windows_codex_shim(&resolved, &contents) {
        for dir in resolved.ancestors() {
            if dir.file_name().is_some_and(|name| name.eq_ignore_ascii_case("AppData")) {
                return Some(dir.parent()?.join(".codex").join("generated_images"));
            }
        }
    }
    Some(std::env::var_os("CODEX_HOME")
        .map(PathBuf::from)
        .or_else(|| paths::home_dir().map(|home| home.join(".codex")))?
        .join("generated_images"))
}

async fn codex_generated_png(executable: &std::path::Path, stderr: &[u8], stdout: &[u8]) -> Option<Vec<u8>> {
    let id = codex_session_id(stderr, stdout)?;
    let dir = codex_generated_root(executable)?.join(id.to_string());
    let mut files = tokio::fs::read_dir(dir).await.ok()?;
    let mut candidates = Vec::new();
    while let Ok(Some(entry)) = files.next_entry().await {
        let path = entry.path();
        if !entry.file_type().await.ok()?.is_file() ||
           !path.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("png")) { continue; }
        let metadata = entry.metadata().await.ok()?;
        if metadata.len() > 0 && metadata.len() <= 30 * 1024 * 1024 {
            candidates.push((metadata.modified().ok(), path));
        }
    }
    // Exactly one requested image; if Codex produced multiple, use the newest
    // within this invocation's session folder only.
    candidates.sort_by_key(|(time, _)| *time);
    let (_, path) = candidates.pop()?;
    tokio::fs::read(path).await.ok()
}

async fn generate_into(ctx: &ToolCtx, prompt: &str, job: &std::path::Path) -> Result<Value, String> {
    let destination = job.join("image.png");
    let instruction = format!(
        "Use ONLY Codex built-in $imagegen with this ChatGPT login. Do NOT use OPENAI_API_KEY, an Images API endpoint, python image_gen.py, API-billed fallback, or SVG/HTML placeholders. Generate exactly one real raster PNG image based on the following person's request, as allowed by image generation policy. Leave the image in the built-in image_gen default session output folder: Vesper will import it directly. Do NOT run shell commands to copy, move or rename the file; Windows/WSL path conversions make that unreliable. Do not read or change any project files. If the built-in image tool is unavailable, report failure rather than using another provider.\n\nImage request:\n{prompt}"
    );
    let executable = codex_executable();
    let job_argument = codex_job_argument(&executable, job).await?;
    let mut command = Command::new(&executable);
    #[cfg(windows)]
    command.creation_flags(0x08000000);
    command
        .arg("exec").arg("--skip-git-repo-check").arg("--ephemeral")
        .arg("--sandbox").arg("workspace-write")
        .arg("-C").arg(job_argument).arg(instruction)
        .current_dir(job)
        // Codex exec can try reading extra text from inherited stdin even
        // when the prompt argument is present. Never block on Vesper's stdin.
        .stdin(std::process::Stdio::null())
        // Intentionally prevent any accidental transition to usage-billed API.
        .env_remove("OPENAI_API_KEY")
        .kill_on_drop(true);
    let output = tokio::time::timeout(Duration::from_secs(390), command.output())
        .await
        .map_err(|_| "codex.image_timeout".to_string())?
        .map_err(|err| if err.kind() == std::io::ErrorKind::NotFound {
            "codex.cli_not_installed".to_string()
        } else {
            "codex.image_process_spawn_failed".to_string()
        })?;
    // Prefer an output explicitly deposited in the isolated workdir. If Codex
    // returned a generated image but its shell copy failed (common with a
    // Windows CLI launched from WSL), read only this session's default image.
    let image = match tokio::fs::read(&destination).await {
        Ok(image) => image,
        Err(_) => match codex_generated_png(&executable, &output.stderr, &output.stdout).await {
            Some(image) => image,
            None if !output.status.success() => {
                let kind = classify_cli_failure(&output.stderr, &output.stdout);
                tracing::warn!(error = kind, exit_status = ?output.status.code(),
                    "Codex image generation failed");
                return Err(kind.into());
            }
            None => return Err("codex.image_not_created".into()),
        },
    };
    let saved = files::save(&ctx.db, &paths::data_dir(), ctx.user_id, None, &image)
        .await
        .map_err(|_| "codex.image_invalid_or_too_large".to_string())?;
    Ok(json!({
        "file_id": saved.id,
        "url": format!("/api/scratchpad/files/{}", saved.id),
        "engine": "codex_subscription",
        "content": [
            { "type": "text", "text": format!("Codex generated and saved an image for: {}. Vesper file id: {}.", prompt, saved.id) },
            { "type": "image", "mimeType": saved.mime, "data": B64.encode(&image) }
        ]
    }))
}

fn generate(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let prompt = args["prompt"].as_str().ok_or("codex.image_prompt_required")?.trim();
        if prompt.is_empty() {
            return Err("codex.image_prompt_required".to_string());
        }
        generate_image(ctx, prompt).await
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognizes_windows_shim_without_misclassifying_native_codex() {
        assert!(is_windows_codex_shim(std::path::Path::new("/mnt/c/npm/codex"), "node.exe @openai/codex/bin/codex.js"));
        assert!(is_windows_codex_shim(std::path::Path::new("/mnt/c/codex.exe"), ""));
        assert!(!is_windows_codex_shim(std::path::Path::new("/usr/local/bin/codex"), "#!/bin/sh\nexec node codex.js"));
    }

    #[test]
    fn cli_error_codes_are_specific_and_do_not_expose_output() {
        assert_eq!(classify_cli_failure(b"The system cannot find the path specified.", b""), "codex.image_path_not_found");
        assert_eq!(classify_cli_failure(b"", b"WinError 3"), "codex.image_path_not_found");
        assert_eq!(classify_cli_failure(b"login required", b""), "codex.image_login_required");
        assert_eq!(classify_cli_failure(b"rate limit exceeded", b""), "codex.image_quota_or_rate_limit");
        assert_eq!(classify_cli_failure(b"image_gen is unavailable", b""), "codex.image_tool_unavailable");
        assert_eq!(classify_cli_failure(b"access is denied", b""), "codex.image_permission_denied");
        assert_eq!(classify_cli_failure(b"unexpected provider error", b""), "codex.image_generation_failed");
    }

    #[test]
    fn image_cli_classifies_paths_separately_from_account_failures() {
        assert_eq!(classify_cli_failure(b"The system cannot find the path specified.", b""), "codex.image_path_not_found");
        assert_eq!(classify_cli_failure(b"", b"WinError 3"), "codex.image_path_not_found");
        assert_eq!(classify_cli_failure(b"login required", b""), "codex.image_login_required");
        assert_eq!(classify_cli_failure(b"rate limit exceeded", b""), "codex.image_quota_or_rate_limit");
        assert_eq!(classify_cli_failure(b"image_gen is unavailable", b""), "codex.image_tool_unavailable");
        assert_eq!(classify_cli_failure(b"access is denied", b""), "codex.image_permission_denied");
        assert_eq!(classify_cli_failure(b"unknown failure", b""), "codex.image_generation_failed");
    }

    #[test]
    fn image_session_id_and_windows_generated_folder_are_independent_of_linux_home() {
        let id = uuid::Uuid::new_v4();
        let output = format!("OpenAI Codex\nsession id: {id}\nuser\n");
        assert_eq!(codex_session_id(output.as_bytes(), b""), Some(id));
        assert_eq!(codex_session_id(b"", output.as_bytes()), Some(id));
        assert_eq!(codex_session_id(b"no session", b""), None);
        let exe = std::path::Path::new("/mnt/c/Users/Example/AppData/Roaming/npm/codex.exe");
        assert_eq!(codex_generated_root(exe), Some(PathBuf::from("/mnt/c/Users/Example/.codex/generated_images")));
    }

    #[tokio::test]
    async fn imports_only_the_matching_codex_generation_session() {
        let root = std::env::temp_dir().join(format!("vesper-codex-test-{}", uuid::Uuid::new_v4()));
        let exe = root.join("AppData/Roaming/npm/codex.exe");
        tokio::fs::create_dir_all(exe.parent().unwrap()).await.unwrap();
        tokio::fs::write(&exe, b"unused executable").await.unwrap();
        let wanted = uuid::Uuid::new_v4();
        let other = uuid::Uuid::new_v4();
        for (session, bytes) in [(wanted, b"expected".as_slice()), (other, b"other".as_slice())] {
            let folder = root.join(".codex/generated_images").join(session.to_string());
            tokio::fs::create_dir_all(&folder).await.unwrap();
            tokio::fs::write(folder.join("exec-test.png"), bytes).await.unwrap();
        }
        let log = format!("session id: {wanted}\n");
        assert_eq!(codex_generated_png(&exe, log.as_bytes(), b"").await, Some(b"expected".to_vec()));
        assert_eq!(codex_generated_png(&exe, b"session id: 00000000-0000-0000-0000-000000000000", b"").await, None);
        tokio::fs::remove_dir_all(root).await.unwrap();
    }

    #[test]
    fn catalog_describes_subscription_not_api() {
        assert_eq!(GENERATE.name, "codex.image_generate");
        assert_eq!((GENERATE.risk)(&json!({"prompt": "adult anime portrait"})).0, "medium");
        assert!(GENERATE.description.contains("ChatGPT subscription"));
        assert!((GENERATE.input_schema)()["properties"]["prompt"].is_object());
    }
}
