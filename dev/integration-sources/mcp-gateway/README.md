# MCP Gateway (Aurora) con Cloudflare Tunnel

## Connection setup in this checkout

This gateway is an Aurora sidecar, separate from Vesper's Rust MCP server and
its device sessions. Set `MCP_GATEWAY_BEARER_TOKEN` to a long, unique secret
before starting it; without that variable all protected endpoints return 401.
Set `AURORA_MCP_URL` and `AURORA_MCP_TOKEN_FILE` if Aurora is not at the
default paths. Do not put credentials in URLs or committed configuration.

Open `/connect` over HTTPS to copy an MCP endpoint, generate a client
configuration, or download an OpenAPI document. Configurations containing a
token are secrets. GPT Actions still requires an eligible existing GPT,
importing the document and setting Bearer authentication in the GPT editor.
OpenAI's direct ChatGPT MCP connection requires OAuth 2.1; this gateway currently
supports bearer credentials but does not implement that OAuth flow. See the
[OpenAI MCP authentication documentation](https://developers.openai.com/plugins/build/auth).
Set `MCP_GATEWAY_PUBLIC_URL`
to the public HTTPS origin to include it in the downloaded server schema; the
gateway does not trust incoming Host headers to construct it.

`POST /api/v1/tools/call` accepts `{ "name": "...", "arguments": {} }`
and returns the MCP tool result. The catalog and `/openapi.json` require the
gateway bearer. Profile-specific equivalents live under `/profiles/{name}/`.
MCP profiles are available at `/profiles/{name}/mcp` or
`/mcp?profile={name}` and apply the same allowlist to discovery and execution.
`coder` exposes file editing and shell tools, including `bash` for Git commands;
`research` exposes verified web tools and Vesper scratchpad reads when the
paired Vesper bridge is configured. These tools retain their upstream approvals.
`read` is limited to Aurora's user-bound control status. It is empty when the
upstream Aurora does not advertise `aurora.control.user_status`. `music` exposes fixed Vesper
ComfyUI status, history, queue and interrupt aliases, including audio workflows;
it needs the Vesper MCP bridge configured and a reachable ComfyUI instance.
Queue and interrupt require Aurora approval and Vesper's permission gate.
Profiled MCP is stateless HTTP
only: legacy SSE, sessions, resources and prompts are unavailable there.
Profiles are tool filters; the administrator token itself is unrestricted.

Device pairing is disabled: some upstream tools use Aurora's global active
user instead of the request's principal, so binding a credential to an upstream
token cannot guarantee isolation across user changes. Both issuing and
redeeming pairing codes fail closed until that boundary is fixed and verified.
The implementation retains single-use, two-minute codes and one-hour scoped
tokens for future use; the QR is generated locally and uses a URL fragment.
The earlier isolated test covered one active identity, not user switching.

The process serving port 8000 may be a different checkout. Before replacing or
restarting it, verify its source path, environment, upstream token path and
active clients. In particular, a process without `MCP_GATEWAY_BEARER_TOKEN`
will reject protected calls after switching to this implementation. Aurora must
also be reachable for a real catalog and tool calls to work.

Offline checks with the bundled Windows runtime:

```powershell
$env:PYTHONDONTWRITEBYTECODE = '1'
dev/packaging/windows/runtime-python/python.exe -m unittest discover -s dev/integration-sources/mcp-gateway -p 'test_*.py' -v
packaging/windows/runtime-python/python.exe tools/test_gateway_rest.py
packaging/windows/runtime-python/python.exe tools/test_gateway_auth.py
packaging/windows/runtime-python/python.exe tools/test_gateway_connect.py
node tools/test_gateway_connect_ui.cjs
```

Este proyecto expone las capacidades y herramientas de Aurora como un servidor **MCP (Model Context Protocol)** accesible de forma segura y remota mediante **Cloudflare Tunnels**.

---

## 🚀 Inicio Rápido

El lanzador heredado está pensado para su instalación WSL y requiere su entorno
virtual y las rutas del agente de túnel configuradas en `mcp-control.sh`.
Para iniciarlo en ese entorno:

```bash
./start-mcp.sh
```

El script reutiliza los procesos que reconoce como propios, inicia el gateway
y el túnel si hacen falta, y muestra su estado. No reemplaza un servicio ajeno
que ya ocupe el puerto `8000`.

---

## 🔌 Endpoints MCP Disponibles

| Endpoint | Protocolo | Rendimiento / Recomendación |
| :--- | :--- | :--- |
| **`https://<tu-url>/mcp`** | **Streamable HTTP (POST)** | ⭐ **Recomendado para Cloudflare.** Respuesta instantánea, no se ve afectado por buffers de proxy. |
| **`https://<tu-url>/sse`** | **Server-Sent Events (SSE)** | Compatible con clientes que solo admiten transporte SSE legacy. |
| **`https://<tu-url>/`** | Healthcheck (GET) | Devuelve JSON con el estado del servidor y conteo de herramientas activas. |

---

## 🔍 ¿Por qué la URL cambia en cada reinicio?

Por defecto, si ejecutas `cloudflared tunnel --url http://127.0.0.1:8000`, estás utilizando los llamados **Quick Tunnels de Cloudflare** (`trycloudflare.com`).

* Son túneles temporales y anónimos (gratuitos y sin login).
* **Cada vez que el script se reinicia**, Cloudflare destruye la sesión anterior y genera un subdominio aleatorio nuevo (ej: `https://palabra1-palabra2.trycloudflare.com`).

---

## 🔒 ¿Cómo fijar la URL permanentemente (URL Fija)?

Si no quieres que la URL cambie nunca al reiniciar, tienes dos métodos:

### Opción 1: Cloudflare Named Tunnel (Recomendada con dominio propio)

Si tienes una cuenta de Cloudflare (gratis) y un dominio apuntado a Cloudflare:

1. Entra a tu panel de **Cloudflare Zero Trust** > **Networks** > **Tunnels**.
2. Haz clic en **Add a tunnel** > Selecciona **Cloudflared**.
3. Ponle un nombre (ej. `aurora-mcp`).
4. En el paso de instalación, Cloudflare te dará un comando con un **Token**:
   `cloudflared.exe tunnel run --token eyJh...`
5. En la pestaña **Public Hostname**:
   * Subdominio: `mcp` (ej. `mcp.tudominio.com`)
   * Servicio: `HTTP`
   * URL: `127.0.0.1:8000`
6. En tu carpeta `app-base`, copia `.env.example` a `.env`:
   ```bash
   cp .env.example .env
   ```
7. Edita `.env` y coloca tus datos:
   ```env
   CLOUDFLARE_TUNNEL_TOKEN="eyJh..."
   CLOUDFLARE_DOMAIN="mcp.tudominio.com"
   ```
8. Ejecuta `./start-mcp.sh`. A partir de ahora, **tu URL siempre será `https://mcp.tudominio.com/mcp` fija para siempre**.

---

### Opción 2: Ngrok con dominio estático gratuito (Sin dominio propio)

Si no tienes un dominio propio en Cloudflare:
1. Regístrate en [ngrok.com](https://ngrok.com/) (gratis).
2. En la sección **Domains**, ngrok te regala 1 dominio estático gratis (ej: `mi-mcp.ngrok-free.app`).
3. Ejecutas:
   ```bash
   ngrok http 8000 --domain=mi-mcp.ngrok-free.app
   ```
4. Tu URL será fija: `https://mi-mcp.ngrok-free.app/mcp`.

---

## ⚠️ Problemas Conocidos y Soluciones Aplicadas

### 1. Bloqueo de cabeceras de Cloudflare en `server_mcp.py` (Resuelto)
* **Problema:** En el código original existía una condición `is_cloudflare = b"cf-ray" in headers_dict...` que interceptaba peticiones y devolvía un JSON 200 en lugar del stream MCP.
* **Solución:** Se retiró esa condición en `server_mcp.py` para permitir que el handshake MCP se procese transparentemente a través del túnel.

### 2. Reseteo de conexión HTTP/2 en `start-mcp.sh` (Resuelto)
* **Problema:** Forzar el flag `--protocol http2` en `cloudflared` provocaba fallos `read: connection reset by peer`.
* **Solución:** Se removió el parámetro para que `cloudflared` negocie automáticamente QUIC/HTTP2 según las capacidades de la red.

### 3. Buffering de SSE en Cloudflare (Recomendación)
* Los proxies intermedios de Cloudflare a veces retrasan paquetes pequeños de SSE (`GET /sse`) hasta llenar un buffer de 1KB a 4KB.
* **Mejor práctica:** Usar el endpoint **Streamable HTTP (`/mcp`)**, el cual usa `POST` JSON-RPC y responde de forma inmediata e inmune al buffering del CDN.

---

## 📜 Logs y Diagnóstico

Para revisar el estado y actividad de los servicios:

```bash
# Ver log del servidor MCP
tail -f mcp.log

# Ver log del túnel Cloudflare
tail -f cloudflared.log

# Probar el estado localmente
curl http://127.0.0.1:8000/
```

---

## Administrar el MCP (iniciar, consultar, reiniciar y apagar)

Desde WSL Debian:

```bash
cd ~/workspace/app-base
./start-mcp.sh status    # MCP, túnel, PID, URL y logs
./start-mcp.sh          # Arrancar, sin duplicar procesos existentes
./start-mcp.sh restart  # Reiniciar únicamente este MCP y su túnel
./start-mcp.sh stop     # Apagar este MCP y su túnel
./start-mcp.sh logs     # Últimas líneas del log del servidor
```

`mcp-control.sh` realiza las mismas operaciones directamente. El puerto local es `127.0.0.1:8000`; el túnel público puede ser Ngrok, Cloudflare Named Tunnel o Cloudflare Quick Tunnel según `.env`. Con Quick Tunnel, la URL cambia tras reiniciar. Con un dominio configurado, la URL se mantiene, aunque el túnel puede tardar en reconectarse.

El controlador comprueba la identidad de los procesos antes de detenerlos; **no usa `pkill -f` global**. Si un proceso no se detiene con SIGTERM, informa del problema y no aplica SIGKILL. `status` no modifica el servicio. `start` es idempotente y anuncia el estado y los endpoints; `restart` interrumpe temporalmente las conexiones MCP abiertas. Para un fallo del gateway, revisa `mcp.log`; para un fallo de túnel, `ngrok.log` o `cloudflared.log`.

Estas operaciones son manuales; no instalan una unidad systemd ni habilitan arranque automático después de reiniciar WSL.
