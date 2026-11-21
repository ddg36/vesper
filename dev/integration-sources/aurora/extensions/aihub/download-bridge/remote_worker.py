"""Persistent SSH download worker. Runs on Linux, never on Windows.

Jobs: <root>/.aurora-downloads/<uuid>.json, .pause, .cancel
Downloads: <chosen folder>/<filename>.part until verified completion.
"""
import fcntl
import hashlib
import ipaddress
import json
import os
import pathlib
import re
import socket
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

root = pathlib.Path(sys.argv[1]).resolve(strict=True)
folder = pathlib.Path(sys.argv[2]).resolve(strict=True)
url, name, job_id = sys.argv[3:6]
jobs_dir = root / '.aurora-downloads'
state_file = jobs_dir / (job_id + '.json')
cancel_file = jobs_dir / (job_id + '.cancel')
pause_file = jobs_dir / (job_id + '.pause')
settings_file = jobs_dir / 'settings.json'
part = folder / (name + '.part')
dest = folder / name


def update(**fields):
    try:
        old = json.loads(state_file.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        old = {}
    old.update(fields, updated=time.time())
    tmp = state_file.with_suffix('.json.tmp.' + str(os.getpid()))
    tmp.write_text(json.dumps(old, ensure_ascii=False), encoding='utf-8')
    os.replace(tmp, state_file)


def download_settings():
    try:
        data = json.loads(settings_file.read_text(encoding='utf-8'))
        return {'max_concurrent':max(1,min(6,int(data.get('max_concurrent',2)))),
                'speed_limit_kib':max(0,min(20480,int(data.get('speed_limit_kib',0))))}
    except (OSError, ValueError, TypeError):
        return {'max_concurrent':2,'speed_limit_kib':0}


def stop_if_requested():
    if cancel_file.exists():
        update(status='canceled', speed=0, slot=False)
        part.unlink(missing_ok=True)
        return True
    return False


def check_url(uri):
    parsed = urllib.parse.urlparse(uri)
    if parsed.scheme != 'https' or not parsed.hostname:
        raise ValueError('Sólo se permiten descargas HTTPS')
    addresses = socket.getaddrinfo(parsed.hostname, 443, type=socket.SOCK_STREAM)
    if not addresses or any(not ipaddress.ip_address(item[4][0]).is_global for item in addresses):
        raise ValueError('Destino de red privado rechazado')


class SafeRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        check_url(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def wait_for_slot():
    """Two active jobs. Paused active streams retain slot until resumed."""
    lock_path = jobs_dir / 'queue.lock'
    while True:
        if stop_if_requested():
            return False
        while pause_file.exists():
            if stop_if_requested():
                return False
            update(status='paused', slot=False, speed=0)
            time.sleep(0.5)
        with open(lock_path, 'a+b') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            active = 0
            earlier = []
            own = json.loads(state_file.read_text(encoding='utf-8'))
            for path in jobs_dir.glob('*.json'):
                if path == state_file:
                    continue
                try:
                    job = json.loads(path.read_text(encoding='utf-8'))
                    pid = int(job.get('pid') or 0)
                    if not pid or not pathlib.Path('/proc/' + str(pid)).exists():
                        continue
                    if job.get('status') in ('downloading', 'retrying') or (job.get('status') == 'paused' and job.get('slot')):
                        active += 1
                    elif job.get('status') == 'queued':
                        earlier.append(job)
                except (ValueError, OSError):
                    pass
            my_rank = (-int(own.get('priority') or 0), float(own.get('created') or 0))
            higher_waiting = any((-int(j.get('priority') or 0), float(j.get('created') or 0)) < my_rank for j in earlier)
            if active < download_settings()['max_concurrent'] and not higher_waiting:
                update(status='downloading', slot=True, speed=0)
                return True
        update(status='queued', slot=False, speed=0)
        time.sleep(1.0)


def run():
    if folder != root and root not in folder.parents:
        raise ValueError('Carpeta fuera de la raíz configurada')
    if not name or name in ('.', '..') or '/' in name or '\\' in name:
        raise ValueError('Nombre de archivo inválido')
    if dest.exists():
        raise FileExistsError('El archivo final ya existe')
    check_url(url)
    update(status='queued', pid=os.getpid(), slot=False, speed=0, error='')
    if not wait_for_slot():
        return
    # HTTP Range supports restarting from .part when the server honors 206.
    opener = urllib.request.build_opener(SafeRedirect)
    retry_limit = 2
    attempt = 0
    while True:
        if stop_if_requested():
            return
        offset = part.stat().st_size if part.exists() else 0
        headers = {'User-Agent': 'Aurora-Download-Bridge/3.0', 'Accept-Encoding': 'identity'}
        if offset:
            headers['Range'] = 'bytes=' + str(offset) + '-'
        request = urllib.request.Request(url, headers=headers)
        try:
            with opener.open(request, timeout=40) as response:
                check_url(response.url)
                code = response.status
                if offset and code == 206:
                    content_range = response.headers.get('Content-Range', '')
                    match = re.match(r'bytes\s+(\d+)-(\d+)/(\d+|\*)', content_range)
                    if not match or int(match.group(1)) != offset:
                        raise ValueError('El servidor respondió un rango inconsistente')
                    total = int(match.group(3)) if match.group(3) != '*' else 0
                    mode = 'ab'
                elif code == 200:
                    # Server does not support resume: restart safely from zero.
                    total = int(response.headers.get('Content-Length') or 0)
                    offset = 0
                    mode = 'wb' if part.exists() else 'xb'
                else:
                    raise ValueError('Respuesta HTTP inesperada: ' + str(code))
                if name.lower().endswith(('.safetensors', '.ckpt', '.pt', '.pth')) and 'html' in response.headers.get('Content-Type','').lower():
                    raise ValueError('El servidor respondió HTML, no un modelo. Comprueba permisos o enlace directo.')
                downloaded = offset
                if total:
                    free = os.statvfs(folder)
                    available = free.f_bavail * free.f_frsize
                    if available < max(0,total-offset) + 64*1024*1024:
                        raise OSError('Espacio insuficiente en la PC para completar la descarga')
                last_at = time.monotonic()
                last_bytes = downloaded
                throttle_at = last_at
                throttle_bytes = downloaded
                last_settings_check = 0.0
                limit = 0
                update(status='downloading', downloaded=downloaded, total=total, attempt=attempt+1, resumed=offset > 0)
                with open(part, mode) as output:
                    while True:
                        if stop_if_requested():
                            return
                        if pause_file.exists():
                            update(status='paused', speed=0, slot=True)
                            while pause_file.exists():
                                if stop_if_requested():
                                    return
                                time.sleep(0.4)
                            last_at = time.monotonic()
                            last_bytes = downloaded
                            update(status='downloading', speed=0)
                        chunk = response.read(1024 * 256)
                        if not chunk:
                            break
                        output.write(chunk)
                        downloaded += len(chunk)
                        now = time.monotonic()
                        if now-last_settings_check>2:
                            new_limit = download_settings()['speed_limit_kib']*1024
                            if new_limit != limit:
                                throttle_at, throttle_bytes = now, downloaded
                            limit = new_limit
                            last_settings_check = now
                        if limit:
                            expected = (downloaded-throttle_bytes)/limit
                            actual = max(0.001, now-throttle_at)
                            if expected > actual:
                                time.sleep(min(1.0, expected-actual))
                                now = time.monotonic()
                            if now-throttle_at>4:
                                throttle_at, throttle_bytes = now, downloaded
                        if now-last_at > 0.6:
                            update(downloaded=downloaded, speed=int((downloaded-last_bytes)/(now-last_at)))
                            last_bytes, last_at = downloaded, now
                if total and downloaded != total:
                    raise IOError('Archivo incompleto: ' + str(downloaded) + ' de ' + str(total) + ' bytes')
                update(status='verifying', downloaded=downloaded, total=total or downloaded, speed=0, slot=True)
                digest = hashlib.sha256()
                with open(part, 'rb') as verify_file:
                    while True:
                        if stop_if_requested():
                            return
                        data = verify_file.read(4 * 1024 * 1024)
                        if not data: break
                        digest.update(data)
                if dest.exists():
                    raise FileExistsError('El archivo final apareció durante la verificación')
                os.replace(part, dest)
                update(status='completed', downloaded=downloaded, total=total or downloaded, speed=0, slot=False, error='', sha256=digest.hexdigest())
                return
        except (urllib.error.URLError, TimeoutError, ConnectionError, OSError) as exc:
            if stop_if_requested():
                return
            if attempt >= retry_limit:
                raise
            attempt += 1
            update(status='retrying', slot=True, speed=0, error='Reintento automático '+str(attempt)+'/'+str(retry_limit)+': '+str(exc)[:150])
            time.sleep(2**attempt)
            update(status='downloading', slot=True, error='')


if __name__ == '__main__':
    try:
        run()
    except Exception as exc:
        update(status='failed', speed=0, slot=False, error=str(exc)[:500])
        raise
