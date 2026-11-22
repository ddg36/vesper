//! Vesper on Windows as one `.exe`: this process serves the UI and the API and
//! shows them in a native window (Tauri -> WebView2, the engine Windows already
//! ships, the way the AppImage uses the system's WebKitGTK). No browser, no
//! bundled Chromium: the UI is inside the executable and the window loads it
//! over loopback, same origin as the API.

use std::net::SocketAddr;
use std::sync::{mpsc, Mutex};
use std::time::Duration;
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    webview::PageLoadEvent,
    AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
};

const TRAY: &str = "vesper";
static APP_HANDLE: std::sync::OnceLock<AppHandle> = std::sync::OnceLock::new();

fn installed_restart_controller() -> Option<(std::path::PathBuf, std::path::PathBuf)> {
    if !std::env::args().any(|arg| arg == "--headless")
        || !crate::core::integrations::is_packaged() { return None; }
    let dir = std::env::current_exe().ok()?.parent()?.to_path_buf();
    let script = dir.join("tools").join("vesper-unified.ps1");
    script.is_file().then_some((script, dir))
}

pub(crate) fn restart_available() -> bool {
    APP_HANDLE.get().is_some() || installed_restart_controller().is_some()
}

/// Tauri handles interactive restarts. A supervised headless installation
/// delegates to its verified, installation-scoped Windows controller.
pub(crate) fn request_restart() -> bool {
    if let Some(app) = APP_HANDLE.get().cloned() {
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(350));
            app.request_restart();
        });
        return true;
    }
    let Some((script, dir)) = installed_restart_controller() else { return false; };
    let mut command = std::process::Command::new("powershell.exe");
    command.args(["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden",
        "-ExecutionPolicy", "Bypass", "-File"])
        .arg(script).args(["-Action", "Restart", "-InstallDir"])
        .arg(dir);
    use std::os::windows::process::CommandExt;
    command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(350));
        if let Err(error) = command.spawn() {
            tracing::warn!(%error, "Could not invoke supervised Vesper restart");
        }
    });
    true
}


pub fn run() {
    // A complete installer places optional companions beside Vesper.exe.
    // Resolve runtimes from this installation, never from developer paths.
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            let runtimes = parent.join("runtime");
            // Pi and Node.js belong to the user and are discovered independently.
            // Never override them with a private runtime under Vesper's install.
            let webview = runtimes.join("webview2");
            if webview.join("msedgewebview2.exe").is_file() {
                std::env::set_var("WEBVIEW2_BROWSER_EXECUTABLE_FOLDER", webview);
            }
        }
    }
    // App bind selection belongs to paths::listen_addr, not the Tauri shell.
    // A portable Vesper keeps its data under the OS app-data dir unless moved,
    // so it never writes into the folder it happens to run from.
    if std::env::var_os("VESPER_DATA_DIR").is_none() {
        if let Some(dir) = crate::core::paths::packaged_data_dir() {
            std::env::set_var("VESPER_DATA_DIR", dir);
        }
    }

    // Windows headless mode is useful for unattended services and isolated
    // installer smoke tests. It serves exactly the same Rust API, without a
    // Tauri/WebView window or an extra process.
    if std::env::args().any(|arg| arg == "--headless") {
        tokio::runtime::Builder::new_multi_thread()
            .enable_all()
            .build()
            .expect("tokio runtime")
            .block_on(crate::backend(None, async {
                let _ = tokio::signal::ctrl_c().await;
            }));
        return;
    }

    let runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .expect("tokio runtime");
    let backend = runtime.handle().clone();
    let (closed_tx, closed_rx) = tokio::sync::oneshot::channel::<()>();
    let (finished_tx, finished_rx) = mpsc::channel();
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show_window(app, None)))
        .setup(move |app| {
            let addr = if let Some(addr) = crate::core::paths::running_instance() {
                addr
            } else {
                let (ready_tx, ready_rx) = mpsc::channel::<SocketAddr>();
                backend.spawn(async move {
                    crate::backend(Some(ready_tx), async move {
                        let _ = closed_rx.await;
                    }).await;
                    let _ = finished_tx.send(());
                });
                ready_rx.recv()?
            };
            let _ = APP_HANDLE.set(app.handle().clone());
            app.manage(Desktop {
                url: format!("http://{addr}").parse()?,
                opening: Mutex::new(()),
                navigation: Mutex::new(Navigation::default()),
            });
            if let Err(error) = setup_tray(app.handle()) {
                tracing::warn!(%error, "Windows tray unavailable");
            }
            // The tray is a secondary entry point, never the default UI.
            // Open the main window on every interactive desktop launch.
            show_window(app.handle(), None);
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.app_handle().tray_by_id(TRAY).is_some() && window.hide().is_ok() {
                    api.prevent_close();
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("Vesper desktop setup");
    let exit_code = app.run_return(|_, _| {});
    let _ = closed_tx.send(());
    let _ = finished_rx.recv_timeout(Duration::from_secs(5));
    runtime.shutdown_timeout(Duration::from_secs(1));
    if exit_code != 0 {
        std::process::exit(exit_code);
    }
}

struct Desktop {
    url: tauri::Url,
    opening: Mutex<()>,
    navigation: Mutex<Navigation>,
}

#[derive(Default)]
struct Navigation {
    loaded: bool,
    shortcuts: Vec<&'static str>,
}

fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    let catalog = if spanish_windows() {
        include_str!("../../ui/src/locales/es.json")
    } else {
        include_str!("../../ui/src/locales/en.json")
    };
    let labels: serde_json::Value = serde_json::from_str(catalog).expect("desktop translations");
    let item = |id, label: &str| MenuItem::with_id(app, id, labels[label].as_str().unwrap_or(label), true, None::<&str>);
    let menu = Menu::with_items(app, &[
        &item("open", "tray.open")?,
        &item("new-chat", "chat.new")?,
        &item("scratchpad", "tabs.scratchpad")?,
        &PredefinedMenuItem::separator(app)?,
        &item("quit", "tray.quit")?,
    ])?;
    let icon = app.default_window_icon().ok_or_else(|| tauri::Error::AssetNotFound("Vesper icon".into()))?;
    TrayIconBuilder::with_id(TRAY)
        .icon(icon.clone())
        .tooltip("Vesper")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => show_window(app, None),
            "new-chat" => show_window(app, Some("new-chat")),
            "scratchpad" => show_window(app, Some("scratchpad")),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if matches!(event, TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. }) {
                show_window(tray.app_handle(), None);
            }
        })
        .build(app)?;
    Ok(())
}

fn show_window(app: &AppHandle, action: Option<&'static str>) {
    let Some(desktop) = app.try_state::<Desktop>() else { return };
    if let Some(action) = action {
        desktop.navigation.lock().unwrap().shortcuts.push(action);
    }
    let app = app.clone();
    // WebView2 creation must start outside the native event callback on Windows.
    tauri::async_runtime::spawn_blocking(move || {
        let desktop = app.state::<Desktop>();
        let _opening = desktop.opening.lock().unwrap();
        if let Err(error) = open_window(&app, &desktop) {
            tracing::warn!(%error, "Vesper window could not open");
        }
    });
}

fn open_window(app: &AppHandle, desktop: &Desktop) -> tauri::Result<()> {
    let window = if let Some(window) = app.get_webview_window("main") {
        // An earlier build could leave the WebView displaying a raw API
        // response instead of the application. Recover without relaunching.
        if window.url().is_ok_and(|url| url.path().starts_with("/api/")) {
            window.navigate(desktop.url.clone())?;
        }
        deliver_shortcuts(&window, desktop);
        window
    } else {
        WebviewWindowBuilder::new(app, "main", WebviewUrl::External(desktop.url.clone()))
            .title("Vesper")
            .inner_size(1400.0, 900.0)
            .min_inner_size(800.0, 600.0)
            .on_page_load(|window, page| {
                let desktop = window.state::<Desktop>();
                let loaded = page.event() == PageLoadEvent::Finished
                    && page.url().origin() == desktop.url.origin();
                // Never strand the desktop on an unauthenticated API JSON
                // response. API requests belong to fetch, not top-level UI.
                if loaded && page.url().path().starts_with("/api/") {
                    tracing::warn!(url = %page.url(), "desktop navigated to API instead of UI");
                    if let Err(error) = window.navigate(desktop.url.clone()) {
                        tracing::warn!(%error, "desktop UI navigation recovery failed");
                    }
                    return;
                }
                desktop.navigation.lock().unwrap().loaded = loaded;
                if loaded {
                    deliver_shortcuts(&window, &desktop);
                }
            })
            .build()?
    };
    window.unminimize()?;
    window.show()?;
    window.set_focus()
}

fn deliver_shortcuts(window: &WebviewWindow, desktop: &Desktop) {
    let mut navigation = desktop.navigation.lock().unwrap();
    if !navigation.loaded || navigation.shortcuts.is_empty() {
        return;
    }
    let script = format!(
        "if (location.origin === {}) {{ (window.vesperTrayActions ??= []).push(...{}); window.dispatchEvent(new Event('vesper:tray')); }}",
        serde_json::json!(desktop.url.origin().ascii_serialization()),
        serde_json::json!(navigation.shortcuts),
    );
    if window.eval(script).is_ok() {
        navigation.shortcuts.clear();
    }
}

fn spanish_windows() -> bool {
    #[link(name = "kernel32")]
    extern "system" { fn GetUserDefaultUILanguage() -> u16; }
    // The low 10 bits of the LANGID identify the primary language.
    unsafe { GetUserDefaultUILanguage() & 0x03ff == 0x000a }
}
