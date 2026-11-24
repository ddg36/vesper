// The packaged Windows desktop app uses a real native window, not a console.
#![cfg_attr(all(windows, feature = "desktop", not(debug_assertions)), windows_subsystem = "windows")]

mod agentic;
mod api;
mod core;
mod db;
#[cfg(feature = "desktop")]
mod desktop;
mod extension;
mod features;
mod llm;
mod mcp;
mod pi;
mod state;
mod terminal;
mod tools;

use std::net::SocketAddr;
use std::sync::Arc;

use axum::{serve, Router};

use crate::pi::PiManager;
use crate::state::AppState;

/// Only the active supervised release performs recurring maintenance.
fn deployment_managed() -> bool {
    std::env::var_os("VESPER_DEPLOY_ROLE_FILE").is_some()
}

fn deployment_role_matches(marker: &str, release: &str) -> bool {
    !release.is_empty() && marker.trim() == release
}

fn deployment_leader() -> bool {
    match (std::env::var_os("VESPER_DEPLOY_ROLE_FILE"), std::env::var("VESPER_DEPLOY_RELEASE").ok()) {
        (None, None) => true,
        (Some(file), Some(release)) => std::fs::read_to_string(file)
            .map(|value| deployment_role_matches(&value, &release))
            .unwrap_or(false),
        _ => false,
    }
}

#[cfg(test)]
mod deployment_tests {
    use super::deployment_role_matches;

    #[test]
    fn only_exact_active_release_runs_recurring_work() {
        assert!(deployment_role_matches("blue_001\n", "blue_001"));
        assert!(!deployment_role_matches("blue_001\n", "green_002"));
        assert!(!deployment_role_matches("blue_001\n", "blue_00"));
        assert!(!deployment_role_matches("", ""));
    }
}

/// One Vesper backend: database, permissions, Pi lanes and the HTTP/WS server
/// the UI talks to. `ready` receives the address once it listens (the desktop
/// window needs it; a headless run passes none); `shutdown` ends it (a signal,
/// or the window closing).
pub(crate) async fn backend(
    ready: Option<std::sync::mpsc::Sender<SocketAddr>>,
    shutdown: impl std::future::Future<Output = ()> + Send + 'static,
) {
    std::sync::LazyLock::force(&core::STARTED_AT);
    tracing_subscriber::fmt::init();

    // The DB is core, not an optional feature: without it vesper cannot run.
    let db_file = core::paths::db_file();
    if let Some(dir) = db_file.parent() {
        if let Err(err) = std::fs::create_dir_all(dir) {
            eprintln!("vesper: cannot create {}: {err}", dir.display());
            std::process::exit(1);
        }
    }
    let db = match db::open(&format!("sqlite://{}", db_file.display())).await {
        Ok(pool) => pool,
        Err(err) => {
            eprintln!("vesper: cannot open database {}: {err}", db_file.display());
            std::process::exit(1);
        }
    };
    // Never revoke another live release's tasks or Pi sessions at boot.
    if !deployment_managed() {
    // Nothing from a previous run is alive anymore.
    match (
        core::tasks::mark_interrupted(&db).await,
        core::sessions::revoke_stale_pi(&db).await,
    ) {
        (Ok(tasks), Ok(sessions)) if tasks + sessions > 0 => {
            tracing::info!(tasks, sessions, "cleaned up state from the previous run")
        }
        (Err(err), _) | (_, Err(err)) => tracing::warn!("startup cleanup failed: {err}"),
        _ => {}
    }
    match features::terminal::sessions::mark_interrupted(&db).await {
        Ok(0) => {}
        Ok(terminals) => tracing::info!(
            terminals,
            "terminal sessions interrupted by the previous stop"
        ),
        Err(err) => tracing::warn!("terminal cleanup failed: {err}"),
    }
    match core::approvals::expire_orphans(&db).await {
        Ok(0) => {}
        Ok(approvals) => tracing::info!(
            approvals,
            "permission approvals orphaned by the previous stop"
        ),
        Err(err) => tracing::warn!("approval cleanup failed: {err}"),
    }
    } else {
        tracing::info!("managed release: skipping global startup cleanup");
    }
    tracing::info!(db = %db_file.display(), "database ready");
    let pruning = db.clone();
    tokio::spawn(async move {
        loop {
            if deployment_leader() {
            match core::pruning::prune(&pruning, core::now_ms()).await {
                Ok(0) => {}
                Ok(rows) => tracing::info!(rows, "pruned old rows"),
                Err(err) => tracing::warn!("pruning failed: {err}"),
            }
            }
            tokio::time::sleep(core::pruning::EVERY).await;
        }
    });

    let secrets = core::paths::secrets_dir();
    let system_token_hash = match core::auth::system_token_hash(&secrets) {
        Ok(hash) => hash,
        Err(err) => {
            eprintln!(
                "vesper: cannot prepare the system token in {}: {err}",
                secrets.display()
            );
            std::process::exit(1);
        }
    };

    // ponytail: loopback by default. VESPER_ADDR=0.0.0.0:7780 reaches other
    // devices but drops the host guard and has no login rate limit yet.
    let addr: SocketAddr = core::paths::listen_addr();
    let listener = match tokio::net::TcpListener::bind(addr).await {
        Ok(listener) => listener,
        Err(err) => {
            eprintln!("vesper: cannot listen on {addr}: {err}");
            std::process::exit(1);
        }
    };
    core::paths::set_active_app_addr(addr);
    tracing::info!(%addr, "listening");
    // A supervised --headless backend must also be discoverable by the desktop
    // launcher. Otherwise opening Vesper starts a second server on this port.
    #[cfg(feature = "desktop")]
    core::paths::write_instance(addr);
    // The window (or the launcher) learns where to point once it listens.
    if let Some(ready) = ready {
        let _ = ready.send(addr);
    }

    let hub: Arc<core::hub::Hub> = Default::default();
    let reminders = (db.clone(), hub.clone());
    tokio::spawn(async move {
        loop {
            if deployment_leader() {
            if let Err(err) =
                features::home::notify_due(&reminders.0, &reminders.1, core::now_ms()).await
            {
                tracing::warn!("reminders failed: {err}");
            }
            }
            tokio::time::sleep(std::time::Duration::from_secs(30)).await;
        }
    });
    let state = AppState {
        db: db.clone(),
        pi: Arc::new(PiManager::new(
            db,
            core::paths::data_dir(),
            core::paths::pi_home(),
            hub.clone(),
        )),
        system_token_hash: system_token_hash.into(),
        hub,
    };
    // Background mission reviews are independent of connected UI clients.
    let planning_state = state.clone();
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(std::time::Duration::from_secs(30));
        tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            tick.tick().await;
            if deployment_leader() {
                if let Err(err) = agentic::tick(&planning_state).await {
                    tracing::warn!(%err, "mission planning worker failed");
                }
            }
        }
    });
    let integration_state = state.clone();
    let integration_watcher = tokio::spawn(async move {
        let mut tick = tokio::time::interval(std::time::Duration::from_secs(3));
        tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        let mut was_leader = false;
        let mut next_check = tokio::time::Instant::now();
        loop {
            tick.tick().await;
            let leader = deployment_leader();
            if leader && (!was_leader || tokio::time::Instant::now() >= next_check) {
                if let Err(error) = core::integrations::reconcile(&integration_state).await {
                    tracing::warn!(%error, "MCP listener could not start");
                }
                // Recover configured integrations after a temporary port or agent failure.
                next_check = tokio::time::Instant::now() + std::time::Duration::from_secs(30);
            } else if !leader && was_leader {
                core::integrations::stop().await;
            }
            was_leader = leader;
        }
    });
    let app = Router::new().merge(api::router(state.clone(), addr.ip().is_loopback()));
    // Check for private GitHub releases on every fresh backend start, then
    // every 30 minutes while running. Only metadata is checked automatically;
    // downloading and installing require an explicit click.
    let updater_db = state.db.clone();
    let updater_hub = state.hub.clone();
    tokio::spawn(async move {
        loop {
            if deployment_leader() {
                if let Err(err) = core::app_sync::notify_updates(&updater_db, &updater_hub).await {
                    tracing::warn!(%err, "release notification check failed");
                }
            }
            tokio::time::sleep(std::time::Duration::from_secs(30 * 60)).await;
        }
    });

    // ponytail: idle Pis (15 min, checked every minute) go away; a setting
    // per user if someone wants them warm longer.
    let reaper = state.pi.clone();
    let db = state.db.clone();
    let routines = state.clone();
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(std::time::Duration::from_secs(60));
        let mut minutes: u64 = 0;
        let mut learned_on = String::new();
        loop {
            tick.tick().await;
            if !deployment_leader() { continue; }
            minutes += 1;
            // The characters' routines due this minute.
            features::ai_chat::characters::routines::tick(&routines).await;
            let stopped = reaper.reap_idle(pi::IDLE_MS).await;
            if stopped > 0 {
                tracing::info!(stopped, "idle Pi processes stopped");
            }
            // Nightly learning data, once a night from 3 a.m. while no Pi works.
            let today = chrono::Local::now();
            if today.format("%H").to_string() == "03"
                && learned_on != today.format("%F").to_string()
                && !reaper.any_busy()
            {
                learned_on = today.format("%F").to_string();
                features::ai_chat::chat::dataset::nightly(&db).await;
            }
            // Checkpoints' housekeeping, 10 minutes in and then every 6 hours,
            // while no Pi works (a snapshot never meets a gc).
            if minutes % (6 * 60) == 10 && !reaper.any_busy() {
                let chats: std::collections::HashSet<String> =
                    sqlx::query_scalar("SELECT id FROM chats")
                        .fetch_all(&db)
                        .await
                        .unwrap_or_default()
                        .into_iter()
                        .collect();
                if !chats.is_empty() {
                    match features::ai_chat::chat::checkpoints::tidy(
                        &features::ai_chat::chat::checkpoints::store(),
                        &chats,
                    )
                    .await
                    {
                        Ok(forgotten) if forgotten > 0 => {
                            tracing::info!(forgotten, "checkpoints of gone chats removed")
                        }
                        Ok(_) => {}
                        Err(err) => tracing::warn!(%err, "checkpoints housekeeping failed"),
                    }
                }
            }
            // Development: editing pi-extension/ reaches quiet Pis within a minute.
            if cfg!(debug_assertions) {
                let reloaded = reaper.reload_stale().await;
                if reloaded > 0 {
                    tracing::info!(reloaded, "stale Pi extensions reloaded");
                }
            }
        }
    });

    let pis = state.pi.clone();
    let (stopped_tx, stopped_rx) = tokio::sync::oneshot::channel();

    let shutdown = async move {
        shutdown.await;
        integration_watcher.abort();
        core::integrations::stop().await;
        tracing::info!("shutting down: stopping Pi processes");
        pis.stop_all().await;
        let _ = stopped_tx.send(());
    };
    let server = tokio::spawn(std::future::IntoFuture::into_future(
        serve(listener, app.into_make_service_with_connect_info::<SocketAddr>()).with_graceful_shutdown(shutdown),
    ));
    // Graceful shutdown waits for every connection, and SSE / WebSocket
    // clients never hang up on their own: give them a moment, then exit
    // (dropping the runtime closes them). Aurora did the same with aiohttp's
    // shutdown_timeout.
    let deadline = async {
        if stopped_rx.await.is_ok() {
            tokio::time::sleep(SHUTDOWN_GRACE).await;
        } else {
            std::future::pending::<()>().await;
        }
    };
    tokio::select! {
        result = server => match result {
            Ok(Err(err)) => eprintln!("vesper: server error: {err}"),
            Err(err) => eprintln!("vesper: server task failed: {err}"),
            Ok(Ok(())) => {}
        },
        _ = deadline => tracing::info!("closing the connections still open"),
    }
    #[cfg(feature = "desktop")]
    core::paths::clear_instance();
}

/// A headless Vesper (dev, the AppImage's backend, a server): it stops on
/// Ctrl+C or SIGTERM. Windows' .exe has its own `main` (desktop.rs).
#[cfg(not(feature = "desktop"))]
#[tokio::main]
async fn main() {
    backend(None, wait_for_shutdown_signal()).await;
}

/// Vesper as a Windows app: the backend above, in this same process, behind a
/// native window (Tauri -> WebView2). Its own event loop runs on this thread.
#[cfg(feature = "desktop")]
fn main() {
    #[cfg(windows)]
    {
        let mut args = std::env::args_os().skip(1);
        if args.next().as_deref() == Some(std::ffi::OsStr::new(core::codex_mcp::HEADER_FLAG)) {
            let status = match (args.next(), args.next(), args.next()) {
                (Some(path), Some(config), None) => core::codex_mcp::print_headers(
                    std::path::Path::new(&path), std::path::Path::new(&config),
                ),
                _ => Err(()),
            };
            if status.is_err() {
                std::process::exit(1);
            }
            return;
        }
    }
    desktop::run();
}

const SHUTDOWN_GRACE: std::time::Duration = std::time::Duration::from_secs(3);

/// Ctrl+C for a terminal, SIGTERM for systemd, logout and process managers.
#[cfg(not(feature = "desktop"))]
async fn wait_for_shutdown_signal() {
    #[cfg(unix)]
    {
        let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
            .expect("SIGTERM handler");
        tokio::select! {
            _ = tokio::signal::ctrl_c() => {}
            _ = term.recv() => {}
        }
    }
    #[cfg(not(unix))]
    let _ = tokio::signal::ctrl_c().await;
}
