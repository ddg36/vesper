# Debug probe for Vesper's WebKit window (window.py), off unless VESPER_PROBE_DIR is set.
# Every second it writes one line to <dir>/probe.log about the page: visibility,
# frames per second, the longest the main thread stalled, JS errors, and whether the
# chat looks busy. A file <dir>/cmd.js is run in the page once (result in <dir>/cmd.out),
# so a session can be driven and watched without a browser debugger.
# VESPER_PROBE_LOGIN=name:password logs that person in when the page has no session.
import json
import os
import time

import gi
from gi.repository import GLib, WebKit2

SCRIPT = r"""
(() => {
  let last = performance.now(), maxLag = 0, frames = 0, prevFrames = 0, prevAt = performance.now();
  const errors = [];
  setInterval(() => { const n = performance.now(); maxLag = Math.max(maxLag, n - last - 100); last = n; }, 100);
  (function f() { frames++; requestAnimationFrame(f); })();
  addEventListener('error', e => errors.push(String(e.message).slice(0, 160)));
  addEventListener('unhandledrejection', e => errors.push('rejection ' + String(e.reason).slice(0, 160)));
  const LOGIN = __LOGIN__;
  if (LOGIN) addEventListener('DOMContentLoaded', async () => {
    const me = await fetch('/api/auth/me');
    if (me.ok) return;
    await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: LOGIN[0], password: LOGIN[1], client: 'app' }) });
    location.reload();
  });
  window.__probe = () => {
    const now = performance.now();
    const fps = (frames - prevFrames) / ((now - prevAt) / 1000);
    prevFrames = frames; prevAt = now;
    const lag = Math.round(maxLag); maxLag = 0;
    const stop = !![...document.querySelectorAll('button')].find(b => /Esc/.test(b.title) && b.offsetParent);
    return JSON.stringify({
      vis: document.visibilityState, focus: document.hasFocus(), fps: Math.round(fps), lagMs: lag, stopButton: stop,
      pill: document.querySelector('.vesper-pi-status')?.innerText ?? null, nodes: document.getElementsByTagName('*').length,
      errors: errors.splice(0),
    });
  };
})();
"""


def attach(view, folder, login=None):
    os.makedirs(folder, exist_ok=True)
    pair = login.split(':', 1) if login else None
    source = SCRIPT.replace('__LOGIN__', json.dumps(pair))
    script = WebKit2.UserScript.new(source, WebKit2.UserContentInjectedFrames.TOP_FRAME, WebKit2.UserScriptInjectionTime.START, None, None)
    view.get_user_content_manager().add_script(script)
    log = open(os.path.join(folder, 'probe.log'), 'a', buffering=1)
    cmd_path, out_path = os.path.join(folder, 'cmd.js'), os.path.join(folder, 'cmd.out')

    def finished(source_view, result, kind):
        try:
            value = source_view.run_javascript_finish(result).get_js_value().to_string()
        except Exception as error:
            value = f'ERROR {error}'
        if kind == 'probe':
            log.write(f'{time.strftime("%H:%M:%S")} {value}\n')
        else:
            with open(out_path, 'w') as out:
                out.write(str(value))

    def tick():
        view.run_javascript('window.__probe ? window.__probe() : "no probe yet"', None, finished, 'probe')
        if os.path.exists(cmd_path):
            with open(cmd_path) as f:
                code = f.read()
            os.remove(cmd_path)
            view.run_javascript(code, None, finished, 'cmd')
        return True

    GLib.timeout_add(1000, tick)
