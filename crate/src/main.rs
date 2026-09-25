mod api;
mod audio;
mod core;
mod db;
mod extension;
mod mcp;
mod features;
mod llm;
mod pi;
mod state;
mod terminal;
mod tools;

use std::net::SocketAddr;
use std::sync::Arc;

use axum::{serve, Router};

use crate::pi::PiManager;
use crate::state::AppState;

#[tokio::main]
async fn main() {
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
    // Nothing from a previous run is alive anymore.
    match (core::tasks::mark_interrupted(&db).await, core::sessions::revoke_stale_pi(&db).await) {
        (Ok(tasks), Ok(sessions)) if tasks + sessions > 0 => {
            tracing::info!(tasks, sessions, "cleaned up state from the previous run")
        }
        (Err(err), _) | (_, Err(err)) => tracing::warn!("startup cleanup failed: {err}"),
        _ => {}
    }
    match features::terminal::sessions::mark_interrupted(&db).await {
        Ok(0) => {}
        Ok(terminals) => tracing::info!(terminals, "terminal sessions interrupted by the previous stop"),
        Err(err) => tracing::warn!("terminal cleanup failed: {err}"),
    }
    match core::approvals::expire_orphans(&db).await {
        Ok(0) => {}
        Ok(approvals) => tracing::info!(approvals, "permission approvals orphaned by the previous stop"),
        Err(err) => tracing::warn!("approval cleanup failed: {err}"),
    }
    tracing::info!(db = %db_file.display(), "database ready");
    let pruning = db.clone();
    tokio::spawn(async move {
        loop {
            match core::pruning::prune(&pruning, core::now_ms()).await {
                Ok(0) => {}
                Ok(rows) => tracing::info!(rows, "pruned old rows"),
                Err(err) => tracing::warn!("pruning failed: {err}"),
            }
            tokio::time::sleep(core::pruning::EVERY).await;
        }
    });

    let secrets = core::paths::secrets_dir();
    let system_token_hash = match core::auth::system_token_hash(&secrets) {
        Ok(hash) => hash,
        Err(err) => {
            eprintln!("vesper: cannot prepare the system token in {}: {err}", secrets.display());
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
    tracing::info!(%addr, "listening");

    let hub: Arc<core::hub::Hub> = Default::default();
    let reminders = (db.clone(), hub.clone());
    tokio::spawn(async move {
        loop {
            if let Err(err) = features::home::notify_due(&reminders.0, &reminders.1, core::now_ms()).await {
                tracing::warn!("reminders failed: {err}");
            }
            tokio::time::sleep(std::time::Duration::from_secs(30)).await;
        }
    });
    let state = AppState {
        db: db.clone(),
        pi: Arc::new(PiManager::new(db, core::paths::data_dir(), core::paths::pi_home(), hub.clone())),
        system_token_hash: system_token_hash.into(),
        hub,
    };
    let app = Router::new().merge(api::router(state.clone(), addr.ip().is_loopback()));

    // ponytail: idle Pis (15 min, checked every minute) go away; a setting
    // per user if someone wants them warm longer.
    let reaper = state.pi.clone();
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(std::time::Duration::from_secs(60));
        loop {
            tick.tick().await;
            let stopped = reaper.reap_idle(IDLE_LANE_MS).await;
            if stopped > 0 {
                tracing::info!(stopped, "idle Pi processes stopped");
            }
        }
    });

    let pis = state.pi.clone();
    let (stopped_tx, stopped_rx) = tokio::sync::oneshot::channel();
    let shutdown = async move {
        wait_for_shutdown_signal().await;
        tracing::info!("shutting down: stopping Pi processes");
        pis.stop_all().await;
        let _ = stopped_tx.send(());
    };
    let server = tokio::spawn(std::future::IntoFuture::into_future(
        serve(listener, app.into_make_service()).with_graceful_shutdown(shutdown),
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
}

const SHUTDOWN_GRACE: std::time::Duration = std::time::Duration::from_secs(3);
const IDLE_LANE_MS: i64 = 15 * 60 * 1000;

/// Ctrl+C for a terminal, SIGTERM for systemd, logout and process managers.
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
