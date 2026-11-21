"""Biblioteca de música local para el módulo Musica de Aurora.

Portado de deml/music/serve.py: aquel experimento se servía a sí mismo desde
un http.server aparte. Acá vive dentro del backend real (7779) para que la
tab Musica de Aurora consuma la misma biblioteca sin abrir otro puerto.

Raíz de la música, en orden: directorio configurado a mano por el usuario
(tabla ajustes, clave musica_directorio -- ver _configured_root) y guardado
JUNTO con el SO en que se guardó; si no hay uno válido para el SO actual, cae
a env AURORA_MUSIC_DIR; si no, ~/Music; y como último fallback, la carpeta
deml/Music relativa a la raíz del proyecto.

El navegador nunca expone la ruta absoluta real de una carpeta elegida (ni
con <input webkitdirectory> ni con File System Access) -- es una limitación
de seguridad de la plataforma, no evitable. _configured_root existe porque
esa ruta sólo puede venir de que el usuario la escriba a mano una vez; guardar
el SO junto con ella evita reusar un path de Linux en Windows o viceversa.
"""
import asyncio
import json
import mimetypes
import os
import pathlib
import platform
import shutil
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import quote, unquote

try:
    from mutagen import File as MutagenFile
    from mutagen.id3 import ID3
    from mutagen.flac import Picture as FlacPicture
except Exception:  # noqa: BLE001
    MutagenFile = None
    ID3 = None
    FlacPicture = None

from litestar import delete, get, post
from litestar.connection import Request
from litestar.exceptions import HTTPException
from litestar.response import Response, Stream

from db.connection import get_db

MUSIC_EXTENSIONS = {'.mp3', '.flac', '.m4a', '.wav', '.ogg', '.opus', '.webm', '.aac'}
_AJUSTE_CLAVE = 'musica_directorio'


async def _leer_directorio_configurado() -> dict | None:
    db = await get_db()
    async with db.execute(
        "SELECT valor FROM ajustes WHERE clave=? LIMIT 1", (_AJUSTE_CLAVE,)
    ) as cur:
        row = await cur.fetchone()
    if not row or not row["valor"]:
        return None
    try:
        data = json.loads(row["valor"])
    except (TypeError, ValueError):
        return None
    if not isinstance(data, dict) or not data.get('path'):
        return None
    return data


async def _configured_root() -> pathlib.Path | None:
    data = await _leer_directorio_configurado()
    if not data:
        return None
    # SO distinto: el path es de otra máquina/formato (C:\... vs /home/...),
    # no sirve acá -- se ignora y se cae al fallback normal en vez de romper.
    if data.get('os') != platform.system():
        return None
    try:
        candidato = pathlib.Path(data['path']).expanduser().resolve()
    except (OSError, ValueError):
        return None
    return candidato if candidato.is_dir() else None


async def guardar_directorio_configurado(ruta: str) -> dict:
    candidato = pathlib.Path(ruta).expanduser().resolve()
    if not candidato.is_dir():
        raise HTTPException(status_code=400, detail=f'"{candidato}" no es una carpeta accesible en este servidor')
    valor = json.dumps({'path': str(candidato), 'os': platform.system()})
    db = await get_db()
    # Música no filtra por usuario (sin auth_guard, single-user local) -- se
    # guarda contra el usuario sistema, que la migración de arranque
    # garantiza que existe (ver _mig_usuario_sistema). usuario_id=1 a secas
    # sería frágil: la FK a usuarios(id) rompe si ese id no es el que existe.
    async with db.execute("SELECT id FROM usuarios WHERE es_sistema = 1 LIMIT 1") as cur:
        row = await cur.fetchone()
    uid = row['id'] if row else 1
    await db.execute(
        "INSERT INTO ajustes (usuario_id, clave, valor) VALUES (?,?,?) "
        "ON CONFLICT(usuario_id, clave) DO UPDATE SET valor=excluded.valor",
        (uid, _AJUSTE_CLAVE, valor),
    )
    await db.commit()
    return {'path': str(candidato), 'os': platform.system()}


def _music_root_env_fallback() -> pathlib.Path:
    env = os.environ.get('AURORA_MUSIC_DIR')
    if env:
        return pathlib.Path(env).expanduser().resolve()

    project_root = pathlib.Path(__file__).resolve().parents[2]
    candidatos = [
        pathlib.Path.home() / 'Music',
        project_root / 'deml' / 'Music',
    ]
    mejor = None
    mejor_cantidad = -1
    for candidato in candidatos:
        try:
            if not candidato.is_dir():
                continue
            cantidad = sum(1 for p in candidato.rglob('*') if p.is_file() and p.suffix.lower() in MUSIC_EXTENSIONS)
        except Exception:  # noqa: BLE001
            continue
        if cantidad > mejor_cantidad:
            mejor = candidato.resolve()
            mejor_cantidad = cantidad

    if mejor is not None:
        return mejor
    return (pathlib.Path.home() / 'Music').resolve()


# Cache de proceso: _configured_root() necesita await (consulta DB), pero la
# mayoría de las rutas de este archivo (file/tags/art/delete) son antiguas y
# síncronas en este punto -- convertirlas todas a async por esto sería un
# cambio grande para poco beneficio real. En cambio, /musica/library (el
# único endpoint que se llama "al abrir la biblioteca") refresca el cache
# antes de listar; el resto lee ese cache ya resuelto. guardar_directorio_
# configurado también lo actualiza al toque, sin esperar el próximo refresh.
_root_cache: pathlib.Path | None = None


async def _refrescar_root_cache() -> pathlib.Path:
    global _root_cache
    configurado = await _configured_root()
    _root_cache = configurado or _music_root_env_fallback()
    return _root_cache


def _music_root() -> pathlib.Path:
    global _root_cache
    if _root_cache is None:
        _root_cache = _music_root_env_fallback()
    return _root_cache


@get('/musica/config')
async def musica_config_get() -> dict:
    data = await _leer_directorio_configurado()
    aplica_os = bool(data and data.get('os') == platform.system())
    # aplica_os solo dice si el path tiene "forma" de este SO -- no si la
    # carpeta sigue existiendo (se pudo borrar, desmontar un disco externo,
    # etc). carpetaValida es la que el frontend debe usar antes de asumir
    # que puede arrancar el explorador ahí.
    existe = False
    if aplica_os:
        try:
            existe = pathlib.Path(data['path']).expanduser().resolve().is_dir()
        except (OSError, ValueError):
            existe = False
    return {
        'ok': True,
        'configurado': data,
        'aplicaEnEsteOS': aplica_os,
        'carpetaValida': aplica_os and existe,
        'osActual': platform.system(),
        'raizActual': str(await _refrescar_root_cache()),
    }


@post('/musica/config')
async def musica_config_set(data: dict) -> dict:
    ruta = str((data or {}).get('path') or '').strip()
    if not ruta:
        raise HTTPException(status_code=400, detail='path requerido')
    guardado = await guardar_directorio_configurado(ruta)
    global _root_cache
    _root_cache = pathlib.Path(guardado['path'])
    return {'ok': True, 'configurado': guardado}


def _raices_rapidas() -> list[dict]:
    """Puntos de partida para navegar -- home siempre, más lo que exista de
    unidades reales en Windows o la raíz en Linux/Mac. Server-side: acceso
    real al FS, sin depender de nada que el navegador pueda o no exponer."""
    raices = [{'nombre': 'Carpeta personal', 'path': str(pathlib.Path.home())}]
    if platform.system() == 'Windows':
        import string
        for letra in string.ascii_uppercase:
            unidad = pathlib.Path(f'{letra}:\\')
            if unidad.exists():
                raices.append({'nombre': f'Disco {letra}:', 'path': str(unidad)})
    else:
        raices.append({'nombre': 'Raíz del sistema', 'path': '/'})
    return raices


@get('/musica/browse')
async def musica_browse(path: str | None = None) -> dict:
    """Lista subcarpetas de `path` (server-side, con acceso real al FS -- no
    hay picker de navegador de por medio, ni restricción a una sola raíz).
    Sin `path`, arranca en la carpeta personal del usuario."""
    actual = pathlib.Path(path).expanduser().resolve() if path else pathlib.Path.home().resolve()
    if not actual.is_dir():
        raise HTTPException(status_code=404, detail=f'"{actual}" no es una carpeta accesible')
    try:
        entradas = sorted(
            (p for p in actual.iterdir() if p.is_dir() and not p.name.startswith('.')),
            key=lambda p: p.name.lower(),
        )
    except PermissionError:
        entradas = []
    return {
        'ok': True,
        'actual': str(actual),
        'padre': str(actual.parent) if actual.parent != actual else None,
        'carpetas': [{'nombre': p.name, 'path': str(p)} for p in entradas],
        'raicesRapidas': _raices_rapidas(),
    }


@get('/musica/library')
async def musica_library() -> dict:
    root = await _refrescar_root_cache()
    archivos = []
    if root.is_dir():
        for path in sorted(root.rglob('*')):
            if not path.is_file() or path.suffix.lower() not in MUSIC_EXTENSIONS:
                continue
            rel = path.relative_to(root).as_posix()
            parent = path.parent.relative_to(root).as_posix()
            archivos.append({
                'nombre': path.name,
                'carpeta': '' if parent == '.' else parent,
                'ext': path.suffix.lower().lstrip('.'),
                'mime': mimetypes.guess_type(path.name)[0] or 'audio/*',
                'size': path.stat().st_size,
                'url': '/musica/file/' + quote(rel, safe='/'),
            })
    return {'nombre': root.name, 'raiz': str(root), 'archivos': archivos}


_CHUNK = 512 * 1024
_COVER_NAMES = (
    'cover.jpg', 'cover.jpeg', 'cover.png',
    'folder.jpg', 'folder.jpeg', 'folder.png',
    'albumart.jpg', 'albumart.png',
    'Cover.jpg', 'Folder.jpg',
)


def _archivo_audio(root: pathlib.Path, ruta: str) -> pathlib.Path:
    """Resuelve `ruta` relativa a la raíz de música validando que esté dentro."""
    candidate = (root / ruta.lstrip('/')).resolve()
    try:
        candidate.relative_to(root)
    except ValueError as exc:
        raise HTTPException(status_code=403, detail='fuera de la biblioteca') from exc
    if not candidate.is_file() or candidate.suffix.lower() not in MUSIC_EXTENSIONS:
        raise HTTPException(status_code=404, detail='archivo no encontrado')
    return candidate


def _extraer_picture_mutagen(f):
    """Devuelve (bytes, media_type) de la carátula embebida, o (None, None)."""
    if f is None:
        return None, None
    try:
        if isinstance(f, ID3):
            for key in ('APIC:', 'APIC'):
                if key in f:
                    apic = f[key]
                    data = getattr(apic, 'data', None)
                    if not data:
                        continue
                    mime = getattr(apic, 'mime', '') or 'image/jpeg'
                    return bytes(data), mime
            return None, None
        if hasattr(f, 'pictures') and f.pictures:
            pic = f.pictures[0]
            data = getattr(pic, 'data', None) or getattr(pic, 'data', None)
            if not data:
                return None, None
            mime = getattr(pic, 'mime', '') or 'image/jpeg'
            return bytes(data), mime
        if hasattr(f, 'tags') and f.tags:
            for key in ('covr', 'APIC', 'APIC:'):
                val = f.tags.get(key)
                if val:
                    first = val[0] if isinstance(val, (list, tuple)) else val
                    data = getattr(first, 'data', None)
                    if data:
                        mime = getattr(first, 'mime', '') or 'image/jpeg'
                        return bytes(data), mime
    except Exception:  # noqa: BLE001
        pass
    return None, None


def _buscar_cover_carpeta(candidate: pathlib.Path):
    carpeta = candidate.parent
    for nombre in _COVER_NAMES:
        portada = carpeta / nombre
        if portada.is_file():
            media = mimetypes.guess_type(nombre)[0] or 'image/jpeg'
            return portada.read_bytes(), media
    return None, None


def _mutagen_tags(path: pathlib.Path) -> dict:
    if MutagenFile is None:
        return {}
    try:
        f = MutagenFile(str(path))
    except Exception:  # noqa: BLE001
        return {}
    if f is None or not hasattr(f, 'tags') or not f.tags:
        return {}
    tags = f.tags
    texto = lambda v: str(v[0]).strip() if isinstance(v, (list, tuple)) and v else (str(v).strip() if v else None)

    def get_tag(*claves):
        for clave in claves:
            try:
                valor = tags.get(clave)
            except Exception:  # noqa: BLE001
                continue
            if valor:
                return texto(valor)
        return None

    return {
        'titulo': get_tag('\xa9nam', 'TIT2', 'title'),
        'artista': get_tag('\xa9ART', 'TPE1', 'artist'),
        'album': get_tag('\xa9alb', 'TALB', 'album'),
        'genero': get_tag('\xa9gen', 'TCON', 'genre'),
        'anio': get_tag('\xa9day', 'TDRC', 'date'),
    }


@get('/musica/tags/{ruta:path}')
async def musica_tags(ruta: str) -> dict:
    root = _music_root()
    candidate = _archivo_audio(root, ruta)
    tags = _mutagen_tags(candidate)
    # `ruta` original se mantiene para que el frontend la asocie.
    return {'ok': True, 'ruta': ruta, 'tags': tags}


@post('/musica/tags/batch')
async def musica_tags_batch(data: dict) -> dict:
    """Lee tags de muchas pistas en un solo request, sin descargar audio.

    El frontend envía {rutas: [relpath,...]}. Se devuelve {rutas: {relpath: tags}}
    para asociar sin depender de ids efímeros. Se procesa en un thread para no
    bloquear el loop de Litestar mientras mutagen abre miles de archivos.
    """
    rutas = data.get('rutas') if isinstance(data, dict) else None
    if not isinstance(rutas, list) or len(rutas) > 4000:
        raise HTTPException(status_code=400, detail='rutas inválidas')
    root = _music_root()

    def leer_todos() -> dict:
        resultado = {}
        def leer_una(ruta):
            try:
                candidate = _archivo_audio(root, unquote(str(ruta)))
                return ruta, _mutagen_tags(candidate)
            except HTTPException:
                return ruta, None
        with ThreadPoolExecutor(max_workers=8) as pool:
            for ruta, tags in pool.map(leer_una, rutas):
                resultado[ruta] = tags
        return resultado

    tags = await asyncio.to_thread(leer_todos)
    return {'ok': True, 'rutas': tags}


@get('/musica/art/{ruta:path}')
async def musica_art(ruta: str) -> Response:
    root = _music_root()
    candidate = _archivo_audio(root, ruta)
    data = None
    media_type = 'image/jpeg'
    if MutagenFile is not None:
        try:
            f = MutagenFile(str(candidate))
        except Exception:  # noqa: BLE001
            f = None
        data, media_type = _extraer_picture_mutagen(f)
    if not data:
        data, media_type = _buscar_cover_carpeta(candidate)
    if not data:
        raise HTTPException(status_code=404, detail='sin carátula')
    return Response(content=data, media_type=media_type, headers={'Cache-Control': 'private, max-age=600'})


def _parse_range(header: str, size: int) -> tuple[int, int] | None:
    if not header or not header.startswith('bytes='):
        return None
    spec = header[6:].split(',')[0].strip()
    start_s, _, end_s = spec.partition('-')
    try:
        if start_s == '':
            length = int(end_s)
            start, end = max(0, size - length), size - 1
        else:
            start = int(start_s)
            end = int(end_s) if end_s else size - 1
    except ValueError:
        return None
    if start > end or start >= size:
        return None
    return start, min(end, size - 1)


@delete('/musica/file/{ruta:path}', status_code=200)
async def musica_delete_file(ruta: str) -> dict:
    root = _music_root()
    candidate = (root / ruta.lstrip('/')).resolve()
    try:
        candidate.relative_to(root)
    except ValueError as exc:
        raise HTTPException(status_code=403, detail='fuera de la biblioteca') from exc
    if not candidate.is_file() or candidate.suffix.lower() not in MUSIC_EXTENSIONS:
        raise HTTPException(status_code=404, detail='archivo no encontrado')
    try:
        candidate.unlink()
    except Exception as exc:  # noqa: BLE001
        return {'ok': False, 'ruta': ruta, 'error': str(exc)}
    return {'ok': True, 'ruta': ruta}


@get('/musica/file/{ruta:path}')
async def musica_file(ruta: str, request: Request) -> Stream:
    root = _music_root()
    # ruta viene con "/" inicial del path param; lo normalizamos contra la raíz.
    candidate = (root / ruta.lstrip('/')).resolve()
    try:
        candidate.relative_to(root)
    except ValueError:
        raise FileNotFoundError('fuera de la biblioteca')
    if not candidate.is_file() or candidate.suffix.lower() not in MUSIC_EXTENSIONS:
        raise FileNotFoundError(ruta)

    size = candidate.stat().st_size
    media_type = mimetypes.guess_type(candidate.name)[0] or 'application/octet-stream'
    rng = _parse_range(request.headers.get('range', ''), size)
    if rng is None:
        start, end, status = 0, size - 1, 200
    else:
        start, end, status = rng[0], rng[1], 206
    length = end - start + 1

    def iter_file():
        with candidate.open('rb') as fh:
            fh.seek(start)
            remaining = length
            while remaining > 0:
                chunk = fh.read(min(_CHUNK, remaining))
                if not chunk:
                    break
                remaining -= len(chunk)
                yield chunk

    headers = {
        'accept-ranges': 'bytes',
        'content-length': str(length),
        'content-disposition': f"inline; filename*=UTF-8''{quote(candidate.name, safe='')}",
    }
    if status == 206:
        headers['content-range'] = f'bytes {start}-{end}/{size}'
    return Stream(iter_file(), status_code=status, media_type=media_type, headers=headers)


@delete('/musica/folder/{ruta:path}', status_code=200)
async def musica_delete_folder(ruta: str) -> dict:
    root = _music_root()
    normalized = ruta.strip('/')
    if not normalized or normalized == '.':
        raise HTTPException(status_code=403, detail='no se puede eliminar la raíz de la biblioteca')

    candidate = (root / normalized).resolve()
    try:
        candidate.relative_to(root)
    except ValueError as exc:
        raise HTTPException(status_code=403, detail='fuera de la biblioteca') from exc

    if candidate == root:
        raise HTTPException(status_code=403, detail='no se puede eliminar la raíz de la biblioteca')
    if not candidate.is_dir():
        raise HTTPException(status_code=404, detail='carpeta no encontrada')

    try:
        shutil.rmtree(candidate)
    except Exception as exc:  # noqa: BLE001
        return {'ok': False, 'ruta': normalized, 'error': str(exc)}
    return {'ok': True, 'ruta': normalized}


def _resolver_carpeta_musica(root: pathlib.Path, ruta: str) -> pathlib.Path:
    """Resuelve una carpeta destino dentro de la biblioteca de música."""
    normalized = str(ruta or '').strip('/')
    if not normalized or normalized == '.':
        return root
    candidate = (root / normalized).resolve()
    try:
        candidate.relative_to(root)
    except ValueError as exc:
        raise HTTPException(status_code=403, detail='fuera de la biblioteca') from exc
    if not candidate.is_dir():
        raise HTTPException(status_code=404, detail='carpeta no encontrada')
    return candidate


@post('/musica/action')
async def musica_action(data: dict) -> dict:
    """Mueve o copia pistas de música a una carpeta destino.

    Body esperado: {action: 'move' | 'copy', paths: [relpath,...], destino: carpeta}.
    Las rutas se validan dentro de la biblioteca de música antes de tocar disco.
    """
    action = data.get('action') if isinstance(data, dict) else None
    paths = data.get('paths') if isinstance(data, dict) else None
    destino = data.get('destino') if isinstance(data, dict) else ''
    if action not in ('move', 'copy') or not isinstance(paths, list) or not paths:
        raise HTTPException(status_code=400, detail='acción inválida')

    root = _music_root()
    carpeta = _resolver_carpeta_musica(root, str(destino or ''))
    movidos = 0
    errores = []

    for path in paths:
        try:
            origen = _archivo_audio(root, unquote(str(path)))
        except HTTPException as exc:
            errores.append({'path': path, 'error': exc.detail})
            continue
        try:
            destino_final = carpeta / origen.name
            if action == 'move':
                shutil.move(str(origen), str(destino_final))
            else:
                shutil.copy2(str(origen), str(destino_final))
            movidos += 1
        except Exception as exc:  # noqa: BLE001
            errores.append({'path': path, 'error': str(exc)})

    return {'ok': True, 'action': action, 'movidos': movidos, 'errores': errores}


MUSICA_ROUTES = [musica_config_get, musica_config_set, musica_browse, musica_library, musica_tags, musica_tags_batch, musica_art, musica_file, musica_delete_file, musica_delete_folder, musica_action]
