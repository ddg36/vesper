// Lifecycle of the optional native MCP listener and its ngrok transport.
use std::net::{Ipv4Addr, SocketAddrV4};
use std::path::PathBuf;
use std::sync::LazyLock;

use serde::{Deserialize, Serialize};
use tokio::net::TcpListener;
use tokio::sync::{oneshot, Mutex};

use crate::state::AppState;

use super::ngrok;

#[derive(Clone, Copy, Default, Deserialize, Serialize)]
pub struct Settings {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub local_port: Option<u16>,
}

#[derive(Serialize)]
pub struct Status {
    pub enabled: bool,
    pub local_port: Option<u16>,
    pub running: bool,
    pub listening_port: Option<u16>,
    pub local_url: Option<String>,
    pub detail: Option<String>,
}

struct Listener {
    requested: u16,
    port: u16,
    shutdown: oneshot::Sender<()>,
    task: tokio::task::JoinHandle<()>,
}

impl Listener {
    async fn bind(requested: u16, state: AppState) -> Result<Self, String> {
        let socket = TcpListener::bind(SocketAddrV4::new(Ipv4Addr::LOCALHOST, requested))
            .await
            .map_err(|_| "integrations.mcp_bind_failed")?;
        let port = socket.local_addr().map_err(|_| "integrations.mcp_bind_failed")?.port();
        let (shutdown, closed) = oneshot::channel();
        let task = tokio::spawn(async move {
            let server = axum::serve(socket, crate::api::mcp_listener_router(state))
                .with_graceful_shutdown(async { let _ = closed.await; });
            if let Err(error) = server.await {
                tracing::warn!(%error, "MCP listener failed");
            }
        });
        Ok(Self { requested, port, shutdown, task })
    }

    fn stop(self) {
        let _ = self.shutdown.send(());
    }
}

#[derive(Default)]
struct Runtime {
    listener: Option<Listener>,
    detail: Option<String>,
}

impl Runtime {
    fn active(&self) -> Option<&Listener> {
        self.listener.as_ref().filter(|listener| !listener.task.is_finished())
    }

    async fn prepare(
        &self, state: &AppState, requested: Option<u16>,
    ) -> Result<Option<Listener>, String> {
        match requested {
            Some(port) if !self.active().is_some_and(|listener| listener.requested == port) =>
                Listener::bind(port, state.clone()).await.map(Some),
            _ => Ok(None),
        }
    }

    fn apply(&mut self, requested: Option<u16>, prepared: Option<Listener>) {
        if requested.is_none() || prepared.is_some() {
            if let Some(old) = self.listener.take() {
                old.stop();
            }
            self.listener = prepared;
        }
    }

    fn port(&self) -> Option<u16> { self.active().map(|listener| listener.port) }

    fn status(&self, settings: Settings) -> Status {
        let listening_port = self.port();
        Status {
            enabled: settings.enabled,
            local_port: settings.local_port,
            running: listening_port.is_some(),
            listening_port,
            local_url: listening_port.filter(|_| settings.local_port.is_some())
                .map(|port| format!("http://127.0.0.1:{port}/mcp")),
            detail: self.detail.clone(),
        }
    }
}

static RUNTIME: LazyLock<Mutex<Runtime>> = LazyLock::new(|| Mutex::new(Runtime::default()));

fn settings_path() -> PathBuf { super::paths::data_dir().join("mcp-host.json") }

pub fn load() -> Result<Settings, String> {
    match std::fs::read(settings_path()) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|_| "integrations.invalid_settings".into()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Settings::default()),
        Err(_) => Err("integrations.read_failed".into()),
    }
}

fn save(settings: Settings) -> Result<(), String> {
    let path = settings_path();
    let bytes = serde_json::to_vec_pretty(&settings).map_err(|_| "integrations.write_failed")?;
    std::fs::create_dir_all(super::paths::data_dir()).map_err(|_| "integrations.write_failed")?;
    let temporary = path.with_extension("json.new");
    std::fs::write(&temporary, bytes).map_err(|_| "integrations.write_failed")?;
    std::fs::rename(temporary, path).map_err(|_| "integrations.write_failed".into())
}

fn requested_port(settings: Settings, tunnel: bool) -> Result<Option<u16>, String> {
    if settings.local_port.is_some_and(|port| port < 1024) {
        return Err("integrations.mcp_invalid_port".into());
    }
    Ok(if settings.enabled {
        settings.local_port.or(tunnel.then_some(0))
    } else {
        None
    })
}

pub(crate) fn is_packaged() -> bool {
    cfg!(windows) && std::env::current_exe().ok()
        .and_then(|exe| exe.parent().map(|dir| dir.join("runtime/install-manifest.json")))
        .is_some_and(|marker| marker.is_file())
}

pub async fn reconcile(state: &AppState) -> Result<Status, String> {
    let mut runtime = RUNTIME.lock().await;
    let settings = load()?;
    let tunnel = settings.enabled && ngrok::enabled()?;
    let requested = requested_port(settings, tunnel)?;
    let prepared = match runtime.prepare(state, requested).await {
        Ok(prepared) => prepared,
        Err(error) => {
            runtime.detail = Some(error.clone());
            return Err(error);
        }
    };
    runtime.apply(requested, prepared);
    runtime.detail = ngrok::reconcile(runtime.port()).await.err();
    Ok(runtime.status(settings))
}

pub async fn update(state: &AppState, settings: Settings) -> Result<Status, String> {
    let mut runtime = RUNTIME.lock().await;
    let requested = requested_port(settings, settings.enabled && ngrok::enabled()?)?;
    let prepared = runtime.prepare(state, requested).await?;
    // Close the provisional listener if persisting the settings fails.
    if let Err(error) = save(settings) {
        if let Some(listener) = prepared { listener.stop(); }
        return Err(error);
    }
    runtime.apply(requested, prepared);
    runtime.detail = ngrok::reconcile(runtime.port()).await.err();
    Ok(runtime.status(settings))
}

pub async fn update_tunnel(state: &AppState, body: ngrok::Update) -> Result<ngrok::Status, String> {
    let mut runtime = RUNTIME.lock().await;
    let previous = load()?;
    let settings = if body.enabled && !previous.enabled {
        Settings { enabled: true, local_port: None }
    } else {
        previous
    };
    let requested = requested_port(settings, body.enabled)?;
    let prepared = runtime.prepare(state, requested).await?;
    let port = prepared.as_ref().map(|listener| listener.port).or_else(|| runtime.port());
    let changed_host = settings.enabled != previous.enabled;
    if changed_host {
        if let Err(error) = save(settings) {
            if let Some(listener) = prepared { listener.stop(); }
            return Err(error);
        }
    }
    match ngrok::update(body, port, runtime.port()).await {
        Ok(status) => {
            runtime.apply(requested, prepared);
            runtime.detail = None;
            Ok(status)
        }
        Err(error) => {
            if let Some(listener) = prepared { listener.stop(); }
            if changed_host {
                save(previous)?;
            }
            Err(error)
        }
    }
}

pub async fn chatgpt_issuer() -> Result<String, String> {
    let runtime = RUNTIME.lock().await;
    let tunnel = ngrok::status().await?;
    if !load()?.enabled || !tunnel.running || !tunnel.enabled {
        return Err("integrations.chatgpt_disabled".into());
    }
    if !tunnel.chatgpt_oauth {
        ngrok::update(ngrok::Update {
            enabled: true,
            chatgpt_oauth: Some(true),
            public_url: tunnel.public_url,
            binary_path: tunnel.binary_path,
            authtoken: None,
        }, runtime.port(), runtime.port()).await?;
    }
    ngrok::oauth_issuer()?.ok_or_else(|| "integrations.chatgpt_disabled".into())
}

pub async fn status() -> Result<Status, String> {
    let runtime = RUNTIME.lock().await;
    Ok(runtime.status(load()?))
}

pub async fn stop() {
    let mut runtime = RUNTIME.lock().await;
    let _ = ngrok::reconcile(None).await;
    runtime.apply(None, None);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ordinary_start_does_not_open_mcp_and_tunnel_only_uses_a_private_port() {
        assert_eq!(requested_port(Settings::default(), true).unwrap(), None);
        let settings = Settings { enabled: true, local_port: None };
        assert_eq!(requested_port(settings, false).unwrap(), None);
        assert_eq!(requested_port(settings, true).unwrap(), Some(0));
        let fixed = Settings { local_port: Some(17800), ..settings };
        assert_eq!(requested_port(fixed, true).unwrap(), Some(17800));
        assert!(requested_port(Settings { local_port: Some(80), ..settings }, false).is_err());
    }
}
