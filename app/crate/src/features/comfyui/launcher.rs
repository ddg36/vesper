// Read-only ComfyUI identification. Never run a launcher or import Python.
use axum::extract::State;
use axum::{http::StatusCode, Json};
use serde::{Deserialize, Serialize};
use std::io::Read;
use std::path::{Path, PathBuf};

use crate::api::ApiError;
use crate::core::sessions::Caller;
use crate::features::ai_chat::characters::only_the_app;
use crate::features::files;
use crate::state::AppState;

const MAX_LAUNCHER_BYTES: u64 = 64 * 1024;
const MAX_METADATA_BYTES: u64 = 16 * 1024;

#[derive(Deserialize)]
pub(super) struct InspectRequest {
    root: Option<String>,
    ssh_profile: Option<String>,
    path: String,
}

#[derive(Serialize, Debug)]
struct Report {
    status: &'static str,
    version: Option<String>,
    main_py: Option<String>,
    launcher: String,
    detail: &'static str,
}

pub(super) async fn inspect(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<InspectRequest>,
) -> Result<Json<serde_json::Value>, ApiError> {
    only_the_app(&caller)?;
    let report = match (&body.root, &body.ssh_profile) {
        (Some(root_id), None) => {
            let root = files::selected_root(&state, caller.user_id, root_id).await?;
            let launcher = files::inside(&root, &body.path)?;
            tokio::task::spawn_blocking(move || inspect_local(&root, &launcher))
                .await
                .map_err(ApiError::internal)??
        }
        (None, Some(profile)) => inspect_remote(profile, &body.path).await?,
        _ => return Err(invalid()),
    };
    Ok(Json(
        serde_json::to_value(report).map_err(ApiError::internal)?,
    ))
}

fn invalid() -> ApiError {
    ApiError::new(StatusCode::BAD_REQUEST, "comfyui.launcher_invalid")
}

fn limited_text(path: &Path, limit: u64) -> Result<String, ApiError> {
    let file = std::fs::File::open(path).map_err(|_| invalid())?;
    let meta = file.metadata().map_err(|_| invalid())?;
    if !meta.is_file() || meta.len() > limit {
        return Err(invalid());
    }
    let mut data = Vec::new();
    file.take(limit + 1).read_to_end(&mut data).map_err(|_| invalid())?;
    if data.len() as u64 > limit || data.contains(&0) {
        return Err(invalid());
    }
    String::from_utf8(data).map_err(|_| invalid())
}

fn inside_root(root: &Path, file: &Path) -> Option<PathBuf> {
    file.canonicalize()
        .ok()
        .filter(|p| p.starts_with(root) && p.is_file())
}

fn extract_version(source: &str) -> Option<String> {
    let re = regex::Regex::new(
        r#"(?m)^[ \t]*__version__[ \t]*=[ \t]*["']([0-9][0-9A-Za-z.+_-]{0,63})["']"#,
    )
    .ok()?;
    re.captures(source).map(|match_| match_[1].to_owned())
}

fn expected_installation(root: &Path, main: &Path) -> Option<String> {
    let folder = main.parent()?;
    for file in [
        "comfyui_version.py",
        "folder_paths.py",
        "server.py",
        "comfy/cli_args.py",
    ] {
        if inside_root(root, &folder.join(file)).is_none() {
            return None;
        }
    }
    let version_file = inside_root(root, &folder.join("comfyui_version.py"))?;
    extract_version(&limited_text(&version_file, MAX_METADATA_BYTES).ok()?)
}

fn reference(line: &str) -> Option<String> {
    let line = line.trim();
    let lowered = line.to_ascii_lowercase();
    if line.starts_with('#')
        || line.starts_with("::")
        || lowered.starts_with("rem ")
        || lowered.starts_with("echo ")
    {
        return None;
    }
    let command = if line.starts_with("Exec=") {
        line.trim_start_matches("Exec=").trim()
    } else if line.starts_with('[') || line.contains('=') && !line.contains("main.py") {
        return None;
    } else {
        line
    };
    let lowered = command.to_ascii_lowercase();
    if !lowered.contains("python")
        && !lowered.contains(" uv ")
        && !lowered.starts_with("uv ")
        && !lowered.starts_with("py ")
    {
        return None;
    }
    let normalized = command.replace(char::from(92u8), "/");
    let quoted = regex::Regex::new(r#"(?i)"([^"\r\n]*[/]main[.]py)"|'([^'\r\n]*[/]main[.]py)'"#).ok()?;
    if let Some(path) = quoted.captures(&normalized).and_then(|captures| {
        captures.get(1).or_else(|| captures.get(2))
    }) {
        return Some(path.as_str().to_owned());
    }
    let re = regex::Regex::new(r#"(?i)(?:[a-z0-9_./~%$:-]+/)?main[.]py"#).ok()?;
    for matched in re.find_iter(&normalized) {
        let suffix = &normalized[matched.end()..];
        if suffix
            .chars()
            .next()
            .is_some_and(|c| c.is_alphanumeric() || c == '.')
        {
            continue;
        }
        return Some(matched.as_str().to_owned());
    }
    None
}

fn has_dynamic_path(source: &str) -> bool {
    source
        .chars()
        .any(|c| matches!(c, '$' | '%' | ';' | '&' | '|') || c == char::from(96))
}

fn resolve_candidates(launcher: &Path, source: &str) -> Vec<PathBuf> {
    let parent = launcher.parent().unwrap_or(Path::new("."));
    let mut dirs = vec![parent.to_path_buf()];
    for line in source.lines() {
        let line = line.trim();
        let raw = line
            .strip_prefix("cd /d ")
            .or_else(|| line.strip_prefix("cd "))
            .or_else(|| line.strip_prefix("Path="));
        if let Some(raw) = raw {
            let raw = raw.trim().trim_matches('"').trim_matches('\'');
            if !raw.is_empty() && !has_dynamic_path(raw) {
                let path = Path::new(raw);
                dirs.push(if path.is_absolute() {
                    path.to_path_buf()
                } else {
                    parent.join(path)
                });
            }
        }
    }
    let mut result = Vec::new();
    for line in source.lines() {
        if let Some(mut raw) = reference(line) {
            // A batch file's %~dp0 means its own directory.
            if raw.to_ascii_lowercase().starts_with("%~dp0") {
                raw = raw[5..].to_owned();
            }
            if has_dynamic_path(&raw) {
                continue;
            }
            let normalized = raw.replace(char::from(92u8), "/");
            let path = Path::new(&normalized);
            if path.is_absolute() || normalized.starts_with('/') {
                result.push(path.to_path_buf());
            } else {
                for dir in &dirs {
                    result.push(dir.join(path));
                }
                result.push(parent.join("ComfyUI").join(path));
            }
        }
    }
    result
}

fn inspect_local(root: &Path, launcher: &Path) -> Result<Report, ApiError> {
    let root = root.canonicalize().map_err(|_| invalid())?;
    let launcher = inside_root(&root, launcher).ok_or_else(invalid)?;
    let label = launcher.to_string_lossy().into_owned();
    let ext = launcher
        .extension()
        .and_then(|x| x.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    if !matches!(ext.as_str(), "sh" | "bat" | "cmd" | "desktop") {
        return Ok(Report {
            status: "unverified",
            version: None,
            main_py: None,
            launcher: label,
            detail: "not_statically_readable",
        });
    }
    let contents = limited_text(&launcher, MAX_LAUNCHER_BYTES)?;
    for candidate in resolve_candidates(&launcher, &contents) {
        let Some(main) = inside_root(&root, &candidate) else {
            continue;
        };
        if main.file_name().is_none_or(|name| name != "main.py") {
            continue;
        }
        if let Some(version) = expected_installation(&root, &main) {
            return Ok(Report {
                status: "recognized",
                version: Some(version),
                main_py: Some(main.to_string_lossy().into_owned()),
                launcher: label,
                detail: "installation_identified_not_script_certified",
            });
        }
    }
    Ok(Report {
        status: "unverified",
        version: None,
        main_py: None,
        launcher: label,
        detail: "no_matching_comfyui_metadata",
    })
}

// SSH performs only fixed, read-only file commands on the selected Linux host.
// The launcher is never invoked. BatchMode and strict host-key checking prevent
// interactive prompts and silently trusting a new or changed server.
// Select an explicit OpenSSH config alias or a manually entered user@host.
// No host-key alias guessing: one IP can represent different dual-boot OSes.
fn ssh_target(value: &str) -> Result<&str, ApiError> {
    if value.len() > 253 || value.is_empty() || value.starts_with('-') {
        return Err(invalid());
    }
    let parts: Vec<&str> = value.split('@').collect();
    let (user, host) = match parts.as_slice() {
        [host] => (None, *host),
        [user, host] => (Some(*user), *host),
        _ => return Err(invalid()),
    };
    let valid = |name: &str| {
        !name.is_empty()
            && !name.starts_with('-')
            && name
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'_' | b'-'))
    };
    if !valid(host) || user.is_some_and(|user| !valid(user)) {
        return Err(invalid());
    }
    Ok(value)
}

// Only public connection labels from local OpenSSH config are exposed.
// Never read or return IdentityFile contents, credentials or host keys.
fn parse_ssh_profiles(contents: &str) -> Vec<String> {
    let mut profiles = Vec::new();
    for line in contents.lines() {
        let line = line.trim();
        if line.starts_with('#') {
            continue;
        }
        let Some((keyword, rest)) = line.split_once(char::is_whitespace) else {
            continue;
        };
        if !keyword.eq_ignore_ascii_case("Host") {
            continue;
        }
        for name in rest.split_whitespace() {
            if name.contains(['*', '?', '!']) || ssh_target(name).is_err() || name.contains('@') {
                continue;
            }
            if !profiles.iter().any(|entry: &String| entry == name) {
                profiles.push(name.to_owned());
            }
            if profiles.len() >= 64 {
                return profiles;
            }
        }
    }
    profiles
}

fn ssh_config_path() -> Option<PathBuf> {
    #[cfg(windows)]
    let base = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME"));
    #[cfg(not(windows))]
    let base = std::env::var_os("HOME");
    Some(PathBuf::from(base?).join(".ssh").join("config"))
}

pub(super) async fn ssh_profiles(caller: Caller) -> Result<Json<serde_json::Value>, ApiError> {
    only_the_app(&caller)?;
    let profiles = ssh_config_path()
        .filter(|p| {
            std::fs::metadata(p).is_ok_and(|meta| meta.is_file() && meta.len() <= 256 * 1024)
        })
        .and_then(|p| std::fs::read_to_string(p).ok())
        .map(|contents| parse_ssh_profiles(&contents))
        .unwrap_or_default();
    Ok(Json(serde_json::json!({"profiles": profiles})))
}

fn remote_path(path: &str) -> Result<(), ApiError> {
    if !path.starts_with('/')
        || path.len() > 4096
        || path.bytes().any(|c| c == 0 || c < 32 || c == 127)
        || path.split('/').any(|part| part == "..")
    {
        return Err(invalid());
    }
    Ok(())
}

fn shell_quote(path: &str) -> String {
    // Single-quoted POSIX shell literal, including single quotes in filenames.
    format!("'{}'", path.replace("'", "'\"'\"'"))
}

// Let OpenSSH apply the exact profile and its existing host-key identity.
async fn ssh_command(target: &str, remote_command: &str) -> Result<std::process::Output, ApiError> {
    ssh_command_with_timeout(target, remote_command, 12).await
}

async fn ssh_command_with_timeout(target: &str, remote_command: &str, seconds: u64) -> Result<std::process::Output, ApiError> {
    let mut command = tokio::process::Command::new("ssh");
    crate::core::process::hide_console(&mut command);
    command.kill_on_drop(true);
    command.args([
        "-T",
        "-o",
        "BatchMode=yes",
        "-o",
        "StrictHostKeyChecking=yes",
        "-o",
        "ConnectTimeout=5",
        "-o",
        "ConnectionAttempts=1",
        "-o",
        "LogLevel=ERROR",
        "-o",
        "ClearAllForwardings=yes",
        "-o",
        "ForwardAgent=no",
        "-o",
        "ForwardX11=no",
        "-o",
        "PermitLocalCommand=no",
    ]);
    command.arg(target).arg(remote_command);
    tokio::time::timeout(std::time::Duration::from_secs(seconds), command.output())
        .await
        .map_err(|_| {
            ApiError::new(
                StatusCode::GATEWAY_TIMEOUT,
                "comfyui.inspection_ssh_timeout",
            )
        })?
        .map_err(|_| {
            ApiError::new(
                StatusCode::BAD_GATEWAY,
                "comfyui.inspection_ssh_unavailable",
            )
        })
}

async fn ssh_read(target: &str, remote_command: &str) -> Result<Vec<u8>, ApiError> {
    let result = ssh_command(target, remote_command).await?;
    if !result.status.success() {
        return Err(ApiError::new(
            StatusCode::BAD_GATEWAY,
            "comfyui.inspection_ssh_unavailable",
        ));
    }
    Ok(result.stdout)
}

async fn inspect_remote(profile: &str, path: &str) -> Result<Report, ApiError> {
    remote_path(path)?;
    let target = ssh_target(profile)?;
    if !ssh_command(target, "true").await?.status.success() {
        return Err(ApiError::new(
            StatusCode::BAD_GATEWAY,
            "comfyui.inspection_ssh_unavailable",
        ));
    }
    let ext = Path::new(path)
        .extension()
        .and_then(|x| x.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    if !matches!(ext.as_str(), "sh" | "desktop") {
        return Ok(Report {
            status: "unverified",
            version: None,
            main_py: None,
            launcher: path.to_owned(),
            detail: "remote_linux_script_only",
        });
    }
    let command = format!(
        "head -c {} -- {}",
        MAX_LAUNCHER_BYTES + 1,
        shell_quote(path)
    );
    let bytes = ssh_read(&target, &command).await?;
    if bytes.len() as u64 > MAX_LAUNCHER_BYTES || bytes.contains(&0) {
        return Err(invalid());
    }
    let content = String::from_utf8(bytes).map_err(|_| invalid())?;
    // Only stat/read a bounded number of candidate installations.
    for candidate in resolve_candidates(Path::new(path), &content)
        .into_iter()
        .take(12)
    {
        let main = candidate.to_string_lossy().replace(char::from(92u8), "/");
        if !main.starts_with('/') || !main.ends_with("/main.py") {
            continue;
        }
        remote_path(&main)?;
        let Some(folder) = main.strip_suffix("main.py") else {
            continue;
        };
        let version = format!("{folder}comfyui_version.py");
        let mut checks = vec![main.clone(), version.clone()];
        for child in ["folder_paths.py", "server.py", "comfy/cli_args.py"] {
            checks.push(format!("{folder}{child}"));
        }
        let guard = checks
            .iter()
            .map(|file| format!("test -f {}", shell_quote(file)))
            .collect::<Vec<_>>()
            .join(" && ");
        let command = format!(
            "if {guard}; then head -c {} -- {}; fi",
            MAX_METADATA_BYTES + 1,
            shell_quote(&version)
        );
        let bytes = ssh_read(&target, &command).await?;
        if bytes.len() as u64 > MAX_METADATA_BYTES {
            continue;
        }
        if let Ok(text) = String::from_utf8(bytes) {
            if let Some(revision) = extract_version(&text) {
                return Ok(Report {
                    status: "recognized",
                    version: Some(revision),
                    main_py: Some(main),
                    launcher: path.to_owned(),
                    detail: "installation_identified_not_script_certified",
                });
            }
        }
    }
    Ok(Report {
        status: "unverified",
        version: None,
        main_py: None,
        launcher: path.to_owned(),
        detail: "no_matching_comfyui_metadata",
    })
}

// Saved launchers are explicit user choices, bound to the selected API URL.
#[derive(Clone, Serialize, Deserialize)]
pub(super) struct ManagedLauncher {
    pub ssh_profile: String,
    pub path: String,
    pub url: String,
}

pub(super) async fn saved(state: &AppState, user_id: i64) -> Result<Option<ManagedLauncher>, ApiError> {
    let value: Option<String> = sqlx::query_scalar(
        "SELECT value FROM user_settings WHERE user_id = ? AND key = 'comfyui_launcher'",
    ).bind(user_id).fetch_optional(&state.db).await?;
    value.map(|v| serde_json::from_str(&v).map_err(ApiError::internal)).transpose()
}

pub(super) async fn get_managed(
    State(state): State<AppState>, caller: Caller,
) -> Result<Json<serde_json::Value>, ApiError> {
    only_the_app(&caller)?;
    Ok(Json(serde_json::json!({"launcher": saved(&state, caller.user_id).await?})))
}

#[derive(Deserialize)]
pub(super) struct SaveLauncher {
    launcher: Option<ManagedLauncher>,
}

pub(super) async fn save_managed(
    State(state): State<AppState>, caller: Caller, Json(body): Json<SaveLauncher>,
) -> Result<Json<serde_json::Value>, ApiError> {
    only_the_app(&caller)?;
    if let Some(config) = &body.launcher {
        if config.url != super::base_of(&state, &caller).await {
            return Err(ApiError::new(StatusCode::BAD_REQUEST, "comfyui.launcher_url_changed"));
        }
        validate_managed(config)?;
        let report = inspect_remote(&config.ssh_profile, &config.path).await?;
        if report.status != "recognized" {
            return Err(ApiError::new(StatusCode::BAD_REQUEST, "comfyui.launcher_unverified"));
        }
        sqlx::query("INSERT INTO user_settings (user_id, key, value, updated_at) VALUES (?, 'comfyui_launcher', ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
            .bind(caller.user_id).bind(serde_json::to_string(config).map_err(ApiError::internal)?)
            .bind(crate::core::now_ms()).execute(&state.db).await?;
    } else {
        sqlx::query("DELETE FROM user_settings WHERE user_id = ? AND key = 'comfyui_launcher'")
            .bind(caller.user_id).execute(&state.db).await?;
    }
    Ok(Json(serde_json::json!({"launcher": body.launcher})))
}

fn validate_managed(config: &ManagedLauncher) -> Result<u16, ApiError> {
    ssh_target(&config.ssh_profile)?;
    remote_path(&config.path)?;
    // No shell or systemd specifier expansion in a managed script filename.
    if !config.path.ends_with(".sh") || !config.path.bytes().all(|b|
        b.is_ascii_alphanumeric() || matches!(b, b'/' | b'.' | b'_' | b'-' | b' ')) {
        return Err(invalid());
    }
    let url = reqwest::Url::parse(&config.url).map_err(|_| invalid())?;
    let ip: std::net::IpAddr = url.host_str().ok_or_else(invalid)?.parse().map_err(|_| invalid())?;
    let private = match ip {
        std::net::IpAddr::V4(ip) => ip.is_private(),
        std::net::IpAddr::V6(ip) => ip.is_unique_local(),
    };
    if !private || !matches!(url.scheme(), "http" | "https") ||
        !url.username().is_empty() || url.password().is_some() ||
        url.path() != "/" || url.query().is_some() || url.fragment().is_some() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "comfyui.control_private_ip_required"));
    }
    url.port_or_known_default().ok_or_else(invalid)
}

// A stable per-launcher unit prevents duplicate starts and owns the whole process
// group. Never terminate a manually started ComfyUI or another port owner.
fn unit_name(path: &str) -> String {
    use sha2::{Digest, Sha256};
    format!("vesper-comfyui-{:x}.service", Sha256::digest(path.as_bytes()))
}

fn managed_command(config: &ManagedLauncher, action: &str) -> Result<String, ApiError> {
    let port = validate_managed(config)?;
    let unit = unit_name(&config.path);
    let path = shell_quote(&config.path);
    let parent = config.path.rsplit_once('/').map(|(parent, _)| parent).filter(|s| !s.is_empty()).unwrap_or("/");
    let directory = shell_quote(parent);
    let active = format!("systemctl --user is-active --quiet {unit}");
    let start = format!(
        "if {active}; then echo START_ALREADY_IN_PROGRESS; exit 0; fi; \
         if ! command -v ss >/dev/null; then exit 4; fi; \
         if [ -n \"$(ss -H -ltn 'sport = :{port}')\" ]; then echo PORT_OCCUPIED; exit 3; fi; \
         test -f {path} && systemd-run --user --quiet --collect --unit={unit} \
         --property=Type=exec --property=KillMode=control-group --property=TimeoutStopSec=20s \
         --working-directory={directory} /bin/bash {path} && echo START_LAUNCHED"
    );
    match action {
        "start" => Ok(start),
        "restart" => Ok(format!("if {active}; then systemctl --user restart {unit} && echo RESTART_LAUNCHED; else echo NOT_OWNED; exit 3; fi")),
        "shutdown" => Ok(format!("if {active}; then systemctl --user stop {unit} && echo COMFYUI_SHUTDOWN; else echo NOT_OWNED; exit 3; fi")),
        _ => Err(invalid()),
    }
}

pub(super) async fn power(state: &AppState, caller: &Caller, base: &str, action: &str) -> Result<serde_json::Value, ApiError> {
    let config = saved(state, caller.user_id).await?.ok_or_else(||
        ApiError::new(StatusCode::BAD_REQUEST, "comfyui.launcher_not_configured"))?;
    if config.url != base {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "comfyui.launcher_url_changed"));
    }
    let command = managed_command(&config, action)?;
    if action == "start" {
        let client = reqwest::Client::builder().timeout(std::time::Duration::from_secs(3)).build().map_err(ApiError::internal)?;
        if let Ok(response) = client.get(format!("{base}/system_stats")).send().await {
            if response.status().is_success() {
                return Ok(serde_json::json!({"ok": true, "action": action, "result": "ALREADY_RUNNING", "already_running": true}));
            }
        }
    }
    let output = ssh_command_with_timeout(&config.ssh_profile, &command, 40).await?;
    let result = String::from_utf8_lossy(&output.stdout).trim().to_owned();
    if !output.status.success() {
        let code = match result.as_str() {
            "NOT_OWNED" => "comfyui.launcher_not_owned",
            "PORT_OCCUPIED" => "comfyui.launcher_port_occupied",
            _ => "comfyui.control_failed",
        };
        return Err(ApiError::new(StatusCode::BAD_GATEWAY, code));
    }
    Ok(serde_json::json!({"ok": true, "action": action, "result": result, "already_running": false}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn managed_launcher_uses_selected_path_and_owned_unit() {
        let mut config = ManagedLauncher {
            ssh_profile: "ai-ubuntu-server".into(),
            path: "/opt/Comfy UI/start.sh".into(),
            url: "http://192.168.100.7:8188".into(),
        };
        let command = managed_command(&config, "start").unwrap();
        assert!(command.contains("/bin/bash '/opt/Comfy UI/start.sh'"));
        assert!(command.contains("sport = :8188"));
        assert!(command.contains("KillMode=control-group"));
        let stop = managed_command(&config, "shutdown").unwrap();
        assert!(stop.contains(&unit_name(&config.path)));
        assert!(stop.contains("NOT_OWNED"));
        assert!(!stop.contains("pkill"));
        config.path = "/tmp/$(touch evil).sh".into();
        assert!(managed_command(&config, "start").is_err());
        config.path = "/opt/start.sh".into();
        config.url = "https://example.com".into();
        assert!(managed_command(&config, "start").is_err());
    }

    #[test]
    fn discovers_only_explicit_ssh_profiles() {
        let source = r#"# Existing SSH connections
Host ai-ubuntu-server
    HostName 192.0.2.7
    User operator
Host kernelos-pc
    HostName 192.0.2.7
Host *
    ForwardAgent no
Host ai-ubuntu-server
"#;
        assert_eq!(
            parse_ssh_profiles(&source),
            vec!["ai-ubuntu-server", "kernelos-pc"]
        );
        assert!(ssh_target("operator@192.0.2.7").is_ok());
        assert!(ssh_target("ai-ubuntu-server").is_ok());
        assert!(ssh_target("-oProxyCommand=evil").is_err());
        assert!(ssh_target("deml@some@host").is_err());
    }

    #[test]
    fn recognizes_quoted_launcher_paths_with_spaces() {
        assert_eq!(
            reference(r#"python "C:\AI Tools\ComfyUI\main.py" --port 8188"#).as_deref(),
            Some("C:/AI Tools/ComfyUI/main.py")
        );
        assert_eq!(
            reference("python3 '/opt/AI Tools/ComfyUI/main.py' --port 8188").as_deref(),
            Some("/opt/AI Tools/ComfyUI/main.py")
        );
    }

    fn fixture() -> PathBuf {
        let root =
            std::env::temp_dir().join(format!("vesper-comfy-inspection-{}", uuid::Uuid::new_v4()));
        let installation = root.join("ComfyUI");
        std::fs::create_dir_all(installation.join("comfy")).unwrap();
        for file in [
            "main.py",
            "folder_paths.py",
            "server.py",
            "comfy/cli_args.py",
        ] {
            std::fs::write(installation.join(file), "# ComfyUI fixture\n").unwrap();
        }
        std::fs::write(
            installation.join("comfyui_version.py"),
            "__version__ = '0.45.0'\n",
        )
        .unwrap();
        root
    }

    #[test]
    fn reads_version_without_running_shell_script() {
        let root = fixture();
        let marker = root.join("DO_NOT_EXECUTE");
        let starter = root.join("start.sh");
        std::fs::write(
            &starter,
            format!(
                "#!/bin/sh\npython3 ComfyUI/main.py --port 8188\n touch '{}'\n",
                marker.display()
            ),
        )
        .unwrap();
        let result = inspect_local(&root, &starter).unwrap();
        assert_eq!(result.status, "recognized");
        assert_eq!(result.version.as_deref(), Some("0.45.0"));
        assert!(
            !marker.exists(),
            "Inspection must never execute the launcher"
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn recognizes_desktop_and_portable_windows_batch() {
        let root = fixture();
        let desktop = root.join("comfy.desktop");
        std::fs::write(
            &desktop,
            "[Desktop Entry]\nType=Application\nExec=python3 ComfyUI/main.py --listen\n",
        )
        .unwrap();
        assert_eq!(inspect_local(&root, &desktop).unwrap().status, "recognized");
        let batch = root.join("run_nvidia_gpu.bat");
        std::fs::write(
            &batch,
            r#".\python_embeded\python.exe -s ComfyUI\main.py --windows-standalone-build"#,
        )
        .unwrap();
        assert_eq!(inspect_local(&root, &batch).unwrap().status, "recognized");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn missing_installation_and_fake_mentions_are_unverified() {
        let root = fixture();
        let starter = root.join("no_main.sh");
        std::fs::write(&starter, "#!/bin/sh\necho python3 ComfyUI/main.py\n").unwrap();
        assert_eq!(inspect_local(&root, &starter).unwrap().status, "unverified");
        std::fs::write(&starter, "python3 missing/main.py\n").unwrap();
        assert_eq!(inspect_local(&root, &starter).unwrap().status, "unverified");
        let executable = root.join("unknown.exe");
        std::fs::write(&executable, [0, 1, 2]).unwrap();
        assert_eq!(
            inspect_local(&root, &executable).unwrap().status,
            "unverified"
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn version_parser_never_evaluates_python() {
        assert_eq!(
            extract_version("__version__ = '0.22.1'\n"),
            Some("0.22.1".into())
        );
        assert_eq!(
            extract_version("__version__ = dangerous_function()\n"),
            None
        );
    }
}
