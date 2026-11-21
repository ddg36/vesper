"""Inventario de interfaz y preferencias efectivas del Pi instalado (solo lectura)."""
import asyncio
import json
import pathlib
from . import config

async def leer_interfaz():
    proc = await asyncio.create_subprocess_exec(
        config.RUNTIME, str(pathlib.Path(__file__).with_name('interface.mjs')),
        str(config.PI_PACKAGE_DIR), config.CWD,
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE)
    try:
        out, err = await asyncio.wait_for(proc.communicate(), 10)
    except BaseException:
        if proc.returncode is None:
            proc.kill()
        await proc.communicate()
        raise
    if proc.returncode:
        raise RuntimeError(err.decode('utf-8', 'replace')[:500])
    return json.loads(out)
