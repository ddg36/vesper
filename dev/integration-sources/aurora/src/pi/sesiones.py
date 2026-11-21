"""Consulta las sesiones con el lector oficial de la versión instalada de Pi."""
import asyncio
import json
import pathlib
import os
import re

from . import config


async def listar_sesiones(rename=None, search=None, scope='current', trash=False) -> list:
    if scope not in ('current', 'all'):
        raise ValueError('Alcance de sesiones inválido')
    if not config.PI_PACKAGE_DIR:
        raise RuntimeError('No se encontró el paquete instalado de Pi')
    proc = await asyncio.create_subprocess_exec(
        config.RUNTIME, str(pathlib.Path(__file__).with_name('sessions.mjs')),
        str(config.PI_PACKAGE_DIR), config.CWD, config.SESSION_DIR or '',
        'trash' if trash else 'rename' if rename else 'search' if search is not None else 'list', scope,
        stdin=asyncio.subprocess.PIPE if rename or search is not None else None,
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
    )
    try:
        payload = rename if rename else search
        out, error = await asyncio.wait_for(proc.communicate(json.dumps(payload).encode() if payload is not None else None), 30)
    except BaseException:
        if proc.returncode is None:
            proc.kill()
        await proc.communicate()
        raise
    if proc.returncode:
        raise RuntimeError(error.decode('utf-8', 'replace')[:500])
    return json.loads(out)


async def restaurar_sesion(path, scope='current'):
    sessions = await listar_sesiones(scope=scope, trash=True)
    if not any(session['path'] == path for session in sessions):
        raise ValueError('La sesión no está en la papelera del alcance seleccionado')
    source = pathlib.Path(path)
    match = re.fullmatch(r'[0-9a-f]{32}_(.+\.jsonl)', source.name)
    if not match or source.parent.name != '.aurora-trash' or source.is_symlink():
        raise ValueError('Archivo de papelera inválido')
    destination = source.parent.parent / match[1]
    # Same filesystem: link is atomic and fails if the original path exists.
    # A crash before unlink leaves a recoverable duplicate, never data loss.
    try:
        os.link(source, destination, follow_symlinks=False)
    except FileExistsError:
        raise ValueError('Ya existe un archivo en la ruta original; no se sobrescribió') from None
    source.unlink()
    return str(destination)
