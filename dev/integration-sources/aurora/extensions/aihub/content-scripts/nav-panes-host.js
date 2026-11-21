// NAVIGATOR-AURORA — monta los <iframe> del navegador multi-panel.
//
// Dos puentes lo usan, con la MISMA lógica:
//  - aurora-bridge.js  (Aurora dentro del shell newtab/sidepanel): los frames
//    van al #nav-layer del shell, FUERA del iframe de Aurora UI. mapRect
//    traduce coords del iframe de Aurora -> coords del shell.
//  - lab-preview-host.js (Aurora/Labs abierto como pestaña directa, 7779):
//    Aurora UI ES el documento top, los frames van a su propio #nav-layer.
//    Sólo 2 niveles (Aurora UI > pane), sin anidamiento problemático. mapRect
//    es identidad.
//
// El puente llama installNavPanesHost({ send, mapRect }) y le enruta los
// mensajes AURORA_NAV_* de Aurora UI + el AURORA_NAV_FRAME_URL del background.
(() => {
  'use strict';
  if (globalThis.__auroraNavPanesHost) return;

  const NAV_SANDBOX = 'allow-scripts allow-same-origin allow-forms allow-popups '
    + 'allow-popups-to-escape-sandbox allow-downloads allow-modals';

  globalThis.__auroraNavPanesHost = function installNavPanesHost({ send, mapRect }) {
    const post = typeof send === 'function' ? send : (() => {});
    const rect = typeof mapRect === 'function' ? mapRect : (r => r || {});

    const layer = document.createElement('div');
    layer.id = 'nav-layer';
    layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:14;';
    (document.body || document.documentElement).appendChild(layer);
    const frames = new Map();
    let armedAt = 0;

    const msgBg = (type, extra) => {
      try { chrome.runtime.sendMessage({ type, ...extra }, () => { void chrome.runtime.lastError; }); } catch (_) {}
    };

    // El SET de reglas DNR de sesión (quita XFO/CSP de esta pestaña) lo mantiene
    // background/navigator.js. No sobrevive un restart del SW -> re-armar cada tanto.
    function armTab() {
      if (Date.now() - armedAt < 15000) return;
      armedAt = Date.now();
      msgBg('AURORA_NAV_TAB_ARM');
    }

    // Avisar al background qué URL espera cada panel para que ate el frameId de
    // webNavigation a ese paneId.
    function setSrc(id, f, url) {
      const u = String(url || '');
      if (!u) return;
      f.dataset.url = u;
      f.src = u;
      msgBg('AURORA_NAV_EXPECT', { paneId: id, url: u });
    }

    function reportUrl(id, f) {
      if (frames.get(id) !== f) return;
      let url = String(f.dataset.url || '');
      try {
        const href = f.contentWindow?.location?.href;
        if (href && href !== 'about:blank') url = href;
      } catch (_) { /* cross-origin: última URL conocida */ }
      if (url) post({ type: 'AURORA_NAV_URL', paneId: id, url });
    }

    function create(id) {
      const f = document.createElement('iframe');
      // Credenciales del navegador: FedCM (identity-credentials-get) y passkeys
      // (publickey-credentials-*) para que un login OAuth/passkey dentro del
      // panel funcione igual que en una pestaña. El panel NO va sandboxed por
      // defecto -> el sitio puede navegar, abrir el popup de OAuth y setear
      // cookies. Si un sitio particiona la sesión y aun así queda deslogueado,
      // el fallback es abrir ese panel en una pestaña real.
      f.allow = 'clipboard-read; clipboard-write; fullscreen; autoplay; encrypted-media; '
        + 'picture-in-picture; geolocation; identity-credentials-get; '
        + 'publickey-credentials-get; publickey-credentials-create';
      f.style.cssText = 'position:absolute;left:0;top:0;width:2px;height:2px;opacity:0;border:none;display:block;background:#fff;pointer-events:none;';
      layer.appendChild(f);
      frames.set(id, f);
      f.addEventListener('load', () => reportUrl(id, f));
      return f;
    }

    function reload(f) {
      const u = String(f?.dataset.url || '');
      if (!u) return;
      try {
        if (f.contentWindow && f.contentWindow.location && f.contentWindow.location.href) {
          f.contentWindow.location.reload();
          return;
        }
      } catch (_) { /* cross-origin */ }
      f.src = u;
    }

    function park() {
      for (const [, f] of frames) {
        f.style.opacity = '0';
        f.style.pointerEvents = 'none';
        f.style.width = '2px';
        f.style.height = '2px';
      }
    }

    function sync(panes, hidden) {
      armTab();
      const list = Array.isArray(panes) ? panes : [];
      // hidden + lista vacía: sólo estacionar, nunca destruir (transición de layout).
      if (hidden && !list.length) { park(); return; }

      const seen = new Set();
      for (const pane of list) {
        const id = String(pane?.id || '');
        if (!id) continue;
        seen.add(id);
        const f = frames.get(id) || create(id);

        const wantSandbox = pane.sandbox === true;
        if (wantSandbox !== f.hasAttribute('sandbox')) {
          if (wantSandbox) f.setAttribute('sandbox', NAV_SANDBOX);
          else f.removeAttribute('sandbox');
          const u = f.dataset.url;
          if (u) { f.dataset.url = ''; f.src = 'about:blank'; setTimeout(() => { if (f.isConnected) { f.dataset.url = u; f.src = u; } }, 30); }
        }

        const targetUrl = String(pane.url || '').trim();
        if (targetUrl && f.dataset.url !== targetUrl) setSrc(id, f, targetUrl);

        const r = rect(pane.rect || {});
        const visible = !hidden && Number(r.width) >= 2 && Number(r.height) >= 2;
        f.style.left = (Number(r.left) || 0) + 'px';
        f.style.top = (Number(r.top) || 0) + 'px';
        f.style.width = (visible ? Number(r.width) : 2) + 'px';
        f.style.height = (visible ? Number(r.height) : 2) + 'px';
        f.style.opacity = visible ? '1' : '0';
        f.style.pointerEvents = visible ? 'auto' : 'none';
        f.style.zIndex = pane.active ? '2' : '1';
      }
      for (const [id, f] of frames) {
        if (seen.has(id)) continue;
        f.remove();
        frames.delete(id);
        msgBg('AURORA_NAV_FORGET', { paneId: id });
      }
    }

    function action(msg) {
      const id = String(msg?.paneId || '');
      const f = frames.get(id);
      if (!f) return;
      if (msg.action === 'navigate' && msg.url) {
        setSrc(id, f, msg.url);
      } else if (msg.action === 'reload') {
        reload(f);
        msgBg('AURORA_NAV_EXPECT', { paneId: id, url: String(f.dataset.url || '') });
      } else if (msg.action === 'stop') {
        try { f.contentWindow?.stop(); } catch (_) {}
      }
    }

    // background/navigator.js resolvió la URL real de un panel vía webNavigation.
    function frameUrl(paneId, url) {
      const f = paneId ? frames.get(String(paneId)) : null;
      if (f && url) f.dataset.url = String(url);
      post({ type: 'AURORA_NAV_URL', paneId, url });
    }

    function dispose() {
      for (const [, f] of frames) { try { f.remove(); } catch (_) {} }
      frames.clear();
      try { layer.remove(); } catch (_) {}
    }

    return { sync, action, park, frameUrl, dispose };
  };
})();
