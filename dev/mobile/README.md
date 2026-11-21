# Vesper on Android

The same Rust backend and the same web UI as the desktop, in one APK. Everything lives on the
phone: its own database, its own scratchpad, home and settings. Nothing leaves the device.

## How it works

```
APK ── MainActivity (Java) ── WebView ──► http://127.0.0.1:7780  (the UI, served by the backend)
         │
         └─ starts libvesper.so (the backend, unchanged) from the native library directory
            VESPER_DATA_DIR = <app files>/data      its database and secrets
            VESPER_UI_DIR   = <app files>/ui        the built UI (unpacked from assets/ui.zip)
            VESPER_ADDR     = 127.0.0.1:7780        loopback only
```

- The backend is an ordinary executable named `libvesper.so`: Android unpacks `lib/<abi>/*.so` to a
  directory an app may run from (`android:extractNativeLibs="true"`). No refactor of the crate, no
  second code path: the phone runs what the desktop runs.
- Features that need a desktop (Pi, the terminal, audio) fail their own airbag and are listed as
  broken; the rest keeps running.
- The activity reuses a backend that is already up, so a restarted activity does not start a second.
- `app/crate/Cargo.toml` has two target-specific lines for this: `reqwest` carries its own TLS (rustls) on
  Android because there is no OpenSSL, and `portable-pty` is 0.9 (0.8 pulls `termios`, which has no
  Android support). The desktop build is unchanged.

## Build

```
dev/mobile/build.sh            # UI + backend (arm64 phones, x86_64 emulator) + APK
dev/mobile/build.sh ui         # only the web UI → android/app/src/main/assets/ui.zip
ONLY_ABI=x86_64 dev/mobile/build.sh backend      # one architecture
dev/mobile/build.sh apk        # only the APK → android/app/build/outputs/apk/debug/app-debug.apk
```

Needs the Android SDK and NDK (`ANDROID_HOME`, default `~/android-sdk`), `rustup target add
aarch64-linux-android x86_64-linux-android`, Node, and a full JDK (the script uses Android Studio's
when the system one has no `jlink`). Everything it builds lands in `dev/mobile/build/` or in git-ignored
folders under `dev/mobile/android/`.

Install on a phone with USB debugging: `adb install -r dev/mobile/android/app/build/outputs/apk/debug/app-debug.apk`.
A debug build lets the WebView be inspected (`chrome://inspect`).

## What is where

| | |
|---|---|
| `android/app/src/main/java/com/vesper/mobile/MainActivity.java` | starts the backend, shows the UI, hands the file picker (photos, camera) to the UI |
| `android/app/src/main/AndroidManifest.xml` | permissions (only INTERNET) and loopback-only cleartext |
| `build.sh` | UI → backend per architecture → APK |

## Not done yet (phases 2–4)

What the phone does not do alone, by design: **AI** (chat, Pi, images, photos, ComfyUI), the terminal and
the editor stay on the PC. The phone asks the PC for them when it is reachable.

Proposed design, waiting for a decision on the PC's side (it is a security model, not a detail):

1. **A proxy in the phone's own backend.** The UI keeps calling its own origin; the backend forwards the
   AI routes (`/api/ai-chat/*`, `/api/comfyui/*`, `/api/tools/*`…: HTTP, SSE and WebSocket) to the paired
   PC with a `Bearer` token it keeps in its database. The WebView never sees the PC's token, there is no
   CORS, and the UI needs no routing code. A route family like `/api/pc/*` goes to the PC verbatim, for
   "send this note to the PC".
2. **Pairing.** The PC already has one-time codes (`/api/pair/code` → `/api/pair/redeem`) and tokens.
   The phone needs its own client class (`mobile`) with the powers of the app minus managing devices,
   which is a change in `core/auth.rs` and `core/permissions.rs`.
3. **The PC has to listen beyond loopback** (`VESPER_ADDR=0.0.0.0:7780` or a Tailscale address). Today
   that drops the host guard and has no login rate limit (see the ponytail notes in `main.rs` and
   `core/auth.rs`); both should land before anyone is invited in.
4. **Photos and camera** need nothing more than the proxy: the UI's attach buttons already open the
   system picker (camera and gallery), and the upload goes to the PC's chat.
5. **"Send to PC"**: a one-way button on a note or drawing, through `/api/pc/scratchpad/*`.
6. **Status**: a small "PC connected / not reachable" indicator that enables or disables the AI modules.

## Limits worth knowing

- The backend dies with the app when Android kills it; it is not a foreground service yet.
- Release signing, an adaptive icon and the Play Store are not set up.
- The UI is the desktop UI: it works, but it has not been redesigned for a small screen.

## Small-screen UI and security status (2026-10-28)

The shared Preact UI now uses a compact tab menu below 700 CSS pixels, minimum
44-pixel navigation targets, dynamic viewport sizing, safe-area-aware header
padding, and non-zooming 16px minimum form text. Existing desktop navigation
remains unchanged at wider sizes. Scratchpad and Productivity also gain narrow
viewport spacing. The Android WebView explicitly blocks non-loopback main-frame
navigation and requests, as well as file/content URL access; it still uses the
existing loopback Rust backend and private shell cookie.

**PC pairing/forwarding remains disabled.** Phase 0 enforces this in Rust:
`app/crate/src/api/pc.rs` sets `ENABLED = false`; `api/mod.rs` does not load
saved links or mount the forwarding middleware, and `/api/pc-link/status`
reports `enabled: false`. The phone shows a disabled message rather than
offering PC login. No environment variable enables the link in this phase.

A secure production connection needs an authenticated PC-side listener with
strict host/origin verification, login rate limiting, an explicit capability
allowlist, revocation, and transport security before any desktop-only
operations can be sent across a network. Do not expose the PC backend to a
LAN or store PC credentials in the browser UI to circumvent this restriction.

Build with `node dev/check-ui.mjs` and `node dev/check.mjs` from the repository
root. For Rust, use `cargo check --offline` and `cargo build --offline` from
`app/crate/` on a system with the Rust toolchain and cached dependencies. To build
an Android APK, install Android SDK/NDK, Rust Android targets and a JDK, then
run `dev/mobile/build.sh`. Install the resulting APK with `adb install -r
dev/mobile/android/app/build/outputs/apk/debug/app-debug.apk`. Confirm WebView
layout at 360px and 390px widths with `chrome://inspect` on a debug build.
Neither Android compilation nor device screenshot validation was performed in
this change set; these are release gates, not assumptions.

## PC link transport restriction

PC linking now rejects cleartext non-loopback HTTP URLs. Use an HTTPS endpoint
with a trusted certificate for a remote PC. Loopback HTTP is retained only for
local development tests. Do not bind the PC service to a public interface
without separate host validation and rate-limit verification.

## Android build validation and prerequisites

The Android Gradle files and `dev/mobile/build.sh` are checked into this tree.
The script builds the shared Vite UI, packages it into `assets/ui.zip`,
compiles the Rust executable for each Android target with the SDK NDK LLVM
linkers, and invokes Gradle to create a debug APK. The APK stage fails early
when no nonempty Android Rust binary is present, Java is missing, or Android
SDK platform 35 is unavailable. A successful web bundle is **not** an APK.

Install a full JDK (17 or newer), Android SDK platform 35, Build Tools,
Android NDK and Gradle dependencies; then add Android Rust targets with
`rustup target add aarch64-linux-android x86_64-linux-android`.
Set `ANDROID_HOME` to the SDK folder before running `dev/mobile/build.sh` from
a Linux environment with the NDK Linux toolchain. The `nativeLibraryDir`
executable approach must still be validated on a supported Android device;
this repository's current environment has not generated a working APK.

### User-local Linux toolchain setup

The Android Rust targets can be installed without administrative privileges:
`rustup target add aarch64-linux-android x86_64-linux-android`.
Install a JDK 17 or newer and Android command-line tools under your home
folder, then set `JAVA_HOME`, `ANDROID_HOME` and `PATH` appropriately. Before
installing the SDK components, the SDK owner must review and accept the Google
Android SDK license agreements with `sdkmanager --licenses`. Do not automate
license acceptance on behalf of another user. After acceptance, install
`platforms;android-35`, `build-tools;35.0.0`, `platform-tools` and an Android
NDK. The build script currently expects a Linux x86_64 NDK LLVM toolchain.

### Native binary packaging guard

`dev/mobile/verify-native.sh` checks ELF machine type, PIE type and Android's
`/system/bin/linker64` dynamic interpreter before Gradle packaging. This
prevents accidentally shipping a Linux desktop ELF under the Android ABI
folder. The script runs in a Linux build environment with `readelf`.
The guard is not a substitute for installing and running the APK on Android.
