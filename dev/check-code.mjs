// UI Studio's Code tool in a real browser: a blueprint page (?bp=), Find, Pick, undo/redo. Needs the dev
// server (:1420) and a Chromium with remote debugging (CDP=http://localhost:9223 by default). It works in a
// fresh session of its own window (?surface=codetest) and discards the blueprint it made, so no work is touched.
const CDP = process.env.CDP ?? 'http://localhost:9223';
const APP = process.env.APP ?? 'http://127.0.0.1:1420';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const failures = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures.push(what); };

const target = await (await fetch(`${CDP}/json/new?${APP}/?surface=codetest`, { method: 'PUT' })).json();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise(r => (ws.onopen = r));
let id = 0;
const waiting = {};
const pageErrors = [];
ws.onmessage = m => {
  const d = JSON.parse(m.data);
  if (d.id) waiting[d.id]?.(d);
  else if (d.method === 'Runtime.exceptionThrown') pageErrors.push(d.params.exceptionDetails.exception?.description?.split('\n')[0] ?? 'error');
};
const call = (method, params = {}) => new Promise(r => { waiting[++id] = r; ws.send(JSON.stringify({ id, method, params })); });
const ev = async expression => {
  const r = await call('Runtime.evaluate', { returnByValue: true, awaitPromise: true, expression });
  return r.result.exceptionDetails ? `ERR ${r.result.exceptionDetails.text}` : r.result.result.value;
};
const key = async (k, code, modifiers, vk) => {
  for (const type of ['rawKeyDown', 'keyUp']) await call('Input.dispatchKeyEvent', { type, key: k, code, modifiers, windowsVirtualKeyCode: vk });
  await sleep(300);
};
const until = async (expression, ms = 15000) => {
  for (let t = 0; t < ms; t += 250) { if (await ev(expression)) return true; await sleep(250); }
  return false;
};
const click = text => ev(`(() => { const b = [...document.querySelectorAll('button,[role=tab]')].find(b => b.textContent.trim() === ${JSON.stringify(text)}); b?.click(); return !!b; })()`);

let name = '';
try {
  await call('Runtime.enable');
  await call('Emulation.setDeviceMetricsOverride', { width: 1500, height: 900, deviceScaleFactor: 1, mobile: false });
  check(await until(`!![...document.querySelectorAll('nav *, header *')].find(e => e.children.length === 0 && e.textContent.trim() === 'UI Studio')`), 'app loads');
  await ev(`[...document.querySelectorAll('nav *, header *')].find(e => e.children.length === 0 && e.textContent.trim() === 'UI Studio').click()`);
  await sleep(800);
  await click('Code');
  await sleep(800);
  await click('New session');
  check(await until(`!!document.querySelector('.vesper-code-editor-input')`, 25000), 'Code opens a file by itself');
  check(await until(`(document.querySelector('iframe')?.contentDocument?.querySelectorAll('textarea,input').length ?? 0) > 0`, 25000), 'the preview shows the app');

  await ev(`(() => { const t = document.querySelector('.vesper-code-editor-input'); t.focus(); t.setSelectionRange(0, 0); })()`);
  await call('Input.insertText', { text: '// ' });
  check(await until(`document.querySelector('iframe').src.includes('bp=')`, 15000), 'an edit makes a blueprint page (?bp=)');
  name = await ev(`new URL(document.querySelector('iframe').src).searchParams.get('bp')`);
  check(await until(`document.querySelector('iframe').contentDocument.querySelectorAll('textarea,input').length > 0`, 20000), 'the blueprint page renders');

  const tabs = () => ev(`[...document.querySelectorAll('.vesper-code [role=tab]')].map(e => e.textContent.trim()).join(',')`);
  const noise = () => ev(`document.querySelector('.vesper-code-notice')?.textContent ?? ''`);
  await click('Find');
  await sleep(500);
  await ev(`document.querySelector('iframe').contentDocument.querySelector('textarea,input').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))`);
  await sleep(2500);
  const found = (await tabs()).split(',').filter(Boolean);
  check(found.length >= 2 && !/ENOENT|Error/.test(await noise()), `Find opens related files (${found.join(' ')})`);

  await click('Pick');
  await sleep(500);
  await ev(`document.querySelector('iframe').contentDocument.querySelector('button').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))`);
  await sleep(1500);
  check(!/ENOENT|Error/.test(await noise()), 'Pick opens a file without an error');

  await ev(`(() => { const t = document.querySelector('.vesper-code-editor-input'); t.focus(); t.setSelectionRange(0, 0); })()`);
  await call('Input.insertText', { text: 'QQQ' });
  const has = () => ev(`document.querySelector('.vesper-code-editor-input').value.startsWith('QQQ')`);
  const before = await has();
  await key('z', 'KeyZ', 2, 90);
  const undone = await has();
  await key('Z', 'KeyZ', 10, 90);
  const redone = await has();
  await key('z', 'KeyZ', 2, 90);
  check(before && !undone && redone, 'Ctrl+Z undoes and Ctrl+Shift+Z redoes');
  check(pageErrors.length === 0, `no page errors ${pageErrors.slice(0, 2).join(' | ')}`);
} catch (err) {
  check(false, `script error: ${err.message}`);
} finally {
  if (name) await ev(`fetch('/__blueprints/discard/${name}', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).then(r => r.status)`);
  await fetch(`${CDP}/json/close/${target.id}`).catch(() => undefined);
  ws.close();
}
console.log(failures.length ? `${failures.length} failed` : 'code ok');
process.exit(failures.length ? 1 : 0);
