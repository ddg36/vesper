"""Aurora Download Bridge for Windows. Local loopback only; SSH key authentication.

Run on the WINDOWS LAPTOP, never exposed on LAN. Configure ~/.aurora-download-bridge.json:
{"host":"192.168.100.7","user":"deml","root":"/home/deml"}
"""
from __future__ import annotations

import base64
import http.server
import ipaddress
import json
import os
import pathlib
import posixpath
import re
import shlex
import shutil
import subprocess
import sys
import urllib.parse
import uuid
import time

HOST = '127.0.0.1'
PORT = 17876
SETTINGS = pathlib.Path.home() / '.aurora-download-bridge.json'
DEFAULTS = {
    'host': '192.168.100.7',
    'user': 'deml',
    'root': '/home/deml',
}


def configuration() -> dict:
    if not SETTINGS.exists():
        SETTINGS.write_text(json.dumps(DEFAULTS, indent=2), encoding='utf-8')
        print('Configuración creada:', SETTINGS)
    data = json.loads(SETTINGS.read_text('utf-8'))
    host, user, root = (data.get(k, '') for k in ('host', 'user', 'root'))
    if not re.fullmatch(r'[A-Za-z0-9.-]{1,250}', host):
        raise ValueError('Host SSH inválido')
    if not re.fullmatch(r'[A-Za-z_][A-Za-z0-9_.-]{0,50}', user):
        raise ValueError('Usuario SSH inválido')
    if not root.startswith('/') or '\x00' in root or '\n' in root:
        raise ValueError('Carpeta raíz SSH inválida')
    data['root'] = posixpath.normpath(root)
    return data


def safe_path(config: dict, folder: str) -> str:
    if not isinstance(folder, str) or '\x00' in folder or '\n' in folder or len(folder) > 4096:
        raise ValueError('Ruta remota inválida')
    root = config['root']
    path = posixpath.normpath(folder)
    if path != root and not path.startswith(root.rstrip('/') + '/'):
        raise ValueError('No se permite salir de la carpeta raíz configurada')
    return path


def remote_python(config: dict, script: str, *args: str, timeout: int = 15) -> str:
    ssh = shutil.which('ssh') or r'C:\Windows\System32\OpenSSH\ssh.exe'
    if not pathlib.Path(ssh).exists():
        raise RuntimeError('Windows OpenSSH no está instalado')
    command = shlex.join(['python3', '-c', script, *args])
    result = subprocess.run([
        ssh, '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=7',
        '-o', 'StrictHostKeyChecking=yes',
        f'{config["user"]}@{config["host"]}', command,
    ], capture_output=True, text=True, encoding='utf-8', errors='replace',
       timeout=timeout, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
    if result.returncode != 0:
        raise RuntimeError((result.stderr or result.stdout).strip()[-400:] or 'Falló SSH')
    return result.stdout.strip()


LIST_CODE = '''import json, os, pathlib, sys
root = pathlib.Path(sys.argv[1]).resolve(strict=True)
requested = pathlib.Path(sys.argv[2])
folder = requested.resolve(strict=True)
if folder != root and root not in folder.parents: raise ValueError('Carpeta fuera de raíz')
if not folder.is_dir(): raise ValueError('No es una carpeta')
items = sorted((x.name for x in folder.iterdir() if x.is_dir() and not x.is_symlink()), key=str.casefold)
print(json.dumps({'path':str(requested),'folders':items[:300],
                  'writable':os.access(folder, os.W_OK | os.X_OK)}))'''

# Download executes fully on the remote PC in a detached process.
# File is written as .part, then atomically renamed on completion.
DOWNLOAD_CODE = '''import pathlib, urllib.request, urllib.parse, os, sys, socket, ipaddress, shutil
root = pathlib.Path(sys.argv[1]).resolve(strict=True)
folder = pathlib.Path(sys.argv[2]).resolve(strict=True)
url, name = sys.argv[3:5]
if folder != root and root not in folder.parents: raise ValueError('Outside root')
if not folder.is_dir(): raise ValueError('Folder missing')
def check_public_https(uri):
    parsed = urllib.parse.urlparse(uri)
    if parsed.scheme != 'https' or not parsed.hostname: raise ValueError('HTTPS required')
    for info in socket.getaddrinfo(parsed.hostname,443,type=socket.SOCK_STREAM):
        ip = ipaddress.ip_address(info[4][0])
        if not ip.is_global: raise ValueError('Private destination prohibited')
class SafeRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        check_public_https(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)
check_public_https(url)
if not name or '/' in name or '\\\\' in name or name in ('.','..'): raise ValueError('Invalid filename')
out = folder / name
if out.exists() or (folder / (name+'.part')).exists(): raise FileExistsError('Destination already exists')
request = urllib.request.Request(url,headers={'User-Agent':'Aurora-Download-Bridge/1.0'})
with urllib.request.build_opener(SafeRedirect).open(request, timeout=25) as response:
    check_public_https(response.url)
    with open(str(out)+'.part','xb') as file: shutil.copyfileobj(response,file,1024*1024)
os.replace(str(out)+'.part',out)'''


INIT_JOB = """import json, pathlib, sys, time
root=pathlib.Path(sys.argv[1]).resolve(strict=True)
folder=pathlib.Path(sys.argv[2]).resolve(strict=True)
name, job_id, url = sys.argv[3:6]
if folder!=root and root not in folder.parents: raise ValueError('Out of root')
if not folder.is_dir(): raise ValueError('No such folder')
if (folder/name).exists() or (folder/(name+'.part')).exists(): raise FileExistsError('Target file already exists')
base=root/'.aurora-downloads'
base.mkdir(mode=0o700,exist_ok=True)
for existing in base.glob('*.json'):
 try:
  old=json.loads(existing.read_text(encoding='utf-8'))
 except (ValueError, OSError):
  continue
 if old.get('path')==str(folder/name) and old.get('status') in ('queued','downloading','paused','retrying','verifying'):
  raise FileExistsError('Ya hay una descarga activa con el mismo nombre y carpeta')
state={'id':job_id,'name':name,'path':str(folder/name),'folder':str(folder),'status':'queued','downloaded':0,'total':0,'speed':0,'created':time.time(),'updated':time.time(),'pid':0,'url':url,'priority':0,'attempt':0}
with open(base/(job_id+'.json'),'x',encoding='utf-8') as f: json.dump(state,f)
print(job_id)"""

JOBS_CODE = """import json, pathlib, os, sys, time
root=pathlib.Path(sys.argv[1]).resolve(strict=True)
base=root/'.aurora-downloads'
result=[]
for path in sorted(base.glob('*.json'),key=lambda p:p.stat().st_mtime,reverse=True)[:1000] if base.exists() else []:
 try:
  job=json.loads(path.read_text(encoding='utf-8'))
  if job.get('status')=='queued' and not job.get('pid') and time.time()-float(job.get('created') or 0)>90:
   job['status']='failed';job['error']='No se pudo iniciar el trabajador por SSH';job['slot']=False;job['speed']=0;job['updated']=time.time()
   tmp=path.with_suffix('.tmp');tmp.write_text(json.dumps(job,ensure_ascii=False),encoding='utf-8');os.replace(tmp,path)
  if job.get('status') in ('downloading','queued','paused','retrying','verifying') and job.get('pid'):
   if not pathlib.Path('/proc/'+str(job['pid'])).exists():
    job['status']='failed'; job['error']='Proceso remoto interrumpido'; job['speed']=0; job['slot']=False; job['updated']=time.time()
    tmp=path.with_suffix('.tmp')
    tmp.write_text(json.dumps(job,ensure_ascii=False),encoding='utf-8')
    os.replace(tmp,path)
  target=pathlib.Path(job.get('path','')).resolve(strict=False)
  if target==root or root in target.parents:
   result.append(job)
 except Exception: pass
disk=os.statvfs(root)
try: settings=json.loads((base/'settings.json').read_text(encoding='utf-8'))
except (ValueError,OSError): settings={'max_concurrent':2,'speed_limit_kib':0}
print(json.dumps({'jobs':result,'disk':{'free':disk.f_bavail*disk.f_frsize,'total':disk.f_blocks*disk.f_frsize},'settings':settings},ensure_ascii=False))"""

CONTROL_CODE = """import json, pathlib, sys, time
root=pathlib.Path(sys.argv[1]).resolve(strict=True)
job_id, action=sys.argv[2:4]
base=root/'.aurora-downloads'
path=base/(job_id+'.json')
state=json.loads(path.read_text(encoding='utf-8'))
if not (root in pathlib.Path(state['path']).resolve(strict=False).parents): raise ValueError('Invalid path')
status=state.get('status')
pause=base/(job_id+'.pause'); cancel=base/(job_id+'.cancel')
if action in ('pause','resume','cancel'):
 if status not in ('queued','downloading','retrying','paused'): raise ValueError('Trabajo no activo')
 if action=='pause': pause.touch(exist_ok=True)
 elif action=='resume': pause.unlink(missing_ok=True)
 elif action=='cancel': cancel.touch(exist_ok=True); pause.unlink(missing_ok=True)
elif action=='priority':
 if status!='queued': raise ValueError('Sólo se priorizan trabajos en cola')
 state['priority']=int(state.get('priority') or 0)+1
 state['updated']=time.time()
 path.write_text(json.dumps(state),encoding='utf-8')
elif action=='delete':
 if status in ('queued','downloading','retrying','paused'): raise ValueError('Cancela primero el trabajo activo')
 target=pathlib.Path(state['path'])
 pathlib.Path(str(target)+'.part').unlink(missing_ok=True)
 path.unlink(missing_ok=True)
 pause.unlink(missing_ok=True);cancel.unlink(missing_ok=True)
elif action=='retry':
 if status not in ('failed','canceled'): raise ValueError('Sólo se reintentan fallos o cancelaciones')
 if pathlib.Path(state['path']).exists(): raise FileExistsError('El archivo final ya existe')
 if not state.get('url'): raise ValueError('Trabajo antiguo sin URL; vuelve a pegar el enlace')
 pause.unlink(missing_ok=True);cancel.unlink(missing_ok=True)
 state.update(status='queued',pid=0,slot=False,updated=time.time(),speed=0,error='',attempt=0)
 path.write_text(json.dumps(state),encoding='utf-8')
 print(json.dumps({'ok':True,'retry':True,'folder':state['folder'],'name':state['name'],'url':state['url'],'id':job_id}))
 sys.exit(0)
else: raise ValueError('Invalid action')
print(json.dumps({'ok':True,'id':job_id,'action':action}))"""

RETRY_INSPECT = """import json,pathlib,sys
root=pathlib.Path(sys.argv[1]).resolve(strict=True)
job_id=sys.argv[2]
p=root/'.aurora-downloads'/(job_id+'.json')
j=json.loads(p.read_text(encoding='utf-8'))
if j.get('status') not in ('failed','canceled'): raise ValueError('Not retryable')
folder=pathlib.Path(j['folder']).resolve(strict=True)
if folder!=root and root not in folder.parents: raise ValueError('Outside root')
print(json.dumps({'path':str(folder),'url':j['url'],'filename':j['name']}))"""


SETTINGS_CODE = """import json, pathlib, os, sys
root=pathlib.Path(sys.argv[1]).resolve(strict=True)
base=root/'.aurora-downloads'
base.mkdir(mode=0o700,exist_ok=True)
file=base/'settings.json'
try: data=json.loads(file.read_text(encoding='utf-8'))
except (ValueError,OSError): data={}
concurrent=int(sys.argv[2])
speed=int(sys.argv[3])
if concurrent not in (1,2,3,4,6) or speed not in (0,512,1024,2048,5120,10240,20480): raise ValueError('Invalid download settings')
data.update(max_concurrent=concurrent,speed_limit_kib=speed)
tmp=file.with_suffix('.tmp')
tmp.write_text(json.dumps(data),encoding='utf-8')
os.replace(tmp,file)
print(json.dumps(data))"""


def update_settings(config: dict, maximum: int, limit_kib: int) -> dict:
    if maximum not in (1,2,3,4,6) or limit_kib not in (0,512,1024,2048,5120,10240,20480):
        raise ValueError('Ajustes de cola inválidos')
    return json.loads(remote_python(config, SETTINGS_CODE, config['root'], str(maximum), str(limit_kib)))



def start_download(config: dict, folder: str, url: str, filename: str) -> dict:
    folder = safe_path(config, folder)
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme != 'https' or not parsed.hostname:
        raise ValueError('La descarga remota requiere una URL HTTPS directa')
    try:
        ip = ipaddress.ip_address(parsed.hostname)
        if not ip.is_global:
            raise ValueError('No se permiten hosts internos o locales')
    except ValueError as exc:
        if 'No se permiten' in str(exc):
            raise
    if not isinstance(filename, str) or not re.fullmatch(r'[^/\\\x00-\x1f]{1,220}', filename) or filename in ('.', '..'):
        raise ValueError('Nombre de archivo inválido')
    # Validate folder, symlinks, filename and pre-existing files remotely.
    data = json.loads(remote_python(config, LIST_CODE, config['root'], folder))
    folder = data['path']
    job_id = str(uuid.uuid4())
    remote_python(config, INIT_JOB, config['root'], folder, filename, job_id, url)
    return launch_worker(config, folder, url, filename, job_id)


def launch_worker(config: dict, folder: str, url: str, filename: str, job_id: str) -> dict:
    import hashlib
    source = pathlib.Path(__file__).with_name('remote_worker.py').read_bytes()
    sha = hashlib.sha256(source).hexdigest()[:20]
    worker_dir = config['root'].rstrip('/') + '/.aurora-downloads'
    installed = worker_dir + '/worker-' + sha + '.py'
    temporary = worker_dir + '/.upload-' + job_id + '.tmp'
    ssh = shutil.which('ssh') or r'C:\Windows\System32\OpenSSH\ssh.exe'
    base_args = [ssh, '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=7',
                 '-o', 'StrictHostKeyChecking=yes',
                 f'{config["user"]}@{config["host"]}']
    def call(command: str, *, input_bytes: bytes | None = None, timeout: int = 20):
        process = subprocess.run(base_args + [command], input=input_bytes,
                                 capture_output=True, timeout=timeout,
                                 creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        if process.returncode != 0:
            raise RuntimeError(process.stderr.decode('utf-8', 'replace')[-500:] or 'SSH remoto falló')
        return process.stdout.decode('utf-8', 'replace').strip()

    # Transfer only the worker code, never the downloaded model bytes.
    # Immutable, hash-named copies allow concurrent jobs during upgrades.
    upload = ('umask 077; cat > ' + shlex.quote(temporary)
              + ' && mv -f -- ' + shlex.quote(temporary) + ' ' + shlex.quote(installed))
    call(upload, input_bytes=source)
    argv = ['python3', installed, config['root'], folder, url, filename, job_id]
    remote = 'nohup ' + shlex.join(argv) + ' > /dev/null 2>&1 < /dev/null & echo $!'
    output = call(remote)
    if not output.isdigit():
        raise RuntimeError('La PC no devolvió un identificador de proceso válido: ' + output[:200])
    return {'started': True, 'id': job_id, 'pid': int(output), 'path': folder + '/' + filename}


def list_downloads(config: dict) -> dict:
    return json.loads(remote_python(config, JOBS_CODE, config['root'], timeout=20))


def control_download(config: dict, job_id: str, action: str) -> dict:
    if not re.fullmatch(r'[0-9a-f-]{36}', str(job_id)) or action not in ('pause','resume','cancel','retry','delete','priority'):
        raise ValueError('Comando de descarga inválido')
    if action == 'retry':
        info = json.loads(remote_python(config, RETRY_INSPECT, config['root'], job_id))
        result = json.loads(remote_python(config, CONTROL_CODE, config['root'], job_id, action))
        try:
            return launch_worker(config, info['path'], info['url'], info['filename'], job_id)
        except Exception:
            # Retries can be launched again manually if SSH startup failed.
            raise
    return json.loads(remote_python(config, CONTROL_CODE, config['root'], job_id, action))


class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        print(fmt % args)

    def respond(self, status: int, result: dict):
        data = json.dumps(result, ensure_ascii=False).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def handle_request(self):
        origin = self.headers.get('Origin', '')
        # Browser pages cannot send this non-simple header without a CORS
        # preflight, which this loopback server does not implement. Extension
        # service-worker fetches sometimes omit Origin entirely.
        if (self.headers.get('X-Aurora-Download-Bridge') != 'extension-privileged'
                or (origin and not re.fullmatch(r'chrome-extension://[a-p]{32}', origin))):
            self.respond(403, {'error': 'Solo se permiten peticiones desde Aurora'})
            return
        try:
            settings = configuration()
            if self.command == 'GET' and self.path == '/status':
                result = {'host': settings['host'], 'user': settings['user'], 'root': settings['root']}
            elif self.command == 'GET' and self.path == '/jobs':
                result = list_downloads(settings)
            elif self.command == 'POST' and self.path in ('/folders', '/download', '/control', '/settings'):
                size = int(self.headers.get('Content-Length', '-1'))
                if size < 2 or size > 10000:
                    raise ValueError('Cuerpo inválido')
                obj = json.loads(self.rfile.read(size))
                if self.path == '/folders':
                    folder = safe_path(settings, obj.get('path') or settings['root'])
                    result = json.loads(remote_python(settings, LIST_CODE, settings['root'], folder))
                    result['parent'] = posixpath.dirname(result['path']) if result['path'] != settings['root'] else settings['root']
                elif self.path == '/control':
                    result = control_download(settings, obj['id'], obj['action'])
                elif self.path == '/settings':
                    result = update_settings(settings, int(obj['max_concurrent']), int(obj['speed_limit_kib']))
                else:
                    result = start_download(settings, obj.get('path') or settings['root'], obj['url'], obj['filename'])
            else:
                self.respond(404, {'error': 'No encontrado'})
                return
            self.respond(200, result)
        except Exception as exc:
            self.respond(400, {'error': str(exc)[:500]})

    def do_GET(self): self.handle_request()
    def do_POST(self): self.handle_request()


if __name__ == '__main__':
    print(f'Aurora Download Bridge escuchando SOLO en {HOST}:{PORT}', flush=True)
    configuration()
    http.server.ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
