//! Files baked into the executable so Windows Vesper ships as one `.exe`: the
//! built UI (served over loopback, same origin as the API) and `pi-extension/`
//! (written to disk once, where Pi loads it from). Only the `desktop` build.
#![cfg(feature = "desktop")]

use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use include_dir::Dir;

/// The built UI (`vite build` of `dev/`), read at compile time.
static UI: Dir<'static> = include_dir::include_dir!("$CARGO_MANIFEST_DIR/../../tmp/build/ui");
/// Vesper's Pi extension sources, read at compile time.
static PI_EXTENSION: Dir<'static> =
    include_dir::include_dir!("$CARGO_MANIFEST_DIR/../pi-extension");

/// The UI's `index.html`: proves an embedded UI exists and is the SPA fallback.
pub fn ui_index() -> Option<(&'static [u8], &'static str)> {
    UI.get_file("index.html")
        .map(|f| (f.contents(), "text/html; charset=utf-8"))
}

/// One file of the embedded UI by request path (e.g. `/assets/app.js`).
pub fn ui_file(path: &str) -> Option<(&'static [u8], &'static str)> {
    let rel = path.trim_start_matches('/');
    let rel = if rel.is_empty() { "index.html" } else { rel };
    let file = UI.get_file(rel)?;
    Some((file.contents(), content_type(rel)))
}

/// Vesper's Pi extension on disk: the embedded sources are written once under
/// `<data>/pi-extension`, and the entry point is returned. Pi loads TypeScript
/// from real files (they import each other), so they cannot stay in memory.
pub fn pi_extension_on_disk() -> PathBuf {
    static ONCE: OnceLock<PathBuf> = OnceLock::new();
    ONCE.get_or_init(|| {
        let dir = crate::core::paths::data_dir().join("pi-extension");
        let _ = std::fs::create_dir_all(&dir);
        write_dir(&PI_EXTENSION, &dir);
        dir.join("vesper-session-control.ts")
    })
    .clone()
}

/// Writes every `.ts` (tests excluded) of an embedded dir, keeping its layout.
fn write_dir(dir: &Dir<'_>, root: &Path) {
    for file in dir.files() {
        let rel = file.path();
        let name = rel.file_name().and_then(|n| n.to_str()).unwrap_or("");
        if !name.ends_with(".ts") || name.ends_with(".test.ts") {
            continue;
        }
        let dest = root.join(rel);
        if let Some(parent) = dest.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        // Rewriting only what differs keeps file mtimes stable: a Pi reload
        // keyed on them must not fire on every start.
        if std::fs::read(&dest).ok().as_deref() != Some(file.contents()) {
            let _ = std::fs::write(&dest, file.contents());
        }
    }
    for sub in dir.dirs() {
        write_dir(sub, root);
    }
}

/// The content type of an embedded UI file, by extension. The set Vite emits.
fn content_type(path: &str) -> &'static str {
    match path.rsplit('.').next().unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" | "map" => "application/json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "ttf" => "font/ttf",
        "wasm" => "application/wasm",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "ogg" => "audio/ogg",
        "pdf" => "application/pdf",
        "txt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}
