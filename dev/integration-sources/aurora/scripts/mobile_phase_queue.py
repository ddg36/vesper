"""Aurora Hub CDP sequential phase runner for the Vesper Android plan.

Uses the installed Aurora Hub 2.1.5 service worker as the sole sender.
Never infers success from a missing Stop button alone; a phase must include
its scoped completion marker AND pass configured local verification commands.
No modification to extension code or Vesper runtime. No credentials logged.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
import urllib.request
import uuid

try:
    import websocket
except ImportError as exc:
    raise SystemExit('Install websocket-client in the chosen Python environment') from exc

ROOT = Path(__file__).resolve().parents[1]
VESPER = ROOT.parent / 'vesper'
STATE = ROOT / '.aurora-state' / 'mobile_phase_queue.json'
CONFIG = VESPER / 'docs' / 'mobile' / 'PHASE_QUEUE.json'
LOG = ROOT / '.aurora-state' / 'mobile_phase_queue.log'
BROWSER_PORT = 9222
EXTENSION_ID = 'oaofnombchjacnehfofjbmjcdabgnpga'
CHAT_URL = 'https://chatgpt.com/c/6af4a218-a3b8-83ea-868c-76c1bf9db91f'
MAX_POLL = 12


def load(path: Path, fallback=None):
    return json.loads(path.read_text(encoding='utf-8')) if path.exists() else fallback


def save(state):
    STATE.parent.mkdir(parents=True, exist_ok=True)
    temp = STATE.with_suffix('.tmp')
    temp.write_text(json.dumps(state, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    os.replace(temp, STATE)


def report(event, **info):
    LOG.parent.mkdir(parents=True, exist_ok=True)
    row = {'timestamp': time.strftime('%Y-%m-%dT%H:%M:%S%z'), 'event': event, **info}
    with LOG.open('a', encoding='utf-8') as f:
        f.write(json.dumps(row, ensure_ascii=False) + '\n')
    print(event, json.dumps(info, ensure_ascii=False), flush=True)


def targets():
    with urllib.request.urlopen(f'http://127.0.0.1:{BROWSER_PORT}/json', timeout=4) as r:
        return json.load(r)


def rpc(target, expression, timeout=25):
    ws = websocket.create_connection(target['webSocketDebuggerUrl'], timeout=timeout, suppress_origin=True)
    try:
        ws.send(json.dumps({'id': 21, 'method': 'Runtime.evaluate', 'params': {
            'expression': expression, 'awaitPromise': True, 'returnByValue': True}}))
        while True:
            item = json.loads(ws.recv())
            if item.get('id') != 21:
                continue
            if 'error' in item:
                raise RuntimeError('CDP transport error: ' + str(item['error'])[:150])
            result = item.get('result') or {}
            if result.get('exceptionDetails'):
                raise RuntimeError('CDP runtime error: ' + str(result['exceptionDetails'].get('text'))[:170])
            return (result.get('result') or {}).get('value')
    finally:
        ws.close()


def peers():
    pages = targets()
    chat = next((p for p in pages if p.get('type') == 'page' and p.get('url', '').split('?', 1)[0] == CHAT_URL), None)
    hub = next((p for p in pages if p.get('type') == 'service_worker' and
                p.get('url', '').startswith(f'chrome-extension://{EXTENSION_ID}/background.js')), None)
    if not chat or not hub:
        raise RuntimeError('ChatGPT target or original Aurora Hub service worker unavailable')
    return chat, hub


PAGE_JS = r'''(()=>{
 const dils=[...document.querySelectorAll('[data-dil-response]')];
 const md=[...document.querySelectorAll('[data-markdown-text-style="assistant-message"]')];
 const nodes=[...new Set([...dils,...md])];
 const outer=nodes.filter(n=>!nodes.some(p=>p!==n&&p.contains(n)));
 const last=outer.at(-1);
 const text=last?.innerText||'';
 const id=last?.getAttribute('data-dil-message-id') || last?.querySelector('[data-dil-message-id]')?.getAttribute('data-dil-message-id')||'';
 const composer=document.querySelector('[contenteditable="true"][role="textbox"]');
 return {url:location.href,stop:!!document.querySelector('button[aria-label="Stop"]'),
   complete:document.body.innerText.includes('Response complete'),
   assistantId:id||`${outer.length}:${text.length}:${text.slice(-90)}`,
   assistantText:text.slice(-18000),assistantCount:outer.length,
   composerLength:composer?.innerText.trim().length||0};
})()'''


def snapshot(chat):
    data = rpc(chat, PAGE_JS, timeout=10)
    if not isinstance(data, dict) or not data.get('url', '').startswith(CHAT_URL):
        raise RuntimeError('Unexpected ChatGPT tab or malformed snapshot')
    return data


def native_auto_enabled(hub):
    """Never run two continuation engines against the same ChatGPT turn."""
    expr = """(async()=>{
      await _vigiliaLoadAutoContinue();
      const c=_vigiliaAutoContinueConfig({driver:'chatgpt',
        conversacion:'/c/6af4a218-a3b8-83ea-868c-76c1bf9db91f'});
      return {enabled:!!c?.enabled};
    })()"""
    result = rpc(hub, expr, timeout=12)
    if not isinstance(result, dict):
        raise RuntimeError('Could not read Aurora auto-continuation state')
    return bool(result.get('enabled'))


def send_via_aurora(hub, tab_id, prompt, request_id):
    """Reuse the existing extension CDP delivery receipt; never synthesize clicks."""
    expr = ("AuroraCdpDeliver.deliverFeedback({"
            + f'tabId:{int(tab_id)},urlFragment:"chatgpt.com",targetUrl:{json.dumps(CHAT_URL)},'
            + f'text:{json.dumps(prompt, ensure_ascii=False)},requestId:{json.dumps(request_id)},internal:false'
            + '})')
    result = rpc(hub, expr, timeout=55)
    return result if isinstance(result, dict) else {'ok': False, 'error': 'No delivery acknowledgement'}


def phase_prompt(phase, run_id):
    index = int(phase['id'])
    instruction = phase['instruction'].strip()
    return (f'[AURORA_PHASE_REQUEST:{index}:{run_id}]\n'
            f'Implementa solamente la fase {index}: {phase["name"]}.\n'
            f'Proyecto: C:\\Users\\Administrator\\Downloads\\core_instruction\\vesper.\n'
            f'Plan: docs/mobile/IMPLEMENTATION_PLAN.md.\n'
            'Usa el MCP Aurora instalado en ChatGPT, lee únicamente los archivos pertinentes y sigue docs/ARCHITECTURE.md. '
            'Backend Rust, frontend Preact TSX, i18n ES/EN. Haz cambios mínimos, tests concretos y verifica el comportamiento real. '
            'No inicies tareas en otras fases; no reinicies procesos de usuario ni cambies puertos o expongas Vesper a redes públicas. '
            'No aceptes licencias ni acuerdos, no tramites compras, no fuerces cambios de firewall/VPN, no toques secretos ni credenciales.\n'
            f'TAREA DE ESTA FASE:\n{instruction}\n'
            'Al finalizar describe los archivos modificados, los comandos de prueba realmente ejecutados y sus resultados. '
            'Si falta un requisito, una prueba falla, o algo no está verificado, termina la respuesta con la línea exacta '
            f'"AURORA_PHASE_BLOCKED:{index}:{run_id}" y explica el bloqueo. '
            'Solo si TODO quedó implementado y comprobado, termina la respuesta con la última línea exacta '
            f'"AURORA_PHASE_DONE:{index}:{run_id}". '
            'No inventes resultados ni escribas un marcador de éxito dentro de un ejemplo.'
    )


def completed_marker(phase, state, text):
    index, run_id = int(phase['id']), state['run_id']
    cleaned = text.strip().splitlines()
    tail = cleaned[-1].strip(' `"') if cleaned else ''
    if tail == f'AURORA_PHASE_BLOCKED:{index}:{run_id}':
        return 'blocked'
    if tail == f'AURORA_PHASE_DONE:{index}:{run_id}':
        return 'done'
    return None


def verify(phase):
    """Only static, locally configured gates. Never execute LLM-provided commands."""
    for item in phase.get('required_files', []):
        path = (VESPER / item).resolve()
        if not path.is_relative_to(VESPER.resolve()) or not path.is_file() or path.stat().st_size < 16:
            return False, f'missing required evidence file: {item}'
    checks = phase.get('checks', [])
    if not checks:
        return False, 'phase has no configured verification gates'
    for check in checks:
        argv = check['argv']
        if not isinstance(argv, list) or not argv or argv[0] not in ('node', 'wsl.exe', 'python'):
            return False, 'verification command is not allowlisted'
        try:
            result = subprocess.run(argv, cwd=VESPER, stdin=subprocess.DEVNULL,
                                    capture_output=True, text=True, errors='replace',
                                    timeout=min(int(check.get('timeout', 180)), 300),
                                    creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        except (OSError, subprocess.TimeoutExpired) as exc:
            return False, f'verifier could not complete: {type(exc).__name__}'
        report('verification', phase=phase['id'], command=argv[0],
               returncode=result.returncode, output_tail=(result.stdout + '\n' + result.stderr)[-270:])
        if result.returncode != 0:
            return False, 'verification failed: ' + ' '.join(argv[:3])
    return True, 'all configured gates passed'


def process_result(state, phase, answer):
    marker = completed_marker(phase, state, answer)
    if marker != 'done':
        state['status'] = 'blocked'
        state['reason'] = ('assistant explicitly blocked the phase' if marker == 'blocked'
                           else 'final answer lacks the exact completion marker')
        report('blocked', phase=phase['id'], reason=state['reason'])
        save(state)
        return
    state['status'] = 'verifying'
    state['model_done'] = True
    save(state)
    ok, explanation = verify(phase)
    if not ok:
        state['status'] = 'blocked'
        state['reason'] = explanation
        report('verification_blocked', phase=phase['id'], reason=explanation)
        save(state)
        return
    state.setdefault('history', []).append({'phase': phase['id'], 'verified_at': time.time()})
    state['phase_index'] += 1
    state['status'] = 'ready'
    state['reason'] = ''
    state.pop('baseline', None)
    state.pop('model_done', None)
    save(state)
    report('phase_verified', phase=phase['id'], next_index=state['phase_index'])


def acquire_lock():
    lock_path = STATE.with_suffix('.lock')
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    handle = lock_path.open('a+b')
    handle.seek(0, os.SEEK_END)
    if handle.tell() == 0:
        handle.write(b'1')
        handle.flush()
    handle.seek(0)
    if os.name == 'nt':
        import msvcrt
        msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
    else:
        import fcntl
        fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
    return handle


def supervise(config):
    lock = acquire_lock()  # Single owner; held for the entire session.
    _ = lock
    state = load(STATE)
    if not state:
        state = {'run_id': uuid.uuid4().hex[:12], 'phase_index': 0, 'status': 'ready', 'history': []}
        save(state)
    if state['status'] in ('blocked', 'paused', 'completed', 'sending', 'verifying'):
        raise RuntimeError(f'Supervisor halted in state={state["status"]}; review before retry')
    report('supervisor_started', state=state['status'], phase=state['phase_index'])
    stable_id = ''
    stable_count = 0
    idle_since = None
    connection_failures = 0
    while True:
        current = load(STATE, state)
        if current.get('status') == 'paused':
            report('supervisor_paused')
            return
        state = current
        if state['status'] in ('blocked', 'completed', 'sending', 'verifying'):
            return
        index = state['phase_index']
        if index >= len(config['phases']):
            state['status'] = 'completed'
            save(state)
            report('all_phases_finished', count=index)
            return
        phase = config['phases'][index]
        if phase.get('requires_user_approval') and not state.get('approvals', {}).get(str(index)):
            state.update(status='blocked', reason='explicit approval is required before this phase')
            save(state)
            report('manual_gate', phase=phase['id'])
            return
        try:
            chat, hub = peers()
            snap = snapshot(chat)
            if native_auto_enabled(hub):
                raise RuntimeError('Original Aurora >> is enabled for this chat; disable it to prevent duplicates')
            connection_failures = 0
        except Exception as exc:
            connection_failures += 1
            if 'Original Aurora >>' in str(exc) or connection_failures >= config.get('max_connection_failures', 25):
                state.update(status='blocked', reason='connection unavailable: ' + str(exc)[:150])
                save(state)
                report('connection_blocked', phase=index, reason=state['reason'])
                return
            report('connection_retry', attempt=connection_failures, reason=str(exc)[:160])
            time.sleep(MAX_POLL)
            continue
        if state['status'] == 'ready':
            if snap['stop'] or snap['composerLength']:
                state.update(status='blocked', reason='ChatGPT is busy or composer contains unsent text')
                save(state)
                report('blocked', phase=index, reason=state['reason'])
                return
            prompt = phase_prompt(phase, state['run_id'])
            request_id = f'mobile-queue-{state["run_id"]}-{index}'
            state.update(status='sending', baseline=snap['assistantId'],
                         sent_at=time.time(), request_id=request_id)
            save(state)  # Crash-safe: an ambiguous send is NEVER repeated.
            try:
                tab_id = rpc(hub, "chrome.tabs.query({}).then(ts=>ts.find(t=>t.url?.startsWith(" +
                                  json.dumps(CHAT_URL) + "))?.id??-1)", timeout=10)
                if not isinstance(tab_id, int) or tab_id < 0:
                    raise RuntimeError('Aurora Hub cannot resolve the exact conversation tab')
                result = send_via_aurora(hub, tab_id, prompt, request_id)
            except Exception as exc:
                state.update(status='blocked', reason='delivery uncertain: ' + str(exc)[:130])
                save(state)
                report('delivery_uncertain', phase=index)
                return
            if not result.get('ok'):
                state.update(status='blocked', reason='Aurora delivery not confirmed: ' + str(result.get('error', 'unknown'))[:110])
                save(state)
                report('delivery_unconfirmed', phase=index)
                return
            state['status'] = 'waiting'
            save(state)
            report('phase_sent', phase=phase['id'], via=result.get('via', 'aurora'))
            stable_id = ''
            stable_count = 0
            idle_since = None
        elif state['status'] == 'waiting':
            if time.time() - state.get('sent_at', time.time()) > config.get('max_phase_seconds', 10800):
                state.update(status='blocked', reason='phase exceeded configured runtime limit')
                save(state)
                report('timeout', phase=index)
                return
            if snap['stop'] or snap['assistantId'] == state.get('baseline') or not snap['assistantText'].strip():
                stable_id = ''
                stable_count = 0
                idle_since = None
            else:
                fingerprint = hashlib.sha256((snap['assistantId'] + snap['assistantText']).encode()).hexdigest()
                stable_count = stable_count + 1 if fingerprint == stable_id else 1
                stable_id = fingerprint
                idle_since = idle_since or time.time()
                if stable_count >= 3 and time.time() - idle_since >= 15:
                    process_result(state, phase, snap['assistantText'])
                    if state['status'] == 'blocked':
                        return
                    stable_id = ''
                    stable_count = 0
                    idle_since = None
        time.sleep(config.get('poll_seconds', 8))


def main():
    parser = argparse.ArgumentParser(description='Aurora Hub sequential mobile phases')
    parser.add_argument('action', choices=['status', 'dry-run', 'probe', 'run', 'start', 'stop', 'retry', 'recheck', 'approve', 'self-test'])
    parser.add_argument('--phase', type=int, help='Phase to approve')
    args = parser.parse_args()
    config = load(CONFIG)
    if not config or not isinstance(config.get('phases'), list):
        raise SystemExit('Missing PHASE_QUEUE.json')
    ids = [int(p['id']) for p in config['phases']]
    if ids != list(range(len(ids))):
        raise SystemExit('Phases must be ordered, unique and zero-based')
    state = load(STATE, {'run_id': 'not-started', 'phase_index': 0, 'status': 'not-started', 'history': []})
    if args.action == 'status':
        print(json.dumps(state, indent=2, ensure_ascii=False))
    elif args.action == 'dry-run':
        print(json.dumps([{'phase':p['id'], 'name':p['name'], 'checks':len(p.get('checks',[])),
                           'manual_gate':bool(p.get('requires_user_approval'))} for p in config['phases']],
                         indent=2, ensure_ascii=False))
    elif args.action == 'self-test':
        assert completed_marker({'id': 0}, {'run_id': 't'}, 'results\nAURORA_PHASE_DONE:0:t') == 'done'
        assert completed_marker({'id': 0}, {'run_id': 't'}, 'results\nAURORA_PHASE_DONE:1:t') is None
        assert completed_marker({'id': 0}, {'run_id': 't'}, 'AURORA_PHASE_BLOCKED:0:t') == 'blocked'
        assert completed_marker({'id': 0}, {'run_id': 't'}, 'AURORA_PHASE_DONE:0:t\nextra') is None
        assert all(phase_prompt(p, 'test').count('AURORA_PHASE_REQUEST:') == 1 for p in config['phases'])
        print('SELF_TEST=PASS', len(ids), 'phases')
    elif args.action == 'probe':
        chat, hub = peers()
        snap = snapshot(chat)
        print(json.dumps({'chat': chat['url'], 'aurora_hub': hub['url'], 'idle': not snap['stop'],
                          'composer_empty': snap['composerLength'] == 0,
                          'native_autocontinue': native_auto_enabled(hub)}, indent=2))
    elif args.action == 'stop':
        if state['status'] not in ('completed', 'blocked', 'paused'):
            state['resume_state'] = state['status']
            state['status'] = 'paused'; save(state)
        print('PAUSED', state['phase_index'])
    elif args.action == 'approve':
        if args.phase is None or args.phase not in ids:
            raise SystemExit('Use --phase with a valid number')
        state.setdefault('approvals', {})[str(args.phase)] = True
        if state['status'] == 'blocked' and state['phase_index'] == args.phase and state.get('reason', '').startswith('explicit approval'):
            state['status'] = 'ready'; state['reason'] = ''
        save(state)
        print('APPROVED', args.phase)
    elif args.action == 'retry':
        if state['status'] != 'paused':
            raise SystemExit('Resume only from paused; blocked phases must be reviewed or rechecked')
        state['status'] = state.pop('resume_state', 'ready')
        state['reason'] = ''
        save(state); print('RESUMED', state['phase_index'], state['status'])
    elif args.action == 'recheck':
        if state['status'] != 'blocked' or not state.get('model_done'):
            raise SystemExit('Recheck only a phase previously finished by ChatGPT but blocked in local tests')
        phase = config['phases'][state['phase_index']]
        ok, why = verify(phase)
        if not ok: raise SystemExit('Verification still failing: ' + why)
        state.setdefault('history', []).append({'phase': phase['id'], 'verified_at': time.time()})
        state['phase_index'] += 1; state['status'] = 'ready'; state['reason'] = ''
        state.pop('model_done', None); state.pop('baseline', None)
        save(state); print('PHASE_RECHECK_PASSED', phase['id'])
    elif args.action == 'run':
        supervise(config)
    elif args.action == 'start':
        if state['status'] not in ('not-started', 'ready', 'waiting'):
            raise SystemExit('Cannot launch supervisor in state: ' + state['status'])
        cmd = [sys.executable, str(Path(__file__).resolve()), 'run']
        LOG.parent.mkdir(parents=True, exist_ok=True)
        with LOG.with_suffix('.out').open('a', encoding='utf-8') as sink:
            p = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=sink, stderr=subprocess.STDOUT,
                                 creationflags=(getattr(subprocess, 'DETACHED_PROCESS', 0) |
                                                getattr(subprocess, 'CREATE_NEW_PROCESS_GROUP', 0)),
                                 close_fds=True)
        print('SUPERVISOR_LAUNCHED', p.pid)


if __name__ == '__main__':
    main()
