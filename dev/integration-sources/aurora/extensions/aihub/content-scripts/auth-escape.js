
const PROVEEDORES_EMBEBIDOS = [
  'gemini.google.com', 'chat.openai.com', 'chatgpt.com', 'claude.ai',
  'grok.com', 'perplexity.ai', 'copilot.microsoft.com', 'kimi.moonshot.cn',
];

const AURORA_UI_HOSTS = [
  'localhost:7779', '127.0.0.1:7779',
  'localhost:7777', '127.0.0.1:7777',
  'localhost:8088', '127.0.0.1:8088',
];

const RUTAS_NO_LOGIN = ['/RotateCookiesPage', '/ListAccounts', '/CheckCookie'];

(function () {
  'use strict';

  if (!chrome?.runtime) return;

  if (RUTAS_NO_LOGIN.some(r => location.pathname.startsWith(r))) return;
  if (window.top === window.self) return;

  try {
    const anc = location.ancestorOrigins;
    const top = anc && anc.length ? anc[anc.length - 1] : '';
    if (!top) return;
    if (top.startsWith('chrome-extension://')) return;
    const url = new URL(top);
    const topHost = url.hostname;
    if (PROVEEDORES_EMBEBIDOS.some(h => topHost === h || topHost.endsWith('.' + h))) return;
    if (!AURORA_UI_HOSTS.includes(url.host)) return;
  } catch (_) { return; }

  chrome.runtime.sendMessage({
    type: 'NAVIGATE_TO',
    url: location.href,
    new_tab: true,
  }).catch(() => {});

  document.body.innerHTML = '<div style="display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh;font:14px system-ui;color:#333;text-align:center;gap:8px;padding:24px;"><div style="font-size:24px">↗</div><div>Abriendo el inicio de sesión en una pestaña nueva…</div><div style="font-size:12px;color:#888">El login dentro de un panel embebido no puede mantener la sesión.</div></div>';
})();
