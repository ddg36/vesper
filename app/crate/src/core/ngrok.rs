// Optional ngrok agent for the packaged Vesper endpoint. Only Rust owns its
// configuration and process. The user's authtoken is protected with Windows
// DPAPI in their own profile; neither the installer nor HTTP responses contain it.
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tokio::io::AsyncReadExt;
use tokio::process::{Child, Command};
use tokio::sync::Mutex;

struct Agent {
    port: u16,
    child: Child,
}

static CHILD: OnceLock<Mutex<Option<Agent>>> = OnceLock::new();
// The upstream only serves MCP. ngrok repeats the route and credential checks.
const GATEWAY_POLICY: &str = r#"on_http_request:
  - expressions:
      - "!(req.url.raw_path == '/mcp' && req.url.path == '/mcp' && req.method in ['GET','POST','DELETE'])"
    actions:
      - type: deny
        config:
          status_code: 404
  - expressions:
      - "!('authorization' in req.headers)"
    actions:
      - type: deny
        config:
          status_code: 401
"#;
const OAUTH_GATEWAY_POLICY: &str = r#"on_http_request:
  - expressions:
      - "!(req.url.raw_path == req.url.path && ((req.url.path == '/mcp' && req.method in ['GET','POST','DELETE']) || (req.url.path in ['/.well-known/oauth-protected-resource','/.well-known/oauth-protected-resource/mcp','/.well-known/oauth-authorization-server'] && req.method == 'GET') || (req.url.path == '/oauth/authorize' && req.method in ['GET','POST']) || (req.url.path == '/oauth/register' && req.method == 'POST') || (req.url.path == '/oauth/token' && req.method == 'POST')))"
    actions:
      - type: deny
        config:
          status_code: 404
"#;
pub(crate) const PROOF_HEADER: &str = "x-vesper-mcp-instance";
pub(crate) static INSTANCE_PROOF: std::sync::LazyLock<String> =
    std::sync::LazyLock::new(|| uuid::Uuid::new_v4().to_string());

fn child() -> &'static Mutex<Option<Agent>> { CHILD.get_or_init(|| Mutex::new(None)) }
fn config_path() -> PathBuf { super::paths::data_dir().join("ngrok.json") }
fn secret_path() -> PathBuf { super::paths::data_dir().join("secrets/ngrok.dpapi") }

#[derive(Serialize, Deserialize, Clone, Default)]
pub struct Config {
    #[serde(default, rename = "native_mcp_enabled")]
    pub enabled: bool,
    #[serde(default)]
    pub chatgpt_oauth: bool,
    #[serde(default)]
    pub public_url: String,
    #[serde(default)]
    pub binary_path: String,
}

#[derive(Deserialize)]
pub struct Update {
    pub enabled: bool,
    #[serde(default)]
    pub chatgpt_oauth: Option<bool>,
    pub public_url: String,
    #[serde(default)]
    pub binary_path: String,
    #[serde(default)]
    pub authtoken: Option<String>,
}

#[derive(Serialize)]
pub struct Status {
    pub enabled: bool,
    pub chatgpt_oauth: bool,
    pub running: bool,
    pub agent_found: bool,
    pub token_saved: bool,
    pub public_url: String,
    pub mcp_url: String,
    pub binary_path: String,
    pub detail: String,
}

fn load() -> Result<Config, String> {
    match std::fs::read(config_path()) {
        Ok(data) => serde_json::from_slice(&data).map_err(|_| "ngrok.invalid_config".into()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Config::default()),
        Err(_) => Err("ngrok.read_failed".into()),
    }
}

pub fn enabled() -> Result<bool, String> { Ok(load()?.enabled) }

pub fn oauth_issuer() -> Result<Option<String>, String> {
    let config = load()?;
    if !config.enabled || !config.chatgpt_oauth { return Ok(None); }
    public_url(&config.public_url).map(Some)
}

fn save(config: &Config) -> Result<(), String> {
    let path = config_path();
    std::fs::create_dir_all(path.parent().unwrap()).map_err(|_| "ngrok.write_failed")?;
    // Never put the credential into this JSON document.
    let bytes = serde_json::to_vec_pretty(config).map_err(|_| "ngrok.write_failed")?;
    let pending = path.with_extension("json.new");
    std::fs::write(&pending, bytes).map_err(|_| "ngrok.write_failed")?;
    std::fs::rename(pending, path).map_err(|_| "ngrok.write_failed".into())
}

fn public_url(input: &str) -> Result<String, String> {
    let value = input.trim().trim_end_matches('/');
    let endpoint = if value.contains("://") {
        std::borrow::Cow::Borrowed(value)
    } else if value.is_empty() || value.starts_with(['/', '\\']) {
        return Err("ngrok.invalid_url".into());
    } else {
        std::borrow::Cow::Owned(format!("https://{value}"))
    };
    let parsed = reqwest::Url::parse(&endpoint).map_err(|_| "ngrok.invalid_url")?;
    let host = parsed.host_str().ok_or("ngrok.invalid_url")?;
    let path = parsed.path();
    if parsed.scheme() != "https" || parsed.port().is_some()
        || !parsed.username().is_empty() || parsed.password().is_some()
        || parsed.query().is_some() || parsed.fragment().is_some()
        || !matches!(path, "" | "/" | "/mcp")
        || value.len() > 250
        || host.parse::<std::net::IpAddr>().is_ok()
        || !host.contains('.') || host == "localhost" {
        return Err("ngrok.invalid_url".into());
    }
    Ok(format!("https://{host}"))
}

fn candidate_bin(path: &Path) -> bool {
    path.is_file() && path.file_name().is_some_and(|n| n.to_string_lossy().eq_ignore_ascii_case("ngrok.exe"))
}
fn binary(config: &Config) -> Option<PathBuf> {
    if !config.binary_path.is_empty() {
        let path = PathBuf::from(&config.binary_path);
        return if path.is_absolute() && candidate_bin(&path) { Some(path) } else { None };
    }
    #[cfg(windows)]
    {
        let mut candidates = Vec::new();
        if let Ok(exe) = std::env::current_exe() {
            if let Some(dir) = exe.parent() {
                candidates.push(dir.join("runtime/tunnel/ngrok.exe"));
            }
        }
        if let Some(base) = std::env::var_os("LOCALAPPDATA") {
            candidates.push(PathBuf::from(base).join("Programs/ngrok/ngrok.exe"));
        }
        if let Some(base) = std::env::var_os("PROGRAMFILES") {
            candidates.push(PathBuf::from(base).join("ngrok/ngrok.exe"));
        }
        if let Some(path) = std::env::var_os("PATH") {
            candidates.extend(std::env::split_paths(&path)
                .filter(|dir| dir.is_absolute())
                .map(|dir| dir.join("ngrok.exe")));
        }
        return candidates.into_iter().find(|p| candidate_bin(p));
    }
    #[cfg(not(windows))]
    { None }
}

#[cfg(windows)]
async fn dpapi(mode: &str, input: &str) -> Result<String, String> {
    super::secure_store::dpapi(mode, input).await.map_err(|_| "ngrok.secret_unavailable".into())
}

#[cfg(windows)]
async fn encrypt_token(token: &str) -> Result<String, String> {
    if token.len() < 20 || token.len() > 300
        || !token.bytes().all(|b| b.is_ascii_graphic()) {
        return Err("ngrok.invalid_token".into());
    }
    dpapi("protect", token).await
}

fn save_token(encrypted: &str) -> Result<(), String> {
    let path = secret_path();
    std::fs::create_dir_all(path.parent().unwrap()).map_err(|_| "ngrok.secret_unavailable")?;
    let pending = path.with_extension("dpapi.new");
    std::fs::write(&pending, encrypted).map_err(|_| "ngrok.secret_unavailable")?;
    std::fs::rename(pending, path).map_err(|_| "ngrok.secret_unavailable".into())
}

#[cfg(not(windows))]
async fn encrypt_token(_: &str) -> Result<String, String> { Err("ngrok.windows_only".into()) }

#[cfg(windows)]
async fn load_token() -> Result<String, String> {
    let contents = std::fs::read_to_string(secret_path())
        .map_err(|_| "ngrok.token_missing")?;
    let token = dpapi("unprotect", &contents).await?;
    if token.is_empty() { return Err("ngrok.token_missing".into()); }
    Ok(token)
}
#[cfg(not(windows))]
async fn load_token() -> Result<String, String> { Err("ngrok.windows_only".into()) }

async fn running_port() -> Option<u16> {
    let mut guard = child().lock().await;
    if let Some(agent) = guard.as_mut() {
        if matches!(agent.child.try_wait(), Ok(None)) { return Some(agent.port); }
    }
    *guard = None;
    None
}

async fn stop() {
    let mut guard = child().lock().await;
    if let Some(mut agent) = guard.take() {
        // This is only the child Vesper created, not another ngrok account or
        // the Workspace/WSL tunnel. Do not kill by process name or port.
        let _ = agent.child.kill().await;
    }
}

async fn verify_endpoint(domain: &str) -> bool {
    let Ok(client) = reqwest::Client::builder().no_proxy()
        .redirect(reqwest::redirect::Policy::none()).timeout(Duration::from_secs(2)).build()
        else { return false; };
    // A deliberately invalid credential checks forwarding without sending a
    // private MCP token to a public domain whose upstream is not verified yet.
    let url = format!("{domain}/mcp");
    for _ in 0..4 {
        let response = client.post(&url).bearer_auth("vesper-forwarding-probe")
            .header("ngrok-skip-browser-warning", "1")
            .json(&serde_json::json!({"jsonrpc":"2.0","id":1,"method":"ping"}))
            .send().await;
        if response.is_ok_and(|reply| reply.status() == 401
            && reply.headers().get(PROOF_HEADER).and_then(|value| value.to_str().ok())
                == Some(INSTANCE_PROOF.as_str()))
        {
            return true;
        }
        tokio::time::sleep(Duration::from_millis(400)).await;
    }
    false
}

async fn launch_diagnostic(mut stderr: tokio::process::ChildStderr) -> &'static str {
    // Read a bounded prefix and retain only a known code. Drain the pipe while
    // the agent lives, keeping its output out of logs and HTTP responses.
    let mut prefix = Vec::new();
    let _ = (&mut stderr).take(8192).read_to_end(&mut prefix).await;
    let conflict = b"ERR_NGROK_334";
    let problem = if prefix.windows(conflict.len()).any(|part| part == conflict) {
        "ngrok.domain_in_use"
    } else {
        "ngrok.agent_exited"
    };
    let _ = tokio::io::copy(&mut stderr, &mut tokio::io::sink()).await;
    problem
}

async fn agent_exit(diagnostic: tokio::task::JoinHandle<&'static str>) -> String {
    tokio::time::timeout(Duration::from_millis(500), diagnostic).await
        .ok().and_then(Result::ok).unwrap_or("ngrok.agent_exited").into()
}

async fn start(config: &Config, local_port: u16, new_token: Option<&str>) -> Result<(), String> {
    if !super::integrations::is_packaged() { return Err("ngrok.installed_only".into()); }
    let target = public_url(&config.public_url)?;
    let program = binary(config).ok_or("ngrok.executable_missing")?;
    if running_port().await == Some(local_port) { return Ok(()); }
    let secret = match new_token { Some(token) => token.to_owned(), None => load_token().await? };
    stop().await;
    // ngrok v3 no longer accepts --web-addr as a CLI flag. Its independent
    // config disables the 4040 inspection socket and never contains secrets.
    let agent_config = super::paths::data_dir().join("ngrok-agent.yml");
    std::fs::write(&agent_config, b"version: 3\nagent:\n  web_addr: false\n")
        .map_err(|_| "ngrok.write_failed")?;
    // Never expose Vesper UI, login, WebSockets, or unrelated API routes.
    let traffic_policy = super::paths::data_dir().join("ngrok-mcp-only.yml");
    let policy = if config.chatgpt_oauth { OAUTH_GATEWAY_POLICY } else { GATEWAY_POLICY };
    std::fs::write(&traffic_policy, policy)
        .map_err(|_| "ngrok.write_failed")?;
    let mut process = Command::new(program);
    #[cfg(windows)]
    process.creation_flags(0x08000000);
    process.arg("http")
        .arg(format!("http://127.0.0.1:{local_port}"))
        .arg("--url").arg(&target)
        .arg("--config").arg(agent_config)
        .arg("--traffic-policy-file").arg(traffic_policy)
        .arg("--inspect=false")
        .env("NGROK_AUTHTOKEN", secret)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true);
    let mut launched = process.spawn().map_err(|_| "ngrok.spawn_failed")?;
    let stderr = launched.stderr.take().ok_or("ngrok.spawn_failed")?;
    let diagnostic = tokio::spawn(launch_diagnostic(stderr));
    // ngrok exits quickly on invalid credentials, unsupported flags or a
    // domain not reserved in this account. Never report a failed launch as live.
    tokio::time::sleep(Duration::from_millis(1200)).await;
    if launched.try_wait().map_err(|_| "ngrok.spawn_failed")?.is_some() {
        return Err(agent_exit(diagnostic).await);
    }
    let verified = verify_endpoint(&target).await;
    if launched.try_wait().map_err(|_| "ngrok.spawn_failed")?.is_some() {
        return Err(agent_exit(diagnostic).await);
    }
    if !verified {
        let _ = launched.kill().await;
        return Err("ngrok.forwarding_unverified".into());
    }
    *child().lock().await = Some(Agent { port: local_port, child: launched });
    Ok(())
}

/// Settings are user-authenticated by the API; this function never returns a token.
pub async fn update(body: Update, local_port: Option<u16>, previous_port: Option<u16>) -> Result<Status, String> {
    let endpoint = if body.public_url.trim().is_empty() && !body.enabled {
        String::new()
    } else {
        public_url(&body.public_url)?
    };
    if !body.binary_path.is_empty() {
        let path = Path::new(&body.binary_path);
        if !path.is_absolute() || !candidate_bin(path) {
            return Err("ngrok.executable_missing".into());
        }
    }
    let new_token = body.authtoken.as_deref().filter(|s| !s.trim().is_empty());
    let encrypted = match new_token { Some(token) => Some(encrypt_token(token).await?), None => None };
    if body.enabled && new_token.is_none() && !secret_path().is_file() {
        return Err("ngrok.token_missing".into());
    }
    let previous = load()?;
    let cfg = Config {
        enabled: body.enabled,
        chatgpt_oauth: body.chatgpt_oauth.unwrap_or(previous.chatgpt_oauth),
        public_url: endpoint,
        binary_path: body.binary_path,
    };
    if cfg.enabled && binary(&cfg).is_none() {
        return Err("ngrok.executable_missing".into());
    }
    let port = if cfg.enabled { Some(local_port.ok_or("integrations.enable_mcp_first")?) } else { None };
    save(&cfg)?;
    stop().await;
    let result = async {
        if let Some(port) = port { start(&cfg, port, new_token).await?; }
        if let Some(encrypted) = encrypted.as_deref() { save_token(encrypted)?; }
        Ok::<(), String>(())
    }.await;
    if let Err(error) = result {
        stop().await;
        let _ = save(&previous);
        if let Some(previous_port) = previous_port.filter(|_| previous.enabled) {
            let _ = start(&previous, previous_port, None).await;
        }
        return Err(error);
    }
    status().await
}

pub async fn reconcile(local_port: Option<u16>) -> Result<(), String> {
    let Some(port) = local_port else { stop().await; return Ok(()); };
    let config = load()?;
    if !config.enabled { stop().await; return Ok(()); }
    start(&config, port, None).await
}

pub async fn status() -> Result<Status, String> {
    let config = load()?;
    let live = running_port().await.is_some();
    let url = if config.public_url.is_empty() { String::new() } else { public_url(&config.public_url)? };
    Ok(Status {
        enabled: config.enabled,
        chatgpt_oauth: config.chatgpt_oauth,
        running: live,
        agent_found: binary(&config).is_some(),
        token_saved: secret_path().is_file(),
        mcp_url: if url.is_empty() { String::new() } else { format!("{url}/mcp") },
        public_url: url,
        binary_path: config.binary_path.clone(),
        detail: if live { "ngrok.agent_running" }
            else if !config.enabled { "ngrok.disabled" }
            else if !secret_path().is_file() { "ngrok.token_missing" }
            else if binary(&config).is_none() { "ngrok.executable_missing" }
            else { "ngrok.not_connected" }.into(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn url_must_be_https_host_without_extra_paths() {
        assert_eq!(public_url("demo.ngrok-free.dev").unwrap(), "https://demo.ngrok-free.dev");
        assert_eq!(public_url("https://demo.ngrok-free.dev/mcp").unwrap(), "https://demo.ngrok-free.dev");
        for candidate in ["http://demo.ngrok-free.dev", "https://127.0.0.1/mcp",
            "https://demo.ngrok-free.dev/api", "https://x@y.ngrok-free.dev",
            "https://demo.ngrok-free.dev?token=secret", "https://localhost/mcp"] {
            assert!(public_url(candidate).is_err(), "{candidate}");
        }
    }
    #[test]
    fn oauth_policy_exposes_dynamic_registration_for_grok() {
        assert!(OAUTH_GATEWAY_POLICY.contains(
            "(req.url.path == '/oauth/register' && req.method == 'POST')"
        ));
    }
    #[test]
    fn secret_never_serializes_in_config() {
        let data = serde_json::to_string(&Config {
            public_url: "https://test.ngrok-free.dev".into(), ..Config::default()
        }).unwrap();
        assert!(!data.contains("authtoken"));
    }
}
