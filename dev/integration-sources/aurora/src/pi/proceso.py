
import asyncio
import itertools
import json
import logging
import os
import pathlib

from db.auth import SERVICE_TOKEN

from . import config, modelos

log = logging.getLogger('aurora.pi')


class PiProceso:
    def __init__(self, on_event=None, argv=None, cwd=None, aurora_token=None):
        self.on_event = on_event
        self.argv = argv or self._argv_default()
        self.cwd = cwd or config.CWD
        self.aurora_token = aurora_token or SERVICE_TOKEN
        self._spawned_aurora_token = None
        self.proc: asyncio.subprocess.Process | None = None
        self.generacion = 0
        self._futuros: dict[str, asyncio.Future] = {}
        self._ids = itertools.count(1)
        self._spawn_lock = asyncio.Lock()
        self._tareas: list[asyncio.Task] = []

    @staticmethod
    def _argv_default() -> list[str]:
        if config.PI_BIN.lower().endswith(('.cmd', '.bat')):
            argv = ['cmd', '/c', config.PI_BIN, '--mode', 'rpc']
        else:
            argv = [config.RUNTIME, config.PI_BIN, '--mode', 'rpc']
        if config.SESSION_DIR:
            argv += ['--session-dir', config.SESSION_DIR]
        argv += config.EXTRA_ARGS
        control = pathlib.Path(__file__).resolve().parents[2] / 'extensions/pi/aurora-session-control.ts'
        argv += ['--extension', str(control)]
        return argv

    @property
    def vivo(self) -> bool:
        return self.proc is not None and self.proc.returncode is None

    async def ensure(self):
        async with self._spawn_lock:
            # Un lane creado antes de conocer al usuario pudo arrancar con el
            # token de sistema. Reinícialo una vez con la identidad real para
            # que /tools encuentre el ext/ws de ese usuario.
            if self.vivo and self._spawned_aurora_token != self.aurora_token:
                await self.parar()
            if self.vivo:
                return
            await self._spawn()

    def bind_aurora_token(self, token: str | None) -> None:
        if token:
            self.aurora_token = token

    async def _spawn(self):
        if config.SESSION_DIR:
            pathlib.Path(config.SESSION_DIR).mkdir(parents=True, exist_ok=True)
        # El contextWindow de models.json se escribe a mano y queda desfasado
        # del n_ctx real del server local: la auto-compactación de pi calcula
        # contra ese número, así que si sobra el server trunca. Se corrige
        # antes de arrancar; si el server no responde, no bloquea el spawn.
        try:
            await modelos.sincronizar_context_window()
        except Exception:
            log.debug('sincronización de contextWindow omitida', exc_info=True)
        # Aurora descubre `pi` y `node` en disco aunque no estén en el PATH
        # heredado (runtime_discovery busca ~/.bun/bin, nvm, fnm, etc.). Ese
        # hallazgo hay que PROPAGARLO al hijo: si no, el bash del chat
        # (`!comando`, que Pi ejecuta en un shell hijo) no encuentra `pi` ni
        # `node`, y `!pi update` muere con "command not found" — no porque
        # falte configuración de Linux, sino porque Aurora no compartió su
        # propio descubrimiento con el proceso que lanzó.
        env = {**os.environ,
               'AURORA_TOKEN': self.aurora_token,
               'AURORA_PI_PACKAGE_DIR': str(config.PI_PACKAGE_DIR or '')}
        extras: list[str] = []
        for binario in (config.PI_BIN, config.RUNTIME):
            if binario:
                carpeta = str(pathlib.Path(binario).expanduser().parent)
                if carpeta and carpeta not in extras:
                    extras.append(carpeta)
        if extras:
            actual = env.get('PATH', '')
            partes = [p for p in actual.split(os.pathsep) if p]
            for carpeta in reversed(extras):
                if carpeta not in partes:
                    partes.insert(0, carpeta)
            env['PATH'] = os.pathsep.join(partes)
        self.proc = await asyncio.create_subprocess_exec(
            *self.argv,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            cwd=self.cwd,
            env=env,
            limit=1024 * 1024 * 16,
        )
        self.generacion += 1
        self._spawned_aurora_token = self.aurora_token
        self._tareas = [
            asyncio.create_task(self._leer_stdout(self.proc)),
            asyncio.create_task(self._leer_stderr(self.proc)),
        ]
        log.info('pi rpc arrancado pid=%s gen=%d', self.proc.pid, self.generacion)

    async def _leer_stdout(self, proc):
        while True:
            try:
                linea = await proc.stdout.readline()
            except (ValueError, ConnectionResetError) as exc:
                log.warning('pi stdout: %s', exc)
                continue
            if not linea:
                break
            texto = linea.decode('utf-8', 'replace').strip()
            if not texto:
                continue
            try:
                msg = json.loads(texto)
            except ValueError:
                log.warning('pi stdout no-JSON: %.200s', texto)
                continue
            await self._despachar(msg)
        self._marcar_muerto()

    async def _leer_stderr(self, proc):
        while True:
            linea = await proc.stderr.readline()
            if not linea:
                break
            log.warning('pi stderr: %s', linea.decode('utf-8', 'replace').rstrip())

    def _marcar_muerto(self):
        rc = self.proc.returncode if self.proc else None
        log.warning('pi rpc terminó rc=%s', rc)
        for fut in self._futuros.values():
            if not fut.done():
                fut.set_exception(RuntimeError(f'pi terminó (rc={rc})'))
        self._futuros.clear()

    async def _despachar(self, msg: dict):
        if msg.get('type') == 'response':
            if msg.get('id') in self._futuros:
                fut = self._futuros.pop(msg['id'])
                if not fut.done():
                    fut.set_result(msg)
                return
            log.warning('pi respuesta huérfana (pedir() ya no la esperaba): '
                        'id=%s command=%s success=%s', msg.get('id'),
                        msg.get('command'), msg.get('success'))
            return
        if self.on_event:
            try:
                await self.on_event(msg)
            except Exception:
                log.exception('error manejando evento pi')

    async def enviar(self, cmd: dict):
        await self.ensure()
        data = json.dumps(cmd, ensure_ascii=False) + '\n'
        self.proc.stdin.write(data.encode('utf-8'))
        await self.proc.stdin.drain()

    async def pedir(self, cmd: dict, timeout: float | None = None) -> dict:
        cmd = dict(cmd)
        cid = cmd.get('id') or f'aurora-{next(self._ids)}'
        if cid in self._futuros:
            raise ValueError('ID de petición Pi duplicado')
        cmd['id'] = cid
        fut = asyncio.get_running_loop().create_future()
        self._futuros[cid] = fut
        try:
            await self.enviar(cmd)
            return await asyncio.wait_for(fut, timeout or config.TIMEOUT_CMD)
        finally:
            self._futuros.pop(cid, None)

    async def parar(self):
        for t in self._tareas:
            t.cancel()
        self._tareas = []
        if self.vivo:
            self.proc.terminate()
            try:
                await asyncio.wait_for(self.proc.wait(), 5)
            except asyncio.TimeoutError:
                self.proc.kill()
                await self.proc.wait()
        self.proc = None
        self._spawned_aurora_token = None
