// One command for "does everything still work": Rust tests, UI unit tests,
// the production build and, when the dev servers are up, the gallery in a
// real Chrome (isolated context over CDP). Prints one line per check and
// only the lines that matter when one fails.
//   node dev/check.mjs            everything
//   node dev/check.mjs rust ui    only some: servers, rust, ui, build, blueprints, gallery, app, layout
// `servers` always runs: it warns (never fails) about what makes the rest
// slow or misleading — a dev server down, a backend running code older than
// crate/, migrations it has not run, a busy machine.
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { cpus, homedir, loadavg, tmpdir } from 'node:os';
import { join, relative } from 'node:path';

const root = join(import.meta.dirname, '..');
const only = process.argv.slice(2);
const wanted = name => name === 'servers' || !only.length || only.includes(name);

// A hung step must never hang the check: after `limit` it is killed and fails.
function run(cmd, args, cwd, limit = 300_000) {
  return new Promise(done => {
    const child = spawn(cmd, args, { cwd, shell: process.platform === 'win32' });
    let out = '';
    const timer = setTimeout(() => { out += `\ntimed out after ${limit / 1000}s (killed)`; child.kill('SIGKILL'); }, limit);
    child.stdout.on('data', d => (out += d));
    child.stderr.on('data', d => (out += d));
    child.on('error', err => { clearTimeout(timer); done({ ok: false, out: String(err) }); });
    child.on('close', code => { clearTimeout(timer); done({ ok: code === 0, out }); });
  });
}

function cargo() {
  const local = join(homedir(), '.cargo', 'bin', process.platform === 'win32' ? 'cargo.exe' : 'cargo');
  return existsSync(local) ? local : 'cargo';
}

function files(dir, test) {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    if (name === 'node_modules') return [];
    return statSync(path).isDirectory() ? files(path, test) : test(name) ? [path] : [];
  });
}

const newest = dir => files(dir, () => true).reduce((m, f) => Math.max(m, statSync(f).mtimeMs), 0);
const get = (url, ms = 3000) => fetch(url, { signal: AbortSignal.timeout(ms) }).then(async r => ({ ok: r.ok, json: await r.json().catch(() => null) }), () => null);

/** Several agents share this checkout: for each file a failure names, when it last
 *  changed and who claims it now (dev/claims.ts), so it goes to whoever is on it. */
async function blame(text) {
  const named = [...new Set([...text.matchAll(/(?:ui|crate|pi-extension|dev|src)\/[\w./-]+\.(?:tsx?|rs|mjs|json|css)/g)].map(m => (m[0].startsWith('src/') ? `ui/${m[0]}` : m[0])))];
  const { ownerOf } = await import('../app/pi-extension/claims.ts').catch(() => ({ ownerOf: () => null }));
  const lines = named.filter(f => existsSync(join(root, f))).map(f => {
    const owner = ownerOf(join(root, f), '');
    return `  ${f}: changed ${Math.round((Date.now() - statSync(join(root, f)).mtimeMs) / 60000)} min ago${owner ? ` · claimed by ${owner.agent}${owner.note ? ` (${owner.note})` : ''}` : ''}`;
  });
  return lines.length ? `who touched it:\n${lines.join('\n')}` : '';
}

const checks = {
  async servers() {
    const warnings = [];
    const [backend, vite, chrome] = await Promise.all([get('http://127.0.0.1:7780/health'), get('http://localhost:1420/', 5000), get('http://127.0.0.1:9222/json/version')]);
    if (!backend) warnings.push('backend down on :7780 (cd crate && cargo run)');
    else {
      const crate = join(root, 'app', 'crate');
      const changed = Math.max(newest(join(crate, 'src')), newest(join(crate, 'migrations')), statSync(join(crate, 'Cargo.toml')).mtimeMs);
      const started = backend.json?.started_at ?? 0;
      if (!started) warnings.push('backend predates started_at in /health: restart it to know if it is current');
      else if (changed > started) warnings.push(`backend runs code older than crate/ (changed ${Math.round((changed - started) / 60000)} min after it started): restart it`);
      const latest = Math.max(...readdirSync(join(crate, 'migrations')).map(f => parseInt(f, 10)).filter(Number.isFinite));
      if ((backend.json?.db_schema ?? 0) < latest) warnings.push(`backend DB at migration ${backend.json?.db_schema}, crate has ${latest}: restart it`);
      if (backend.json?.status !== 'ok') warnings.push(`backend ${backend.json?.status}: ${JSON.stringify(backend.json?.broken_features)}`);
    }
    if (!vite) warnings.push('Vite down on :1420 (dev/start.sh, or cd dev && npx vite --config ./vite.config.ts): gallery skipped');
    if (!chrome) warnings.push('Chrome CDP down on :9222: gallery skipped');
    const load = loadavg()[0];
    if (load > cpus().length * 2) warnings.push(`machine busy: load ${load.toFixed(0)} on ${cpus().length} cores, everything will be slow (look for runaway processes)`);
    const up = [backend && 'backend', vite && 'vite', chrome && 'chrome'].filter(Boolean).join(', ') || 'none';
    return { ok: true, note: `up: ${up}`, warnings };
  },
  async rust() {
    const { ok, out } = await run(cargo(), ['test'], join(root, 'app', 'crate'));
    const summary = out.match(/test result: .*/)?.[0] ?? '';
    if (ok) return { ok, note: summary.replace(/; finished.*/, '') };
    const failed = out.split('\n').filter(l => /FAILED|panicked|has been running|timed out|^error(\[|:)|^\s+-->/.test(l));
    return { ok, detail: (failed.length ? failed : out.split('\n').slice(-30)).slice(0, 40).join('\n') };
  },
  async ui() {
    const tests = [join(root, 'app', 'ui'), join(root, 'dev'), join(root, 'app', 'pi-extension')].flatMap(dir => files(dir, n => n.endsWith('.test.ts')));
    const results = await Promise.all(tests.map(async t => ({ t, ...(await run('node', ['--experimental-strip-types', '--no-warnings', t], root)) })));
    const bad = results.filter(r => !r.ok);
    if (!bad.length) return { ok: true, note: `${tests.length} test files` };
    const detail = bad.map(r => `${relative(root, r.t)}\n${r.out.split('\n').slice(-15).join('\n')}`).join('\n');
    return { ok: false, detail: `${detail}\n${await blame(detail)}` };
  },
  async build() {
    const outDir = join(tmpdir(), 'vesper-check-build');
    const { ok, out } = await run(join(root, 'dev', 'node_modules', '.bin', 'vite'), ['build', '--config', './vite.config.ts', '--outDir', outDir, '--emptyOutDir'], join(root, 'dev'));
    if (ok) return { ok, note: out.match(/built in [^\n]*/)?.[0] ?? '' };
    return { ok, detail: out.split('\n').filter(l => /error|Error|✘|at |:\d+:\d+/.test(l)).slice(0, 30).join('\n') || out.slice(-2000) };
  },
  async blueprints() {
    const dir = join(root, 'app', 'ui', 'blueprints');
    const names = existsSync(dir) ? readdirSync(dir).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)) : [];
    const results = await Promise.all(names.map(async n => ({ n, ...(await run('node', ['--experimental-strip-types', '--no-warnings', join(root, 'dev', 'blueprint.ts'), 'check', n], root)) })));
    const bad = results.filter(r => !r.ok);
    return bad.length ? { ok: false, detail: bad.map(r => r.out.trim()).join('\n') } : { ok: true, note: `${names.length} apply cleanly` };
  },
  // The gallery lives in the UI Studio tab: every section (Basics,
  // Ornaments, Backgrounds, Skins, Blueprints, modules) must render with no
  // broken demo, and a blueprint frame must carry the app's styles.
  async gallery() {
    return inBrowser('http://localhost:1420/', true, async (value, errors) => {
      let studio = false;
      for (let i = 0; i < 40 && !studio; i++) {
        await new Promise(r => setTimeout(r, 500));
        studio = await value("(() => { const t = [...document.querySelectorAll('[data-menu=tabs] [role=tab]')].find(t => (t.getAttribute('aria-label') || t.textContent).includes('UI Studio')); t?.click(); return !!t; })()");
      }
      await new Promise(r => setTimeout(r, 800));
      const tabs = await value("[...document.querySelectorAll('.vesper-studio-bar [role=tab]')].map(t => t.textContent.trim()).slice(1)") ?? [];
      const broken = [];
      let total = 0;
      for (const [i, tab] of tabs.entries()) {
        await value(`document.querySelectorAll('.vesper-studio-bar [role=tab]')[${i + 1}].click()`);
        await new Promise(r => setTimeout(r, 1200));
        total += await value('document.querySelectorAll(".vesper-gallery-section").length') ?? 0;
        broken.push(...(await value('[...document.querySelectorAll(".vesper-gallery-section")].filter(s => s.querySelector(".vesper-gallery-error")).map(s => s.id)') ?? []).map(id => `${tab}: ${id}`));
        // Blueprint frames must carry the app's styles (a frame in the
        // browser's default font is a variant that lost its CSS).
        if (tab.startsWith('Blueprints')) {
          const unstyled = `[...document.querySelectorAll('.vesper-gallery-bp-frame')].map(f => ({ label: f.querySelector('.vesper-badge')?.textContent, font: f.querySelector('iframe').contentDocument?.body && getComputedStyle(f.querySelector('iframe').contentDocument.body).fontFamily }))`;
          let frames = [];
          for (let t = 0; t < 60; t++) {
            frames = await value(unstyled) ?? [];
            if (frames.length && frames.every(f => f.font && !/^"?Times|^serif$/.test(f.font))) break;
            await new Promise(r => setTimeout(r, 500));
          }
          broken.push(...frames.filter(f => !f.font || /^"?Times|^serif$/.test(f.font)).map(f => `${tab}: frame ${f.label} has no app styles (font ${f.font || 'none'})`));
        }
      }
      const ok = tabs.length > 0 && total > 0 && !broken.length && !errors.length;
      return ok ? { ok, note: `UI Studio: ${tabs.length} gallery tabs, ${total} sections, no errors` } : { ok, detail: [`tabs: ${tabs.length}, sections: ${total}`, ...broken.map(b => `demo failed: ${b}`), ...errors].join('\n') };
    });
  },
  // The app as the agents' test profile (test / test, handoff §9) — never
  // the person's own: the check reads /api/auth/me and stops otherwise.
  async app() {
    return inBrowser('http://localhost:1420/', true, async (value, errors) => {
      const me = await value("fetch('/api/auth/me').then(r => r.json()).then(m => m.user_name ?? JSON.stringify(m))");
      if (me !== 'test') return { ok: false, detail: `logged in as ${me}, not the test profile` };
      let sidebar = 0;
      for (let i = 0; i < 60 && !sidebar; i++) {
        await new Promise(r => setTimeout(r, 500));
        sidebar = await value('document.querySelectorAll(".vesper-ai-chat .vesper-sidebar").length');
      }
      let bar = false;
      for (let i = 0; i < 20 && !bar; i++) {
        bar = await value('!!document.querySelector(".vesper-chat-composer button[type=submit]")');
        if (!bar) await new Promise(r => setTimeout(r, 500));
      }
      const ok = sidebar > 0 && !errors.length;
      return ok ? { ok, note: `as test: chat${bar ? ' + composer' : ''}, no errors` } : { ok, detail: [`chat sidebar: ${sidebar}`, ...errors].join('\n') };
    });
  },
  // "Desfase" hunting: every tab of the app at phone, tablet and desktop
  // width, and at phone width with the tabs as a rail at the side; reports the page scrolling sideways and any box that scrolls
  // sideways or pokes out of the window, unless it is meant to (code,
  // tables, terminals, frames, `Row scroll`).
  async layout() {
    return inBrowser('http://localhost:1420/', true, async (value, errors, send) => {
      const byIssue = {};
      // The tabs, on top or in the rail (both are the tabs' right-click area).
      const NAV = '[data-menu=tabs] [role=tab]';
      // Each width with the tabs on top, then the tightest one with the tabs
      // as a rail at the side (it takes its own column from the view).
      const passes = [390, 820, 1280].map(width => ({ width, rail: false })).concat({ width: 390, rail: true });
      for (const { width, rail } of passes) {
        if (rail) {
          await value(`sessionStorage.setItem('vesper.place.app.nav', JSON.stringify({ place: 'side', side: 'right' })); setTimeout(() => location.reload(), 50)`);
          let shown = false;
          for (let k = 0; k < 30 && !shown; k++) { await new Promise(r => setTimeout(r, 500)); shown = await value("!!document.querySelector('.vesper-navrail [role=tab]')"); }
          if (!shown) (byIssue[`${width}px rail did not appear`] ??= []).push('app');
        }
        await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
        await new Promise(r => setTimeout(r, 800));
        const tabs = await value(`[...document.querySelectorAll('${NAV}')].map(t => t.getAttribute('aria-label') || t.textContent.trim())`) ?? [];
        // A tab with its own sections (the UI Studio) is walked section by section.
        const views = [];
        for (const [i, tab] of tabs.entries()) {
          await value(`document.querySelectorAll('${NAV}')[${i}]?.click()`);
          await new Promise(r => setTimeout(r, 900));
          const sections = await value("[...document.querySelectorAll('.vesper-app-tab:not([style*=none]) .vesper-studio-bar [role=tab]')].map(t => t.textContent.trim())") ?? [];
          views.push({ i, tab, section: null });
          sections.slice(1).forEach((name, k) => views.push({ i, tab: `${tab} › ${name}`, section: k + 1 }));
        }
        for (const { i, tab, section } of views) {
          await value(`document.querySelectorAll('${NAV}')[${i}]?.click()`);
          if (section !== null) await value(`document.querySelectorAll('.vesper-studio-bar [role=tab]')[${section}]?.click()`);
          else await value(`document.querySelector('.vesper-app-tab:not([style*=none]) .vesper-studio-bar [role=tab]')?.click()`);
          await new Promise(r => setTimeout(r, 900));
          const issues = await value(`(() => {
            const MEANT = 'pre, code, table, iframe, canvas, svg, .xterm, .vesper-md-code, .vesper-canvas, .vesper-scroll-x, .vesper-scroll-area, .vesper-button-group, .vesper-table-wrap, .vesper-table-container, .vesper-carousel, .vesper-code-editor-scroll, .vesper-overflow-scroll, .vesper-overflow-scroll-x, .vesper-toggle-group, .vesper-textarea.is-grid';
            const path = el => { const parts = []; for (let e = el; e && e !== document.body && parts.length < 3; e = e.parentElement) { const c = [...e.classList].find(c => c.startsWith('vesper-') && !/^vesper-(row|stack|gap|align|justify|wrap)/.test(c)); parts.unshift(c ? '.' + c : e.tagName.toLowerCase()); } return parts.join(' > '); };
            const out = [];
            const root = document.documentElement;
            if (root.scrollWidth > root.clientWidth + 1) out.push('page scrolls sideways (' + root.scrollWidth + ' > ' + root.clientWidth + ')');
            // The app is a Screen: a view taller than its room scrolls inside it, never the page.
            if (root.scrollHeight > root.clientHeight + 1) out.push('page scrolls up and down (' + root.scrollHeight + ' > ' + root.clientHeight + ')');
            const shown = el => el.offsetParent !== null || getComputedStyle(el).position === 'fixed';
            // What makes a box wide: its outermost child past its right edge.
            const widest = el => { const edge = el.getBoundingClientRect().left + el.clientWidth + 1; const d = [...el.querySelectorAll('*')].find(d => d.getBoundingClientRect().right > edge && (d.parentElement === el || d.parentElement.getBoundingClientRect().right <= edge)); return d ? ', widest: ' + path(d) + ' ' + Math.round(d.getBoundingClientRect().width) + 'px' : ''; };
            for (const el of document.querySelectorAll('body *')) {
              if (!shown(el) || el.closest(MEANT)) continue;
              const cs = getComputedStyle(el);
              if (/(auto|scroll)/.test(cs.overflowX) && el.scrollWidth > el.clientWidth + 1) out.push(path(el) + ' scrolls sideways (' + el.scrollWidth + ' > ' + el.clientWidth + ')' + widest(el));
              const r = el.getBoundingClientRect();
              const pokes = e => e && e !== document.body && e.getBoundingClientRect().right > root.clientWidth + 1 && getComputedStyle(e).position !== 'fixed';
              // Contained by an ancestor that clips or scrolls: that one reports it (or it is meant).
              const clipped = e => { for (let a = e.parentElement; a && a !== document.body; a = a.parentElement) if (getComputedStyle(a).overflowX !== 'visible') return true; return false; };
              // Only the outermost box that pokes out: its children follow it.
              if (r.width && pokes(el) && !pokes(el.parentElement) && !clipped(el) && !el.parentElement?.closest(MEANT)) out.push(path(el) + ' pokes out of the window by ' + Math.round(r.right - root.clientWidth) + 'px');
            }
            return [...new Set(out)].slice(0, 6);
          })()`) ?? [];
          for (const issue of issues) (byIssue[`${width}px${rail ? ' rail' : ''} ${issue}`] ??= []).push(tab);
        }
      }
      const found = Object.entries(byIssue).map(([issue, tabs]) => `${issue}  [${tabs.join(', ')}]`);
      if (errors.length) found.push(...errors.map(e => `exception: ${e}`));
      return found.length ? { ok: false, detail: found.slice(0, 40).join('\n') } : { ok: true, note: 'every tab at 390 / 820 / 1280 px and at 390 with the rail: nothing sideways, the page never scrolls' };
    });
  },
};

/** Opens `url` in a new, isolated browser context (the person's own tabs,
 *  cookies and sessions are never touched), optionally logged in as the
 *  test profile, runs `inspect`, then throws the context away. */
async function inBrowser(url, login, inspect) {
  const up = u => fetch(u, { signal: AbortSignal.timeout(3000) }).then(r => r.ok, () => false);
  if (!(await up('http://127.0.0.1:9222/json/version')) || !(await up('http://localhost:1420/'))) {
    return { ok: true, note: 'skipped (needs Chrome on :9222 and Vite on :1420)' };
  }
  if (login && !(await up('http://127.0.0.1:7780/health'))) return { ok: true, note: 'skipped (backend down)' };
  const { webSocketDebuggerUrl } = await (await fetch('http://127.0.0.1:9222/json/version')).json();
  const ws = new WebSocket(webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  const errors = [];
  const send = (method, params = {}, sessionId) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params, sessionId })); });
  ws.onmessage = m => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) { pending.get(d.id)(d.result ?? d); pending.delete(d.id); }
    if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description?.split('\n')[0] ?? d.params.exceptionDetails.text);
  };
  await new Promise(r => (ws.onopen = r));
  const { browserContextId } = await send('Target.createBrowserContext');
  const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId, background: true });
  // Killed halfway (Ctrl+C, a timeout): the context goes too, or its page
  // would stay open in the person's Chrome, still running the app.
  const bye = () => { ws.send(JSON.stringify({ id: ++id, method: 'Target.disposeBrowserContext', params: { browserContextId } })); setTimeout(() => process.exit(130), 300); };
  process.once('SIGINT', bye);
  process.once('SIGTERM', bye);
  try {
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    await send('Runtime.enable', {}, sessionId);
    const value = async expr => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, sessionId)).result?.value;
    if (login) {
      await send('Page.navigate', { url: 'http://localhost:1420/api/auth/me' }, sessionId);
      await new Promise(r => setTimeout(r, 1000));
      const status = await value("fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'test', password: 'test', client: 'app' }) }).then(r => r.status)");
      if (status !== 200) return { ok: false, detail: `login as test failed (${status}): does the test profile exist? (handoff §9)` };
    }
    await send('Page.navigate', { url }, sessionId);
    errors.length = 0;
    return await inspect(value, errors, (method, params) => send(method, params, sessionId));
  } finally {
    process.off('SIGINT', bye);
    process.off('SIGTERM', bye);
    await send('Target.closeTarget', { targetId });
    await send('Target.disposeBrowserContext', { browserContextId });
    ws.close();
  }
}

const names = Object.keys(checks).filter(wanted);
const started = Date.now();
const results = await Promise.all(names.map(async name => {
  const t = Date.now();
  const result = await checks[name]().catch(err => ({ ok: false, detail: String(err?.stack ?? err) }));
  return { name, ms: Date.now() - t, ...result };
}));
for (const r of results) {
  console.log(`${r.ok ? (r.warnings?.length ? '⚠' : '✓') : '✗'} ${r.name.padEnd(10)} ${(r.ms / 1000).toFixed(1).padStart(5)}s  ${r.note ?? ''}`);
  for (const w of r.warnings ?? []) console.log(`    ⚠ ${w}`);
  if (!r.ok && r.detail) console.log(r.detail.replace(/^/gm, '    '));
}
const failed = results.filter(r => !r.ok).length;
console.log(failed ? `\n${failed} check(s) failed` : `\nall OK in ${((Date.now() - started) / 1000).toFixed(1)}s`);
process.exit(failed ? 1 : 0);
