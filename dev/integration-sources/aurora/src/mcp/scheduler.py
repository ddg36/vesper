"""Planificador MCP multiagente: limite global, cuotas por cliente y cancelacion."""
import asyncio
import os
import time
from collections import defaultdict, deque
from pi_config import CWD as PI_CWD

class MCPBusy(Exception):
    """Fallo de capacidad MCP con información para reintentos del agente."""
    def __init__(self, message, *, retryable=True, retry_after_ms=1000):
        super().__init__(message)
        self.retryable = retryable
        self.retry_after_ms = retry_after_ms

class MCPRequestCancelled(Exception):
    pass

class ToolScheduler:
    GLOBAL = 12
    PER_AGENT = 3
    QUEUE_LIMIT = 128
    PER_AGENT_QUEUE = 16
    LANES = {'read': 8, 'write': 3, 'process': 3, 'browser': 2, 'other': 4}

    def __init__(self):
        self.queues = {}
        self.turns = deque()
        self.jobs = {}
        self.active = defaultdict(int)
        self.lanes = defaultdict(int)
        self.total = 0
        self.waiting = 0
        self.completed = 0
        self.rejected = 0
        self.queue_expired = 0
        self._sequence = 0
        self.resources = set()
        self.readers = defaultdict(int)
        self.queue_latency_ms = deque(maxlen=512)
        self.tool_latency_ms = deque(maxlen=512)
        self.lane_queue_latency_ms = defaultdict(lambda: deque(maxlen=256))
        self.lane_execution_latency_ms = defaultdict(lambda: deque(maxlen=256))
        self.lane_completed = defaultdict(int)
        self.lane_errors = defaultdict(int)

    @staticmethod
    def classify(name):
        if 'browser' in name or '.cdp.' in name or '.tabs.' in name: return 'browser'
        if name in ('read', 'tgrep', 'grep', 'find', 'ls') or name.endswith(('.read', '.list', '.search')): return 'read'
        if name in ('edit', 'write') or name.endswith(('.write', '.edit', '.save')): return 'write'
        if name == 'bash' or name.endswith(('.run', '.execute', '.build')): return 'process'
        return 'other'

    @staticmethod
    def resource_key(name, args):
        args = args if isinstance(args, dict) else {}
        if name in ('read', 'write', 'edit'):
            path = args.get('path')
            if isinstance(path, str) and path.strip():
                # Lexical identity stays stable if a writer atomically replaces
                # the file; the inode also locks hardlinks and symlink aliases.
                # Avoid Path.resolve(), which does expensive WinAPI realpath
                # lookups for every short-lived read.
                absolute = os.path.normcase(os.path.abspath(
                    os.path.join(str(PI_CWD), path)))
                keys = {'file:' + absolute}
                try:
                    info = os.stat(absolute)
                    if info.st_ino:
                        keys.add(f'inode:{info.st_dev}:{info.st_ino}')
                except OSError:
                    pass  # Files may legitimately be created by write/edit.
                return frozenset(keys)
            return None
        if 'browser' in name or '.tabs.' in name or '.cdp.' in name:
            instance = str(args.get('browser_instance_id') or args.get('browserInstanceId') or 'default')
            tab = str(args.get('tab_id') or args.get('tabId') or 'unknown')
            return frozenset({f'browser:{instance}:{tab}'})
        return None

    def stats(self):
        def percentile(samples, pct):
            if not samples: return 0
            values = sorted(samples)
            return round(values[int((len(values) - 1) * pct)], 2)
        return {'active': self.total, 'waiting': self.waiting,
                'lanes': dict(self.lanes), 'clients_waiting': len(self.queues),
                'completed': self.completed, 'rejected': self.rejected,
                'queue_expired': self.queue_expired,
                'queue_p95_ms': percentile(self.queue_latency_ms, .95),
                'execution_p95_ms': percentile(self.tool_latency_ms, .95),
                'lane_metrics': {lane: {
                    'completed': self.lane_completed[lane],
                    'errors': self.lane_errors[lane],
                    'queue_p95_ms': percentile(self.lane_queue_latency_ms[lane], .95),
                    'execution_p95_ms': percentile(self.lane_execution_latency_ms[lane], .95),
                } for lane in self.LANES}}

    async def submit(self, client, request_id, name, execute, timeout=900,
                     arguments=None, quota_group=None, queue_timeout=30.0):
        client = str(client or 'anonymous')
        group = str(quota_group or client)
        key = (client, str(request_id))
        if key in self.jobs:
            raise MCPBusy('duplicate in-flight request id', retryable=False,
                          retry_after_ms=0)
        queue = self.queues.get(group)
        if self.waiting >= self.QUEUE_LIMIT or (queue and len(queue) >= self.PER_AGENT_QUEUE):
            self.rejected += 1
            raise MCPBusy('MCP queue full: retry when another tool finishes')
        future = asyncio.get_running_loop().create_future()
        admitted = asyncio.Event()
        self._sequence += 1
        job = {'sequence': self._sequence, 'client': client, 'group': group, 'id': key[1], 'lane': self.classify(name),
               'resource': self.resource_key(name, arguments),
               'read_only': name == 'read',
               'execute': execute, 'future': future, 'admitted': admitted,
               'task': None, 'timeout': timeout,
               'queued_at': time.monotonic()}
        self.jobs[key] = job
        if group not in self.queues:
            self.queues[group] = deque()
            self.turns.append(group)
        self.queues[group].append(job)
        self.waiting += 1
        self._pump()
        try:
            try:
                await asyncio.wait_for(admitted.wait(), timeout=queue_timeout)
            except asyncio.TimeoutError:
                if job['task'] is None:
                    self.queue_expired += 1
                    self.cancel(client, request_id)
                    # cancel() notifica el future, cuyo error debemos consumir
                    # antes de devolver saturación a la solicitud JSON-RPC.
                    if future.done() and not future.cancelled():
                        future.exception()
                    raise MCPBusy('MCP queue wait expired; retry the tool later')
            return await future
        except asyncio.CancelledError:
            # El future puede completarse después de cancelar el caller HTTP.
            # Consumir su excepción evita warnings de futures sin observador.
            future.add_done_callback(
                lambda completed: completed.exception() if not completed.cancelled() else None)
            self.cancel(client, request_id)
            raise

    def cancel(self, client, request_id):
        key = (str(client), str(request_id))
        job = self.jobs.get(key)
        if not job:
            return False
        if job['task'] is not None:
            job['task'].cancel()
        else:
            q = self.queues.get(job['group'])
            if q is not None:
                try:
                    q.remove(job)
                    self.waiting -= 1
                except ValueError:
                    pass
                if not q:
                    del self.queues[job['group']]
                    try: self.turns.remove(job['group'])
                    except ValueError: pass
            self.jobs.pop(key, None)
            if not job['future'].done():
                job['future'].set_exception(MCPRequestCancelled('request cancelled'))
            job['admitted'].set()
            self._pump()
        return True

    def _earlier_writer_waiting(self, job):
        resource = job['resource']
        if not resource or not job['read_only']:
            return False
        # Evitar inanición del escritor si siguen llegando lectores de
        # otros agentes sobre el mismo archivo. Colas acotadas: O(128) máximo.
        return any(candidate['resource'] and not candidate['resource'].isdisjoint(resource)
                   and not candidate['read_only'] and candidate['sequence'] < job['sequence']
                   for queue in self.queues.values() for candidate in queue)

    def _pump(self):
        while self.turns and self.total < self.GLOBAL:
            started = False
            for _ in range(len(self.turns)):
                client = self.turns.popleft()
                q = self.queues.get(client)
                if not q:
                    continue
                job = None
                if self.active.get(client, 0) < self.PER_AGENT:
                    # La cabeza de la cola puede estar esperando una escritura.
                    # Revisar tareas posteriores que NO compitan por ese recurso.
                    # Preservar FIFO dentro del mismo archivo/pestaña.
                    earlier_resources = set()
                    for candidate in q:
                        resource = candidate['resource']
                        if resource and not earlier_resources.isdisjoint(resource):
                            continue
                        if resource:
                            earlier_resources.update(resource)
                        if self.lanes[candidate['lane']] >= self.LANES[candidate['lane']]:
                            continue
                        if resource and not self.resources.isdisjoint(resource):
                            continue
                        if resource and not candidate['read_only'] and any(
                                self.readers.get(key, 0) for key in resource):
                            continue
                        if self._earlier_writer_waiting(candidate):
                            continue
                        job = candidate
                        break
                if job is None:
                    self.turns.append(client)
                    continue
                q.remove(job)
                self.waiting -= 1
                if q:
                    self.turns.append(client)
                else:
                    self.queues.pop(client, None)
                self.total += 1
                self.active[client] += 1
                self.lanes[job['lane']] += 1
                if job['resource'] is not None:
                    if job['read_only']:
                        for key in job['resource']:
                            self.readers[key] += 1
                    else:
                        self.resources.update(job['resource'])
                queued_ms = (time.monotonic()-job['queued_at'])*1000
                self.queue_latency_ms.append(queued_ms)
                self.lane_queue_latency_ms[job['lane']].append(queued_ms)
                job['task'] = asyncio.create_task(self._run(job))
                job['admitted'].set()
                started = True
                break
            if not started:
                break

    async def _run(self, job):
        started = time.monotonic()
        try:
            value = await asyncio.wait_for(job['execute'](), job['timeout'])
            if isinstance(value, dict) and value.get('isError'):
                self.lane_errors[job['lane']] += 1
            if not job['future'].done(): job['future'].set_result(value)
        except asyncio.CancelledError:
            self.lane_errors[job['lane']] += 1
            if not job['future'].done():
                job['future'].set_exception(MCPRequestCancelled('request cancelled'))
        except Exception as exc:
            self.lane_errors[job['lane']] += 1
            if not job['future'].done(): job['future'].set_exception(exc)
        finally:
            self.completed += 1
            self.lane_completed[job['lane']] += 1
            elapsed_ms = (time.monotonic()-started)*1000
            self.tool_latency_ms.append(elapsed_ms)
            self.lane_execution_latency_ms[job['lane']].append(elapsed_ms)
            if job['resource'] is not None:
                if job['read_only']:
                    for key in job['resource']:
                        self.readers[key] -= 1
                        if not self.readers[key]:
                            self.readers.pop(key, None)
                else:
                    self.resources.difference_update(job['resource'])
            self.total -= 1
            group = job['group']
            self.active[group] -= 1
            if self.active[group] == 0:
                # Thousands of short-lived clients must not leave zero-count
                # entries behind in this long-lived scheduler.
                del self.active[group]
            self.lanes[job['lane']] -= 1
            self.jobs.pop((job['client'], job['id']), None)
            self._pump()

scheduler = ToolScheduler()
