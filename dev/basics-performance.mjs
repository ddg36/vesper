// Run Vite first, then: node dev/basics-performance.mjs [--baseline]
// Uses a disposable Chrome CDP context; never navigates an existing user tab.
import { readdir, writeFile } from 'node:fs/promises';
const production = process.argv.includes('--production');
const base = process.env.VESPER_TEST_URL || `http://127.0.0.1:${production ? 1421 : 1420}`;
const cdp = process.env.VESPER_TEST_CDP || 'http://127.0.0.1:9222';
const { webSocketDebuggerUrl } = await (await fetch(`${cdp}/json/version`)).json();
const ws = new WebSocket(webSocketDebuggerUrl);
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
let id = 0;
const pending = new Map();
const exceptions = [];
const requests = [];
ws.onmessage = ({ data }) => {
  const message = JSON.parse(data);
  if (message.id) {
    const call = pending.get(message.id);
    if (!call) return;
    clearTimeout(call.timer);
    pending.delete(message.id);
    message.error ? call.reject(new Error(JSON.stringify(message.error))) : call.resolve(message.result);
  }
  if (message.method === 'Runtime.exceptionThrown') exceptions.push(message.params.exceptionDetails);
  if (message.method === 'Network.requestWillBeSent') requests.push(message.params.request.url);
};
const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
  const key = ++id;
  const timer = setTimeout(() => { pending.delete(key); reject(new Error(`${method} timed out`)); }, 60_000);
  pending.set(key, { resolve, reject, timer });
  ws.send(JSON.stringify({ id: key, method, params, sessionId }));
});
const { browserContextId } = await send('Target.createBrowserContext');
try {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId, background: true });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Runtime.enable', {}, sessionId);
  await send('Page.enable', {}, sessionId);
  await send('Emulation.setFocusEmulationEnabled', { enabled: true }, sessionId);
  await send('Network.enable', {}, sessionId);
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
  if (production) {
    // This context has no account: serve deterministic auth responses locally.
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `
      const nativeFetch = window.fetch;
      window.fetch = (input, init) => {
        const url = new URL(typeof input === 'string' ? input : input.url, location.href);
        if (!url.pathname.startsWith('/api/')) return nativeFetch(input, init);
        const profiles = url.pathname === '/api/auth/profiles';
        return Promise.resolve(new Response(JSON.stringify(profiles
          ? [{ id: 1, name: 'Performance fixture', has_password: false }]
          : { error: 'unauthorized' }), { status: profiles ? 200 : 401, headers: { 'content-type': 'application/json' } }));
      };
      window.EventSource = class extends EventTarget { close() {} };
    ` }, sessionId);
  }
  await send('Page.navigate', { url: `${base}/${production ? '' : 'basics-performance.html'}` }, sessionId);
  const evaluate = expression => send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
  for (let attempt = 0; attempt < 100; attempt++) {
    const ready = await evaluate(production ? 'document.body.textContent.includes("Performance fixture")' : 'typeof window.runBasicsPerformance === "function"');
    if (ready.result?.value) break;
    if (attempt === 99 || exceptions.length) {
      const page = await evaluate('({ url: location.href, text: document.body.innerText.slice(0, 2000), html: document.body.innerHTML.slice(0, 2000) })');
      throw new Error(`Fixture failed to load: ${JSON.stringify({ exceptions, page: page.result?.value, requests })}`);
    }
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  let result;
  if (production) {
    const startupVendors = requests.filter(url => /vendor-(mermaid|elk|cytoscape|terminal|pdf|audio-stretch)|ImageLightbox-/.test(url));
    if (startupVendors.length) throw new Error(`Eager vendor requests: ${startupVendors.join(', ')}`);
    const files = await readdir(new URL('./.performance/after/assets/', import.meta.url));
    const mermaid = files.find(file => /^vendor-mermaid-.*\.js$/.test(file));
    const terminal = files.find(file => /^vendor-terminal-.*\.js$/.test(file));
    const imageEditor = files.find(file => /^ImageLightbox-.*\.js$/.test(file));
    if (!mermaid || !terminal || !imageEditor) throw new Error('Optional feature chunks are missing');
    result = await evaluate(`(async () => {
      const mermaid = (await import(${JSON.stringify(`/assets/${mermaid}`)})).default;
      mermaid.initialize({ startOnLoad: false, securityLevel: 'strict' });
      const graph = await mermaid.render('performance-diagram', 'flowchart LR; A-->B');
      const module = await import(${JSON.stringify(`/assets/${terminal}`)});
      const Terminal = Object.values(module).find(value => typeof value?.Terminal === 'function')?.Terminal;
      if (!Terminal) throw new Error('Terminal export missing');
      const host = document.createElement('div');
      document.body.append(host);
      const term = new Terminal({ cols: 40, rows: 4 });
      term.open(host);
      await new Promise(resolve => term.write('Vesper test', resolve));
      const text = term.buffer.active.getLine(0).translateToString(true);
      term.dispose(); host.remove();
      const imageModule = await import(${JSON.stringify(`/assets/${imageEditor}`)});
      return { checks: { loginRendered: true, optionalVendorsDeferred: true, mermaidRenders: graph.svg.includes('<svg'), terminalWrites: text === 'Vesper test', imageEditorDeferred: true, imageEditorLoads: typeof imageModule.ImageLightbox === 'function' } };
    })()`);
    const screenshot = await send('Page.captureScreenshot', { format: 'png' }, sessionId);
    await writeFile(new URL('./.performance/production-login.png', import.meta.url), Buffer.from(screenshot.data, 'base64'));
  } else result = await evaluate('window.runBasicsPerformance()');
  if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
  if (!production) {
    const screenshot = await send('Page.captureScreenshot', { format: 'png' }, sessionId);
    await writeFile(new URL('./.performance/basics-preview.png', import.meta.url), Buffer.from(screenshot.data, 'base64'));
  }
  const value = result.result.value;
  if (!production) {
    const prepare = async kind => (await evaluate(`window.prepareGestureInput(${JSON.stringify(kind)})`)).result.value;
    const mouse = (type, x, y) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 }, sessionId);
    const readGesture = async () => (await evaluate('window.gestureInputResult')).result.value;
    const resized = await prepare('resize');
    await mouse('mousePressed', resized.x, resized.y);
    await mouse('mouseMoved', resized.group.left + resized.group.width * .7, resized.y + 60);
    await mouse('mouseReleased', resized.group.left + resized.group.width * .75, resized.y + 60);
    value.checks.resizeBrowserDragOutsideHandle = Math.abs((await readGesture()).ratio - .75) < .01;
    await evaluate(`document.querySelector('.vesper-resizable-handle').focus()`);
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Home', code: 'Home', windowsVirtualKeyCode: 36 }, sessionId);
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Home', code: 'Home', windowsVirtualKeyCode: 36 }, sessionId);
    value.checks.resizeBrowserKeyboard = Math.abs((await readGesture()).ratio - .1) < .001;
    const sorted = await prepare('sort');
    await mouse('mousePressed', sorted.x, sorted.y);
    await mouse('mouseMoved', sorted.x, sorted.y + 5);
    await mouse('mouseMoved', sorted.x, sorted.y + 120);
    await mouse('mouseReleased', sorted.x, sorted.y + 120);
    const sortedResult = await readGesture();
    value.checks.sortableBrowserDragOutsideHandle = sortedResult.moves.length === 1 && sortedResult.moves[0][1] === 2;
    const drawer = await prepare('drawer');
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: drawer.x, y: drawer.y, id: 1 }] }, sessionId);
    await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: drawer.x, y: drawer.y + 120, id: 1 }] }, sessionId);
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }, sessionId);
    value.checks.drawerBrowserTouch = (await readGesture()).closes === 1;
  }
  const report = { ...value, failed: Object.keys(value.checks).filter(key => !value.checks[key]), exceptions };
  const phase = production ? 'production' : process.argv.includes('--baseline') ? 'before' : 'after';
  await writeFile(new URL(`./vesper-performance-${phase}.json`, import.meta.url), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
  if (phase !== 'before' && (report.failed.length || exceptions.length)) process.exitCode = 1;
} finally {
  await send('Target.disposeBrowserContext', { browserContextId });
  ws.close();
}
