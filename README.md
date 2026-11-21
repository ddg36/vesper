# vesper

Vesper is a local-first AI workspace and the successor to Aurora. It combines a
Rust backend with a Preact/TSX frontend and gives each user a chat with a coding
agent (Pi), terminal, notes, tools, browser/VS Code integration and other local
features on top of one SQLite database and one permission system.

- Backend: Rust (`axum`, `tokio`, `sqlx`/SQLite) in `app/crate/`
- Frontend: Preact + TSX in `app/ui/`
- Development UI: Vite in `dev/`
- Private repository state: `users/` (databases, secrets, workspaces, profiles and logs)
- Temporary builds and archived repair residue: `tmp/`
- Rust compilation cache and binaries: `tmp/build/rust/` (Cargo configuration in `.cargo/config.toml`)
- Agent: Pi CLI over RPC, with one isolated agent directory per user
- Browser integration: Aurora Hub is a separate Chrome/Edge download with Vesper pairing and page capture.
- Default backend: `http://127.0.0.1:7780`
- Default development UI: `http://localhost:1420`

## Status

Vesper is currently development-first and the UI is served by Vite.

Working areas include chat with Pi (per-user lanes, native login, rename, pin,
archive, drafts and usage metrics), permissions with live approvals and rules,
notifications, built-in Pi tools, terminal and scratchpad. Other Aurora features
are still being ported; see `docs/PORTING_PLAN.md` and `docs/PORT_STATUS.md`.

## Inicio rapido en este equipo (Windows + Debian WSL2)

La configuracion de desarrollo usada en este equipo divide los servicios:
**backend Rust en Debian WSL2 (puerto 7780)** y **frontend Vite en Windows
(puerto 1420)**. No hace falta instalar Cargo en Windows para este flujo.

Abre **dos terminales** y mantenlas abiertas:

**Terminal 1 — PowerShell (iniciar backend en Debian):**

```powershell
wsl -d Debian
cd /mnt/c/Users/Administrator/Downloads/core_instruction/vesper/crate
export PATH="$HOME/.cargo/bin:$PATH"
cargo run
```

El comando `export PATH=...` se ejecuta **dentro de Debian**, no en PowerShell.
Si Rust ya esta compilado, `cargo run` reutiliza la compilacion; si se modifico
el codigo Rust, puede recompilar antes de iniciar. Espera a que aparezca el
mensaje de escucha en `127.0.0.1:7780`.

**Terminal 2 — PowerShell de Windows (iniciar interfaz):**

```powershell
cd C:\Users\Administrator\Downloads\core_instruction\vesper\dev
node .\node_modules\vite\bin\vite.js --config .\vite.config.ts --host 127.0.0.1 --port 1420
```

Abre **http://localhost:1420**. Vite actualiza los cambios del frontend
automaticamente; un cambio en Rust requiere recompilar/reiniciar el backend
(`cargo run` por si solo no activa vigilancia de archivos).

**Comprobar desde PowerShell:**

```powershell
curl.exe http://127.0.0.1:7780/health
curl.exe -I http://127.0.0.1:1420/
```

El primero debe devolver JSON con `"status":"ok"` y el segundo HTTP 200.
Que `1420` responda **no** significa que el backend `7780` funcione. Si
la interfaz muestra errores `/api` o `ECONNREFUSED`, comprueba primero la
terminal del backend. Deten los servicios con `Ctrl+C` en sus terminales.

**Inicio automatico:** ejecuta `dev/start.bat` desde Windows (doble clic).
El lanzador usa Cargo dentro de **Debian WSL2** para el backend y Node/Vite
de Windows para la interfaz, sin requerir `cargo.exe` en Windows. Comprueba
ambos servicios y **abre Vesper automáticamente en el navegador predeterminado**
(`http://127.0.0.1:1420/`). Si ya están activos, abre Vesper de inmediato
sin reiniciar WSL, Rust ni Vite. Para probar el lanzador sin abrir pestañas:
`dev\start.bat --no-browser`. El primer inicio puede tardar varios minutos
mientras se compila Rust; el navegador se abre al quedar ambos servicios listos.
Evita ejecutar el Node de Windows desde Debian con dependencias instaladas
para Windows.

## Quick start: Linux / WSL

The development setup currently verified for this checkout is Linux/WSL.
On Windows with WSL, the repository can remain on the Windows filesystem and be
opened through `/mnt/c/...`.

From the Vesper repository root:

```bash
cd crate
cargo run
```

The first `cargo run` may take several minutes because Rust has to compile the
full dependency graph. This is especially noticeable when the repository lives
under `/mnt/c`. Later builds are incremental and should be much faster.

When startup is complete, the backend log should contain something like:

```text
listening addr=127.0.0.1:7780
```

Verify it with:

```bash
curl http://127.0.0.1:7780/health
```

A healthy backend returns JSON containing `"status":"ok"`.

In a second terminal, start the development UI:

```bash
cd dev
npx vite --config ./vite.config.ts
```

Then open:

```text
http://localhost:1420
```

Vite serves the frontend on port `1420` and proxies `/api/*` requests to the
Rust backend on `127.0.0.1:7780`. Both services therefore need to be running for
the chat and other backend-backed features to work.

**Windows-mounted repository:** if the checkout is in `C:\...` and the shared
`dev/node_modules` was installed on Windows, launch Vite from a **Windows
PowerShell** terminal instead of launching Windows `node.exe` through WSL:

```powershell
cd C:\path\to\vesper\dev
node .\node_modules\vite\bin\vite.js --config .\vite.config.ts
```

The backend can still run in Debian WSL (`cargo run` in `app/crate/`); Windows
localhost forwarding exposes its port `7780` to Vite. This setup avoids slow
WSL/NTFS dependency scanning and Windows/Linux native-module conflicts. For a
fully Linux frontend, install `dev/node_modules` from Linux on a Linux-native
filesystem. Do **not** create a second Node runtime merely to fix a
platform-specific `node_modules` directory.

### Start both with the helper script

On Linux/WSL:

```bash
cd dev
./start.sh
```

`dev/start.sh` starts Vite and the Rust backend together. It uses `cargo watch`
for automatic backend restarts, so install `cargo-watch` if you want to use that
script:

```bash
cargo install cargo-watch
```

If `cargo-watch` is not installed, running `cargo run` manually from `app/crate/` is
sufficient for normal development.

## Puente selectivo Aurora ↔ Vesper (MCP)

**Propiedad de datos:** Vesper es la fuente de verdad de las notas/Scratchpad,
productividad y herramientas generales. Aurora conserva navegador, CDP,
YouTube/capturas, sus Pi nativos y sus subagentes. La conexión no sincroniza
bases de datos ni migra las notas antiguas: las operaciones sobre Vesper leen
y escriben **su propio** almacenamiento.

**Aurora → Vesper:** el servidor Aurora expone las tools
`aurora_vesper_status`, `aurora_vesper_call` y alias
`vesper_scratchpad_list/read/current/search/append`. Las llamadas pasan por
`http://127.0.0.1:7780/api/mcp`, con la autorización y el control de
permisos de Vesper. Para habilitarlas:

1. Iniciar Vesper (puertos 7780 y 1420).
2. Desde la aplicación Vesper, en **Settings → Devices → MCP**, generar un
   código de emparejamiento para un cliente MCP, canjearlo mediante
   `POST /api/pair/redeem` con `{"code":"...","label":"Aurora bridge"}`
   y guardar el token de sesión resultante en un entorno protegido. No
   colocar tokens en el repositorio, en prompts ni en archivos versionados.
3. Configurar el proceso **servidor Aurora** con
   `AURORA_VESPER_MCP_TOKEN` (token emparejado).
   `AURORA_VESPER_MCP_URL` es opcional, limitado a localhost.
4. Reiniciar solo el servidor Aurora tras configurar su entorno y consultar
   `aurora_vesper_status`. Si Vesper no está disponible, la operación falla
   explícitamente; nunca escribe en el Scratchpad antiguo como alternativa.
5. Las herramientas heredadas `aurora_notes_*` ya están ocultas e inaccesibles
   desde el registro de herramientas, para evitar usar el Scratchpad antiguo.
   Sus datos no se borran. `AURORA_VESPER_OWNER_MODE=1` es opcional para
   ocultar además algunas herramientas generales duplicadas, después de
   verificar sus equivalentes en Vesper.

**Vesper → Aurora:** Vesper ya permite registrar un MCP externo mediante
**Settings → MCP**, usando el endpoint
`http://127.0.0.1:7779/mcp`. Para Aurora con token, usar `transport=http`,
`env_keys=["MCP_AUTH_TOKEN"]` y guardar
`MCP_AUTH_TOKEN=...` en el archivo privado `env_file` mostrado para
ese servidor en la interfaz de Vesper. El cliente Rust incorpora el header
`Authorization: Bearer` y solo permite enviarlo por HTTPS o HTTP loopback.
Seleccionar/habilitar **solo** las herramientas especializadas de Aurora,
sin duplicar los equivalentes nativos de Vesper.

**Verificación:** `/health` en 7780 y `/mcp/status` en 7779 deben responder
con autenticación donde se requiera. Confirmar que el catálogo de cada lado
muestra sus herramientas, probar lectura `vesper_scratchpad_list`, y solamente
después una escritura de prueba aprobada en una nota temporal de Vesper.
No activar `OWNER_MODE` para las herramientas generales adicionales sin esta prueba. Si el servidor se reinicia, los
clientes deben reconectarse y refrescar el catálogo MCP.

**Limitación actual:** el código del puente y las pruebas aisladas no crean
por sí solos un emparejamiento autorizado. La prueba de escritura extremo a
extremo depende de una sesión de Vesper emparejada expresamente.

## Windows + Debian WSL2 development

Run `dev/start.bat` from Windows to start the Rust backend with Cargo in Debian
WSL2 and the Vite frontend with Windows Node.js. It verifies both health checks
and reuses services already running on ports `7780` and `1420`.

No native Windows Rust/Cargo installation is required for this hybrid workflow.
The WSL backend is reachable at `127.0.0.1:7780` through WSL localhost
forwarding, and the Windows UI is available at `http://127.0.0.1:1420`.
To develop a native Windows Rust backend instead, install a separate Windows
Rust/Cargo toolchain and run it manually.

## Health checks

Backend:

```bash
curl http://127.0.0.1:7780/health
```

Frontend:

```bash
curl -I http://localhost:1420
```

Expected result: both endpoints respond with HTTP `200`.

If Vite reports errors such as:

```text
http proxy error: /api/...
ECONNREFUSED 127.0.0.1:7780
```

then the frontend is running but the Rust backend is not listening on port
`7780` yet.

## Data and Pi

Runtime data lives in `users/` unless `VESPER_DATA_DIR` overrides it.

The Pi CLI must be installed for chat-agent functionality. `VESPER_PI_BIN` can
be used to override Pi discovery. Connect an AI provider from the chat's
**Providers** panel. Modern Pi versions such as **1.4.0 require Node >=22.19.0**;
Node 20 can execute older Pi releases but ships older Codex catalogs that omit
GPT-6.1 Sol/Terra and GPT-6 Luna. Vesper uses Pi's model registry: it does not
supply model access independently. A newly installed Pi version affects new
lanes; existing Rust Pi lanes keep their executable until the lane is replaced.

Windows Pi and WSL Pi have **separate agent directories and credentials** by
default. Authenticating Codex in Windows does not authenticate WSL on its own.
For the supported ways to configure or share credentials, update the catalog,
and test compatibility across Pi releases, see
[`docs/ai-chat/PI_COMPATIBILITY.md`](docs/ai-chat/PI_COMPATIBILITY.md).

## Docs

- [`docs/handoff-claude.md`](docs/handoff-claude.md) — project rules, current
  implementation details, database notes and next work.
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — modules, mirror rule, tabs,
  data flow and permissions.
- [`docs/PORTING_PLAN.md`](docs/PORTING_PLAN.md) — migration plan from Aurora.
- [`docs/PORT_STATUS.md`](docs/PORT_STATUS.md) — port status for Aurora
  functionality.
- [`docs/WINDOWS.md`](docs/WINDOWS.md) — Windows packaging and the portable
  `.exe` target.

## Layout

```text
app/                  Vesper production source (Rust, UI and Pi extension)
dev/                  Vite, development tools and experiments
dev/packaging/        canonical installer and release tooling
dev/mobile/           Android port and mobile development
dev/integration-sources/  Aurora Hub, legacy MCP gateway, and Gemini integration sources
users/                private databases, profiles, secrets, files and logs (git-ignored)
tmp/                  generated builds, release artifacts and archived residue (git-ignored)
docs/                 project documentation
```

Aurora's archived material lives outside Vesper under `../deactivated/`.
