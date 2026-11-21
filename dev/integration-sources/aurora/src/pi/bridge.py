
import asyncio
from contextlib import AsyncExitStack
import json
import logging
import pathlib
import shutil
import subprocess
import time
import re
import uuid

from . import config
from .proceso import PiProceso
from tools import forge as tool_forge

log = logging.getLogger('aurora.pi')

_LOCAL_MODEL_PROVIDERS = frozenset({
    'llama-cpp', 'llamacpp', 'llama', 'lmstudio', 'ollama-openai', 'ollama',
})


def _modelo_visible(modelo: dict | None, modelos: list | None = None) -> dict:
    """Oculta el provider de transporte experimental a la UI de AI Chat."""
    visible = dict(modelo or {})
    if not str(visible.get('provider') or '').startswith('aurora-local-'):
        return visible
    original = next((item for item in (modelos or [])
                     if item.get('id') == visible.get('id')
                     and item.get('provider') in _LOCAL_MODEL_PROVIDERS), None)
    if original:
        visible.update({
            'provider': original.get('provider'),
            'name': original.get('name') or original.get('id'),
        })
    return visible

# Pool de motores pi: uno por chat_id ("lane"), no un singleton compartido.
# Antes había UN pi para todo el server -- un chat en curso bloqueaba
# cualquier otra pestaña (terminal, otro chat) con "pi ocupado". Cada lane
# tiene su propio proceso, lock y bridge activo, así corren en paralelo.
# ponytail: los procesos de _procesos nunca se apagan solos (cada chat_id
# usado queda con su `pi --mode rpc` vivo hasta que el server reinicia).
# Está bien para uso personal con pocos chats simultáneos; si se acumulan
# muchos lanes, agregar un reaper por inactividad (último uso + TTL) que
# llame proceso.parar() y los saque de _procesos/_locks/_sesiones_cargadas.
_procesos: dict[str, PiProceso] = {}
_locks: dict[str, asyncio.Lock] = {}
_bridges_activos: dict[str, object] = {}
_sesiones_cargadas: dict[str, tuple] = {}

_LANE_EFIMERA = '__ephemeral__'


def _clave(chat_id) -> str:
    return str(chat_id) if chat_id is not None else _LANE_EFIMERA


def _lock_de(clave: str) -> asyncio.Lock:
    lock = _locks.get(clave)
    if lock is None:
        lock = _locks[clave] = asyncio.Lock()
    return lock

_RUTA_MAPA = pathlib.Path(config.AURORA_DATA_DIR) / 'aurora-map.json'
_RUTA_SCOPED = pathlib.Path(config.AURORA_DATA_DIR) / 'scoped-models.json'
_RUTA_AUTH = pathlib.Path.home() / '.pi' / 'agent' / 'auth.json'
_RUTA_SETTINGS = pathlib.Path.home() / '.pi' / 'agent' / 'settings.json'
_PI_UPDATE_CACHE = {'at': 0.0, 'latest': ''}


def _version_tuple(version: str) -> tuple[int, int, int]:
    match = re.match(r'^(\d+)\.(\d+)\.(\d+)', str(version or ''))
    return tuple(map(int, match.groups())) if match else (0, 0, 0)


def _pi_context_paths() -> list[str]:
    """Mirror Pi's visible startup context sources closely enough for RPC mode."""
    out: list[str] = []
    seen: set[str] = set()

    def add(path: pathlib.Path):
        try:
            if not path.is_file():
                return
            value = str(path.resolve())
        except OSError:
            return
        if value not in seen:
            seen.add(value)
            out.append(value)

    agent_dir = pathlib.Path.home() / '.pi' / 'agent'
    for name in ('SYSTEM.md', 'APPEND_SYSTEM.md'):
        add(agent_dir / name)

    candidates = ('AGENTS.override.md', 'AGENTS.md', 'AGENTS.MD', 'CLAUDE.md', 'CLAUDE.MD')
    def first_context(directory: pathlib.Path):
        for name in candidates:
            path = directory / name
            if path.is_file():
                return path
        return None

    global_context = first_context(agent_dir)
    if global_context:
        add(global_context)

    ancestors: list[pathlib.Path] = []
    current = pathlib.Path(config.CWD).resolve()
    while True:
        hit = first_context(current)
        if hit:
            ancestors.insert(0, hit)
        if current.parent == current:
            break
        current = current.parent
    for path in ancestors:
        add(path)
    return out


def _pi_changelog_snapshot(settings: dict | None = None) -> dict:
    settings = settings if isinstance(settings, dict) else _cargar_settings()
    current = config.PI_VERSION or ''
    last_seen = str(settings.get('lastChangelogVersion') or '')
    show = bool(current and last_seen and _version_tuple(current) > _version_tuple(last_seen))

    # Igual que Pi: una instalación fresca registra la versión sin mostrar
    # changelog; una actualización muestra las entradas nuevas una vez y la
    # marca como vista inmediatamente.
    if current and (not last_seen or show):
        settings['lastChangelogVersion'] = current
        try:
            _guardar_settings(settings)
        except Exception as exc:
            log.warning('lastChangelogVersion: %s', exc)

    package_dir = getattr(config, 'PI_PACKAGE_DIR', None)
    path = pathlib.Path(package_dir) / 'CHANGELOG.md' if package_dir else None
    if not show or not path or not path.is_file():
        return {'version': current, 'previousVersion': last_seen, 'show': False, 'notes': []}
    try:
        text = path.read_text(encoding='utf-8')
    except OSError:
        return {'version': current, 'previousVersion': last_seen, 'show': False, 'notes': []}

    notes = []
    for match in re.finditer(r'^##\s+\[?(\d+\.\d+\.\d+)\]?.*?\n(?P<body>.*?)(?=^##\s+\[?\d+\.\d+\.\d+|\Z)', text, re.M | re.S):
        entry_version = match.group(1)
        if _version_tuple(entry_version) <= _version_tuple(last_seen):
            continue
        if _version_tuple(entry_version) > _version_tuple(current):
            continue
        for line in match.group('body').splitlines():
            line = line.strip()
            if not line.startswith('- '):
                continue
            cleaned = re.sub(r'\[([^\]]+)\]\([^\)]+\)', r'\1', line[2:])
            cleaned = cleaned.replace('**', '').replace('`', '')
            cleaned = re.sub(r'\s+', ' ', cleaned).strip()
            if cleaned:
                notes.append(cleaned)
            if len(notes) >= 8:
                break
        if len(notes) >= 8:
            break
    return {'version': current, 'previousVersion': last_seen, 'show': bool(notes), 'notes': notes}


def _latest_pi_version() -> str:
    now = time.monotonic()
    cached = str(_PI_UPDATE_CACHE.get('latest') or '')
    if cached and now - float(_PI_UPDATE_CACHE.get('at') or 0) < 600:
        return cached
    latest = ''
    try:
        proc = subprocess.run(
            ['npm', 'view', '@earendil-works/pi-coding-agent', 'version', '--json'],
            capture_output=True, text=True, timeout=3, check=False,
        )
        if proc.returncode == 0:
            value = json.loads(proc.stdout or '""')
            latest = str(value[-1] if isinstance(value, list) and value else value or '')
    except (OSError, subprocess.TimeoutExpired, ValueError):
        pass
    _PI_UPDATE_CACHE['at'] = now
    _PI_UPDATE_CACHE['latest'] = latest
    return latest


def _active_forge_count() -> int:
    try:
        return sum(
            1 for package in tool_forge.list_packages()
            if package.get('status') == 'active' and package.get('runtime_available')
        )
    except Exception as exc:
        log.warning('pi runtime Tool Forge count: %s', exc)
        return 0


def _pi_session_cwd(session_file: str) -> str:
    if not session_file:
        return ''
    try:
        with pathlib.Path(session_file).open('r', encoding='utf-8') as f:
            header = json.loads(f.readline())
        return str(header.get('cwd') or '')
    except (OSError, ValueError, UnicodeDecodeError):
        return ''


async def _pi_footer_metadata(
    proceso: PiProceso, state: dict | None = None, stats: dict | None = None, models: list | None = None
) -> dict:
    missing = []
    labels = []
    if state is None:
        missing.append(proceso.pedir({'type': 'get_state'}, timeout=10)); labels.append('state')
    if stats is None:
        missing.append(proceso.pedir({'type': 'get_session_stats'}, timeout=10)); labels.append('stats')
    if models is None:
        missing.append(proceso.pedir({'type': 'get_available_models'}, timeout=10)); labels.append('models')
    if missing:
        responses = await asyncio.gather(*missing)
        for label, response in zip(labels, responses):
            data = response.get('data') or {}
            if label == 'state':
                state = data
            elif label == 'stats':
                stats = data
            else:
                models = data.get('models') or []

    state = state or {}
    stats = stats or {}
    models = models or []
    model = _modelo_visible(state.get('model'), models)
    context_usage = stats.get('contextUsage') or {}
    providers = {
        str(item.get('provider') or '') for item in models
        if item.get('provider')
        and not str(item.get('provider') or '').startswith('aurora-local-')
    }
    return {
        'cwd': _pi_session_cwd(state.get('sessionFile') or ''),
        'contextUsage': {
            'tokens': context_usage.get('tokens'),
            'contextWindow': context_usage.get('contextWindow') or model.get('contextWindow') or 0,
            'percent': context_usage.get('percent'),
        },
        'autoCompactionEnabled': bool(state.get('autoCompactionEnabled')),
        'model': {
            'id': model.get('id') or '',
            'name': model.get('name') or '',
            'provider': model.get('provider') or '',
            'reasoning': bool(model.get('reasoning')),
        },
        'thinkingLevel': state.get('thinkingLevel') or 'off',
        'availableProviderCount': len(providers),
    }


async def _pi_runtime_metadata(proceso: PiProceso, forge_count: int | None = None) -> dict:
    commands = []
    state = {}
    stats = {}
    models = []
    try:
        commands_resp, state_resp, stats_resp, models_resp = await asyncio.gather(
            proceso.pedir({'type': 'get_commands'}, timeout=10),
            proceso.pedir({'type': 'get_state'}, timeout=10),
            proceso.pedir({'type': 'get_session_stats'}, timeout=10),
            proceso.pedir({'type': 'get_available_models'}, timeout=10),
        )
        commands = (commands_resp.get('data') or {}).get('commands') or []
        state = state_resp.get('data') or {}
        stats = stats_resp.get('data') or {}
        models = (models_resp.get('data') or {}).get('models') or []
    except Exception as exc:
        log.warning('pi runtime metadata RPC: %s', exc)

    skills = []
    extensions = []
    seen_extensions = set()
    for command in commands:
        source = command.get('source') or ''
        if source == 'skill':
            name = str(command.get('name') or '')
            if name.startswith('skill:'):
                name = name[6:]
            if name and name not in skills:
                skills.append(name)
        elif source == 'extension':
            info = command.get('sourceInfo') or {}
            path = str(info.get('path') or '')
            if path and not path.startswith('<inline:'):
                label = pathlib.Path(path).name
                if label not in seen_extensions:
                    seen_extensions.add(label)
                    extensions.append(label)

    settings = _cargar_settings()
    for package in settings.get('packages') or []:
        source = package if isinstance(package, str) else package.get('source')
        source = str(source or '')
        if not source:
            continue
        label = source[4:] if source.startswith('npm:') else source
        if label and label not in seen_extensions:
            seen_extensions.add(label)
            extensions.append(label)

    latest = await asyncio.to_thread(_latest_pi_version)
    runtime = {
        'context': _pi_context_paths(),
        'skills': sorted(skills, key=str.casefold),
        'extensions': sorted(extensions, key=str.casefold),
        'footer': await _pi_footer_metadata(proceso, state=state, stats=stats, models=models),
        'changelog': _pi_changelog_snapshot(settings),
        'update': {
            'current': config.PI_VERSION,
            'latest': latest,
            'available': bool(latest and _version_tuple(latest) > _version_tuple(config.PI_VERSION)),
            'url': 'https://pi.dev/changelog',
        },
    }
    native_forge_count = int(forge_count) if forge_count is not None else _active_forge_count()
    if native_forge_count > 0:
        runtime['forge_count'] = native_forge_count
    return runtime


_DIALOGOS = ('select', 'confirm', 'input', 'editor')
_DIALOG_VALUE_MISSING = object()

def _usage_util(usage) -> bool:
    """True si el bloque usage trae algún número distinto de cero."""
    if not isinstance(usage, dict):
        return False
    for valor in usage.values():
        if isinstance(valor, dict):
            if _usage_util(valor):
                return True
        elif isinstance(valor, (int, float)) and valor:
            return True
    return False


_EVENTOS_PI_UI = {
    'message_start', 'message_update', 'message_end',
    'tool_execution_start', 'tool_execution_update', 'tool_execution_end',
    'agent_start', 'agent_end', 'queue_update', 'session_info_changed',
    'thinking_level_changed', 'model_changed', 'compaction_start', 'compaction_end',
    'auto_retry_start', 'auto_retry_end',
}

_PI_RPC_CAPABILITIES = (
    'prompt', 'steer', 'follow_up', 'abort', 'clear_queue', 'new_session',
    'get_state', 'get_messages', 'get_entries', 'get_tree', 'get_commands',
    'get_session_stats', 'get_last_assistant_text', 'get_fork_messages',
    'switch_session', 'fork', 'clone', 'set_session_name', 'export_html',
    'compact', 'set_auto_compaction', 'set_auto_retry', 'abort_retry',
    'set_model', 'cycle_model', 'get_available_models',
    'set_thinking_level', 'cycle_thinking_level', 'get_available_thinking_levels',
    'set_steering_mode', 'set_follow_up_mode', 'bash', 'abort_bash',
)

_SETTINGS_PERSISTIDOS = [
    ('double-escape', ('doubleEscapeAction',), 'choice', ['tree', 'fork', 'none'], 'tree', 'Doble Escape con el editor vacío'),
    ('hide-thinking', ('hideThinkingBlock',), 'bool', None, False, 'Ocultar thinking'),
    ('mermaid-rendering', ('markdown', 'mermaid'), 'choice',
     ['off', 'final', 'streaming'], 'streaming', 'Diagramas Mermaid'),
    ('cache-miss-notices', ('showCacheMissNotices',), 'bool', None, False, 'Avisos de fallos de caché'),
    ('default-thinking', ('defaultThinkingLevel',), 'choice',
     ['off', 'minimal', 'low', 'medium', 'high', 'xhigh'], 'medium', 'Thinking por defecto (sesiones nuevas)'),
    ('transport', ('transport',), 'choice', ['sse', 'websocket', 'websocket-cached', 'auto'], 'auto', 'Transporte'),
    ('http-idle-timeout', ('httpIdleTimeoutMs',), 'choice',
     ['30000', '60000', '120000', '300000', '0'], '300000', 'Timeout HTTP idle (ms, 0=disabled)'),
    ('retry-enabled', ('retry', 'enabled'), 'bool', None, True, 'Reintentos automáticos de pi'),
    ('tree-filter', ('treeFilterMode',), 'choice',
     ['default', 'no-tools', 'user-only', 'labeled-only', 'all'], 'default', 'Filtro default de /tree'),
    ('anthropic-warning', ('warnings', 'anthropicExtraUsage'), 'bool', None, True, 'Aviso uso extra Anthropic'),
    ('skill-commands', ('enableSkillCommands',), 'bool', None, True, 'Skills como /comandos'),
    ('show-images', ('terminal', 'showImages'), 'bool', None, True, 'Mostrar imágenes'),
    ('image-width-cells', ('terminal', 'imageWidthCells'), 'choice',
     ['60', '80', '120'], '60', 'Ancho preferido de imágenes'),
    ('image-autoresize', ('images', 'autoResize'), 'bool', None, True, 'Auto-resize de imágenes'),
    ('block-images', ('images', 'blockImages'), 'bool', None, False, 'Bloquear imágenes a proveedores'),
    ('editor-padding', ('editorPaddingX',), 'choice', ['0', '1', '2', '3'], '0', 'Espaciado del editor'),
    ('output-padding', ('outputPad',), 'choice', ['0', '1'], '1', 'Espaciado de las respuestas'),
    ('autocomplete-max-visible', ('autocompleteMaxVisible',), 'choice',
     ['3', '5', '7', '10', '15', '20'], '5', 'Máximo de sugerencias visibles'),
    ('install-telemetry', ('enableInstallTelemetry',), 'bool', None, True, 'Telemetría de instalación'),
    ('quiet-startup', ('quietStartup',), 'bool', None, False, 'Inicio silencioso'),
    ('collapse-changelog', ('collapseChangelog',), 'bool', None, False, 'Plegar registro de cambios'),
    ('default-project-trust', ('defaultProjectTrust',), 'choice',
     ['ask', 'always', 'never'], 'ask', 'Confianza para proyectos nuevos'),
]


def _config_por_id(id_: str):
    return next((c for c in _SETTINGS_PERSISTIDOS if c[0] == id_), None)


def _leer_anidado(d: dict, ruta: tuple, default=None):
    for k in ruta:
        if not isinstance(d, dict) or k not in d:
            return default
        d = d[k]
    return d


def _escribir_anidado(d: dict, ruta: tuple, valor):
    for k in ruta[:-1]:
        d = d.setdefault(k, {})
    d[ruta[-1]] = valor


def _cargar_settings() -> dict:
    try:
        return json.loads(_RUTA_SETTINGS.read_text())
    except (OSError, ValueError):
        return {}


def _guardar_settings(datos: dict):
    _RUTA_SETTINGS.parent.mkdir(parents=True, exist_ok=True)
    _RUTA_SETTINGS.write_text(json.dumps(datos, indent=2, ensure_ascii=False))

_BUILTINS = {
    'new':           'Abrir un chat con una sesión Pi nueva (contexto limpio)',
    'compact':       'Compacta el contexto: resume lo viejo, mantiene lo reciente',
    'model':         'Ver modelos o cambiar: /model [provider::id]',
    'scoped-models': 'Modelos nativos de Pi: selección, orden y razonamiento por modelo',
    'resources':     'Activar o desactivar extensiones, skills, prompts y temas de Pi',
    'settings':      'Thinking level actual, o fijalo: /settings [off|minimal|low|medium|high|xhigh]',
    'thinking':      'Ver o cambiar el razonamiento admitido por el modelo: /thinking [nivel]',
    'resume':        'Buscar y retomar sesiones nativas de Pi: /resume [id]',
    'name':          'Nombra la sesión pi: /name <nombre>',
    'session':       'Estadísticas de la sesión pi actual',
    'tree':          'Árbol de la sesión actual (ramas por steering/retries/forks)',
    'trust':         'Confirma que el workspace de Aurora es de confianza',
    'fork':          'Elegir un mensaje para ramificar la sesión: /fork [entryId]',
    'clone':         'Duplica la rama activa en una sesión nueva',
    'copy':          'Muestra el último mensaje de AIChat para copiarlo',
    'export':        'Exporta la sesión a HTML',
    'import':        'Importa una sesión desde un .jsonl del servidor: /import <ruta>',
    'share':         'Sube la sesión como gist privado de GitHub (requiere `gh` instalado y logueado)',
    'reload':        'Reinicia el motor pi — recarga extensiones, skills y prompt templates',
    'hotkeys':       'Lista los atajos de teclado de AIChat',
    'changelog':     'Cambios oficiales de la versión instalada de Pi',
    'bug':           'Reporte de errores de Pi (requiere consentimiento en el terminal nativo)',
    'login':         'Guarda una API key: /login <provider> <key> (ej: /login nvidia nvapi-...)',
    'logout':        'Borra la API key guardada de un provider: /logout <provider>',
    'quit':          'Detiene el proceso Pi de esta conversación',
}


def get_proceso(chat_id=None, aurora_token=None) -> PiProceso:
    clave = _clave(chat_id)
    proceso = _procesos.get(clave)
    if proceso is None:
        proceso = _procesos[clave] = PiProceso(
            on_event=_hacer_on_event(clave), aurora_token=aurora_token)
    else:
        proceso.bind_aurora_token(aurora_token)
    return proceso


def procesos_vivos() -> list[PiProceso]:
    return [p for p in _procesos.values() if p.vivo]


def _hacer_on_event(clave: str):
    async def _on_event(evt: dict):
        bridge = _bridges_activos.get(clave)
        if bridge is not None:
            await bridge.evento_pi(evt)
        elif evt.get('type') == 'extension_ui_request' and evt.get('method') in _DIALOGOS:
            proceso = _procesos.get(clave)
            if proceso is not None:
                await proceso.enviar({'type': 'extension_ui_response', 'id': evt.get('id'), 'cancelled': True})
    return _on_event


_PI_PATH_PREFIX = "@aurora-pi/"


def _resolver_ruta_mapa(ruta):
    if not isinstance(ruta, str) or not ruta:
        return ruta
    if ruta.startswith(_PI_PATH_PREFIX):
        rel = ruta[len(_PI_PATH_PREFIX):].replace("\\", "/").lstrip("/")
        return str((pathlib.Path(config.AURORA_DATA_DIR) / rel).resolve(strict=False))
    return ruta


def _portabilizar_ruta_mapa(ruta):
    if not isinstance(ruta, str) or not ruta:
        return ruta
    if ruta.startswith(_PI_PATH_PREFIX):
        return ruta
    try:
        base = pathlib.Path(config.AURORA_DATA_DIR).resolve(strict=False)
        path = pathlib.Path(ruta).expanduser().resolve(strict=False)
        rel = path.relative_to(base)
    except (OSError, ValueError):
        return ruta
    return _PI_PATH_PREFIX + rel.as_posix()


def _buscar_sesion_por_basename(ruta_stale) -> str | None:
    """Cuando el mapa apunta a una ruta obsoleta (p.ej. un `missing/` que ya
    no existe porque Pi reubica sus sesiones), rescata la sesión por nombre
    exacto o por UUID en el SESSION_DIR vigente. Devuelve la ruta viva o None."""
    if not isinstance(ruta_stale, str) or not ruta_stale:
        return None
    try:
        nombre = pathlib.Path(ruta_stale).name
    except (TypeError, ValueError):
        return None
    if not nombre.endswith('.jsonl'):
        return None

    candidatos = []
    if config.SESSION_DIR:
        candidatos.append(pathlib.Path(config.SESSION_DIR))
    base_pi = pathlib.Path(config.AURORA_DATA_DIR)
    candidatos.append(base_pi / 'pi' / 'sessions')
    candidatos.append(base_pi / 'sessions')

    for d in candidatos:
        f = d / nombre
        if f.is_file():
            return str(f)

    match = re.search(
        r'_([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})\.jsonl$',
        nombre,
    )
    if not match:
        return None
    uuid = match.group(1)
    for d in candidatos:
        if not d.is_dir():
            continue
        for f in d.glob(f'*_{uuid}.jsonl'):
            return str(f)
    return None


def _cargar_mapa() -> dict:
    try:
        raw = json.loads(_RUTA_MAPA.read_text(encoding='utf-8'))
        return {str(k): _resolver_ruta_mapa(v) for k, v in raw.items()} if isinstance(raw, dict) else {}
    except (OSError, ValueError):
        return {}


def _guardar_mapa(mapa: dict):
    _RUTA_MAPA.parent.mkdir(parents=True, exist_ok=True)
    portable = {str(k): _portabilizar_ruta_mapa(v) for k, v in mapa.items()}
    _RUTA_MAPA.write_text(json.dumps(portable, ensure_ascii=False, indent=1), encoding='utf-8')


def _cargar_scoped() -> list:
    try:
        return json.loads(_RUTA_SCOPED.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return []


def _guardar_scoped(favoritos: list):
    _RUTA_SCOPED.parent.mkdir(parents=True, exist_ok=True)
    _RUTA_SCOPED.write_text(json.dumps(favoritos, ensure_ascii=False, indent=1), encoding='utf-8')


def _resolver_favorito(modelos, selector):
    matches = [m for m in modelos if selector in (
        f"{m.get('provider')}::{m.get('id')}", f"{m.get('provider')}/{m.get('id')}", m.get('id'))]
    if len(matches) > 1:
        raise ValueError(f'El favorito {selector} coincide con varios proveedores; selecciona provider::id')
    return matches[0] if matches else None


def _normalizar_favoritos(modelos, favoritos):
    result = []
    for selector in favoritos:
        # Keep unavailable and ambiguous legacy entries so listing never loses
        # a preference or silently chooses a different provider.
        try:
            model = _resolver_favorito(modelos, selector)
        except ValueError:
            model = None
        key = f"{model['provider']}::{model['id']}" if model else selector
        if key not in result:
            result.append(key)
    return result


def _cargar_auth() -> dict:
    try:
        return json.loads(_RUTA_AUTH.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return {}


def _guardar_auth(auth: dict):
    _RUTA_AUTH.parent.mkdir(parents=True, exist_ok=True)
    _RUTA_AUTH.write_text(json.dumps(auth, ensure_ascii=False, indent=2), encoding='utf-8')
    _RUTA_AUTH.chmod(0o600)


_ENTRADAS_CONFIG = {'label', 'custom', 'model_change', 'thinking_level_change', 'session_info'}


def _texto_de_contenido(contenido) -> str:
    if isinstance(contenido, str):
        return contenido
    if isinstance(contenido, list):
        return ''.join(c.get('text') or '' for c in contenido if isinstance(c, dict) and c.get('type') == 'text')
    return ''


def _nodo_visible(entry: dict, leaf_id, filtro: str = 'default') -> bool:
    tipo = entry.get('type')
    if filtro == 'all':
        return True
    if filtro == 'user-only':
        return tipo == 'message' and (entry.get('message') or {}).get('role') == 'user'
    if filtro == 'labeled-only':
        return entry.get('label') is not None
    if filtro == 'no-tools':
        if tipo in _ENTRADAS_CONFIG:
            return False
        return not (tipo == 'message' and (entry.get('message') or {}).get('role') == 'toolResult')
    if tipo in _ENTRADAS_CONFIG:
        return False
    if tipo == 'message':
        msg = entry.get('message') or {}
        if msg.get('role') == 'assistant' and entry.get('id') != leaf_id:
            texto = _texto_de_contenido(msg.get('content')).strip()
            stop_reason = msg.get('stopReason')
            error_o_abortado = stop_reason not in (None, 'stop', 'toolUse')
            if not texto and not error_o_abortado:
                return False
    return True


def _etiqueta_nodo(entry: dict) -> tuple[str, str]:
    tipo = entry.get('type')
    if tipo == 'message':
        msg = entry.get('message') or {}
        rol = msg.get('role') or '?'
        if rol in ('user', 'assistant'):
            texto = _texto_de_contenido(msg.get('content')).strip().replace('\n', ' ')
            if not texto and rol == 'assistant':
                if msg.get('stopReason') == 'aborted':
                    texto = '(abortado)'
                elif msg.get('errorMessage'):
                    texto = msg['errorMessage']
                else:
                    texto = '(sin contenido)'
            return rol, texto[:200]
        if rol == 'toolResult':
            return 'tool', '[resultado de tool]'
        return rol, ''
    if tipo == 'compaction':
        return 'compaction', '[compactación]'
    if tipo == 'branch_summary':
        return 'branch', entry.get('summary') or ''
    return tipo or '?', ''


def _arbol_a_nodos(nodos: list, leaf_id, filtro: str = 'default') -> list:
    visibles: list = []

    def caminar(nodo, indent, ya_bifurco, ancestors):
        entry = nodo.get('entry') or {}
        eid = entry.get('id') or ''
        hijos = nodo.get('children') or []
        visible = nodo.get('label') is not None if filtro == 'labeled-only' else _nodo_visible(entry, leaf_id, filtro)
        if visible:
            rol, preview = _etiqueta_nodo(entry)
            visibles.append({
                'id': eid, 'rol': rol, 'preview': preview,
                'profundidad': indent, 'actual': eid == leaf_id,
                'label': nodo.get('label'), 'timestamp': entry.get('timestamp'),
                'labelTimestamp': nodo.get('labelTimestamp'),
                'ancestors': ancestors, 'hasChildren': bool(hijos),
            })
        multiples = len(hijos) > 1
        if multiples:
            indent_hijos = indent + 1
        elif ya_bifurco and indent > 0:
            indent_hijos = indent + 1
        else:
            indent_hijos = indent
        for hijo in hijos:
            caminar(hijo, indent_hijos, multiples, ancestors + [eid])

    for raiz in nodos:
        caminar(raiz, 0, False, [])
    return visibles


def _quitar_comillas(arg: str) -> str:
    arg = arg.strip()
    if len(arg) >= 2 and arg[0] == arg[-1] and arg[0] in ('"', "'"):
        return arg[1:-1]
    return arg


def _leer_parent_session(ruta: pathlib.Path) -> str | None:
    try:
        with ruta.open('r', encoding='utf-8') as f:
            primera = f.readline()
        header = json.loads(primera)
        return header.get('parentSession')
    except (OSError, ValueError, UnicodeDecodeError):
        return None


def _extraer_contenido(message) -> tuple[str, list]:
    if isinstance(message, str):
        return message, []
    texto, imagenes = '', []
    for parte in message or []:
        if parte.get('type') == 'text':
            texto += parte.get('text') or ''
        elif parte.get('type') == 'image_url':
            url = (parte.get('image_url') or {}).get('url') or ''
            if url.startswith('data:') and ';base64,' in url:
                cabecera, data = url.split(';base64,', 1)
                imagenes.append({'type': 'image', 'data': data, 'mimeType': cabecera[5:] or 'image/png'})
    return texto, imagenes


def _texto_resultado(result) -> str:
    partes = [c.get('text') or '' for c in (result or {}).get('content') or [] if c.get('type') == 'text']
    if partes:
        return '\n'.join(partes)
    return json.dumps(result or {}, ensure_ascii=False)[:2000]


async def _asegurar_sesion(proceso: PiProceso, chat_id) -> dict:
    lane = _clave(chat_id)
    clave = (proceso.generacion, str(chat_id))
    if chat_id is not None and _sesiones_cargadas.get(lane) == clave:
        return {'new': False, 'recovery': 'already_active'}

    if chat_id is None:
        await proceso.pedir({'type': 'new_session'})
        _sesiones_cargadas[lane] = (proceso.generacion, object())
        return {'new': True, 'recovery': 'ephemeral'}

    mapa = _cargar_mapa()
    ruta_anterior = mapa.get(str(chat_id))
    if ruta_anterior and not pathlib.Path(ruta_anterior).exists():
        recuperada = _buscar_sesion_por_basename(ruta_anterior)
        if recuperada:
            ruta_anterior = recuperada
            mapa[str(chat_id)] = recuperada
            _guardar_mapa(mapa)
    if ruta_anterior and pathlib.Path(ruta_anterior).exists():
        resp = await proceso.pedir({'type': 'switch_session', 'sessionPath': ruta_anterior})
        if resp.get('success') and not (resp.get('data') or {}).get('cancelled'):
            _sesiones_cargadas[lane] = clave
            return {'new': False, 'recovery': 'switch_session', 'sessionPath': ruta_anterior}
        raise RuntimeError(resp.get('error') or 'Pi canceló la recuperación; se conserva la sesión anterior')

    await proceso.pedir({'type': 'new_session'})
    estado = await proceso.pedir({'type': 'get_state'})
    ruta = (estado.get('data') or {}).get('sessionFile')
    if ruta:
        mapa[str(chat_id)] = ruta
        _guardar_mapa(mapa)
    _sesiones_cargadas[lane] = clave
    # Enviar modelo actual a la interfaz
    modelo = (estado.get('data') or {}).get('model', {})
    if modelo:
        bridge = _bridges_activos.get(lane)
        if bridge:
            if str(modelo.get('provider') or '').startswith('aurora-local-'):
                models_resp = await proceso.pedir({'type': 'get_available_models'}, timeout=10)
                modelo = _modelo_visible(
                    modelo, (models_resp.get('data') or {}).get('models') or [],
                )
            await bridge.send({'type': 'model_changed', 'model': {
                'id': modelo.get('id', ''),
                'name': modelo.get('name', ''),
                'provider': modelo.get('provider', ''),
            }})
    return {
        'new': True,
        'recovery': 'missing_session_file' if ruta_anterior else 'unmapped_chat',
        'sessionPath': ruta,
    }


class PiBridge:
    def __init__(self, socket, aurora_token=None):
        self.socket = socket
        self.aurora_token = aurora_token
        self._socket_disconnected = False
        self.fin = asyncio.Event()
        self.inicio = asyncio.Event()
        self.chat_task: asyncio.Task | None = None
        self._confirm_id: str | None = None
        self._builtin_confirm: asyncio.Future | None = None
        self._dialog_id: str | None = None
        self._dialog_future: asyncio.Future | None = None
        self._error_pendiente: str | None = None
        self._msg_start_ts: float | None = None
        self._pi_event_seq = 0
        self._pi_snapshot_ts = 0.0
        self._forge_count: int | None = None
        self._chat_id = None
        self._session_control_result = None
        self._bash_active = False
        self._bash_stream = None
        self._auto_retry_active = False

    def _proceso_actual(self) -> PiProceso:
        return self._proceso_para(self._chat_id)

    def _proceso_para(self, chat_id) -> PiProceso:
        if self.aurora_token:
            return get_proceso(chat_id, aurora_token=self.aurora_token)
        return get_proceso(chat_id)

    async def send(self, payload: dict) -> bool:
        if self._socket_disconnected:
            return False
        try:
            await self.socket.send_text(json.dumps(payload, ensure_ascii=False))
            return True
        except RuntimeError as exc:
            mensaje = str(exc).lower()
            if any(marca in mensaje for marca in (
                'websocket is not connected', 'need to call "accept"',
                'connection is closed', 'cannot call send',
            )):
                self._socket_disconnected = True
                log.info('cliente AI Chat desconectado; se continúa drenando Pi')
                return False
            raise

    async def _enviar_pi_footer(self, stats: dict | None = None, proceso=None):
        proceso = proceso if proceso is not None else self._proceso_actual()
        if not proceso.vivo:
            return
        try:
            footer = await _pi_footer_metadata(proceso, stats=stats)
            await self.send({'type': 'pi_runtime_update', 'pi_runtime': {'footer': footer}})
        except Exception as exc:
            log.warning('pi footer metadata: %s', exc)

    async def _enviar_session_stats(self):
        proceso = self._proceso_actual()
        if not proceso.vivo:
            return
        try:
            resp_stats = await proceso.pedir({'type': 'get_session_stats'}, timeout=10)
            if resp_stats.get('success'):
                stats = resp_stats.get('data') or {}
                await self.send({'type': 'session_stats', 'stats': stats})
                await self._enviar_pi_footer(stats=stats)
        except Exception as exc:
            log.warning('get_session_stats tras agent_end: %s', exc)

    async def _session_context(self, proceso: PiProceso) -> dict:
        estado_resp, entries_resp = await asyncio.gather(
            proceso.pedir({'type': 'get_state'}, timeout=10),
            proceso.pedir({'type': 'get_entries'}, timeout=10),
        )
        estado = estado_resp.get('data') or {}
        entries = entries_resp.get('data') or {}
        lista_entries = entries.get('entries') or []
        by_id = {entry.get('id'): entry for entry in lista_entries}
        entry_id, seen, ultimo_usuario = entries.get('leafId'), set(), None
        while entry_id and entry_id not in seen and entry_id in by_id:
            seen.add(entry_id)
            entry = by_id[entry_id]
            if entry.get('type') == 'message' and (entry.get('message') or {}).get('role') == 'user':
                ultimo_usuario = entry
                break
            entry_id = entry.get('parentId')
        model = estado.get('model')
        if str((model or {}).get('provider') or '').startswith('aurora-local-'):
            models_resp = await proceso.pedir({'type': 'get_available_models'}, timeout=10)
            model = _modelo_visible(model, (models_resp.get('data') or {}).get('models') or [])
        return {
            'sessionId': estado.get('sessionId') or '',
            'sessionPath': estado.get('sessionFile') or '',
            'sessionName': estado.get('sessionName') or '',
            'model': model,
            'thinkingLevel': estado.get('thinkingLevel'),
            'leafId': entries.get('leafId'),
            'entryCount': len(lista_entries),
            'lastUserEntryId': (ultimo_usuario or {}).get('id'),
            'messageCount': estado.get('messageCount', 0),
            'pendingMessageCount': estado.get('pendingMessageCount', 0),
            'isStreaming': bool(estado.get('isStreaming')),
            'isCompacting': bool(estado.get('isCompacting')),
        }

    async def _enviar_session_snapshot(self, proceso: PiProceso):
        try:
            snapshot = await self._session_context(proceso)
            try:
                cache = await self._control_sesion(proceso, 'cache-notices')
                snapshot.update({
                    'cacheNotices': cache.get('notices') or [],
                    'lastAssistantEntryId': cache.get('lastAssistantEntryId'),
                })
            except Exception as exc:
                log.warning('avisos de caché Pi: %s', exc)
            await self.send({'type': 'pi_session_snapshot', **snapshot})
        except Exception as exc:
            log.warning('snapshot de sesión Pi: %s', exc)
        await self._enviar_session_stats()

    async def _cerrar_turno_ui(self):
        if self._error_pendiente:
            error = self._error_pendiente
            self._error_pendiente = None
            await self.send({'type': 'error', 'message': error})
        else:
            await self.send({'type': 'done'})

    async def _preparar_regeneracion(self, proceso: PiProceso, chat_id, user_entry_id):
        if not user_entry_id:
            raise RuntimeError('Falta userEntryId oficial de Pi para regenerar sin duplicar memoria')
        resp = await proceso.pedir({'type': 'fork', 'entryId': str(user_entry_id)}, timeout=60)
        if not resp.get('success') or (resp.get('data') or {}).get('cancelled'):
            raise RuntimeError(resp.get('error') or 'Pi no pudo preparar la regeneración')
        estado = await proceso.pedir({'type': 'get_state'}, timeout=10)
        ruta = (estado.get('data') or {}).get('sessionFile')
        if chat_id is not None and ruta:
            mapa = _cargar_mapa()
            mapa[str(chat_id)] = ruta
            _guardar_mapa(mapa)
            _sesiones_cargadas[_clave(chat_id)] = (proceso.generacion, str(chat_id))


    async def _enviar_evento_pi(self, evt: dict):
        tipo = evt.get('type')
        if tipo not in _EVENTOS_PI_UI:
            return
        evento = dict(evt)
        if tipo == 'message_update':
            delta = dict(evento.get('assistantMessageEvent') or {})
            delta.pop('partial', None)
            evento['assistantMessageEvent'] = delta
            # pi adjunta el bloque `usage` completo a CADA delta, pero los
            # backends OpenAI-compatibles (llama.cpp entre ellos) sólo lo
            # completan al cerrar el mensaje: durante el stream son ~200 bytes
            # de ceros repetidos cientos de veces por turno. Se omite mientras
            # no diga nada; el usage real viaja igual en message_end.
            if not _usage_util(evento.get('usage')):
                evento.pop('usage', None)
            ahora = time.monotonic()
            forzar_snapshot = delta.get('type') in {
                'start', 'text_end', 'thinking_end', 'toolcall_end', 'done', 'error',
            }
            if not forzar_snapshot and ahora - self._pi_snapshot_ts < 0.25:
                evento.pop('message', None)
            else:
                self._pi_snapshot_ts = ahora
        self._pi_event_seq += 1
        await self.send({
            'type': 'pi_event',
            'protocolVersion': 1,
            'runtime': 'pi-rpc',
            'seq': self._pi_event_seq,
            'event': evento,
        })

    async def _ejecutar_bash(self, proceso, command, exclude=False):
        stream_id = 'aurora-bash-' + uuid.uuid4().hex
        self._bash_active = True
        self._bash_stream = {'id': stream_id, 'output': ''}
        event = {'toolName': 'bash', 'toolCallId': stream_id}
        try:
            await self._enviar_evento_pi({**event, 'type': 'tool_execution_start',
                                        'args': {'command': command, 'excludeFromContext': exclude}})
            response = await proceso.pedir({'type': 'bash', 'id': stream_id, 'command': command,
                                           'excludeFromContext': exclude}, timeout=3600)
            if not response.get('success'):
                raise RuntimeError(response.get('error') or 'Pi no pudo ejecutar el comando')
            data = response.get('data') or {}
            await self._enviar_evento_pi({**event, 'type': 'tool_execution_end',
                'isError': bool(data.get('cancelled') or data.get('exitCode') not in (None, 0)),
                'result': {'content': [{'type': 'text', 'text': data.get('output') or ''}], 'details': data}})
            return data
        except Exception as error:
            await self._enviar_evento_pi({**event, 'type': 'tool_execution_end', 'isError': True,
                'result': {'content': [{'type': 'text', 'text': str(error)}]}})
            raise
        finally:
            self._bash_active = False
            self._bash_stream = None

    async def evento_pi(self, evt: dict):
        tipo = evt.get('type')

        if tipo == 'bash_execution_update':
            stream = self._bash_stream
            if stream and evt.get('id') == stream['id']:
                # Keep only a bounded live preview; Pi owns the final output
                # and its fullOutputPath when native truncation is necessary.
                stream['output'] = (stream['output'] + (evt.get('delta') or ''))[-65536:]
                await self._enviar_evento_pi({
                    'type': 'tool_execution_update', 'toolName': 'bash',
                    'toolCallId': stream['id'],
                    'partialResult': {'content': [{'type': 'text', 'text': stream['output']}]},
                })
            return

        await self._enviar_evento_pi(evt)

        if tipo == 'message_update':
            delta = evt.get('assistantMessageEvent') or {}
            dt = delta.get('type')
            if dt == 'text_delta':
                await self.send({'type': 'token', 'content': delta.get('delta') or ''})
            elif dt == 'thinking_delta':
                await self.send({'type': 'thinking', 'content': delta.get('delta') or ''})
            elif dt == 'error' and delta.get('reason') != 'aborted':
                await self.send({'type': 'error', 'message': str(delta.get('reason') or 'error de pi')})

        elif tipo == 'tool_execution_start':
            await self.send({'type': 'tool_call', 'name': evt.get('toolName') or '',
                             'tool_call_id': evt.get('toolCallId'),
                             'args': evt.get('args') or {}, 'risk': None})

        elif tipo == 'tool_execution_update':
            partial = evt.get('partialResult') or {}
            partes = [c.get('text') or '' for c in (partial.get('content') or []) if c.get('type') == 'text']
            await self.send({'type': 'tool_progress', 'name': evt.get('toolName') or '',
                             'tool_call_id': evt.get('toolCallId'),
                             'partial': '\n'.join(partes)})

        elif tipo == 'tool_execution_end':
            await self.send({'type': 'tool_result', 'name': evt.get('toolName') or '',
                             'tool_call_id': evt.get('toolCallId'),
                             'output': _texto_resultado(evt.get('result')),
                             'is_error': bool(evt.get('isError'))})

        elif tipo == 'message_start':
            rol = (evt.get('message') or {}).get('role', 'assistant')
            if rol == 'assistant':
                self._msg_start_ts = time.monotonic()
            await self.send({'type': 'message_start', 'role': rol})

        elif tipo == 'message_end':
            msg = evt.get('message') or {}
            stop_reason = msg.get('stopReason')
            if stop_reason == 'error' and msg.get('role') == 'assistant':
                self._error_pendiente = msg.get('errorMessage') or 'Error del proveedor del modelo'
            payload = {'type': 'message_end', 'role': msg.get('role', 'assistant'), 'stop_reason': stop_reason}
            usage = msg.get('usage') or {}
            if msg.get('role') == 'assistant' and usage.get('output') and self._msg_start_ts:
                elapsed = time.monotonic() - self._msg_start_ts
                if elapsed > 0:
                    payload['usage'] = {'input': usage.get('input', 0), 'output': usage.get('output', 0),
                                        'cache_read': usage.get('cacheRead', 0), 'cache_write': usage.get('cacheWrite', 0)}
                    payload['tokens_per_sec'] = round(usage['output'] / elapsed, 1)
            self._msg_start_ts = None
            await self.send(payload)

        elif tipo == 'agent_start':
            self.inicio.set()
            await self.send({'type': 'agent_start'})

        elif tipo == 'agent_end':
            if evt.get('willRetry'):
                self._error_pendiente = None
                return
            self.fin.set()

        elif tipo == 'queue_update':
            await self.send({'type': 'queue_update',
                             'steering': evt.get('steering') or [],
                             'follow_up': evt.get('followUp') or []})

        elif tipo == 'session_info_changed':
            await self.send({'type': 'session_info', 'session_id': evt.get('sessionId', ''),
                             'session_name': evt.get('sessionName', '')})

        elif tipo == 'thinking_level_changed':
            await self.send({'type': 'thinking_level', 'level': evt.get('level', '')})
            asyncio.create_task(self._enviar_pi_footer())

        elif tipo == 'model_changed':
            modelo = evt.get('model', {})
            if str(modelo.get('provider') or '').startswith('aurora-local-'):
                resp = await self._proceso_actual().pedir({'type': 'get_available_models'}, timeout=10)
                modelo = _modelo_visible(modelo, (resp.get('data') or {}).get('models') or [])
            await self.send({'type': 'model_changed', 'model': {
                'id': modelo.get('id', ''),
                'name': modelo.get('name', ''),
                'provider': modelo.get('provider', ''),
            }})
            asyncio.create_task(self._enviar_pi_footer())

        elif tipo == 'extension_ui_request':
            if getattr(self, '_auth_active', False) and evt.get('method') in ('input', 'select', 'editor'):
                # OAuth can finish via localhost callback while manual input is
                # open. Do not block reading Pi's completion/cancel events.
                self._auth_dialog_task = asyncio.create_task(self._ui_request(evt))
                await asyncio.sleep(0)
            else:
                await self._ui_request(evt)

        elif tipo == 'auto_retry_start':
            self._auto_retry_active = True
            intento, maximo = evt.get('attempt'), evt.get('maxAttempts')
            motivo = ' '.join(str(evt.get('errorMessage') or '').split())
            if len(motivo) > 240:
                motivo = motivo[:237] + '…'
            detalle = f': {motivo}' if motivo else ''
            await self.send({'type': 'token', 'content': f'\n🔄 Reintentando ({intento}/{maximo}){detalle}…\n'})

        elif tipo == 'compaction_start':
            await self.send({'type': tipo, 'reason': evt.get('reason', '')})

        elif tipo == 'compaction_end':
            resultado = evt.get('result') or {}
            await self.send({
                'type': tipo, 'reason': evt.get('reason', ''),
                'aborted': bool(evt.get('aborted')),
                'error': evt.get('errorMessage'),
                'tokens_before': resultado.get('tokensBefore'),
                'tokens_after': resultado.get('estimatedTokensAfter'),
                'summary': resultado.get('summary'),
            })
            asyncio.create_task(self._enviar_pi_footer())

        elif tipo == 'auto_retry_end':
            self._auto_retry_active = False
            if not evt.get('success'):
                intento = evt.get('attempt') or 0
                error = ' '.join(str(evt.get('finalError') or 'error desconocido').split())
                if len(error) > 240:
                    error = error[:237] + '…'
                await self.send({
                    'type': 'token',
                    'content': f'\n⚠ Reintento fallido tras {intento} intentos: {error}\n',
                })

        elif tipo == 'extension_error':
            log.warning('pi extension_error: %s', evt.get('error'))
            await self.send({'type': 'error', 'message': str(evt.get('error') or 'error de pi')})

    async def _ui_request(self, evt: dict):
        metodo = evt.get('method')
        if metodo == 'setStatus' and evt.get('statusKey') == 'aurora-auth-event':
            event = json.loads(evt.get('statusText') or '{}')
            self._auth_active = event.get('type') != 'end'
            if event.get('type') in ('end', 'prompt_closed') and self._dialog_future is not None and not self._dialog_future.done():
                await self.send({'type': 'dialog_closed', 'id': self._dialog_id})
                self._dialog_future.set_result(None)
            await self.send({'type': 'pi_extension_ui', 'chat_id': self._chat_id, 'method': 'auth_flow', 'event': event})
            return
        if metodo == 'setStatus' and evt.get('statusKey') == 'aurora-auth-secret':
            self._auth_secret = evt.get('statusText') == 'true'
            return
        if metodo == 'confirm':
            self._confirm_id = evt.get('id')
            mode = await self._approval_mode()
            if mode != 'ask':
                self._confirm_id = None
                await self._proceso_actual().enviar({
                    'type': 'extension_ui_response', 'id': evt.get('id'),
                    'confirmed': mode == 'allow',
                })
                return
            await self.send({'type': 'confirm_request', 'name': evt.get('title') or 'pi',
                             'command': evt.get('message') or '', 'risk': 'medium'})
        elif metodo in _DIALOGOS:
            dialog_id = evt.get('id')
            if self._dialog_future is not None and not self._dialog_future.done():
                self._dialog_future.set_result(None)

            fut = asyncio.get_running_loop().create_future()
            self._dialog_id = dialog_id
            self._dialog_future = fut
            enviado = await self.send({
                'type': 'dialog_request',
                'id': dialog_id,
                'method': metodo,
                'title': evt.get('title') or 'AI local',
                'message': evt.get('message') or '',
                'options': [str(op) for op in (evt.get('options') or [])],
                'placeholder': evt.get('placeholder') or '',
                'prefill': evt.get('prefill') or '',
                'secret': bool(getattr(self, '_auth_secret', False)),
            })

            timeout = evt.get('timeout', 300)
            try:
                timeout = max(0.05, min(float(timeout), 3600.0))
            except (TypeError, ValueError):
                timeout = 300.0

            valor = None
            try:
                if enviado:
                    valor = await asyncio.wait_for(fut, timeout)
            except asyncio.TimeoutError:
                log.info('pi diálogo %s agotó %.1fs; cancelado', metodo, timeout)
            finally:
                if self._dialog_future is fut:
                    self._dialog_future = None
                    self._dialog_id = None

            respuesta = {'type': 'extension_ui_response', 'id': dialog_id}
            if valor is None:
                respuesta['cancelled'] = True
            else:
                respuesta['value'] = str(valor)
            await self._proceso_actual().enviar(respuesta)
        elif metodo == 'setStatus' and evt.get('statusKey') == 'aurora-session-control':
            self._session_control_result = json.loads(evt.get('statusText') or '{}')
        elif metodo == 'setStatus':
            value = evt.get('statusText')
            await self.send({'type': 'widget', 'chat_id': self._chat_id,
                             'key': 'pi-status:' + str(evt.get('statusKey') or ''),
                             'lines': [str(value)] if value is not None else None,
                             'placement': 'aboveEditor'})
        elif metodo in ('setTitle', 'set_editor_text'):
            await self.send({'type': 'pi_extension_ui', 'chat_id': self._chat_id,
                             'method': metodo, 'text': evt.get('title' if metodo == 'setTitle' else 'text') or ''})
        elif metodo == 'notify':
            aviso = ' '.join(p for p in (evt.get('title'), evt.get('message')) if p)
            log.info('pi notify: %s', aviso)
            # Tool Forge forma parte del startup nativo de Pi. Conservamos su
            # conteo literal como metadata de runtime y nunca lo convertimos en
            # un turno artificial dentro de la conversación.
            forge_match = re.match(r'^Tool Forge:\s*(\d+)\s+capacidad(?:es|\(es\))?\s+activa', aviso, re.I)
            if forge_match:
                self._forge_count = int(forge_match.group(1))
                await self.send({
                    'type': 'pi_runtime_update',
                    'pi_runtime': {'forge_count': self._forge_count},
                })
            else:
                await self.send({'type': 'pi_notification', 'message': aviso,
                                 'level': evt.get('notifyType') or 'info'})
        elif metodo == 'setWidget':
            await self.send({'type': 'widget', 'chat_id': self._chat_id, 'key': evt.get('widgetKey') or '',
                             'lines': evt.get('widgetLines') or None,
                             'placement': evt.get('widgetPlacement') or 'aboveEditor'})

    async def responder_confirm(self, approved: bool):
        if self._builtin_confirm is not None and not self._builtin_confirm.done():
            self._builtin_confirm.set_result(bool(approved))
            return
        if self._confirm_id is None:
            return
        await self._proceso_actual().enviar({'type': 'extension_ui_response', 'id': self._confirm_id,
                                    'confirmed': bool(approved)})
        self._confirm_id = None

    async def responder_dialogo(self, dialog_id=None, value=_DIALOG_VALUE_MISSING):
        if value is _DIALOG_VALUE_MISSING:
            value = dialog_id
            dialog_id = self._dialog_id
        if self._dialog_future is None or self._dialog_future.done():
            return
        if dialog_id is not None and str(dialog_id) != str(self._dialog_id):
            return
        self._dialog_future.set_result(value)

    async def cerrar_interacciones(self):
        if self._dialog_future is not None and not self._dialog_future.done():
            self._dialog_future.set_result(None)
        if self._builtin_confirm is not None and not self._builtin_confirm.done():
            self._builtin_confirm.set_result(False)
        if self._confirm_id is not None:
            confirm_id = self._confirm_id
            self._confirm_id = None
            try:
                await self._proceso_actual().enviar({
                    'type': 'extension_ui_response', 'id': confirm_id, 'confirmed': False,
                })
            except Exception as exc:
                log.debug('cancelación de confirmación al desconectar: %s', exc)

    async def _pedir_confirmacion(self, nombre: str, mensaje: str, riesgo: str = 'medium') -> bool:
        mode = await self._approval_mode()
        if mode != 'ask':
            return mode == 'allow'
        fut = asyncio.get_running_loop().create_future()
        self._builtin_confirm = fut
        await self.send({'type': 'confirm_request', 'name': nombre, 'command': mensaje, 'risk': riesgo})
        try:
            return await asyncio.wait_for(fut, 30)
        except asyncio.TimeoutError:
            return False
        finally:
            self._builtin_confirm = None

    async def _approval_mode(self) -> str:
        """Pi y las tools Aurora obedecen el mismo ajuste persistido por usuario."""
        from db.auth import usuario_id_for_token
        from mcp.approvals import get_approval_mode
        usuario_id = await usuario_id_for_token(self.aurora_token)
        return await get_approval_mode(usuario_id)


    async def manejar_chat(self, msg: dict):
        self._chat_id = msg.get('chat_id')
        clave = _clave(self._chat_id)
        lock = _lock_de(clave)
        if lock.locked():
            await self.send({'type': 'error', 'message': 'pi ocupado: ya hay un chat en curso en este lane'})
            return
        proceso = self._proceso_actual()
        async with lock:
            _bridges_activos[clave] = self
            try:
                await proceso.ensure()
                session_load = await _asegurar_sesion(proceso, msg.get('chat_id'))
                nueva = session_load['new']

                retry = msg.get('retry') if isinstance(msg.get('retry'), dict) else None
                if retry is not None:
                    await self._preparar_regeneracion(
                        proceso, msg.get('chat_id'), retry.get('userEntryId')
                    )
                    nueva = False

                selected_model = await self._fijar_modelo(proceso, msg.get('model'))

                turn_parent = await self._session_context(proceso)
                aurora_session_id = ''
                if (selected_model or {}).get('provider') == 'aurora':
                    cloud_endpoint = msg.get('cloud_endpoint')
                    if not isinstance(cloud_endpoint, dict):
                        raise RuntimeError(
                            'El modelo Aurora Cloud necesita una sesión del proveedor en '
                            'AI Chat (iframe embebido o pestaña con tabId exacto).'
                        )
                    expected_provider = str((selected_model or {}).get('id') or '').lower()
                    endpoint_provider = str(
                        cloud_endpoint.get('providerId')
                        or cloud_endpoint.get('provider') or ''
                    ).lower()
                    if endpoint_provider != expected_provider:
                        raise RuntimeError(
                            f'El modelo {expected_provider} no coincide con el iframe '
                            f'{endpoint_provider or "sin proveedor"}.'
                        )
                    _surface = str(cloud_endpoint.get('surface') or 'assistant-cloud').lower()
                    if _surface not in ('assistant-cloud', 'tab'):
                        raise RuntimeError(f'surface RPC no soportado: {_surface}')
                    if _surface == 'tab' and not isinstance(cloud_endpoint.get('tabId'), int):
                        raise RuntimeError('La sesión de pestaña necesita un tabId numérico exacto.')
                    from llm.cloud_shim import bind_pi_session
                    aurora_session_id = str(turn_parent.get('sessionId') or '')
                    await bind_pi_session(
                        aurora_session_id,
                        cloud_endpoint,
                        usuario_id=getattr(self.socket.state, 'usuario_id', None),
                    )
                    # La compactación nativa de Pi queda ACTIVA: el shim
                    # intercepta el side-task de resumen y devuelve una cápsula
                    # lean determinística (nunca manda el transcript al LLM web).
                    # Ver llm.cloud_shim._local_summary_completion.
                await self.send({
                    'type': 'pi_turn_context',
                    'parentEntryId': turn_parent.get('leafId'),
                    'sessionId': turn_parent.get('sessionId'),
                    'sessionPath': turn_parent.get('sessionPath'),
                    'recovery': session_load.get('recovery'),
                })

                texto, imagenes = _extraer_contenido(msg.get('message'))
                if texto.startswith('!'):
                    exclude = texto.startswith('!!')
                    command = texto[2 if exclude else 1:].strip()
                    if not command:
                        raise RuntimeError('Escribe un comando después de ! o !!')
                    data = await self._ejecutar_bash(proceso, command, exclude)
                    await self.send({'type': 'command_result', 'command': 'bash', 'interactive': False,
                                     'data': {'texto': data.get('output') or f"Código de salida: {data.get('exitCode')}",
                                              'refreshHistory': True, 'exitCode': data.get('exitCode'),
                                              'cancelled': data.get('cancelled'), 'truncated': data.get('truncated'),
                                              'fullOutputPath': data.get('fullOutputPath')}})
                    await self._enviar_session_snapshot(proceso)
                    await self.send({'type': 'done'})
                    return
                system = (msg.get('system') or '').strip()
                es_comando = texto.lstrip().startswith('/')
                if system and not es_comando and (msg.get('pure_system') or nueva):
                    texto = f'[Instrucciones del sistema]\n{system}\n\n{texto}'

                if es_comando:
                    nombre, _, arg = texto.lstrip()[1:].partition(' ')
                    if nombre in _BUILTINS:
                        await self._builtin(proceso, nombre, arg.strip(), msg.get('chat_id'))
                        await self.send({'type': 'done'})
                        return

                cmd = {'type': 'prompt', 'message': texto}
                if imagenes:
                    cmd['images'] = imagenes

                self.fin.clear()
                self.inicio.clear()
                resp = await proceso.pedir(cmd)
                if not resp.get('success'):
                    await self.send({'type': 'error', 'message': resp.get('error') or 'pi rechazó el prompt'})
                    await self.send({'type': 'done'})
                    return
                if es_comando:
                    try:
                        await asyncio.wait_for(self.inicio.wait(), 3)
                    except asyncio.TimeoutError:
                        await self.send({'type': 'done'})
                        return
                await self.fin.wait()
                if aurora_session_id:
                    try:
                        from llm.cloud_shim import sync_thread_name
                        await sync_thread_name(aurora_session_id, proceso.pedir)
                    except Exception:
                        log.debug('sync_thread_name falló', exc_info=True)
                await self._enviar_session_snapshot(proceso)
                await self._cerrar_turno_ui()
            except asyncio.CancelledError:
                try:
                    await asyncio.wait_for(proceso.enviar({'type': 'abort'}), 5)
                except Exception:
                    pass
                raise
            except Exception as exc:
                log.exception('error en chat pi')
                await self.send({'type': 'error', 'message': str(exc)})
                await self.send({'type': 'done'})
            finally:
                _bridges_activos.pop(clave, None)

    async def cancelar(self):
        if getattr(self, '_auth_active', False):
            if self._dialog_future is not None and not self._dialog_future.done():
                await self.send({'type': 'dialog_closed', 'id': self._dialog_id})
                self._dialog_future.set_result(None)
            await self._proceso_actual().pedir({'type': 'prompt', 'message': '/aurora-session-control {"action":"auth-cancel"}'}, timeout=10)
            return
        if self._bash_active:
            await self._proceso_actual().pedir({'type': 'abort_bash'}, timeout=10)
            return
        if self._auto_retry_active:
            try:
                response = await self._proceso_actual().pedir({'type': 'abort_retry'}, timeout=10)
                if not response.get('success'):
                    raise RuntimeError(response.get('error') or 'Pi rechazó cancelar el reintento')
            finally:
                self._auto_retry_active = False
            await self.send({'type': 'done', 'cancelled': True})
            self.fin.set()
            return
        try:
            await self._proceso_actual().pedir({'type': 'abort'}, timeout=10)
        except Exception as exc:
            log.warning('abort pi: %s', exc)
        await asyncio.sleep(2)
        if not self.fin.is_set():
            await self.send({'type': 'done', 'cancelled': True})
            self.fin.set()

    async def enviar_steer(self, msg: dict):
        if self._bash_active:
            await self.send({'type': 'pi_notification', 'level': 'warning', 'message': 'Espera a que termine el comando de shell.'})
            return
        texto, imagenes = _extraer_contenido(msg.get('message'))
        cmd = {'type': 'steer', 'message': texto}
        if imagenes:
            cmd['images'] = imagenes
        try:
            resp = await self._proceso_actual().pedir(cmd)
            if not resp.get('success'):
                await self.send({'type': 'error', 'message': resp.get('error') or 'no se pudo encolar el mensaje'})
        except Exception as exc:
            await self.send({'type': 'error', 'message': f'error al encolar: {exc}'})

    async def manejar_cola(self, msg):
        operation = msg.get('operation')
        if operation not in ('steer', 'follow_up', 'clear_queue'):
            raise ValueError('Operación de cola no válida')
        chat_id = msg.get('chat_id')
        if chat_id is None:
            raise ValueError('Falta la conversación de la cola')
        proceso = self._proceso_para(chat_id)
        lock = _lock_de(_clave(chat_id))
        if not lock.locked():
            async with lock:
                await proceso.ensure()
                await _asegurar_sesion(proceso, chat_id)
        if self._bash_active and _clave(chat_id) == _clave(self._chat_id):
            raise RuntimeError('Espera a que termine el comando de shell')
        command = {'type': operation}
        if operation != 'clear_queue':
            text, images = _extraer_contenido(msg.get('message'))
            if not text.strip() and not images:
                raise ValueError('El mensaje está vacío')
            command['message'] = text
            if images:
                command['images'] = images
        result = await proceso.pedir(command)
        if not result.get('success'):
            raise RuntimeError(result.get('error') or 'Pi rechazó la operación de cola')
        return result.get('data') or {}

    async def _fijar_modelo(self, proceso: PiProceso, model_id):
        """Select by provider+id when available and return the concrete model.

        Model ids are not globally unique (for example native DeepSeek and the
        Aurora iframe model are both named deepseek), so comparing only id can
        silently leave Pi on the wrong transport.
        """
        if not model_id:
            return None
        selector = str(model_id)
        wanted_provider, wanted_id = (selector.split('::', 1)
                                      if '::' in selector else (None, selector))
        # Los modos experimentales mantienen a Pi como dueño de la sesión y
        # de las visuales, pero enrutan el modelo local por el fake RPC textual
        # de Aurora. La UI sigue mostrando/guardando el modelo local original.
        if wanted_provider in _LOCAL_MODEL_PROVIDERS:
            from db.auth import usuario_id_for_token
            from tool_protocol import get_tool_format
            user_id = await usuario_id_for_token(self.aurora_token)
            tool_format = await get_tool_format(user_id, 'local')
            if tool_format in ('json', 'xml'):
                wanted_provider = f'aurora-local-{tool_format}'
        try:
            estado = await proceso.pedir({'type': 'get_state'})
            actual = ((estado.get('data') or {}).get('model') or {})
            if (actual.get('id') == wanted_id
                    and (wanted_provider is None or actual.get('provider') == wanted_provider)):
                return actual
            resp = await proceso.pedir({'type': 'get_available_models'})
            for m in (resp.get('data') or {}).get('models') or []:
                if (m.get('id') == wanted_id
                        and (wanted_provider is None or m.get('provider') == wanted_provider)):
                    resp_set = await proceso.pedir({'type': 'set_model', 'provider': m.get('provider'),
                                                    'modelId': m.get('id')})
                    if not resp_set.get('success'):
                        raise RuntimeError(
                            f"set_model {selector} falló: {resp_set.get('error') or 'sin detalle'}"
                        )
                    return m
            raise RuntimeError(f'modelo no disponible: {selector}')
        except Exception as exc:
            log.warning('set_model %s: %s', model_id, exc)
            raise

    async def manejar_models(self):
        try:
            resp = await self._proceso_actual().pedir({'type': 'get_available_models'})
            models = [
                {'id': f"{m.get('provider')}::{m.get('id')}",
                 'model_id': m.get('id'), 'name': m.get('name') or m.get('id'),
                 'provider': m.get('provider'), 'provider_id': m.get('provider'),
                 'input': list(m.get('input') or ['text']),
                 'vision': 'image' in (m.get('input') or [])}
                for m in (resp.get('data') or {}).get('models') or []
                if not str(m.get('provider') or '').startswith('aurora-local-')
            ]
        except Exception as exc:
            log.warning('get_available_models: %s', exc)
            models = []
        await self.send({'type': 'models', 'models': models})

    async def _control_sesion(self, proceso, action, **options):
        request_id = str(time.monotonic_ns())
        self._session_control_result = None
        command = {'action': action, 'requestId': request_id, **options}
        timeout = 330 if action == 'auth' else 600 if action == 'resources' and options.get('package') else 180
        # El evento setStatus con la respuesta viaja por stdout del proceso Pi y
        # `_hacer_on_event` lo entrega al bridge activo de la lane. `manejar_chat`
        # registra el suyo, pero historial_sesion / auditar_sesion / vincular
        # llaman a _control_sesion sin registrarse: sin esto, el evento se
        # descarta en _hacer_on_event (bridge=None) y _session_control_result
        # queda en None -> "Pi no confirmó la operación". Se registra acá, en el
        # punto común, y se preserva cualquier bridge previo (p.ej. un chat en
        # curso) para no pisarlo.
        clave = _clave(self._chat_id)
        anterior = _bridges_activos.get(clave)
        if anterior is None:
            _bridges_activos[clave] = self
        try:
            result = await proceso.pedir({'type': 'prompt', 'message': '/aurora-session-control ' + json.dumps(command)}, timeout=timeout)
        finally:
            if anterior is None and _bridges_activos.get(clave) is self:
                _bridges_activos.pop(clave, None)
        if action == 'reload' and result.get('success'):
            return {}
        control = self._session_control_result or {}
        if not result.get('success') or control.get('requestId') != request_id:
            raise RuntimeError(result.get('error') or 'Pi no confirmó la operación')
        if control.get('error') or (control.get('cancelled') and action != 'tree'):
            raise RuntimeError(control.get('error') or 'Operación cancelada por Pi')
        return control

    async def _persistir_sesion_vacia(self, proceso, ruta):
        if ruta and not pathlib.Path(ruta).is_file():
            await self._control_sesion(proceso, 'export', outputPath=ruta)
            # Reabrir el export oficial deja a SessionManager en modo append;
            # no escribir manualmente JSONL ni inventar mensajes assistant.
            response = await proceso.pedir({'type': 'switch_session', 'sessionPath': ruta})
            if not response.get('success') or (response.get('data') or {}).get('cancelled'):
                raise RuntimeError(response.get('error') or 'Pi canceló la apertura de la sesión guardada')

    async def _builtin(self, proceso: PiProceso, nombre: str, arg: str, chat_id):
        async def avisar(texto):
            await self.send({'type': 'command_result', 'command': nombre,
                             'interactive': False, 'data': {'texto': texto}})

        async def responder(data, interactive=False):
            await self.send({'type': 'command_result', 'command': nombre,
                             'interactive': interactive, 'data': data})

        try:
            if nombre == 'new':
                resp_new = await proceso.pedir({'type': 'new_session'})
                if not resp_new.get('success'):
                    raise RuntimeError(resp_new.get('error') or 'Pi no pudo crear la sesión')
                if (resp_new.get('data') or {}).get('cancelled'):
                    await avisar('Cancelado (una extensión bloqueó el cambio de sesión).')
                    return
                estado = await proceso.pedir({'type': 'get_state'})
                ruta = (estado.get('data') or {}).get('sessionFile')
                await self._persistir_sesion_vacia(proceso, ruta)
                if chat_id is not None and ruta:
                    mapa = _cargar_mapa()
                    mapa[str(chat_id)] = ruta
                    _guardar_mapa(mapa)
                    _sesiones_cargadas[_clave(chat_id)] = (proceso.generacion, str(chat_id))
                await avisar('🌱 Sesión nueva — contexto limpio')

            elif nombre == 'compact':
                await avisar('🗜️ Compactando contexto…')
                cmd_compact = {'type': 'compact'}
                if arg:
                    cmd_compact['customInstructions'] = arg
                resp = await proceso.pedir(cmd_compact, timeout=180)
                if not resp.get('success') and resp.get('error') == 'Compaction cancelled':
                    await avisar('Compactación cancelada; se conserva el contexto anterior.')
                elif not resp.get('success'):
                    await avisar(f'✗ No se compactó: {resp.get("error") or "error desconocido"}')
                else:
                    data_compact = resp.get('data') or {}
                    antes = data_compact.get('tokensBefore')
                    despues = data_compact.get('estimatedTokensAfter')
                    resumen = str(data_compact.get('summary') or '').strip()
                    detalle = f' ({antes}→{despues} tokens estimados)' if antes is not None and despues is not None else ''
                    texto = f'✔ Compactado{detalle}'
                    if resumen:
                        texto += f'\n\n{resumen[:500]}'
                    await responder({'texto': texto, 'refreshHistory': True})

            elif nombre == 'model':
                refresh = None
                if arg in ('--refresh', '--refresh-current'):
                    refresh = await self._control_sesion(proceso, 'refresh-models', currentOnly=arg == '--refresh-current')
                    arg = ''
                make_default = arg.startswith('--default ')
                if make_default:
                    arg = arg[len('--default '):].strip()
                resp = await proceso.pedir({'type': 'get_available_models'})
                modelos = (resp.get('data') or {}).get('models') or []
                if arg:
                    provider, sep, model_id = arg.partition('::')
                    matches = [m for m in modelos if m.get('id') == (model_id if sep else arg)
                               and (not sep or m.get('provider') == provider)]
                    m = matches[0] if len(matches) == 1 else None
                    if m:
                        resp_set = await proceso.pedir({'type': 'set_model', 'provider': m.get('provider'), 'modelId': m.get('id')})
                        if not resp_set.get('success'):
                            await avisar(f'✗ No se pudo fijar el modelo: {resp_set.get("error") or "error desconocido"}')
                        else:
                            if make_default:
                                await self._control_sesion(proceso, 'default-model', provider=m.get('provider'), modelId=m.get('id'))
                            await responder({'texto': f"✔ Modelo: {m.get('provider')}/{m.get('id')}",
                                             'modelo': f"{m.get('provider')}::{m.get('id')}"})
                        return
                    modelos = [m for m in modelos if arg.lower() in f"{m.get('provider')}::{m.get('id')}".lower()]
                estado = await proceso.pedir({'type': 'get_state'})
                actual = (estado.get('data') or {}).get('model') or {}
                model_config = await self._control_sesion(proceso, 'model-config')
                favoritos = set(model_config.get('selected') or []) if model_config.get('patterns') is not None else set()
                from .interfaz import leer_interfaz
                preferences = await leer_interfaz()
                await responder({
                    'actual': f"{actual.get('provider')}::{actual.get('id')}",
                    'predeterminado': preferences.get('defaultModel'),
                    'refresh': refresh,
                    'modelos': [
                        {'id': f"{m.get('provider')}::{m.get('id')}", 'provider': m.get('provider'),
                         'favorito': f"{m.get('provider')}/{m.get('id')}" in favoritos,
                         'name': m.get('name') or m.get('id'), 'contextWindow': m.get('contextWindow'),
                         'maxTokens': m.get('maxTokens'), 'reasoning': m.get('reasoning'), 'input': m.get('input') or []}
                        for m in modelos
                    ],
                }, interactive=True)

            elif nombre == 'thinking':
                available = await proceso.pedir({'type': 'get_available_thinking_levels'})
                if not available.get('success'):
                    raise RuntimeError(available.get('error') or 'Pi no pudo consultar los niveles')
                levels = (available.get('data') or {}).get('levels') or []
                if arg == 'cycle':
                    state = (await proceso.pedir({'type': 'get_state'})).get('data') or {}
                    current = state.get('thinkingLevel')
                    arg = levels[(levels.index(current) + 1) % len(levels)] if current in levels else (levels[0] if levels else '')
                if arg:
                    if arg not in levels:
                        await avisar('Nivel no disponible. Opciones: ' + ', '.join(levels))
                        return
                    result = await proceso.pedir({'type': 'set_thinking_level', 'level': arg})
                    if not result.get('success'):
                        raise RuntimeError(result.get('error') or 'Pi no pudo cambiar el nivel')
                state = (await proceso.pedir({'type': 'get_state'})).get('data') or {}
                await responder({'thinkingActual': state.get('thinkingLevel'), 'niveles': levels,
                                 'opciones': []}, interactive=True)

            elif nombre == 'settings':
                available = await proceso.pedir({'type': 'get_available_thinking_levels'})
                if not available.get('success'):
                    raise RuntimeError(available.get('error') or 'Pi no pudo consultar los niveles')
                niveles = (available.get('data') or {}).get('levels') or []
                if ':' in arg:
                    clave, _, valor = arg.partition(':')
                    runtime = {
                        'autocompact': ('set_auto_compaction', 'enabled', ['true', 'false']),
                        'steering': ('set_steering_mode', 'mode', ['one-at-a-time', 'all']),
                        'followup': ('set_follow_up_mode', 'mode', ['one-at-a-time', 'all']),
                    }
                    if clave in runtime:
                        command, field, values = runtime[clave]
                        if valor not in values:
                            raise ValueError('Valor de configuración no admitido')
                        response = await proceso.pedir({'type': command, field: valor == 'true' if field == 'enabled' else valor})
                        if not response.get('success'):
                            raise RuntimeError(response.get('error') or 'Pi rechazó la configuración')
                    else:
                        await self._control_sesion(proceso, 'preferences', change={'id': clave, 'value': valor})
                        await self._control_sesion(proceso, 'reload')
                elif arg:
                    if arg not in niveles:
                        raise ValueError('Nivel no admitido por el modelo activo')
                    response = await proceso.pedir({'type': 'set_thinking_level', 'level': arg})
                    if not response.get('success'):
                        raise RuntimeError(response.get('error') or 'Pi rechazó el razonamiento')
                state = (await proceso.pedir({'type': 'get_state'})).get('data') or {}
                preferences = await self._control_sesion(proceso, 'preferences')
                options = [
                    {'id': 'autocompact', 'label': 'Auto-compact', 'actual': str(state.get('autoCompactionEnabled', True)).lower(), 'valores': ['true', 'false']},
                    {'id': 'steering', 'label': 'Steering mode', 'actual': state.get('steeringMode') or 'one-at-a-time', 'valores': ['one-at-a-time', 'all']},
                    {'id': 'followup', 'label': 'Follow-up mode', 'actual': state.get('followUpMode') or 'one-at-a-time', 'valores': ['one-at-a-time', 'all']},
                ] + preferences['options']
                await responder({'thinkingActual': state.get('thinkingLevel'), 'niveles': niveles, 'opciones': options}, interactive=True)

            elif nombre == 'name':
                if not arg:
                    estado = await proceso.pedir({'type': 'get_state'})
                    actual = (estado.get('data') or {}).get('sessionName')
                    if actual:
                        await avisar(f'Nombre de sesión: {actual}')
                    else:
                        await avisar('Uso: /name <nombre>')
                else:
                    result = await proceso.pedir({'type': 'set_session_name', 'name': arg})
                    if not result.get('success'):
                        raise RuntimeError(result.get('error') or 'Pi no pudo cambiar el nombre')
                    await responder({'texto': f'✔ Sesión: "{arg}"', 'sessionName': arg})

            elif nombre == 'session':
                resp = await proceso.pedir({'type': 'get_session_stats'})
                data = resp.get('data') or {}
                lineas = []
                for k, v in data.items():
                    if isinstance(v, dict):
                        lineas.append(f'{k}: ' + ', '.join(f'{kk}={vv}' for kk, vv in v.items()))
                    elif not isinstance(v, list):
                        lineas.append(f'{k}: {v}')
                await avisar('Sesión pi:\n' + '\n'.join(lineas[:16]))

            elif nombre == 'export':
                cmd_export = {'type': 'export_html'}
                arg_export = _quitar_comillas(arg)
                if arg_export.lower().endswith('.jsonl'):
                    result = await self._control_sesion(proceso, 'export', outputPath=arg_export)
                    await responder({'texto': f"Sesión exportada: {result['path']}", 'path': result['path']})
                    return
                if arg_export:
                    cmd_export['outputPath'] = arg_export
                resp = await proceso.pedir(cmd_export, timeout=60)
                if not resp.get('success'):
                    raise RuntimeError(resp.get('error') or 'Pi no pudo exportar la sesión')
                data = resp.get('data') or {}
                ruta = data.get('path') or data.get('file') or json.dumps(data)[:200]
                await avisar(f'📄 Exportado: {ruta}')

            elif nombre == 'scoped-models':
                sub, _, raw = arg.partition(' ')
                options = {}
                if sub == 'save':
                    payload = json.loads(raw)
                    options = payload if isinstance(payload, dict) else {'patterns': payload}
                    if set(options) - {'patterns', 'thinking'}:
                        raise ValueError('Configuración de modelos desconocida')
                elif sub == 'thinking':
                    options['thinking'] = json.loads(raw)
                elif sub not in ('', 'list'):
                    raise ValueError('Uso: /scoped-models list|save <JSON>|thinking <JSON>')
                data = await self._control_sesion(proceso, 'model-config', **options)
                if options:
                    # Pi exposes the scope as a read-only extension snapshot.
                    # Reopen this idle lane so its native runtime loads the saved
                    # scope and model defaults; never restart other chats.
                    state = (await proceso.pedir({'type': 'get_state'})).get('data') or {}
                    await self._persistir_sesion_vacia(proceso, state.get('sessionFile'))
                    await proceso.parar()
                    await proceso.ensure()
                    await _asegurar_sesion(proceso, chat_id)
                    data = await self._control_sesion(proceso, 'model-config')
                legacy = _cargar_scoped()
                catalog = [{'provider': m['provider'], 'id': m['modelId']} for m in data.get('models', [])]
                previous_selection = _normalizar_favoritos(catalog, legacy)
                data['legacySelected'] = [m['reference'] for m in data.get('models', []) if m['id'] in previous_selection]
                await responder(data, interactive=True)

            elif nombre == 'resources':
                change = None
                package = None
                if arg.startswith('--toggle '):
                    change = json.loads(arg[len('--toggle '):])
                    if not isinstance(change, dict) or set(change) != {'key', 'enabled'}:
                        raise ValueError('Cambio de recurso inválido')
                elif arg.startswith('--package '):
                    package = json.loads(arg[len('--package '):])
                    if (not isinstance(package, dict)
                            or set(package) - {'operation', 'source', 'local'}
                            or not {'operation', 'source'} <= set(package)):
                        raise ValueError('Operación de paquete inválida')
                elif arg:
                    raise ValueError('Uso: /resources [--toggle <JSON>|--package <JSON>]')
                data = await self._control_sesion(proceso, 'resources', change=change, package=package)
                await responder(data, interactive=True)

            elif nombre == 'resume':
                from .sesiones import listar_sesiones
                if arg.startswith('--scope '):
                    scope = arg[len('--scope '):].strip()
                    if scope not in ('current', 'all'):
                        raise ValueError('Alcance de sesiones inválido')
                    self._resume_scope = scope
                    arg = ''
                scope = getattr(self, '_resume_scope', 'current')
                async def list_scope(**kwargs):
                    return await listar_sesiones(scope=scope, **kwargs)
                if arg == '--trash' or arg.startswith('--restore '):
                    restored = None
                    if arg.startswith('--restore '):
                        from .sesiones import restaurar_sesion
                        change = json.loads(arg[len('--restore '):])
                        restored = await restaurar_sesion(change.get('path'), scope=scope)
                    state = (await proceso.pedir({'type': 'get_state'})).get('data') or {}
                    await responder({'sesiones': await list_scope(trash=True), 'scope': scope,
                        'actual': state.get('sessionFile'), 'trash': True, 'restoredPath': restored}, interactive=True)
                    return
                if arg.startswith('--search '):
                    search = json.loads(arg[len('--search '):])
                    if not isinstance(search, dict):
                        raise ValueError('Búsqueda de sesiones inválida')
                    results = await list_scope(search=search)
                    state = (await proceso.pedir({'type': 'get_state'})).get('data') or {}
                    await responder({'sesiones': results, 'actual': state.get('sessionFile'),
                        'scope': scope, 'nativeSearch': search.get('query', ''), 'searchSort': search.get('sort', 'relevance')}, interactive=True)
                    return
                sesiones = await list_scope()
                if arg.startswith('--delete '):
                    change = json.loads(arg[len('--delete '):])
                    selected = next((session for session in sesiones if session['path'] == change.get('path')), None)
                    if not selected:
                        raise ValueError('La sesión no pertenece al alcance seleccionado')
                    trash_path = await self._archivar_sesion(proceso, selected['path'], chat_id)
                    state = (await proceso.pedir({'type': 'get_state'})).get('data') or {}
                    await responder({'sesiones': await list_scope(), 'actual': state.get('sessionFile'), 'scope': scope,
                        'texto': 'Sesión movida a la papelera de Aurora.', 'trashPath': trash_path}, interactive=True)
                    return
                if arg.startswith('--rename '):
                    change = json.loads(arg[len('--rename '):])
                    selected = next((session for session in sesiones if session['path'] == change.get('path')), None)
                    if not selected:
                        raise ValueError('La sesión no pertenece al workspace actual')
                    linked = await self.renombrar_guardada(proceso, selected['path'], change.get('name'), chat_id)
                    state = (await proceso.pedir({'type': 'get_state'})).get('data') or {}
                    await responder({'sesiones': await list_scope(), 'actual': state.get('sessionFile'), 'scope': scope,
                                     'renamedChatIds': linked, 'renamedSessionName': change['name'].strip()}, interactive=True)
                    return
                if not arg:
                    estado = await proceso.pedir({'type': 'get_state'})
                    await responder({'sesiones': sesiones, 'scope': scope,
                                     'actual': (estado.get('data') or {}).get('sessionFile')}, interactive=True)
                else:
                    seleccion = next((s for s in sesiones if s['path'] == _quitar_comillas(arg)
                                      or s['id'] == arg), None)
                    if not seleccion:
                        await avisar('Sesión no encontrada en el workspace de Pi.')
                        return
                    resp = await proceso.pedir({'type': 'switch_session', 'sessionPath': seleccion['path']})
                    if not resp.get('success') or (resp.get('data') or {}).get('cancelled'):
                        await avisar(resp.get('error') or 'Cambio de sesión cancelado por Pi.')
                        return
                    _sesiones_cargadas.pop(_clave(chat_id), None)
                    await responder({'sessionPath': seleccion['path'],
                                     'chatId': next((cid for cid, path in _cargar_mapa().items()
                                                     if path == seleccion['path']), None),
                                     'sessionName': seleccion.get('name') or seleccion.get('firstMessage', '')[:60],
                                     'texto': 'Sesión Pi restaurada.'})

            elif nombre == 'tree':
                if arg.startswith('--label '):
                    target, _, raw_label = arg[len('--label '):].partition(' ')
                    label = json.loads(raw_label)
                    if not isinstance(label, str):
                        raise ValueError('La etiqueta debe ser texto')
                    await self._control_sesion(proceso, 'label', targetId=target, label=label)
                    arg = ''
                filter_arg = arg.removeprefix('--filter ') if arg.startswith('--filter ') else None
                if arg and filter_arg is None:
                    if arg.startswith('--navigate '):
                        navigation = json.loads(arg[len('--navigate '):])
                        if not isinstance(navigation, dict) or not isinstance(navigation.get('targetId'), str):
                            raise ValueError('Falta la entrada del árbol')
                        if not isinstance(navigation.get('summarize', False), bool):
                            raise ValueError('La opción de resumen debe ser booleana')
                        if navigation.get('customInstructions') is not None and not isinstance(navigation['customInstructions'], str):
                            raise ValueError('Las instrucciones deben ser texto')
                        target = navigation['targetId']
                    else:
                        target, _, option = arg.partition(' ')
                        navigation = {'summarize': option == '--summarize'}
                    entries = await proceso.pedir({'type': 'get_entries'})
                    if not entries.get('success') or not any(e.get('id') == target for e in (entries.get('data') or {}).get('entries', [])):
                        raise RuntimeError('Entrada no encontrada en la sesión activa')
                    outcome = await self._control_sesion(proceso, 'tree', targetId=target,
                        summarize=navigation.get('summarize', False), customInstructions=navigation.get('customInstructions'))
                    if outcome.get('cancelled') or outcome.get('aborted'):
                        await responder({'texto': 'Cambio de rama cancelado; se conserva la posición actual.'})
                        return
                    entry = next(e for e in (entries.get('data') or {}).get('entries', []) if e.get('id') == target)
                    message = entry.get('message') or {}
                    prefill = _texto_de_contenido(message.get('content')) if message.get('role') == 'user' else ''
                    await responder({'texto': 'Posición del árbol restaurada en la misma sesión Pi.',
                                     'refreshHistory': True, 'prefill': prefill})
                    return
                resp = await proceso.pedir({'type': 'get_tree'})
                data = resp.get('data') or {}
                filtro = _leer_anidado(_cargar_settings(), ('treeFilterMode',), 'default')
                if filter_arg is not None:
                    filtro = filter_arg
                if filtro not in ('default', 'no-tools', 'user-only', 'labeled-only', 'all'):
                    filtro = 'default'
                nodos = _arbol_a_nodos(data.get('tree') or [], data.get('leafId'), filtro)
                await responder({'nodos': nodos, 'leafId': data.get('leafId'), 'filtro': filtro,
                    'skipSummaryPrompt': bool(_leer_anidado(_cargar_settings(), ('branchSummary', 'skipPrompt'), False))}, interactive=True)

            elif nombre == 'trust':
                options = {}
                if arg:
                    decisions = {'yes': True, 'no': False, 'reset': None}
                    if arg not in decisions:
                        raise RuntimeError('Uso: /trust [yes|no|reset]')
                    options['decision'] = decisions[arg]
                result = await self._control_sesion(proceso, 'trust', **options)
                await responder(result, interactive=True)

            elif nombre == 'fork':
                if not arg:
                    resp = await proceso.pedir({'type': 'get_fork_messages'})
                    if not resp.get('success'):
                        await avisar(resp.get('error') or 'No se pudieron consultar los mensajes de Pi.')
                    else:
                        await responder(resp.get('data') or {'messages': []}, interactive=True)
                else:
                    resp = await proceso.pedir({'type': 'fork', 'entryId': arg})
                    data = resp.get('data') or {}
                    if not resp.get('success') or data.get('cancelled'):
                        await avisar(f'Error: {resp.get("error") or "no se pudo ramificar"}')
                    else:
                        estado = await proceso.pedir({'type': 'get_state'})
                        ruta = (estado.get('data') or {}).get('sessionFile')
                        await self._persistir_sesion_vacia(proceso, ruta)
                        _sesiones_cargadas.pop(_clave(chat_id), None)
                        await responder({
                            'sessionPath': ruta,
                            'parentChatId': chat_id,
                            'prefill': data.get('text') or '',
                            'texto': f'🌿 Ramificado desde: "{str(data.get("text") or "")[:80]}"',
                        })

            elif nombre == 'clone':
                resp = await proceso.pedir({'type': 'clone'})
                if not resp.get('success') or (resp.get('data') or {}).get('cancelled'):
                    await avisar(f'Error: {resp.get("error") or "no se pudo clonar"}')
                else:
                    estado = await proceso.pedir({'type': 'get_state'})
                    ruta = (estado.get('data') or {}).get('sessionFile')
                    await self._persistir_sesion_vacia(proceso, ruta)
                    _sesiones_cargadas.pop(_clave(chat_id), None)
                    await responder({
                        'sessionPath': ruta,
                        'parentChatId': chat_id,
                        'texto': '✔ Rama activa duplicada en una sesión nueva.',
                    })

            elif nombre == 'copy':
                resp = await proceso.pedir({'type': 'get_last_assistant_text'})
                texto_ult = (resp.get('data') or {}).get('text') or ''
                if not texto_ult:
                    await avisar('(sin mensajes de AIChat todavía)')
                else:
                    await responder({'texto': texto_ult, 'copiar': True})

            elif nombre == 'import':
                arg_import = _quitar_comillas(arg)
                if not arg_import:
                    await avisar('Uso: /import <ruta .jsonl>')
                else:
                    origen = pathlib.Path(arg_import).expanduser()
                    if not origen.exists():
                        await avisar(f'No existe: {origen}')
                    else:
                        ok = await self._pedir_confirmacion(
                            'Importar sesión',
                            f'¿Reemplazar la sesión actual con "{origen.name}"?',
                            riesgo='medium',
                        )
                        if not ok:
                            await avisar('Importación cancelada.')
                            return
                        parent_session = _leer_parent_session(origen)
                        estado_actual = await proceso.pedir({'type': 'get_state'})
                        archivo_actual = (estado_actual.get('data') or {}).get('sessionFile')
                        if not archivo_actual:
                            await avisar('Pi no expuso un sessionFile persistido para importar.')
                            return
                        destino = pathlib.Path(archivo_actual).parent / f'imported-{int(time.time())}-{origen.name}'
                        shutil.copy(origen, destino)
                        resp = await proceso.pedir({'type': 'switch_session', 'sessionPath': str(destino)})
                        if not resp.get('success') or (resp.get('data') or {}).get('cancelled'):
                            await avisar(f'Error al cargar: {resp.get("error")}')
                        else:
                            _sesiones_cargadas.pop(_clave(chat_id), None)
                            parent_chat_id = None
                            if parent_session:
                                mapa = _cargar_mapa()
                                for cid, ruta in mapa.items():
                                    if ruta == parent_session:
                                        parent_chat_id = int(cid) if cid.lstrip('-').isdigit() else cid
                                        break
                            await responder({
                                'sessionPath': str(destino),
                                'parentChatId': parent_chat_id,
                                'texto': f'✔ Sesión importada y cargada: {origen.name}',
                            })

            elif nombre == 'share':
                if not shutil.which('gh'):
                    await avisar('`gh` no está instalado — instalalo y logueate (`gh auth login`) para usar /share.')
                else:
                    resp = await proceso.pedir({'type': 'export_html'}, timeout=60)
                    ruta = (resp.get('data') or {}).get('path')
                    if not ruta:
                        await avisar('No se pudo exportar la sesión.')
                    else:
                        proc = await asyncio.create_subprocess_exec(
                            'gh', 'gist', 'create', '--public=false', ruta,
                            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
                        )
                        salida, error = await proc.communicate()
                        if proc.returncode == 0:
                            await avisar(f'🔗 {salida.decode().strip()}')
                        else:
                            await avisar(f'Error de gh: {error.decode().strip()[:300]}')

            elif nombre == 'reload':
                await self._control_sesion(proceso, 'reload')
                await avisar('Listo — extensiones, skills y prompt templates recargados.')
                await self.manejar_commands()

            elif nombre == 'hotkeys':
                from .interfaz import leer_interfaz
                await responder(await leer_interfaz(), interactive=True)

            elif nombre == 'changelog':
                path = pathlib.Path(config.PI_PACKAGE_DIR) / 'CHANGELOG.md'
                content = path.read_text(encoding='utf-8')
                version = re.escape(config.PI_VERSION)
                entry = re.search(rf'^##\s+\[?{version}\]?.*?(?=^##\s|\Z)', content, re.M | re.S)
                await avisar(entry.group(0).strip() if entry else content)

            elif nombre == 'bug':
                await avisar('El reporte /bug de Pi 1.5.0 requiere el diálogo de consentimiento del terminal nativo. Ejecuta /bug en Pi para revisar los datos antes de enviarlos; Aurora no sube información automáticamente.')

            elif nombre in ('login', 'logout'):
                auth_type = 'api_key'
                if nombre == 'login' and arg.startswith('--oauth '):
                    auth_type, arg = 'oauth', arg[len('--oauth '):]
                if arg and any(char.isspace() for char in arg):
                    raise ValueError('Selecciona el proveedor y escribe la clave en el diálogo protegido de Pi')
                data = await self._control_sesion(proceso, 'auth',
                    operation=nombre if arg else 'list', provider=arg or None, authType=auth_type)
                await responder(data, interactive=True)

            elif nombre == 'quit':
                ok = await self._pedir_confirmacion(
                    'Detener motor pi',
                    'Esto detiene el proceso Pi de esta conversación. ¿Confirmás?',
                    riesgo='high',
                )
                if ok:
                    await proceso.parar()
                    await avisar('Proceso detenido. El próximo mensaje de esta conversación lo vuelve a iniciar.')
                else:
                    await avisar('Cancelado.')

        except Exception as exc:
            await avisar(f'Error en /{nombre}: {exc}')

    async def vincular_sesion_actual(self, chat_id, session_path=None):
        # Resolver el origen ANTES de escoger el proceso del chat nuevo.
        ruta = session_path
        if not ruta:
            estado = await self._proceso_actual().pedir({'type': 'get_state'})
            ruta = (estado.get('data') or {}).get('sessionFile')
        if not ruta or not pathlib.Path(ruta).is_file():
            raise RuntimeError('La sesión Pi que se quiere vincular no existe')
        lock = _lock_de(_clave(chat_id))
        if lock.locked():
            raise RuntimeError('La sesión destino está trabajando')
        async with lock:
            self._chat_id = chat_id
            proceso = self._proceso_actual()
            await proceso.ensure()
            resp = await proceso.pedir({'type': 'switch_session', 'sessionPath': ruta})
            if not resp.get('success') or (resp.get('data') or {}).get('cancelled'):
                raise RuntimeError(resp.get('error') or 'Pi canceló el cambio de sesión')
            mapa = _cargar_mapa()
            mapa[str(chat_id)] = ruta
            _guardar_mapa(mapa)
            _sesiones_cargadas[_clave(chat_id)] = (proceso.generacion, str(chat_id))
            await self._enviar_session_snapshot(proceso)

    async def historial_sesion(self, chat_id):
        ruta = _cargar_mapa().get(str(chat_id))
        if not ruta:
            return {'ok': True, 'mapped': False}
        # Si el mapa quedó apuntando a una ruta obsoleta (missing/…), rescatar
        # por mismo basename o UUID en SESSION_DIR antes de fallar.
        if not pathlib.Path(ruta).is_file():
            recuperada = _buscar_sesion_por_basename(ruta)
            if recuperada:
                mapa = _cargar_mapa()
                mapa[str(chat_id)] = recuperada
                _guardar_mapa(mapa)
                ruta = recuperada
        proceso = self._proceso_para(chat_id)
        activa = proceso.vivo and _sesiones_cargadas.get(_clave(chat_id)) == (proceso.generacion, str(chat_id))
        # Pi no escribe una sesión vacía hasta su primera respuesta. Mientras
        # vive el proceso, get_entries sigue siendo su historial autoritativo.
        if not pathlib.Path(ruta).is_file() and not activa:
            raise RuntimeError('No se encuentra el archivo de sesión Pi; se conserva el vínculo existente')
        lock = _lock_de(_clave(chat_id))
        if lock.locked():
            raise RuntimeError('Pi está trabajando; el historial se actualizará al terminar')
        async with lock:
            self._chat_id = chat_id
            proceso = self._proceso_actual()
            await proceso.ensure()
            await _asegurar_sesion(proceso, chat_id)
            resp = await proceso.pedir({'type': 'get_entries'})
            if not resp.get('success'):
                raise RuntimeError(resp.get('error') or 'No se pudo leer la sesión Pi')
            cache = await self._control_sesion(proceso, 'cache-notices')
            return {'ok': True, 'mapped': True, **(resp.get('data') or {}),
                    **await self._session_context(proceso),
                    'cacheNotices': cache.get('notices') or [],
                    'lastAssistantEntryId': cache.get('lastAssistantEntryId')}

    async def auditar_sesion(self, chat_id):
        self._chat_id = chat_id
        lock = _lock_de(_clave(chat_id))
        if lock.locked():
            await self.send({'type': 'pi_session_audit', 'ok': False, 'error': 'Pi está generando'})
            return
        proceso = self._proceso_actual()
        async with lock:
            try:
                await proceso.ensure()
                load = await _asegurar_sesion(proceso, chat_id)
                state_1 = (await proceso.pedir({'type': 'get_state'}, timeout=10)).get('data') or {}
                messages = (await proceso.pedir({'type': 'get_messages'}, timeout=10)).get('data') or {}
                entries = (await proceso.pedir({'type': 'get_entries'}, timeout=10)).get('data') or {}
                tree = (await proceso.pedir({'type': 'get_tree'}, timeout=10)).get('data') or {}
                stats = (await proceso.pedir({'type': 'get_session_stats'}, timeout=10)).get('data') or {}
                path = state_1.get('sessionFile')
                switched = None
                state_2 = state_1
                if path:
                    switched = await proceso.pedir({'type': 'switch_session', 'sessionPath': path}, timeout=30)
                    state_2 = (await proceso.pedir({'type': 'get_state'}, timeout=10)).get('data') or {}
                entries_2 = (await proceso.pedir({'type': 'get_entries'}, timeout=10)).get('data') or {}
                result = {
                    'runtime': 'pi-rpc', 'protocolVersion': 1,
                    'piVersion': config.PI_VERSION,
                    'recovery': load.get('recovery'),
                    'sessionId': state_2.get('sessionId') or '',
                    'sessionPath': state_2.get('sessionFile') or '',
                    'messageCount': len(messages.get('messages') or []),
                    'entryCount': len(entries.get('entries') or []),
                    'treeRoots': len(tree.get('tree') or []),
                    'leafId': entries_2.get('leafId'),
                    'statsKeys': sorted(stats.keys()),
                    'switchPreservedSession': bool(
                        path and switched and switched.get('success')
                        and state_1.get('sessionId') == state_2.get('sessionId')
                        and entries.get('leafId') == entries_2.get('leafId')
                    ),
                    'commands': ['get_state', 'get_messages', 'get_entries', 'get_tree',
                                 'get_session_stats', 'switch_session'],
                }
                await self.send({'type': 'pi_session_audit', 'ok': True, 'result': result})
            except Exception as exc:
                await self.send({'type': 'pi_session_audit', 'ok': False, 'error': str(exc)})

    async def renombrar_guardada(self, proceso, path, name, chat_id):
        from .sesiones import listar_sesiones
        if not isinstance(name, str) or not name.strip():
            raise ValueError('El nombre no puede estar vacío')
        name = name.strip()
        linked = [cid for cid, session_path in _cargar_mapa().items() if session_path == path]
        async with AsyncExitStack() as stack:
            for cid in sorted(linked):
                if _clave(cid) == _clave(chat_id):
                    continue  # manejar_chat already owns this lock.
                lock = _lock_de(_clave(cid))
                if lock.locked():
                    raise RuntimeError('Esta sesión está trabajando en otro chat')
                await stack.enter_async_context(lock)
            live = list(dict.fromkeys([proceso] + [_procesos[_clave(cid)] for cid in linked if _clave(cid) in _procesos]))
            renamed = False
            for engine in live:
                if not engine.vivo:
                    continue
                state = (await engine.pedir({'type': 'get_state'})).get('data') or {}
                if state.get('sessionFile') == path:
                    result = await engine.pedir({'type': 'set_session_name', 'name': name})
                    if not result.get('success'):
                        raise RuntimeError(result.get('error') or 'Pi rechazó el nombre')
                    renamed = True
            if not renamed:
                await listar_sesiones(rename={'sessionPath': path, 'name': name}, scope=getattr(self, '_resume_scope', 'current'))
        return linked

    async def _archivar_sesion(self, proceso, path, chat_id):
        source = pathlib.Path(path)
        def linked():
            return any(pathlib.Path(p).resolve() == source.resolve() for p in _cargar_mapa().values())
        if linked():
            raise RuntimeError('Sesión vinculada a un chat de Aurora; no se puede eliminar desde el selector de Pi.')
        async with AsyncExitStack() as stack:
            for key in sorted(_procesos):
                if key == _clave(chat_id):
                    continue
                lock = _lock_de(key)
                if lock.locked():
                    raise RuntimeError('Hay un motor Pi trabajando; vuelve a intentar cuando termine.')
                await stack.enter_async_context(lock)
            for engine in dict.fromkeys([proceso, *_procesos.values()]):
                if not engine.vivo:
                    continue
                response = await engine.pedir({'type': 'get_state'})
                if not response.get('success'):
                    raise RuntimeError('No se pudo verificar la sesión activa de Pi')
                active = (response.get('data') or {}).get('sessionFile')
                if active and pathlib.Path(active).resolve() == source.resolve():
                    raise RuntimeError('No se puede eliminar una sesión cargada en Pi')
            if linked():
                raise RuntimeError('La sesión acaba de vincularse a un chat de Aurora')
            if source.is_symlink() or not source.is_file():
                raise RuntimeError('El archivo de sesión cambió; vuelve a abrir el selector')
            trash = source.parent / '.aurora-trash'
            trash.mkdir(exist_ok=True)
            destination = trash / (uuid.uuid4().hex + '_' + source.name)
            source.rename(destination)
            return str(destination)

    async def manejar_cycle_model(self, chat_id=None, direction='forward'):
        chat_id = self._chat_id if chat_id is None else chat_id
        clave = _clave(chat_id)
        lock = _lock_de(clave)
        if lock.locked():
            await self.send({'type': 'cycle_model_error', 'message': 'Espera a que Pi termine el turno actual'})
            return
        async with lock:
            previous = _bridges_activos.get(clave)
            self._chat_id = chat_id
            _bridges_activos[clave] = self
            proceso = self._proceso_para(chat_id)
            try:
                if direction not in ('forward', 'backward'):
                    raise ValueError('Dirección de ciclo inválida')
                await proceso.ensure()
                await _asegurar_sesion(proceso, chat_id)
                if direction == 'backward':
                    data = await self._control_sesion(proceso, 'cycle-backward')
                else:
                    response = await proceso.pedir({'type': 'cycle_model'})
                    if not response.get('success'):
                        raise RuntimeError(response.get('error') or 'Pi rechazó el cambio')
                    data = response.get('data') or {}
                model = data.get('model')
                if not model:
                    raise RuntimeError('Un solo modelo disponible — nada para ciclar')
                await self.send({'type': 'model_cycled', 'model': {'id': model.get('id'), 'provider': model.get('provider')}})
                await self._enviar_pi_footer(proceso=proceso)
            except Exception as exc:
                await self.send({'type': 'cycle_model_error', 'message': f'cycle_model: {exc}'})
            finally:
                if previous is None:
                    _bridges_activos.pop(clave, None)
                else:
                    _bridges_activos[clave] = previous

    async def manejar_commands(self):
        comandos = [{'name': n, 'description': d, 'source': 'builtin'} for n, d in _BUILTINS.items()]
        try:
            resp = await self._proceso_actual().pedir({'type': 'get_commands'})
            comandos += [
                {'name': c.get('name'), 'description': c.get('description') or '',
                 'source': 'template' if c.get('source') == 'prompt' else c.get('source') or '',
                 'sourceInfo': c.get('sourceInfo')}
                for c in (resp.get('data') or {}).get('commands') or []
                if c.get('name') != 'aurora-session-control'
            ]
        except Exception as exc:
            log.warning('get_commands: %s', exc)
        await self.send({'type': 'commands', 'commands': comandos})

    async def reset(self, msg: dict):
        chat_id = msg.get('chat_id')
        self._chat_id = chat_id
        proceso = self._proceso_actual()
        await proceso.pedir({'type': 'new_session'})
        _sesiones_cargadas[_clave(chat_id)] = (proceso.generacion, object())
        if chat_id is not None:
            mapa = _cargar_mapa()
            estado = await proceso.pedir({'type': 'get_state'})
            ruta = (estado.get('data') or {}).get('sessionFile')
            if ruta:
                mapa[str(chat_id)] = ruta
                _guardar_mapa(mapa)
            _sesiones_cargadas[_clave(chat_id)] = (proceso.generacion, str(chat_id))
        await self.enviar_estado('session_init')

    async def enviar_estado(self, tipo: str, chat_id=None):
        if chat_id is not None:
            self._chat_id = chat_id
        try:
            proceso = self._proceso_actual()
            await proceso.ensure()
            if chat_id is not None and not _lock_de(_clave(chat_id)).locked():
                await _asegurar_sesion(proceso, chat_id)
            resp = await proceso.pedir({'type': 'get_state'})
            data = resp.get('data') or {}
        except Exception as exc:
            log.warning('pi get_state: %s', exc)
            await self.send({
                'type': tipo,
                'session_id': '', 'session_path': '', 'session_name': 'pi',
                'runtime': 'pi-rpc', 'protocol_version': 1,
                'adapter_version': config.VERSION, 'pi_version': config.PI_VERSION,
                'capabilities': [], 'degraded': True,
                'error': f'Pi no disponible: {exc}',
            })
            return
        payload = {
            'type': tipo,
            'session_id': data.get('sessionId') or '',
            'session_path': data.get('sessionFile') or '',
            'session_name': data.get('sessionName') or 'pi',
            'runtime': 'pi-rpc',
            'protocol_version': 1,
            'adapter_version': config.VERSION,
            'pi_version': config.PI_VERSION,
            'capabilities': list(_PI_RPC_CAPABILITIES),
            'degraded': False,
            'pi_runtime': await _pi_runtime_metadata(proceso, self._forge_count),
        }
        # Enviar modelo actual a la interfaz
        modelo = data.get('model') or {}
        if modelo:
            if str(modelo.get('provider') or '').startswith('aurora-local-'):
                models_resp = await proceso.pedir({'type': 'get_available_models'}, timeout=10)
                modelo = _modelo_visible(
                    modelo, (models_resp.get('data') or {}).get('models') or [],
                )
            await self.send({'type': 'model_changed', 'model': {
                'id': modelo.get('id', ''),
                'name': modelo.get('name', ''),
                'provider': modelo.get('provider', ''),
            }})
        if tipo == 'session_init':
            payload['workspace'] = config.CWD
        await self.send(payload)
