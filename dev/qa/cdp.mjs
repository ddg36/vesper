// The CDP driver for vesper's visual checks: an isolated browser context (none of the person's
// tabs or cookies) on Brave's debugging port, one kept tab, console errors by origin,
// screenshots after the page settles. Usage: import { session, loggedIn } from './dev/qa/cdp.mjs'.
import fs from 'node:fs';

export const sleep = ms => new Promise(r => setTimeout(r, ms));
const KEEP = new URL('../../users/development/qa/tab.json', import.meta.url);

export async function session() {
  const version = await (await fetch('http://127.0.0.1:' + (process.env.CDP_PORT ?? '9222') + '/json/version')).json();
  const ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0;
  const pending = new Map();
  const errors = [];
  const dialogs = [];
  let sessionId = '';
  // An error's origin: vesper's own, ComfyUI's iframe, or anything else on the page.
  const origin = url => (!url ? 'vesper' : /:8188\//.test(url) ? 'comfyui' : /:(1420|1421|7780)\//.test(url) ? 'vesper' : 'other');
  const tag = (url, text) => { const o = origin(url); return o === 'vesper' ? text : `[${o}] ${text}`; };
  // A frozen page never answers: every command gives up after `ms` instead of hanging the run.
  const send = (method, params = {}, sid, ms = 60000) => new Promise((res, rej) => {
    const i = ++id;
    const timer = setTimeout(() => { pending.delete(i); rej(new Error(`${method}: no answer in ${ms / 1000} s`)); }, ms);
    pending.set(i, { res: v => { clearTimeout(timer); res(v); }, rej: e => { clearTimeout(timer); rej(e); } });
    ws.send(JSON.stringify({ id: i, method, params, ...(sid && { sessionId: sid }) }));
  });
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); return; }
    if (m.method === 'Runtime.exceptionThrown') { const d = m.params.exceptionDetails; errors.push(tag(d?.url ?? d?.stackTrace?.callFrames?.[0]?.url, d?.exception?.description ?? d?.text)); }
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(tag(m.params.stackTrace?.callFrames?.[0]?.url, m.params.args.map(a => a.value ?? a.description ?? '').join(' ')));
    // Leaving a page with a draft asks first: that one is accepted; any other dialog is noted and dismissed (a run never hangs on it).
    if (m.method === 'Page.javascriptDialogOpening') {
      const accept = m.params.type === 'beforeunload';
      if (!accept) dialogs.push(`${m.params.type}: ${m.params.message}`);
      send('Page.handleJavaScriptDialog', { accept }, m.sessionId).catch(() => {});
    }
  };
  // One tab kept open between runs (tab.json): attached again, never closed by a run; one that
  // does not answer in 5 s (frozen, discarded) gets a new tab in the same context.
  let saved = null;
  try { saved = JSON.parse(fs.readFileSync(KEEP, 'utf8')); } catch {}
  const { targetInfos } = await send('Target.getTargets', {});
  let { browserContextId, targetId } = saved && targetInfos.some(t => t.targetId === saved.targetId) ? saved : {};
  const attach = async () => { ({ sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })); };
  const fresh = async () => {
    browserContextId ??= (await send('Target.createBrowserContext', { disposeOnDetach: false })).browserContextId;
    ({ targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId }));
    fs.mkdirSync(new URL('.', KEEP), { recursive: true });
    fs.writeFileSync(KEEP, JSON.stringify({ browserContextId, targetId }));
    await attach();
  };
  if (targetId) {
    await attach();
    await send('Page.setWebLifecycleState', { state: 'active' }, sessionId).catch(() => {});
    const alive = await send('Runtime.evaluate', { expression: '1', returnByValue: true }, sessionId, 5000).then(() => true, () => false);
    if (!alive) { console.error('kept tab frozen: a new one in the same context'); await fresh(); }
  } else await fresh();
  const page = (m, p) => send(m, p, sessionId);
  // Brave freezes or discards a background tab after a while: thawed, and told it has focus.
  await page('Page.setWebLifecycleState', { state: 'active' }).catch(e => console.error('thaw:', e.message));
  await page('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
  await page('Page.enable'); await page('Runtime.enable');
  await page('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  const evaluate = async expr => {
    const r = await page('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  /** The tab as it is: visible or hidden, discarded, focused, its URL. */
  const state = () => evaluate(`({ visibility: document.visibilityState, discarded: Boolean(document.wasDiscarded), focus: document.hasFocus(), url: location.href })`);
  const go = async (url, wait = 4000) => { await page('Page.navigate', { url }); await sleep(wait); };
  const until = async (expr, ms = 20000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await evaluate(expr).catch(() => false)) return true; await sleep(400); } return false; };
  // Every picture waits 10 s first: the page settles before it is taken.
  const shot = async path => { await sleep(10000); const r = await page('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path, Buffer.from(r.data, 'base64')); return path; };
  /** Clicks the first visible element whose text (or title / aria-label) contains `text`, within `scope` (a selector). */
  const click = (text, scope = 'body') => evaluate(`(() => { const want = ${JSON.stringify(text)}; const els = [...document.querySelectorAll(${JSON.stringify(scope)} + ' button, ' + ${JSON.stringify(scope)} + ' [role=menuitem], ' + ${JSON.stringify(scope)} + ' [role=tab], ' + ${JSON.stringify(scope)} + ' a')].filter(e => e.checkVisibility()); const el = els.find(e => (e.textContent ?? '').includes(want) || (e.getAttribute('title') ?? '').includes(want) || (e.getAttribute('aria-label') ?? '').includes(want)); if (!el) return false; el.click(); return true; })()`);
  /** Opens the menu of the visible trigger matching `selector` unless it is open already (aria-expanded), then picks `item`. */
  const openMenu = async (selector, item) => {
    const opened = await evaluate(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(selector)})].find(e => e.checkVisibility()); if (!b) return false; const t = b.closest('[aria-expanded]') ?? b; if (t.getAttribute('aria-expanded') !== 'true') b.click(); return true; })()`);
    if (!opened) return false;
    await until(`[...document.querySelectorAll('[role=menu]')].some(m => m.checkVisibility())`, 3000);
    return item ? click(item, '[role=menu]') : true;
  };
  /** Reloads only when the UI broke (vesper's "a part failed to load"): otherwise Vite's HMR keeps it current. */
  const healed = async () => {
    if (!(await evaluate(`Boolean(document.getElementById('vesper-broken'))`).catch(() => true))) return false;
    await page('Page.reload', { ignoreCache: true }); await sleep(8000); return true;
  };
  // The tab stays: only this run's connection goes.
  const close = async () => { await send('Target.detachFromTarget', { sessionId }).catch(() => {}); ws.close(); };
  return { page, evaluate, state, go, until, shot, click, openMenu, healed, close, errors, dialogs, send, browserContextId };
}

/** Logged in as the test account (test/test) at `base`; the kept tab is often in already. */
export async function loggedIn(s, base = 'http://localhost:1420') {
  const here = await s.evaluate('location.origin').catch(() => '');
  if (here === base && (await s.evaluate(`fetch('/api/auth/me').then(r => r.ok)`).catch(() => false))) return;
  await s.go(`${base}/`, 3000);
  const r = await s.evaluate(`fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'test', password: 'test', remember: true }) }).then(r => r.status)`);
  if (r !== 200) throw new Error('login ' + r);
  await s.page('Page.reload', {}); await sleep(5000);
}
