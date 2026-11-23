# Vesper Setup for Windows x64

Vesper Setup contains the Rust desktop app, native MCP server, Microsoft WebView2
and its own uninstaller. **Pi CLI and Node.js 20.10+ are external prerequisites:**
they must be installed separately before running Setup. The installer never
installs, replaces or updates Pi or Node. Aurora Hub for Chrome and Edge is a
separate ZIP. ngrok uses the user's installed agent. No Python or WSL is required.
## What is installed

Interactive Setup always shows the destination folder, including during repair
or update. Immediately after choosing the destination, a mandatory **Check
requirements** page detects external Node.js **20.10+** (including its actual
Windows executable version and a `--version` smoke test) and the independently
installed Pi CLI (which must successfully respond to `--version`). Each row
shows OK/missing/outdated plus the detected location. **Next is disabled** while
anything is missing. After installing requirements separately, click **Check
again**; restart Setup if the user's PATH changed during the wizard. Neither
runtime is downloaded, installed, nor modified by Setup. The obsolete Vesper-
embedded `runtime/pi` is never accepted as a prerequisite. The same mandatory
gate runs immediately before file changes in silent and normal installations;
failing it aborts Setup without replacing any application files. The Ready page
lists the core app, Aurora/MCP in Rust, the uninstaller and the detected WebView2
action, plus the separate external prerequisites. It also shows the data directory,
data-preservation policy and manual browser/model/tunnel configuration.
The summary uses the currently selected destination and `VESPER_DATA_DIR`
when set. Both Spanish and English are available. Silent command-line
installations deliberately skip the interactive wizard; use normal Setup
when the person should review the destination and components first.

The reviewed Aurora Hub asset hashes are checked when building the separate ZIP.

- `%LOCALAPPDATA%\Programs\Vesper\Vesper.exe`: Rust, SQLite, native
  Tauri window, embedded Preact UI and Pi extension.
- Pi and Node.js are **not** stored under the Vesper application directory.
  On Windows Vesper discovers external `pi.cmd`/`pi.exe` (including the usual
  npm and pi-node folders) and compatible `node.exe` independently of Setup.
- WebView2 Evergreen standalone x64 installer is embedded, then conditionally
  installed offline when Windows lacks WebView2. Windows 11 usually already has
  this runtime; its Evergreen security updates remain Microsoft's responsibility.

Application data is separate, in `%LOCALAPPDATA%\vesper`. Normal uninstall
preserves profiles, chats, login state and secrets, but removes the installed
program and verified Vesper-owned startup entries. The interactive uninstaller
prompts for complete cleanup (default **No**, with **Cancel** available).
Selecting **Yes** also permanently deletes `%LOCALAPPDATA%\vesper`, Vesper's
own `%LOCALAPPDATA%\com.vesper.app` WebView2 profile (cookies, IndexedDB and
cache), legacy `%APPDATA%\vesper`, remaining installed `runtime/`, `sidecars/`,
`tools/` and the known obsolete Vesper executable backup. It recognizes old
`VesperInstallYYYYMMDD` and `VesperLaunchYYYYMMDD` scheduled tasks only if
their **single action exactly matches** the historical Vesper launcher or
installer. The full-clean option also stops WebView2 processes explicitly
bound to the native Vesper profile, without terminating another app's WebView2,
and removes exact `setup.log`/`result.json` in recognizable old
`%TEMP%\vesper-upgrade-NNN` folders. Unknown files survive.

Downloaded installers, external workspaces, custom `VESPER_DATA_DIR` paths,
other applications' browser profiles, independent Pi/Node installations and
the shared Microsoft WebView2 runtime are never removed. Silent uninstall
preserves personal data unless `/REMOVEDATA` is explicitly supplied. Linked
cleanup roots abort complete deletion before uninstall begins; recursive
`DelTree` does not follow directory reparse points. A full cleanup cannot
proceed if another Vesper installation is running and shares the profile.

Setup always generates its uninstaller and uninstall log in `{app}`, next to
`Vesper.exe`, registers that same path in Windows, and adds an uninstall shortcut
to its Start menu group. It verifies the registered path, EXE and DAT after
installation; a registration failure reports exit code 12. A precisely matched
abandoned `VesperInstallerIsolatedTest_is1` registration is removed only when
its old `C:\vs-lean-test` directory no longer exists. No test directory is created.
Windows runtime scripts are maintained in `dev/packaging/windows/scripts/` in
the source checkout and staged into the installed `tools/` directory by Setup.
The source checkout keeps its private runtime state in `users/` and temporary
builds in `tmp/`. Neither directory belongs in the installer; both are rejected
by the release privacy gate.
The release gate rejects databases (including SQLite headers under other names),
database journals, session JSONL, browser profile stores, encrypted credentials
and credential-like text. It never prints matching secret values.
Directories containing logs, maintenance records, backups, sessions and user
profiles are also rejected, including records saved as ordinary JSON files.
SDK source modules named `users` (OpenAI) or `sessions` (Anthropic) are preserved as runtime code; their
presence does not permit personal JSON or credentials in those directories.
Setup stages only the Windows supervisor and maintenance helper. It audits the
staged payload after generating the installation manifests.
Before replacing binaries, Setup extracts the **new** `tools/stop-managed.ps1`
to its temporary directory and calls `Prepare` from Inno's `PrepareToInstall`.
It records matching scheduled tasks/services, pauses their startup, stops the
verified supervisor and application tree, waits for process exit, and checks
existing payload files for exclusive access. The generated `install-files.json`
enumerates the actual destination files (including CRT copies); unrelated legacy
artifacts and Windows device names are not treated as replacement candidates.
Ownership uses canonical Windows
paths plus process creation times, including short-path aliases. It never stops
processes merely because their names are Python, Node or PowerShell. The setup
process and its ancestors are protected when an update is launched by Vesper.

The supervisor honors `.vesper-maintenance.json` in the
installation directory. Setup calls `Restore` after success or cancellation /
failure, restoring previously enabled tasks and service modes. Previously
running Vesper and its supervisor are restarted hidden. Setup compares the MCP
authentication challenge with the restarted backend's instance ID. It verifies
any enabled fixed port and saved native ngrok route, including ngrok-only mode.
An external file lock aborts
before file replacement, with a diagnostic under the data directory's
`maintenance/update-<installation hash>.json.log`. No personal data is packaged,
removed or rewritten by the update maintenance script.

Reinstalling the same version also repairs shipped files: payload entries use
`ignoreversion`. After copying succeeds, Setup runs `Clean` before `Restore`.
The tracked `retired-files.json` identifies obsolete development files from the
previous package by relative path and SHA-256. Cleanup removes only exact
matches, preserves modified and unknown files, and refuses linked paths or
overlap with the current payload. It removes only empty parent directories.
Cleanup failure is logged and reported with exit code 11; startup restoration
still runs. The cleanup manifest contains hashes and paths, not test scripts.

`Stop` is the explicit-stop action: it leaves matching autostart disabled.
`Uninstall` additionally unregisters verified installation-owned scheduled
tasks and services. Shared or changed startup entries are preserved and reported.
The uninstaller waits for this action, hidden, before deleting any program files;
failure aborts uninstallation. Its state/log stays in the Windows temporary
directory, rather than creating new permanent maintenance data during removal.
For manual recovery after
an abruptly killed setup or a power failure, use the installed helper (or the
same helper from the source tree):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools/stop-managed.ps1 `
  -InstallDir "$env:LOCALAPPDATA\Programs\Vesper" -Action Restore
```

If an interrupted first upgrade left the older helper installed, run the same
new Setup again: its extracted recovery helper restores the saved startup
state before offering a retry. Setup instances share a mutex to prevent two
installers from restoring each other's maintenance transaction.

Normal failure/cancellation invokes recovery automatically. Abrupt termination
of the installer process cannot execute its exit handler; the durable state is
retained for this explicit recovery. Recovery restores startup, not an arbitrary
filesystem rollback after a power failure during copying. Inno handles normal
installation rollback. Headless programs without a window have no cooperative
close interface; the helper waits, then terminates only the verified process
handle and waits for its exit. Other installations, developer Aurora and WSL
remain outside its scope. A native ngrok child owned by this Vesper is stopped
with its parent and restarted by the existing Rust integration configuration.
The bundle carries Node.js and Pi license notices.

## Build on a Windows developer machine

Use the MSVC Rust toolchain, Node.js and Inno Setup 6. Python is not required for building or running the installer. `build-setup.ps1` compiles the Rust release-payload helper (source in `release-tool/`) to check integrity, filter the payload and build the Aurora Hub ZIP.

1. Run `dev/tools/windows.ps1` to build the Rust desktop executable and UI.
2. Run the `prepare-pi.ps1`, `prepare-crt.ps1` and `prepare-webview2.ps1`
   helpers in this directory to stage the reviewed redistributable runtimes.
3. Run `build-setup.ps1`. The default output is `tmp/releases/windows/current/`.
   `-IntegrationSources` defaults to `dev/integration-sources/` and supplies the reviewed Aurora Hub source and hash manifest. The release helper builds incrementally with Cargo in `tmp/build/rust/`; no Python runtime is involved.

The release contains the EXE, its SHA-256 and payload inventory in the sibling
`.payload.json`, and a separate `Aurora-Hub-<version>.zip`. Run `cargo test --manifest-path dev/packaging/windows/release-tool/Cargo.toml --locked` to verify the release boundary with isolated fixtures.

For a Vesper update, increment the Cargo package version and generate a new
`Vesper-Setup-<version>-x64.exe` with `build-setup.ps1 -BuildVesper`. Run the
installer for a manual upgrade or pass it to `publish-update.ps1` to prepare the HTTPS feed. The
feed records the installer's version, size, and SHA-256. When Aurora Hub changes,
also increment its manifest version, refresh the affected hashes in
`dev/integration-sources/manifest.json`, and distribute the new ZIP for the browser.

Captures and Downloads reuse the Vesper Basics components. On the build machine,
run `node dev/build-browser-tools.mjs` and `node dev/test-browser-tools.mjs`
before updating the reviewed asset checksums. The generated `browser-tools/panel.js`
and `panel.css` are included in the standalone extension ZIP. Installed browsers
need neither the Vesper source tree nor TypeScript, Node.js or a running Vite server.

### Vesper 0.7: private cross-PC updates

The canonical channel is a **single private GitHub repository** and its **stable GitHub
Releases**, not a public repository or a machine-specific download path. Each Windows
machine can build and publish from its own checkout, but published versions are
immutable: allocate a newer version before publishing another build. Set `origin`
only after creating/selecting your real private repository; never guess its URL or
upload unreviewed worktree changes and private runtime data.

On each Windows installation, open **Settings > App updates** and supply the
same private GitHub owner and repository. If Windows Git Credential Manager
already holds an authorized github.com credential, Vesper automatically reuses
that credential noninteractively for private Release API calls; it is never
copied into the database, logged or included in the installer. This requires
Git and a previously authorized account on that machine, but neither is an
installer prerequisite. On machines without Git authentication, the optional
OAuth App Device Flow remains available (with a configured client ID). Its
token is stored under Windows DPAPI, not inside the executable or repository.
Settings and the notification bell check the newest private stable release
when the backend starts and every 30 minutes while running; checks never
download or install anything without an explicit click. **Download and install** downloads
and validates the package SHA-256 before launching the full Setup. Inno's
`stop-managed.ps1` handles stopping just that installation, restoring managed
services, preserving `%LOCALAPPDATA%\\vesper` and restarting Vesper. If the
installed version was already downloaded, **Run installer** skips redownloading.

Before building a new stable release, **integrate the completed changes from all
concurrent AI sessions**. Review the current Git diff and untracked files, ask
owners of active edits to finish or leave their work for the next version, and
merge only code that has passed its relevant tests. Avoid including partial
cross-file changes just because they exist in the working tree. Freeze the
source revision, commit and push that exact tested revision to `origin/main`,
then build the full installer and the matching Aurora Hub ZIP from it. Verify
version numbers, compiled files and hashes before publication. A Git push alone
does not ship an update to installed Vesper.

The stable publisher refuses a dirty or untracked working tree, a non-main
branch, or a source commit differing from local `origin/main` or GitHub's actual `main`. This guard
prevents accidentally shipping a release while another agent has unfinished
changes; it does not replace functional tests or prove that a previously built
installer came from the current commit. Rebuild after integrating new changes.

To publish from **either** development machine after testing your changes:

```powershell
# Run from the source checkout. Prerequisites are listed above.
& .\\dev\\packaging\\windows\\build-setup.ps1 -BuildVesper
& .\\dev\\packaging\\windows\\publish-github-private.ps1 `
    -Repository 'OWNER/PRIVATE_REPO' `
    -Installer '.\\tmp\\releases\\windows\\current\\Vesper-Setup-0.7.0-x64.exe' `
    -Version '0.7.0'
```

The publishing tool checks that the repository is private, creates a draft release,
verifies the uploaded manifest and installer, then publishes it as stable. Authenticate
with `gh auth login` or a process-local `GITHUB_TOKEN` before publishing. Never
commit tokens or installer staging data. The installer updates the Vesper executable
and built-in Rust Aurora/MCP together; the separate Aurora Hub browser extension
ZIP is distributed alongside the release and requires its own browser extension
reload. The 0.7 update flow does not silently upgrade browser extensions.

## Choosing the application port

Interactive Setup asks for Vesper's **application HTTP port** (default `7785`,
valid range `1025`-`65535`) and records it in `%LOCALAPPDATA%esperpp.addr`.
Existing installations keep their saved port during upgrades; silent installs
keep an existing selection or use `7785` on a fresh install. The application
uses `VESPER_ADDR` when explicitly set, then `app.addr`, then its normal
packaged/development default (`7785`/`7780`). Settings > Connections shows
its current URL and lets the owner change the port, with a restart required.
Settings > About displays the current URL. Aurora Hub can use the copied URL
as an explicit override and otherwise checks only its saved URL and known
factory ports. The native MCP listener remains independent (`17800` by default).

## First run and remote access

The Windows app starts in the notification area. Left-click its icon to open Vesper.
The tray menu opens Vesper, creates a chat, opens Scratchpad or quits. Closing the
window keeps the app in the notification area.

The installed UI opens on `http://127.0.0.1:7785`. Open **Settings → Connections**
to enable local access or publish over the internet. For ngrok, enter the HTTPS
domain and authtoken, then select **Publish**. Vesper starts the native listener,
protects the authtoken with Windows CurrentUser DPAPI, and shows the public
address `https://<domain>/mcp` when the tunnel is ready. It restores the saved
connection on startup. A tunnel-only setup uses a private loopback port.

In **Connect an app**, choose the app and select **Connect**. For **Codex**,
Vesper installs a revocable credential protected with DPAPI. Restart Codex to
load the connection. For **Other app**, copy the address and token. For
**ChatGPT**, publish with ngrok first. Connecting ChatGPT enables OAuth and
creates a single-use code for the authorization page. **Devices** manages
existing connections.
The dedicated endpoint serves Streamable HTTP at `/mcp` and applies the same
permission rules to legacy gateway tool aliases.

**Browser integration:** Aurora Hub ships as a separate
`Aurora-Hub-<extension-version>.zip` alongside the Windows release. Extract the
ZIP to its own folder, such as `%LOCALAPPDATA%\Programs\Aurora Hub\<version>`,
and select that folder through the browser's **Load unpacked** action. Use the
new ZIP when updating Aurora Hub. Under **Settings → Connections → Connect an app**,
choose **Aurora Hub** and click **Connect**. Paste the code into Aurora Hub's Vesper
pairing page. This bridge implements the
read-only `capture_page_context` command alongside Aurora's existing CDP tools.
Pairing with Vesper closes Aurora Hub's legacy WebSocket and uses the native
connection. The pairing page shows Connected once Vesper acknowledges the link.
Site access remains explicit; Setup does not install, reload or pair browser
extensions automatically. Check the live connection under **Connections → Connection diagnostics**.

An AI model/provider is not silently included: Vesper's chat needs a user-
configured local or remote model, not hidden paid API access. Likewise,
browser-extension pairing requires the user's deliberate browser permission.

## Acceptance testing

Production release additionally requires:

1. Native Windows Vesper.exe compiles.
2. Inno Setup compiles the complete package.
3. Install to an isolated path; verify shortcuts, Vesper window and local API.
4. Verify bundled Pi/Node, Aurora/MCP, authentication and process startup.
   With port overrides unset, confirm the app runs on `:7785` and starts with
   MCP disabled. Enable MCP on a separate loopback port in Settings, then run
   `initialize`, `tools/list` and an Aurora tool there with a paired MCP token.
   Pair the separate Aurora Hub and verify a browser call through that token.
   When testing ngrok, confirm the public MCP route requires authentication
   and other application routes are unreachable through the tunnel.
5. Run `test-managed-uninstall.ps1` for command-mocked startup ownership checks,
   and `test-uninstall.ps1` for isolated registration, upgrade, normal uninstall,
   explicit data cleanup, shutdown failure and junction-boundary checks. Its
   synthetic payload and logs stay in its temporary fixture; it is never shipped.
   Verify the upgrade with a database from the previous Windows installer.
   SQLx hashes the migration files as built. Vesper checks out migrations with
   LF and accepts histories from older CRLF builds when the SQL is identical.
   Verify that both histories open and that changes to applied SQL are rejected.
6. Repeat on a pristine Windows 11 VM without Python, Node or WSL before
   claiming universal offline compatibility.

References:
https://learn.microsoft.com/microsoft-edge/webview2/concepts/distribution
https://jrsoftware.org/isdl.php
