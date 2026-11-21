
(function() {
  const queue = [];
  window.addEventListener('message', function earlyHello(e) {
    if (e.data?.type === 'AURORA_EXT_HELLO') {
      queue.push(e);
      try { window.parent.postMessage({ type: 'AURORA_EXT_ACK' }, '*'); } catch(_) {}
    }
  });
  globalThis.__aurora_ext_hello_queue = queue;
})();

globalThis.html = globalThis.htm.bind(globalThis.preact.h);

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/ui/sw.js").catch(() => {});
}

window.addEventListener("error", ev => {

console.error("[Aurora v2] window error", ev.message, ev.filename, ev.lineno, ev.colno, ev.error);

// Blindaje: un SyntaxError en un .js compartido (ej. List.js) rompe el import
// de medio Aurora y deja la pantalla en blanco, sin pista de qué archivo fue.
// Acá lo hacemos visible en vez de invisible.
try {
  var esScriptRoto = ev && !ev.error && ev.filename && /\/ui\/.+\.js/.test(ev.filename)
    && /SyntaxError|Unexpected|is not defined|import|export/.test(String(ev.message || ""));
  if (esScriptRoto && !document.getElementById("aurora-boot-error")) {
    var box = document.createElement("pre");
    box.id = "aurora-boot-error";
    box.style.cssText = "position:fixed;inset:0;margin:0;padding:24px;z-index:2147483647;"
      + "background:#140f1a;color:#f8b4b4;font:12px/1.5 ui-monospace,monospace;overflow:auto;white-space:pre-wrap";
    box.textContent = "Aurora no pudo bootear — un módulo tiene un error.\n\n"
      + "Archivo:  " + ev.filename + ":" + ev.lineno + ":" + ev.colno + "\n"
      + "Error:    " + ev.message + "\n\n"
      + "Corregí ese archivo y recargá. (scripts/aurora-check.sh --syntax los detecta a todos.)";
    (document.body || document.documentElement).appendChild(box);
  }
} catch (_) {}

});

window.addEventListener("unhandledrejection", ev => {

console.error("[Aurora v2] unhandled rejection", ev.reason);

});

const core = globalThis.preactSignalsCore;

const signals = globalThis.preactSignals;

if (core) {

globalThis.signal = core.signal;

globalThis.computed = core.computed;

globalThis.effect = core.effect;

globalThis.batch = core.batch;

}

if (signals) {

globalThis.useSignal = signals.useSignal;

globalThis.useComputed = signals.useComputed;

globalThis.useSignalEffect = signals.useSignalEffect;

}

const BASE = /^https?:/.test(location.origin) ? location.origin : "http://localhost:7779";

globalThis.AURORA_BASE = BASE;

globalThis.AURORA_BACKEND_URL = BASE;

let _auroraTokenMem = "";

globalThis.AURORA_TOKEN = () => _auroraTokenMem;

globalThis.AURORA_HDRS = () => ({

Authorization: "Bearer " + _auroraTokenMem,

"Content-Type": "application/json",

});

globalThis.__AURORA_BASE__ = BASE;

globalThis.__AURORA_TOKEN__ = globalThis.AURORA_TOKEN;

globalThis.__AURORA_HDRS__ = globalThis.AURORA_HDRS;

function setupTwind() {

const twind = globalThis.twind;

if (!twind?.setup) return;

twind.setup({

mode: twind.silent,

theme: {

extend: {

colors: {

"aurora-bg": "var(--aurora-bg)",

"aurora-surface": "var(--aurora-surface)",

"aurora-surface-1": "var(--aurora-surface-1)",

"aurora-surface-2": "var(--aurora-surface-2)",

"aurora-surface2": "var(--aurora-surface2)",

"aurora-surface3": "var(--aurora-surface3)",

"aurora-border": "var(--aurora-border)",

"aurora-accent": "var(--aurora-accent)",

"aurora-accent-dim": "var(--aurora-accent-dim)",

"aurora-text": "var(--aurora-text)",

"aurora-text-dim": "var(--aurora-text-dim)",

"aurora-text-muted": "var(--aurora-text-muted)",

"aurora-error": "var(--aurora-error)",

"aurora-success": "var(--aurora-success)",

"aurora-warning": "var(--aurora-warning)",

},

},

},

});

const utilityPattern = /^(?:-?m[trblxy]?-.+|p[trblxy]?-.+|flex(?:-.+)?|grid(?:-.+)?|block|inline(?:-.+)?|hidden|contents|items-.+|justify-.+|content-.+|self-.+|gap(?:-[xy])?-.+|w-.+|h-.+|min-[wh]-.+|max-[wh]-.+|text-.+|font-.+|leading-.+|tracking-.+|bg-.+|border(?:-.+)?|rounded(?:-.+)?|overflow(?:-[xy])?-.+|shrink(?:-.+)?|grow(?:-.+)?|cursor-.+|pointer-events-.+|transition(?:-.+)?|duration-.+|ease-.+|opacity-.+|whitespace-.+|truncate|select-.+|resize(?:-.+)?|sticky|relative|absolute|fixed|top-.+|right-.+|bottom-.+|left-.+|inset-.+|z-.+|shadow(?:-.+)?|ring(?:-.+)?|outline(?:-.+)?|backdrop-.+|animate-.+|break-.+|object-.+|place-.+|space-[xy]-.+|divide-.+|align-.+|aspect-.+|col-.+|row-.+|order-.+|basis-.+|hover:.+|active:.+|disabled:.+|focus:.+|focus-visible:.+|group-hover:.+|first:.+|last:.+|sm:.+|md:.+|lg:.+|xl:.+)$/;

const processed = new Set();

function processClassName(className) {

const tokens = String(className || "").split(/\s+/).filter(Boolean).filter(t => utilityPattern.test(t));

if (!tokens.length) return;

const key = tokens.join(" ");

if (processed.has(key)) return;

processed.add(key);

try { twind.tw(key); } catch (e) { console.warn("[Aurora v2/twind]", key, e); }

}

function processNode(node) {

if (!node || node.nodeType !== 1) return;

if (node.hasAttribute?.("class")) processClassName(node.getAttribute("class"));

node.querySelectorAll?.("[class]").forEach(el => processClassName(el.getAttribute("class")));

}

globalThis.auroraTwind = {

apply(root = document) { processNode(root.documentElement ?? root); },

};

new MutationObserver(records => {

for (const r of records) {

if (r.type === "attributes") { processNode(r.target); continue; }

for (const node of r.addedNodes) processNode(node);

}

}).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });

requestAnimationFrame(() => globalThis.auroraTwind.apply());

}

async function _chequearSetup() {
  try {
    const r = await fetch(BASE + '/setup/status');
    if (!r.ok) return;
    const st = await r.json();
    if (st.pi_sdk?.ok) return;
    await new Promise(resolve => {
      const overlay = document.createElement('div');
      overlay.style.cssText = 'position:fixed;inset:0;z-index:9998;background:rgba(0,0,0,0.95);display:flex;align-items:center;justify-content:center;font-family:system-ui,sans-serif';
      const check = (ok, label, detail, href) => `
        <div style="display:flex;align-items:flex-start;gap:10px;margin-bottom:14px;text-align:left">
          <span style="font-size:18px;margin-top:1px">${ok ? '✅' : '❌'}</span>
          <div>
            <div style="color:${ok ? '#86efac' : '#fca5a5'};font-weight:600;font-size:14px">${label}</div>
            ${detail ? `<div style="color:#666;font-size:12px;margin-top:2px">${detail}</div>` : ''}
            ${href && !ok ? `<a data-ext-link="${href}" href="${href}"
              style="font-size:12px;color:#7dd3fc;text-decoration:underline;cursor:pointer;margin-top:4px;display:inline-block">
              → ${href}</a>` : ''}
          </div>
        </div>`;
      overlay.innerHTML = `
        <div style="background:#111;border:1px solid #222;border-radius:14px;padding:40px 36px;width:360px;text-align:center">
          <div style="font-size:24px;font-weight:700;color:#fff;margin-bottom:6px">Aurora</div>
          <div style="font-size:13px;color:#666;margin-bottom:28px">Verificando requisitos…</div>
          <div style="margin-bottom:24px">
            ${check(true, 'Python', 'Servidor corriendo')}
            ${check(st.pi_sdk?.ok, 'Pi', st.pi_sdk?.ok ? 'Instalado' : 'Agente de herramientas opcional', 'https://pi.dev/')}
          </div>
          <div style="display:flex;gap:10px">
            <button id="aurora-setup-retry"
              style="flex:1;padding:10px;border-radius:8px;border:1px solid #333;background:#1a1a1a;color:#fff;font-size:13px;cursor:pointer">
              Verificar de nuevo
            </button>
            <button id="aurora-setup-continue"
              style="flex:1;padding:10px;border-radius:8px;border:none;background:#fff;color:#000;font-size:13px;font-weight:600;cursor:pointer">
              Continuar
            </button>
          </div>
        </div>`;
      document.body.appendChild(overlay);
      overlay.querySelectorAll('[data-ext-link]').forEach(a => {
        a.addEventListener('click', e => {
          e.preventDefault();
          const url = a.getAttribute('data-ext-link');
          try { window.open(url, '_blank'); } catch (_) {}
          try { window.parent.postMessage({ type: 'AURORA_OPEN_URL', url }, '*'); } catch (_) {}
        });
      });
      overlay.querySelector('#aurora-setup-continue').addEventListener('click', () => {
        overlay.remove(); resolve();
      });
      overlay.querySelector('#aurora-setup-retry').addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true; btn.textContent = 'Verificando…';
        overlay.remove(); await _chequearSetup(); resolve();
      });
    });
  } catch (_) {}
}

function _notificarExtension(nombre, token) {
  if (window.parent === window) return;
  try {
    window.parent.postMessage({
      type: 'AURORA_BG_REQUEST', id: 'auth-init',
      payload: { type: 'AURORA_SAVE_AUTH', nombre, token },
    }, '*');
  } catch (_) {}
}

const TUTORIAL_AJUSTE_KEY = 'aurora_tutorial_visto';

async function _mostrarTutorialSiPrimeraVez(token) {
  try {
    const r = await fetch(BASE + '/db/ajustes/' + TUTORIAL_AJUSTE_KEY, {
      headers: { Authorization: 'Bearer ' + token },
    });
    if (r.ok) {
      const data = await r.json().catch(() => ({}));
      if (data?.valor === 'true') return;
    }
  } catch (_) { }

  await _mostrarTutorialOverlay(token);
}

function _mostrarTutorialOverlay(token) {
  return new Promise(resolve => {
    const overlay = document.createElement('div');
    overlay.id = 'aurora-tutorial-overlay';
    overlay.style.cssText = 'position:fixed;inset:0;z-index:9997;background:rgba(0,0,0,0.95);display:flex;align-items:center;justify-content:center;font-family:system-ui,sans-serif;padding:20px';
    overlay.innerHTML = `
      <div style="background:#111;border:1px solid #222;border-radius:14px;padding:36px 32px;width:420px;max-width:100%;text-align:left">
        <div style="font-size:22px;font-weight:700;color:#fff;margin-bottom:4px">Bienvenido a Aurora</div>
        <div style="font-size:13px;color:#666;margin-bottom:22px">Un par de cosas antes de arrancar</div>

        <div style="display:flex;gap:10px;margin-bottom:18px">
          <span style="font-size:18px">🔒</span>
          <div style="font-size:13px;color:#ccc;line-height:1.5">
            <strong style="color:#fff">Iniciar sesión en los proveedores Cloud</strong><br/>
            ChatGPT, Gemini, Claude y el resto se muestran embebidos dentro de Aurora.
            Por una restricción de seguridad de esos mismos sitios, <strong style="color:#fde68a">el login NO
            funciona directamente adentro del panel embebido</strong>.
          </div>
        </div>
        <div style="display:flex;gap:10px;margin-bottom:22px">
          <span style="font-size:18px">✅</span>
          <div style="font-size:13px;color:#ccc;line-height:1.5">
            Para que funcione: abrí ese proveedor en <strong style="color:#fff">una pestaña normal del
            navegador</strong> e iniciá sesión ahí una vez. Al volver a Aurora, el panel va a
            heredar esa sesión automáticamente — no hace falta repetirlo cada vez.
          </div>
        </div>
        <div style="font-size:12px;color:#666;margin-bottom:22px">
          Podés volver a ver este mensaje cuando quieras desde Ajustes → "Repetir tutorial".
        </div>

        <button id="aurora-tutorial-continue"
          style="width:100%;padding:11px;border-radius:8px;border:none;background:#fff;color:#000;font-size:14px;font-weight:600;cursor:pointer">
          Entendido, continuar
        </button>
      </div>`;
    document.body.appendChild(overlay);

    overlay.querySelector('#aurora-tutorial-continue').addEventListener('click', async () => {
      try {
        await fetch(BASE + '/db/ajustes/' + TUTORIAL_AJUSTE_KEY, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
          body: JSON.stringify({ valor: 'true' }),
        });
      } catch (_) { }
      overlay.remove();
      resolve();
    });
  });
}

async function _listarUsuarios() {
  try {
    const res = await fetch(BASE + '/db/usuarios/list');
    if (!res.ok) return [];
    return await res.json();
  } catch (_) {
    return [];
  }
}

function _mostrarLoginOverlay() {
  return new Promise((resolve, reject) => {
    const overlay = document.createElement('div');
    overlay.id = 'aurora-login-overlay';
    overlay.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,0.92);display:flex;align-items:center;justify-content:center;font-family:system-ui,sans-serif';
    overlay.innerHTML = `
      <div style="background:#111;border:1px solid #333;border-radius:12px;padding:36px 32px;width:340px;text-align:center">
        <div style="font-size:22px;font-weight:700;color:#fff;margin-bottom:8px">Aurora</div>
        <div style="font-size:13px;color:#888;margin-bottom:20px">¿Con qué nombre entrás?</div>
        <div id="aurora-login-perfiles" style="display:flex;flex-direction:column;gap:6px;margin-bottom:18px;max-height:200px;overflow-y:auto"></div>
        <div id="aurora-login-nuevo">
          <input id="aurora-login-input" type="text" placeholder="Nombre nuevo..." autocomplete="off" spellcheck="false"
            style="width:100%;box-sizing:border-box;padding:10px 14px;border-radius:8px;border:1px solid #444;background:#1a1a1a;color:#fff;font-size:15px;outline:none;margin-bottom:16px"/>
          <button id="aurora-login-btn"
            style="width:100%;padding:10px;border-radius:8px;border:none;background:#fff;color:#000;font-size:15px;font-weight:600;cursor:pointer">
            Entrar
          </button>
        </div>
        <div id="aurora-login-error" style="margin-top:12px;font-size:12px;color:#f87171;min-height:16px"></div>
      </div>`;
    document.body.appendChild(overlay);

    const perfilesEl = overlay.querySelector('#aurora-login-perfiles');
    const input = overlay.querySelector('#aurora-login-input');
    const btn = overlay.querySelector('#aurora-login-btn');
    const errorEl = overlay.querySelector('#aurora-login-error');

    const entrar = async (nombre) => {
      if (!nombre) { errorEl.textContent = 'Escribí tu nombre para continuar.'; return; }
      btn.disabled = true; errorEl.textContent = '';
      try {
        const res = await fetch(BASE + '/db/usuarios/init', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ nombre }),
        });
        if (!res.ok) throw new Error('Error del servidor (' + res.status + ')');
        const data = await res.json();
        if (!data.token) throw new Error('Sin token en la respuesta');
        _auroraTokenMem = data.token;
        _notificarExtension(nombre, data.token);
        overlay.remove();
        resolve(data.token);
      } catch (err) {
        errorEl.textContent = err.message || 'No se pudo conectar con el servidor.';
        btn.disabled = false;
      }
    };

    btn.addEventListener('click', () => entrar(input.value.trim()));
    input.addEventListener('keydown', e => { if (e.key === 'Enter') entrar(input.value.trim()); });

    _listarUsuarios().then(usuarios => {
      for (const u of usuarios) {
        const perfilBtn = document.createElement('button');
        perfilBtn.textContent = u.nombre;
        perfilBtn.style.cssText = 'width:100%;padding:10px 14px;border-radius:8px;border:1px solid #333;background:#1a1a1a;color:#fff;font-size:14px;text-align:left;cursor:pointer';
        perfilBtn.addEventListener('mouseenter', () => perfilBtn.style.background = '#232323');
        perfilBtn.addEventListener('mouseleave', () => perfilBtn.style.background = '#1a1a1a');
        perfilBtn.addEventListener('click', () => entrar(u.nombre));
        perfilesEl.appendChild(perfilBtn);
      }
      if (usuarios.length) input.placeholder = 'O creá un perfil nuevo...';
      else input.focus();
    });
  });
}

async function ensureAuroraUser() {
  try {
    const r = await fetch(BASE + '/db/usuarios/activo', { cache: 'no-store' });
    if (r.ok) {
      const data = await r.json().catch(() => ({}));
      if (data?.ok && data.token) {
        _auroraTokenMem = data.token;
        _notificarExtension(data.nombre || '', data.token);
        return data.token;
      }
    }
  } catch (_) {}

  return _mostrarLoginOverlay();
}

setupTwind();

// Pi es opcional y la deteccion de runtimes puede tardar en discos/version
// managers grandes. La UI se monta primero; la comprobacion corre de fondo y
// solo muestra su overlay si realmente falta Pi.
_chequearSetup().catch(err => console.warn('[Aurora v2] setup check failed', err));

const _auroraToken = await ensureAuroraUser().catch(err => {

console.warn("[Aurora v2] auth init failed", err);

return null;

});

if (_auroraToken) {
  await _mostrarTutorialSiPrimeraVez(_auroraToken).catch(err => {
    console.warn("[Aurora v2] tutorial check failed", err);
  });
}

const [{ App }, store, extBridge, eventos, agentEye, cloudBridge, commandCenter, boldHudNative, hscroll] = await Promise.all([

import("./app.js?v=v250-composer-mode"),

import("./store.js"),

import("./components/shared/ext-bridge.js"),

import("./components/shared/eventos-ws.js"),

import("./components/shared/agent-eye.js"),

import("./components/shared/cloud-bridge-listener.js?v=v2-aurora-session"),

import("./modules/ajustes/scripts/features.js"),

import("./components/shared/bold-hud-native.js"),

import("./components/shared/hscroll.js"),

]);

// Railes horizontales (.aurora-hscroll) accionables con la rueda del ratón.
// Un único listener a nivel documento que traduce deltaY/deltaX a scrollLeft
// sólo dentro de un contenedor con overflow horizontal. Mismo contrato que
// en labs/runtime/launcher.js.
try { hscroll.installHScroll(); } catch (_) {}

// Restaura tab activo + layout split desde la DB de Aurora antes del primer
// render (sessionStorage se vacía en un hard reload o reload de la extensión).
// Con tope: una DB lenta o caída nunca cuelga el arranque.
await Promise.race([
  store.hidratarEstadoUIdesdeDB().catch(() => {}),
  new Promise(r => setTimeout(r, 900)),
]);

eventos.conectarEventos();

agentEye.initAgentEye();

cloudBridge.initCloudBridge();

boldHudNative.initTerminalBoldHud();

globalThis.__aurora_setExtContext = store.setExtContext;
globalThis.__aurora_extContext    = store.extContext;
globalThis.__aurora_enExtension   = store.enExtension;
globalThis.__aurora_bgRequest     = extBridge.bgRequest;
globalThis.__aurora_mostrarTutorial = () => _auroraToken ? _mostrarTutorialOverlay(_auroraToken) : Promise.resolve();

extBridge.initExtBridge();

await commandCenter.loadCommandFeatures();

const root = document.getElementById("root");

if (!root) throw new Error("[Aurora v2] root no encontrado");

preact.render(preact.h(App, {}), root);

async function ping() {

try {

store.auroraOnline.value = (await fetch(BASE + "/ping", { signal: AbortSignal.timeout(2000) })).ok;

} catch {

store.auroraOnline.value = false;

}

}

ping();

setInterval(ping, 30000);
