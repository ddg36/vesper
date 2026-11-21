import secrets
import time

from litestar.connection import ASGIConnection
from litestar.exceptions import NotAuthorizedException
from litestar.handlers.base import BaseRouteHandler

from .connection import get_db
from user_paths import USER_CONFIG_DIR

# Token persistente: se guarda en archivo para no cambiar entre reinicios
_TOKEN_FILE = USER_CONFIG_DIR / 'service-token.txt'

def _get_service_token() -> str:
    """Lee el token de archivo; si no existe o está vacío, genera uno nuevo."""
    try:
        if _TOKEN_FILE.exists():
            token = _TOKEN_FILE.read_text().strip()
            if token:
                return token
    except OSError:
        pass
    # Generar nuevo token y guardarlo
    token = secrets.token_urlsafe(24)
    try:
        _TOKEN_FILE.parent.mkdir(parents=True, exist_ok=True)
        _TOKEN_FILE.write_text(token)
        _TOKEN_FILE.chmod(0o600)
    except OSError:
        pass
    return token

SERVICE_TOKEN = _get_service_token()
# El token de servicio es local y estable hasta reiniciar Aurora. Evitar una
# consulta SQLite por tool MCP sin cachear tokens revocables de usuarios.
_SERVICE_USER_CACHE: tuple[float, int] | None = None
_SERVICE_USER_CACHE_TTL = 2.0


async def usuario_id_for_token(token: str | None) -> int | None:
    """Resuelve el dueño de un canal interno sin duplicar la lógica de auth."""
    global _SERVICE_USER_CACHE
    token = str(token or "").strip()
    if not token:
        return None
    if token == SERVICE_TOKEN:
        cached = _SERVICE_USER_CACHE
        if cached is not None and time.monotonic() < cached[0]:
            return cached[1]
    db = await get_db()
    if token == SERVICE_TOKEN:
        query, params = "SELECT id FROM usuarios WHERE es_sistema = 1 LIMIT 1", ()
    else:
        query, params = "SELECT id FROM usuarios WHERE token = ?", (token,)
    async with db.execute(query, params) as cur:
        row = await cur.fetchone()
    resolved = int(row["id"]) if row else None
    if token == SERVICE_TOKEN:
        _SERVICE_USER_CACHE = ((time.monotonic() + _SERVICE_USER_CACHE_TTL, resolved)
                               if resolved is not None else None)
    return resolved


async def es_usuario_sistema(usuario_id: int | None) -> bool:
    if usuario_id is None:
        return False
    db = await get_db()
    async with db.execute("SELECT es_sistema FROM usuarios WHERE id = ?", (usuario_id,)) as cur:
        row = await cur.fetchone()
    return bool(row and row["es_sistema"])


async def usuario_activo_id() -> int | None:
    """Único operador humano de este puerto de Aurora ahora mismo (no el
    dueño del token de la request, que para llamadas MCP/servicio es
    siempre la cuenta __sistema__ sin UI propia esperando aprobaciones)."""
    db = await get_db()
    async with db.execute(
        "SELECT u.id FROM aurora_estado e "
        "JOIN usuarios u ON u.id = CAST(e.valor AS INTEGER) "
        "WHERE e.clave = 'usuario_activo_id' AND u.es_sistema = 0 LIMIT 1"
    ) as cur:
        row = await cur.fetchone()
    return int(row["id"]) if row else None

RUTAS_PUBLICAS = {
    "/",
    "/ping",
    "/health",
    "/favicon.ico",
    "/setup/status",
    "/db/usuarios/init",
    "/db/usuarios/login",
    "/db/usuarios/list",
    "/db/usuarios/activo",
}
PREFIJOS_PUBLICOS = (
    "/ui",
    # suno-fix es una extensión de Chrome aparte, sin token de Aurora (antes
    # hablaba con el proceso Labs :7780, que no tenía auth). No toca código
    # real, solo telemetría/estado efímero de audio -- se mantiene pública.
    "/labs/suno",
)


def _extraer_token(connection: ASGIConnection) -> str:
    auth = connection.headers.get("authorization", "")
    if auth.startswith("Bearer "):
        return auth.removeprefix("Bearer ").strip()
    return connection.query_params.get("token", "") if connection.query_params else ""


async def _validar(connection: ASGIConnection) -> None:
    if getattr(connection.state, "usuario_id", None) is not None:
        return
    token = _extraer_token(connection)
    if not token:
        raise NotAuthorizedException("Token requerido")
    usuario_id = await usuario_id_for_token(token)
    if usuario_id is None:
        raise NotAuthorizedException("Token inválido")
    connection.state.usuario_id = usuario_id


async def auth_guard(connection: ASGIConnection, _: BaseRouteHandler) -> None:
    await _validar(connection)


async def auth_guard_global(connection: ASGIConnection, _: BaseRouteHandler) -> None:
    path = connection.scope.get("path", "")
    if path in RUTAS_PUBLICAS or path.startswith(PREFIJOS_PUBLICOS):
        return
    await _validar(connection)
