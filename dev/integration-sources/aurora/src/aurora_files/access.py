import pathlib

from db.connection import get_db

from .config import BASE, STATE_ROOT, is_protected

EXTENDED_ACCESS_KEY = 'aurora_files_extended_access'


def is_inside(path, root) -> bool:
    try:
        path = pathlib.Path(path).resolve()
        root = pathlib.Path(root).resolve()
        return path == root or root in path.parents
    except Exception:
        return False


async def extended_enabled(usuario_id) -> bool:
    if usuario_id is None:
        return False
    db = await get_db()
    async with db.execute(
        "SELECT valor FROM ajustes WHERE usuario_id=? AND clave=?",
        (usuario_id, EXTENDED_ACCESS_KEY),
    ) as cur:
        row = await cur.fetchone()
    return bool(row and str(row['valor']).strip().lower() in ('1', 'true', 'si', 'sí', 'yes'))


def resolve(path_str: str) -> pathlib.Path:
    raw = str(path_str or '.').replace('\\', '/')
    candidate = pathlib.Path(raw).expanduser()
    if candidate.is_absolute():
        return candidate.resolve()
    return (BASE / raw.lstrip('/')).resolve()


async def safe(path_str: str, usuario_id) -> pathlib.Path:
    target = resolve(path_str)
    if is_inside(target, STATE_ROOT):
        raise PermissionError('El estado privado de Aurora no está disponible como archivo local')
    if is_inside(target, BASE):
        if is_protected(target):
            raise PermissionError('Ruta interna de Aurora protegida')
        return target
    if await extended_enabled(usuario_id):
        return target
    raise PermissionError(
        f'Fuera de Aurora Files (user/) -- activa "Acceso extendido" en Ajustes para salir de ahi: {path_str}'
    )


def rel(path) -> str:
    try:
        return pathlib.Path(path).resolve().relative_to(BASE).as_posix()
    except Exception:
        return str(path)
