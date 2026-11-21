import mimetypes
import shutil

from litestar import get, post
from litestar.connection import Request
from litestar.response import Response

from .access import rel, safe
from .config import BASE, SKIP_DIRS, clip, is_protected


def _root_operation(target) -> bool:
    """La raíz del workspace (o la raíz del filesystem) nunca es borrable/movible.

    ``safe('.')`` es válido para listar y crear archivos, pero no debe
    convertir la operación destructiva de Files en un borrado del workspace
    entero. ``target == target.parent`` cubre POSIX/Windows roots aun cuando
    el acceso extendido esté activado.
    """
    resolved = target.resolve()
    return resolved == BASE.resolve() or resolved == resolved.parent


@get('/aurora-files/list')
async def af_list(request: Request, path: str = '.') -> dict:
    try:
        target = await safe(path, request.state.usuario_id)
    except PermissionError as e:
        return {'ok': False, 'error': str(e)}
    if not target.is_dir():
        return {'ok': False, 'error': f'No es directorio: {path}'}
    items = []
    for item in sorted(target.iterdir(), key=lambda x: x.name.lower()):
        if item.name in SKIP_DIRS or is_protected(item):
            continue
        st = item.stat()
        items.append({
            'name': item.name,
            'path': rel(item),
            'type': 'dir' if item.is_dir() else 'file',
            'size': st.st_size if item.is_file() else 0,
            'mtime': st.st_mtime,
        })
    return {'ok': True, 'path': rel(target), 'entries': items}


@get('/aurora-files/read')
async def af_read(request: Request, path: str) -> dict:
    try:
        target = await safe(path, request.state.usuario_id)
    except PermissionError as e:
        return {'ok': False, 'error': str(e)}
    if not target.is_file():
        return {'ok': False, 'error': f'No es archivo: {path}'}
    content, truncated = clip(target.read_text(encoding='utf-8', errors='replace'))
    return {'ok': True, 'path': rel(target), 'content': content, 'truncated': truncated}


@get('/aurora-files/stat')
async def af_stat(request: Request, path: str) -> dict:
    try:
        target = await safe(path, request.state.usuario_id)
    except PermissionError as e:
        return {'ok': False, 'error': str(e)}
    if not target.exists():
        return {'ok': False, 'error': f'No encontrado: {path}'}
    st = target.stat()
    return {
        'ok': True, 'path': rel(target),
        'type': 'dir' if target.is_dir() else 'file',
        'size': st.st_size, 'mtime': st.st_mtime,
    }


@post('/aurora-files/write')
async def af_write(request: Request, data: dict) -> dict:
    try:
        target = await safe(data.get('path', ''), request.state.usuario_id)
    except PermissionError as e:
        return {'ok': False, 'error': str(e)}
    content = str(data.get('content') or '')
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(content, encoding='utf-8')
    return {'ok': True, 'path': rel(target), 'bytes': len(content.encode())}


@post('/aurora-files/mkdir')
async def af_mkdir(request: Request, data: dict) -> dict:
    try:
        target = await safe(data.get('path', ''), request.state.usuario_id)
    except PermissionError as e:
        return {'ok': False, 'error': str(e)}
    target.mkdir(parents=True, exist_ok=True)
    return {'ok': True, 'path': rel(target)}


@post('/aurora-files/delete')
async def af_delete(request: Request, data: dict) -> dict:
    try:
        target = await safe(data.get('path', ''), request.state.usuario_id)
    except PermissionError as e:
        return {'ok': False, 'error': str(e)}
    if _root_operation(target):
        return {'ok': False, 'error': 'No se puede eliminar la raíz de Aurora Files'}
    if not target.exists():
        return {'ok': False, 'error': f'No encontrado: {data.get("path")}'}
    if target.is_dir():
        shutil.rmtree(target)
    else:
        target.unlink()
    return {'ok': True, 'path': rel(target)}


@post('/aurora-files/move')
async def af_move(request: Request, data: dict) -> dict:
    src_raw = data.get('from') or data.get('src')
    dst_raw = data.get('to') or data.get('dst')
    if not src_raw or not dst_raw:
        return {'ok': False, 'error': 'Faltan from/to'}
    try:
        src = await safe(src_raw, request.state.usuario_id)
        dst = await safe(dst_raw, request.state.usuario_id)
    except PermissionError as e:
        return {'ok': False, 'error': str(e)}
    if _root_operation(src):
        return {'ok': False, 'error': 'No se puede mover la raíz de Aurora Files'}
    if not src.exists():
        return {'ok': False, 'error': f'No encontrado: {src_raw}'}
    if src.is_dir() and (dst == src or src in dst.parents):
        return {'ok': False, 'error': 'No se puede mover una carpeta dentro de sí misma'}
    if dst.exists():
        return {'ok': False, 'error': f'Ya existe: {dst_raw}'}
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.move(str(src), str(dst))
    return {'ok': True, 'from': rel(src), 'to': rel(dst)}


@post('/aurora-files/rename')
async def af_rename(request: Request, data: dict) -> dict:
    try:
        target = await safe(data.get('path', ''), request.state.usuario_id)
    except PermissionError as e:
        return {'ok': False, 'error': str(e)}
    if _root_operation(target):
        return {'ok': False, 'error': 'No se puede renombrar la raíz de Aurora Files'}
    if not target.exists():
        return {'ok': False, 'error': f'No encontrado: {data.get("path")}'}
    new_name = str(data.get('new_name') or '').strip()
    if not new_name or '/' in new_name:
        return {'ok': False, 'error': 'Nombre invalido'}
    dest = target.parent / new_name
    try:
        dest_safe = await safe(rel(dest), request.state.usuario_id)
    except PermissionError as e:
        return {'ok': False, 'error': str(e)}
    if dest_safe.exists():
        return {'ok': False, 'error': f'Ya existe: {new_name}'}
    target.rename(dest_safe)
    return {'ok': True, 'path': rel(dest_safe)}


@get('/aurora-files/raw')
async def af_raw(request: Request, path: str) -> Response:
    """Sirve un archivo binario local autorizado (imágenes, etc).

    A diferencia de /aurora-files/read, que siempre decodifica a UTF-8,
    acá se devuelve el contenido crudo con el MIME inferido por nombre.
    """
    try:
        target = await safe(path, request.state.usuario_id)
    except PermissionError as e:
        return Response(content=str(e).encode(), status_code=403, media_type='text/plain')
    if not target.is_file():
        return Response(content=b'No es archivo', status_code=404, media_type='text/plain')
    media_type = mimetypes.guess_type(target.name)[0] or 'application/octet-stream'
    content = target.read_bytes()
    return Response(content=content, media_type=media_type)


AURORA_FILES_ROUTES = [af_list, af_read, af_raw, af_stat, af_write, af_mkdir, af_delete, af_move, af_rename]
