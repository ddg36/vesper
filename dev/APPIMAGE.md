# Building a new Vesper AppImage

How to turn the current tree into `Vesper-<version>-x86_64.AppImage`: one
file, about 8.5 MB, that runs Vesper as a desktop app in a native GTK +
WebKitGTK window. The AppImage never uses a browser or Chromium.

`dev/` is only for development: nothing in it ships except the UI that
`vite build` produces.

## TL;DR

```bash
# 1. Bump the version (the only place it lives):
$EDITOR app/crate/Cargo.toml          # version = "0.4.0"

# 2. Build:
make appimage                     # = ./dev/tools/appimage.sh

# 3. Try it:
./Vesper-0.4.0-x86_64.AppImage
```

## What you need

**On the machine that builds it:**

| Tool | Used for | Debian / Ubuntu / Mint |
|---|---|---|
| Rust (`cargo`) | the backend | https://rustup.rs |
| Node + npm | the UI (`vite build`); run `npm install` in `dev/` once | `nodejs npm` |
| `mksquashfs` | the AppImage's filesystem | `squashfs-tools` |
| `curl` | fetching the AppImage runtime the first time only | `curl` |

**On the machine that runs it:**

| Needed | Why | Debian / Ubuntu / Mint |
|---|---|---|
| `python3-gi` + `gir1.2-webkit2-4.1` | the native window (`dev/packaging/window.py`) | usually preinstalled |
| OpenSSL 3, glibc | the backend | always there |
| Pi CLI | chats | `npm i -g` Pi, as in development |

Without the window packages, the AppImage still runs the backend. It prints
the address of its UI and opens no browser.

## Step by step

### 1. Version

`app/crate/Cargo.toml` → `version = "x.y.z"` is the only source. The script
reads it for the file name (`Vesper-x.y.z-x86_64.AppImage`) and for
`X-AppImage-Version` in the desktop entry. Commit the bump with the release.

### 2. Build

```bash
make appimage
```

`dev/tools/appimage.sh` runs these steps:

1. **Backend**: `cargo build --release` with LTO, one codegen unit and
   stripped symbols. The flags are passed as environment variables, so
   `Cargo.toml` stays untouched. The result is about 14 MB, where a plain
   release build is about 23 MB.
2. **UI**: `vite build` of `dev/` into `tmp/build/appimage/dist`.
   Each tab is its own chunk, loaded when the tab first opens.
3. **AppDir**: puts the pieces together (see the layout below).
4. **Squash**: `mksquashfs` with zstd level 19, placed behind the AppImage
   type-2 runtime.

The runtime is cached in `tmp/build/appimage/runtime-x86_64`. The first
build takes it from any `Vesper*.AppImage` next to the repo, or else
downloads it from
<https://github.com/AppImage/type2-runtime/releases>. To use your own
runtime, set `APPIMAGE_RUNTIME=/path/to/runtime`.

To keep the release build away from a running `make dev`, set
`CARGO_TARGET_DIR=/some/other/dir`. Otherwise `cargo watch` and the release
build share `tmp/build/rust` and wait on each other's lock.

### 3. Try it

```bash
./Vesper-x.y.z-x86_64.AppImage
```

Check that:

- a **Vesper window** opens. It is GTK + WebKit: no tabs, no address bar,
  its own taskbar entry.
- the first run asks you to **create a profile**, because the AppImage
  keeps its own data (see below).
- the footer shows **"Vesper N MB"**: the RAM of the backend, its Pis and
  terminals, and the window. Hover it for the breakdown.
- closing the window **stops everything** (the backend and its Pis).
- launching it again while it runs opens **one more window** on the same
  instance.

A development backend on `:7780` does not get in the way. The AppImage
takes the next free port (`7781`, and so on).

### 4. Ship it

The one file is the whole app: upload `Vesper-x.y.z-x86_64.AppImage`. It
needs `chmod +x` after download. Keep one AppImage per version; the old
ones are just files.

## What is inside

```
Vesper.AppDir/
├── AppRun                      dev/packaging/AppRun: port, backend, window, cleanup
├── vesper.desktop              dev/packaging/vesper.desktop + X-AppImage-Version
├── vesper.png  (.DirIcon)      dev/packaging/vesper.png
└── usr/
    ├── bin/vesper              the backend (Rust, release, LTO, stripped)
    └── share/vesper/
        ├── dist/               the UI (vite build)
        ├── app/pi-extension/       Vesper's Pi extension (*.ts, without tests)
        └── window.py           the native window (GTK + WebKitGTK)
```

| Piece | Size in the AppImage |
|---|---|
| Backend | ~14 MB raw |
| UI | ~8 MB raw |
| Runtime | ~0.9 MB |
| **AppImage** (all of it, compressed) | **~8.5 MB** |

## Where things live at run time

| What | Where | Change with |
|---|---|---|
| Data (database, secrets, workspaces) | `~/.local/share/vesper` | `VESPER_DATA_DIR` |
| The window's cookies and storage | `~/.local/share/vesper/window` | follows the data dir |
| Running instance (pid, port) | `~/.local/share/vesper/app.pid`, `app.port` | — |
| Listening address | first free port from `127.0.0.1:7780` | `VESPER_ADDR` (set by AppRun) |

The data is **separate from development** (`vesper/users`). To start over,
delete `~/.local/share/vesper` while the app is closed.

## The window

`dev/packaging/window.py` (about 70 lines):

- **Engine**: WebKitGTK, the one Tauri uses on Linux. It comes from the
  system, so the AppImage does not carry it: a Tauri AppImage would be
  about 78 MB instead of about 8.5 MB.
- **Memory**: WebKit's limit is set to 600 MB. From about 200 MB it drops
  caches, and from about 300 MB it frees harder. It never kills the page.
- **Permissions**: microphone (dictation), clipboard and notifications are
  granted to Vesper's own page only.
- **Links**: links to other sites open with the system's handler.
- **Inspector**: right-click → Inspect Element.

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `fuse: failed to exec fusermount` | No FUSE on that machine: `./Vesper-….AppImage --appimage-extract-and-run` |
| Only prints `vesper: http://127.0.0.1:…` | Missing `python3-gi` / `gir1.2-webkit2-4.1` |
| Window opens blank | The backend did not start: run the AppImage from a terminal and read its log |
| Chats do nothing | Pi CLI not installed or not on `PATH` (or set `VESPER_PI_BIN`) |
| Old UI after a rebuild | The window caches: close every Vesper window and open again |

## Later

A **Tauri** build (same WebKitGTK engine) needs the `-dev` packages:
`libwebkit2gtk-4.1-dev libsoup-3.0-dev libjavascriptcoregtk-4.1-dev
librsvg2-dev libayatana-appindicator3-dev libxdo-dev`. It belongs in its own
crate (`desktop/`, next to `app/crate/`) so that `make dev`'s `cargo watch`
never restarts the backend for it.
