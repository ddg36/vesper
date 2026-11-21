import asyncio
import logging
import pathlib
import psutil
import subprocess
import sys
import time

_SRC_DIR = pathlib.Path(__file__).resolve().parent
_REPO_DIR = _SRC_DIR.parent
if str(_SRC_DIR) not in sys.path:
    sys.path.insert(0, str(_SRC_DIR))
if str(_REPO_DIR) not in sys.path:
    sys.path.append(str(_REPO_DIR))

from litestar import Litestar, get, MediaType
from litestar.config.cors import CORSConfig
from litestar.datastructures import CacheControlHeader
from litestar.response import Redirect, Response
from litestar.static_files import create_static_files_router
from litestar.types import ASGIApp, Receive, Scope, Send
from litestar.middleware import MiddlewareProtocol

from user_paths import load_toml, prepare_user_layout

prepare_user_layout()

from db.auth import auth_guard_global, usuario_activo_id
from db.connection import DB_PATH, close_all_dbs, get_db, init_db, schema_version
from db.router import ALL_CONTROLLERS
from eventos_ws import EVENTOS_WS_ROUTES
from vscode_ws import VSCODE_WS_ROUTES
from llm.providers import discover_providers
from llm.cloud_shim import CLOUD_SHIM_ROUTES, sync_pi_models
from pi.router import PI_ROUTES
from pi.bridge import get_proceso, procesos_vivos
from pi_tools import health as pi_tools_health, shutdown as shutdown_pi_tools, warmup as warmup_pi_tools
from runtime_config import SHELL_READ_ONLY
from tools.router import TOOLS_ROUTES
from ext.router import EXT_ROUTES, get_active_session, list_ext_sessions

# --- Airbag de features opcionales ------------------------------------------
# Cada tab de Aurora es un módulo con sus rutas. Si uno no importa —WIP a medio
# hacer, experimento roto en deml/, dependencia ausente— Aurora arranca SIN esa
# tab en vez de caerse entera en bucle de reload. El fallo queda en
# FEATURES_ROTAS y se ve en /health. Los módulos núcleo (db, pi, ext, vigilia,
# home, tools, cloud_shim) siguen siendo duros: si esos fallan, Aurora está
# rota de verdad y debe decirlo fuerte.
FEATURES_ROTAS: dict[str, str] = {}


def _rutas_opcionales(modulo: str, atributo: str) -> list:
    try:
        importado = __import__(modulo, fromlist=[atributo])
        rutas = list(getattr(importado, atributo))
        # Registro de prueba: un handler mal definido (status 204 con body,
        # path duplicado, firma inválida) revienta recién en Litestar(...),
        # que es después del airbag de import. Validarlo acá en un app
        # descartable deja que el fallo tumbe sólo su tab.
        Litestar(route_handlers=rutas)
        return rutas
    except Exception as exc:  # noqa: BLE001
        FEATURES_ROTAS[modulo] = f"{type(exc).__name__}: {exc}"
        logging.getLogger("aurora").warning(
            "feature opcional '%s' deshabilitada: %s", modulo, exc)
        return []


MCP_ROUTES = _rutas_opcionales("mcp.router", "MCP_ROUTES")
CODE_RUNNER_ROUTES = _rutas_opcionales("code_runner", "CODE_RUNNER_ROUTES")
SHELL_RUNTIME_ROUTES = _rutas_opcionales("runtime_shell", "SHELL_RUNTIME_ROUTES")
RUNTIME_TASK_ROUTES = _rutas_opcionales("runtime_tasks", "RUNTIME_TASK_ROUTES")
RUNTIME_APPROVAL_ROUTES = _rutas_opcionales("runtime_approvals", "RUNTIME_APPROVAL_ROUTES")
AURORA_FILES_ROUTES = _rutas_opcionales("aurora_files.routes", "AURORA_FILES_ROUTES")
COMFYUI_ROUTES = _rutas_opcionales("comfyui", "COMFYUI_ROUTES")
RESOURCE_ROUTES = _rutas_opcionales("resources", "RESOURCE_ROUTES")
LABS_ROUTES = _rutas_opcionales("labs", "LABS_ROUTES")
LABS_STUDIO_ROUTES = _rutas_opcionales("labs_studio", "LABS_STUDIO_ROUTES")
MUSICA_ROUTES = _rutas_opcionales("musica", "MUSICA_ROUTES")
UML_ROUTES = _rutas_opcionales("uml", "UML_ROUTES")
VOZ_ROUTES = _rutas_opcionales("voz.router", "VOZ_ROUTES")
STYLECATALOG_ROUTES = _rutas_opcionales("stylecatalog_scan", "STYLECATALOG_ROUTES")
from browser.router import NAV_BROWSER_ROUTES, browser_use_disponible
from browser.cdp_router import CDP_GATEWAY_ROUTES
from browser.cdp_gateway import gateway as cdp_gateway
from jobs.cleanup_capturas import run_cleanup
from jobs.db_maintenance import run_mantenimiento
from home import HOME_ROUTES
from vigilia import VIGILIA_ROUTES
from logging_config import setup_logging
from runtime_discovery import find_node, find_pi
from terminal_runtime import TERMINAL_ROUTES, start_terminal_runtime, shutdown_terminal_runtime
from ui_bundle import css_bundle_route

try:
    from audio_routes import (
        audio_websocket, instruments_websocket, get_instruments,
        get_audio_status, shutdown_audio_engine,
    )
    AUDIO_ROUTES = [get_instruments, get_audio_status, audio_websocket, instruments_websocket]
    AUDIO_DISPONIBLE = True
except Exception as _audio_error:
    AUDIO_ROUTES = []
    AUDIO_DISPONIBLE = False
    _AUDIO_ERROR = str(_audio_error)

    def shutdown_audio_engine() -> None:
        pass

log = setup_logging()

ROOT_DIR = pathlib.Path(__file__).resolve().parent.parent
UI_DIR = ROOT_DIR / "ui"
_STARTED_AT = time.time()


async def _warm_pi_tools() -> None:
    try:
        status = await warmup_pi_tools()
        # Warm the MCP catalog while startup work runs in the background, so
        # the first tools/list request need not pay the Pi subprocess roundtrip.
        if MCP_ROUTES:
            from mcp.protocol import _pi_catalog
            await _pi_catalog()
        log.info("Pi Tool Host precalentado pid=%s", status.get("pid"))
    except Exception as exc:
        log.warning("Pi Tool Host no pudo precalentarse: %s", exc)


async def _run_startup_housekeeping() -> None:
    """Trabajo de mantenimiento no crítico, fuera del camino de arranque.

    Un checkpoint SQLite puede esperar lectores activos durante bastante tiempo.
    Si queda dentro de ``on_startup``, Uvicorn acepta el socket pero todavía no
    atiende ni /ping ni las tools de extensión. La DB ya está inicializada al
    programar esta tarea; limpiar después no cambia la seguridad del arranque.
    """
    try:
        resultados = await run_cleanup()
        total = sum(r["paso1"] + r["paso2"] + r["paso3"] for r in resultados)
        if total:
            log.info("startup cleanup: %d capturas borradas en %d usuarios", total, len(resultados))
    except Exception as exc:
        log.warning("startup cleanup error: %s", exc)
    try:
        await run_mantenimiento()
    except Exception as exc:
        log.warning("mantenimiento DB error: %s", exc)


@get("/")
async def root() -> Redirect:
    return Redirect(path="/ui/")


@get("/ping")
async def ping() -> dict:
    return {"ok": True, "version": "0.1.0"}


def _setup_status_sync() -> dict:
    """Descubrimiento de runtimes, deliberadamente fuera del event loop."""
    import subprocess
    node = find_node()
    node_version: str | None = None
    if node:
        try:
            node_version = subprocess.check_output(
                [node, "--version"], timeout=3, text=True, stderr=subprocess.DEVNULL,
            ).strip()
        except Exception:
            pass

    sdk_ok = bool(find_pi())

    return {
        "ok": bool(node) and sdk_ok,
        "node": {"ok": bool(node), "version": node_version},
        "pi_sdk": {"ok": sdk_ok},
    }


@get("/setup/status")
async def setup_status() -> dict:
    # find_node recorre version managers y ejecuta varios binarios para
    # comparar versiones. En algunos equipos tarda 20-60 s; ejecutarlo en el
    # event loop congelaba TODO Aurora (incluido Scratchpad y /health).
    return await asyncio.to_thread(_setup_status_sync)


@get("/health")
async def health() -> dict:
    providers = await discover_providers(timeout_s=1.5)
    online = [p for p in providers if p["online"]]
    modelos = sum(len(p["models"]) for p in online)

    db_bytes = 0
    db_version = 0
    db_ok = DB_PATH.exists()
    if db_ok:
        try:
            db_bytes = DB_PATH.stat().st_size
            db_version = await schema_version(await get_db())
        except OSError:
            db_ok = False
        except Exception:
            pass

    proceso = get_proceso()
    tool_host = pi_tools_health()
    ext_sessions = list_ext_sessions()
    try:
        ext_sess = get_active_session()
    except RuntimeError:
        ext_sess = max(ext_sessions, key=lambda item: item.connected_at, default=None)

    return {
        "ok": True,
        "version": "0.1.0",
        "uptime_s": round(time.time() - _STARTED_AT),
        "llama": {
            "ok": bool(online),
            "url": online[0]["base_url"] if online else "auto",
            "modelos": modelos,
        },
        "llm": {"providers": providers, "modelos": modelos},
        "pi": {"ok": bool(proceso and proceso.vivo)},
        "pi_tools": {
            "ok": bool(tool_host.get("ready")),
            "provider": "pi",
            "pending": int(tool_host.get("pending") or 0),
            "active": tool_host.get("active") or [],
        },
        "extension": {"conectada": ext_sess is not None,
                      "id": ext_sess.extension_id if ext_sess else None,
                      "sesiones": len(ext_sessions)},
        "cdp": cdp_gateway.status(),
        "webnavigator": {"disponible": browser_use_disponible()},
        "runtime": {"shell": {"read_only": SHELL_READ_ONLY}},
        "db": {"ok": db_ok, "bytes": db_bytes, "path": str(DB_PATH), "schema": db_version},
        "features_rotas": dict(FEATURES_ROTAS),
    }


def _read_cpu_temp() -> float | None:
    """Temperatura de CPU multiplataforma.

    Linux: psutil expone coretemp/k10temp/zenpower via sensors_temperatures.
    Windows: psutil NO tiene sensors_temperatures (AttributeError), asi que se
    cae a WMI MSAcpi_ThermalZoneTemperature (suele ser la zona ACPI/motherboard).
    """
    try:
        temps = psutil.sensors_temperatures() if hasattr(psutil, "sensors_temperatures") else {}
    except Exception:
        temps = {}
    preferidos = ("coretemp", "k10temp", "zenpower", "cpu_thermal", "acpitz")
    for key in preferidos:
        for entry in temps.get(key, []):
            label = (entry.label or "").lower()
            cur = entry.current
            if cur and 0 < cur < 120 and ("package" in label or "tctl" in label or "tdie" in label):
                return round(float(cur), 1)
    for entries in temps.values():
        for entry in entries:
            cur = entry.current
            if cur and 0 < cur < 120:
                return round(float(cur), 1)
    if sys.platform == "win32":
        try:
            out = subprocess.check_output(
                ["powershell", "-NoProfile", "-Command",
                 "(Get-CimInstance -Namespace root/wmi -ClassName "
                 "MSAcpi_ThermalZoneTemperature -ErrorAction SilentlyContinue | "
                 "Select-Object -First 1).CurrentTemperature"],
                timeout=3, text=True, stderr=subprocess.DEVNULL).strip()
            if out.isdigit():
                return round(int(out) / 10 - 273.15, 1)
        except Exception:
            pass
    return None


def _read_gpus() -> list[dict]:
    """GPU(s) via nvidia-smi (NVIDIA). AMD/Intel quedan fuera por ahora."""
    gpus: list[dict] = []
    try:
        out = subprocess.check_output(
            ["nvidia-smi",
             "--query-gpu=name,utilization.gpu,temperature.gpu,memory.used,memory.total,power.draw",
             "--format=csv,noheader,nounits"],
            timeout=2, text=True, stderr=subprocess.DEVNULL).strip()
        for line in out.splitlines():
            parts = [p.strip() for p in line.split(",")]
            if len(parts) < 5:
                continue
            def _num(v):
                try:
                    return float(v)
                except (TypeError, ValueError):
                    return None
            mu, mt = _num(parts[3]), _num(parts[4])
            gpus.append({
                "name": parts[0],
                "usage": _num(parts[1]),
                "temp": _num(parts[2]),
                "mem_used": round(mu / 1024, 1) if mu is not None else None,
                "mem_total": round(mt / 1024, 1) if mt is not None else None,
                "power_w": _num(parts[5]) if len(parts) > 5 else None,
            })
    except Exception:
        pass
    return gpus


_RAPL_ENERGY_PATH = pathlib.Path("/sys/class/powercap/intel-rapl:0/energy_uj")
_RAPL_MAX_RANGE_PATH = pathlib.Path("/sys/class/powercap/intel-rapl:0/max_energy_range_uj")
_rapl_max_range_uj_cache: int | None = None


def _rapl_max_range_uj() -> int:
    """Rango real del contador RAPL antes de dar la vuelta a 0. Cada CPU/kernel
    expone un valor distinto (en esta máquina ronda 2.6e11 µJ) — NUNCA asumir
    2**32, el registro no es de 32 bits parejos en todas las plataformas."""
    global _rapl_max_range_uj_cache
    if _rapl_max_range_uj_cache is None:
        try:
            _rapl_max_range_uj_cache = int(_RAPL_MAX_RANGE_PATH.read_text().strip())
        except Exception:
            _rapl_max_range_uj_cache = 2**32  # mejor esfuerzo si el sysfs no lo expone
    return _rapl_max_range_uj_cache


def _leer_energia_cpu_uj() -> int | None:
    """Lectura cruda del contador acumulado de energía de CPU (microjoules).
    A diferencia de una potencia instantánea, esto es exacto: dos lecturas
    de este contador integran la energía real consumida entre ambas, sin
    importar cuánto varió la potencia en el medio."""
    try:
        return int(_RAPL_ENERGY_PATH.read_text().strip())
    except Exception:
        return None


def _delta_energia_cpu_uj(e0: int, e1: int) -> int:
    de = e1 - e0
    if de < 0:
        de += _rapl_max_range_uj()  # el contador dio la vuelta a 0 en el medio
    return de


def _read_cpu_watts() -> float | None:
    """Potencia INSTANTÁNEA de CPU via Intel RAPL (package 0), para mostrar
    "ahora mismo" en la UI. AMD/Windows quedan fuera por ahora. Para
    CONTABILIZAR energía consumida en un período usar el contador crudo
    (_leer_energia_cpu_uj) e integrar sobre el intervalo real — ver
    _sample_modelo_energia."""
    if not _RAPL_ENERGY_PATH.exists():
        return None
    try:
        e0 = _leer_energia_cpu_uj()
        t0 = time.monotonic()
        time.sleep(0.05)
        e1 = _leer_energia_cpu_uj()
        t1 = time.monotonic()
        if e0 is None or e1 is None:
            return None
        dt = t1 - t0
        if dt <= 0:
            return None
        de = _delta_energia_cpu_uj(e0, e1)
        return round((de / 1_000_000) / dt, 1)
    except Exception:
        return None


def _hardware_snapshot() -> dict:
    mem = psutil.virtual_memory()
    try:
        b = psutil.sensors_battery()
        battery = None if b is None else round(b.percent)
    except Exception:
        battery = None
    try:
        freq = psutil.cpu_freq()
        freq_mhz = round(freq.current) if freq else None
    except Exception:
        freq_mhz = None
    gpus = _read_gpus()
    gpu = gpus[0] if gpus else {"name": None, "usage": None, "temp": None, "mem_used": None, "mem_total": None, "power_w": None}
    cpu_w = _read_cpu_watts()
    gpu_w = gpu.get("power_w")
    total_w = round((cpu_w or 0) + (gpu_w or 0), 1) if (cpu_w is not None or gpu_w is not None) else None
    return {
        "cpu": {
            "usage": psutil.cpu_percent(),
            "temp": _read_cpu_temp(),
            "freq_mhz": freq_mhz,
            "cores": psutil.cpu_count(logical=False),
            "threads": psutil.cpu_count(logical=True),
            "power_w": cpu_w,
        },
        "gpu": gpu,
        "gpus": gpus,
        "power": {"cpu_w": cpu_w, "gpu_w": gpu_w, "total_w": total_w},
        "ram": {
            "used": round(mem.used / 1024**3, 1),
            "total": round(mem.total / 1024**3, 1),
            "percent": mem.percent,
        },
        "battery": battery,
        "platform": sys.platform,
        "uptime_s": round(time.time() - psutil.boot_time()),
    }


@get("/hardware")
async def hardware() -> dict:
    # nvidia-smi / powershell pueden bloquear; fuera del event loop.
    return await asyncio.to_thread(_hardware_snapshot)


_ENERGIA_MODELO_INTERVALO_S = 20


async def _registrar_energia_modelo(usuario_id: int, modelo_id: str, wh: float, segundos: float) -> None:
    hoy = time.strftime("%Y-%m-%d")
    db = await get_db()
    await db.execute(
        "INSERT INTO modelo_energia (usuario_id, modelo_id, fecha, wh, segundos_activo) "
        "VALUES (?,?,?,?,?) ON CONFLICT(usuario_id, modelo_id, fecha) "
        "DO UPDATE SET wh = wh + excluded.wh, segundos_activo = segundos_activo + excluded.segundos_activo",
        (usuario_id, modelo_id, hoy, wh, round(segundos)),
    )
    await db.commit()


_PS_PROCESOS_PI: dict[int, "psutil.Process"] = {}


def _cpu_share_proceso(pid: int, threads: int) -> float:
    """Fracción (0-1) de la capacidad TOTAL de CPU que usa este PID ahora
    mismo. psutil.Process.cpu_percent() está en base 1 core = 100%, así que
    hay que normalizar por la cantidad de hilos para comparar contra
    cpu_w (que es el paquete completo, todos los cores)."""
    try:
        p = _PS_PROCESOS_PI.get(pid)
        if p is None:
            p = _PS_PROCESOS_PI[pid] = psutil.Process(pid)
            p.cpu_percent(interval=None)  # primer llamado solo arma el baseline; descartar
            return 0.0
        pct = p.cpu_percent(interval=None)
        return max(0.0, min(1.0, pct / (100 * max(1, threads))))
    except Exception:
        return 0.0


_energia_cpu_estado: dict[str, float | int | None] = {"uj": None, "ts": None}


async def _sample_modelo_energia() -> None:
    """Atribuye el consumo eléctrico del modelo LOCAL activo (llama.cpp, exl3,
    etc). Metodología (la misma que usan CodeCarbon / experiment-impact-tracker
    para medir energía de cargas de IA):

    - CPU: RAPL expone un CONTADOR ACUMULADO de energía (Joules reales), no
      una potencia. La forma correcta de medir consumo en un período es
      restar el contador al final menos al inicio y dividir por el tiempo
      REAL transcurrido — así se integra la energía exacta sin importar
      cuánto varió la potencia en el medio. Extrapolar una muestra puntual
      de potencia (ej. "50ms de ahora × 20s") introduce error si hubo picos.
    - GPU: nvidia-smi en general NO expone un contador acumulado de energía
      (`total_energy_consumption` no está soportado en la mayoría de tarjetas
      de consumo), así que no hay más remedio que integrar por Riemann:
      potencia instantánea × tiempo real transcurrido desde la muestra
      anterior. Es el método estándar cuando no existe contador de hardware.
    - El tiempo usado para integrar SIEMPRE es el real (time.monotonic()),
      nunca el intervalo nominal del loop — un RPC lento entre muestras no
      debe hacer que se sub/sobre-cuente energía.
    - La parte de CPU se prorratea por el uso real del proceso Pi (no el
      total del sistema, que incluye lo que hace el resto del equipo); la
      GPU se cuenta completa porque la inferencia local suele ser quien la
      ocupa (misma limitación que usan los trackers de energía de ML en
      GPUs compartidas: no hay contabilidad por-proceso a nivel de driver).
    - Modelos cloud (provider sin prefijo aurora-local-) no corren en este
      equipo, así que no consumen watts propios: se excluyen.
    """
    while True:
        await asyncio.sleep(_ENERGIA_MODELO_INTERVALO_S)
        try:
            procesos = procesos_vivos()
            if not procesos:
                continue

            ahora = time.monotonic()
            uj_ahora = _leer_energia_cpu_uj()
            gpus = await asyncio.to_thread(_read_gpus)
            gpu_w = (gpus[0].get("power_w") if gpus else None) or 0.0
            threads = psutil.cpu_count(logical=True) or 1

            uj_antes, ts_antes = _energia_cpu_estado["uj"], _energia_cpu_estado["ts"]
            _energia_cpu_estado["uj"], _energia_cpu_estado["ts"] = uj_ahora, ahora

            if uj_antes is None or uj_ahora is None or ts_antes is None:
                continue  # primera pasada: solo arma la base para integrar la próxima vez

            delta_t = ahora - ts_antes
            if delta_t <= 0:
                continue
            cpu_w_promedio = _delta_energia_cpu_uj(uj_antes, uj_ahora) / 1_000_000 / delta_t

            uid = await usuario_activo_id()
            if uid is None:
                continue

            for proceso in procesos:
                pid = getattr(proceso.proc, "pid", None)
                try:
                    estado = (await proceso.pedir({"type": "get_state"}, timeout=5)).get("data") or {}
                except Exception:
                    continue
                modelo = estado.get("model") or {}
                provider = str(modelo.get("provider") or "")
                modelo_id = modelo.get("id")
                if not modelo_id or not provider.startswith("aurora-local-"):
                    continue
                cpu_share = _cpu_share_proceso(pid, threads) if pid else 0.0
                watts_modelo = cpu_w_promedio * cpu_share + gpu_w
                if watts_modelo <= 0:
                    continue
                wh = watts_modelo * delta_t / 3600
                await _registrar_energia_modelo(uid, modelo_id, wh, delta_t)
        except Exception as exc:
            log.warning("sample_modelo_energia error: %s", exc)


@get("/favicon.ico")
async def favicon() -> Response:
    icon_path = UI_DIR / "components" / "images" / "fire-sprite.png"
    return Response(
        content=icon_path.read_bytes(),
        media_type="image/png",
        headers={"Cache-Control": "public, max-age=86400"},
    )


async def _deliver_subagent_notifications_loop() -> None:
    """Retry durable subagent completion delivery without blocking API startup."""
    from tools.agent_manager import deliver_subagent_notifications
    while True:
        try:
            result = await deliver_subagent_notifications("orchestrator", 100)
            if result["failed"]:
                log.warning("Subagent notification delivery deferred: %s", result["failed"])
        except Exception as exc:
            log.warning("Subagent notification retry unavailable: %s", exc)
        await asyncio.sleep(60)


async def _deliver_background_notifications_loop() -> None:
    from pi_tools.bg_delivery import deliver_pending_once
    while True:
        try:
            await deliver_pending_once(3)
        except Exception:
            log.exception('Background notification dispatcher error')
        await asyncio.sleep(20)


async def on_startup() -> None:
    await init_db()
    asyncio.create_task(_warm_pi_tools(), name="pi-tool-host:warmup")
    asyncio.create_task(_sample_modelo_energia(), name="aurora:energia-modelo-local")
    await start_terminal_runtime()
    asyncio.create_task(_run_startup_housekeeping(), name="aurora:start-housekeeping")
    asyncio.create_task(_deliver_subagent_notifications_loop(), name="aurora:subagent-delivery")
    asyncio.create_task(_deliver_background_notifications_loop(), name="aurora:bg-delivery")
    if FEATURES_ROTAS:
        log.warning(
            "Aurora arrancó con %d feature(s) opcional(es) deshabilitada(s): %s. "
            "El resto funciona normal; detalle en /health.",
            len(FEATURES_ROTAS), ", ".join(FEATURES_ROTAS),
        )
    if not AUDIO_DISPONIBLE:
        log.warning(
            "Motor de audio desactivado (%s). Aurora arranca igual; para habilitarlo "
            "instalá la librería nativa de FluidSynth y `pip install pyfluidsynth`.",
            _AUDIO_ERROR,
        )
    try:
        sync_pi_models()
    except Exception as e:
        log.warning("sync_pi_models error: %s", e)
    log.info("Aurora Server ready — LLM engine: pi")


async def on_shutdown() -> None:
    await cdp_gateway.close()
    await shutdown_pi_tools()
    shutdown_audio_engine()
    await shutdown_terminal_runtime()
    await close_all_dbs()


ROUTES = [root, ping, health, setup_status, hardware, favicon, css_bundle_route(labs=False)] + HOME_ROUTES + EVENTOS_WS_ROUTES + VSCODE_WS_ROUTES + TERMINAL_ROUTES + PI_ROUTES + CLOUD_SHIM_ROUTES + VOZ_ROUTES + CODE_RUNNER_ROUTES + SHELL_RUNTIME_ROUTES + RUNTIME_TASK_ROUTES + RUNTIME_APPROVAL_ROUTES + AURORA_FILES_ROUTES + COMFYUI_ROUTES + RESOURCE_ROUTES + LABS_ROUTES + LABS_STUDIO_ROUTES + MUSICA_ROUTES + UML_ROUTES + STYLECATALOG_ROUTES + TOOLS_ROUTES + VIGILIA_ROUTES + MCP_ROUTES + EXT_ROUTES + ALL_CONTROLLERS + NAV_BROWSER_ROUTES + CDP_GATEWAY_ROUTES + AUDIO_ROUTES

if UI_DIR.exists():
    ROUTES.append(
        create_static_files_router(
            path="/ui",
            directories=[str(UI_DIR)],
            html_mode=True,
            cache_control=CacheControlHeader(no_store=True),
        )
    )

_db_mutation_lock = asyncio.Lock()


class DatabaseMutationMiddleware(MiddlewareProtocol):
    """Serializa mutaciones /db/* sobre la conexión SQLite compartida.

    La UI ya conserva orden por recurso, pero hay escritores directos (extensión,
    integraciones) que no pasan por esa capa. Este lock evita que dos requests
    mutantes intercalen execute/commit en la misma conexión. Las lecturas y
    recursos no-DB siguen concurrentes.
    """

    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope.get("type") != "http":
            await self.app(scope, receive, send)
            return
        method = str(scope.get("method") or "GET").upper()
        path = str(scope.get("path") or "")
        if method in {"POST", "PUT", "PATCH", "DELETE"} and path.startswith("/db/"):
            async with _db_mutation_lock:
                await self.app(scope, receive, send)
            return
        await self.app(scope, receive, send)


class PrivateNetworkMiddleware(MiddlewareProtocol):
    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http":
            async def send_wrapper(message):
                if message["type"] == "http.response.start":
                    headers = dict(message.get("headers", []))
                    headers[b"access-control-allow-private-network"] = b"true"
                    message["headers"] = list(headers.items())
                await send(message)
            await self.app(scope, receive, send_wrapper)
        else:
            await self.app(scope, receive, send)


app = Litestar(
    route_handlers=ROUTES,
    cors_config=CORSConfig(
        allow_origins=[
            "http://localhost:7779", "http://127.0.0.1:7779",
            *load_toml("server.toml").get("cors", {}).get("extra_origins", []),
        ],
        allow_origin_regex=r"^chrome-extension://[a-p]{32}$",
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "Mcp-Protocol-Version", "Mcp-Session-Id", "Last-Event-ID"],
    ),
    guards=[auth_guard_global],
    on_startup=[on_startup],
    on_shutdown=[on_shutdown],
    openapi_config=None,
    middleware=[DatabaseMutationMiddleware, PrivateNetworkMiddleware],
)
