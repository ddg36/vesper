
if (!chrome?.runtime) { }
else if (document.documentElement?.dataset?.auroraBoldGreen === '0') { /* add-on apagado */ }
else if (globalThis.__auroraBoldHud) { globalThis.__auroraBoldHud.reload(); }
else {

const VERDE = '#3ecf6a';
let mode = 'green';           // 'green' | 'aurora' | 'custom'
let customColor = VERDE;
let auroraAccent = '';        // acento real del tema de Aurora (AURORA_THEME_TOKENS)
let auroraAnimated = false;   // tema "Color de Aurora": el acento cicla por CSS

// Tema "Color de Aurora": el acento no es fijo, cicla por @keyframes en la UI
// (manager.js -> aurora-shift, 8s). bold-hud corre en las páginas de los
// proveedores (otro origen, no puede leer --aurora-accent), así que corre su
// propia copia del mismo ciclo. Mantener la paleta sincronizada con manager.js.
const AURORA_SHIFT = `@keyframes aurora-bold-shift {
  0%{color:#00e5cc} 20%{color:#00ff88} 40%{color:#a855f7}
  60%{color:#ec4899} 80%{color:#06b6d4} 100%{color:#00e5cc}
}`;

// El acento del tema puede venir como #hex, rgb(...) u oklch(...): cualquier
// color CSS válido sirve, no sólo hex de 6.
const esColorCss = v => typeof v === 'string' && v.length > 2 && v.length < 64
  && /^(#[0-9a-f]{3,8}|rgb|hsl|oklch|oklab|lab|lch|color\(|[a-z]{3,20})/i.test(v.trim());

function boldColor() {
  if (mode === 'aurora' && esColorCss(auroraAccent)) return auroraAccent.trim();
  if (mode === 'custom' && /^#[0-9a-f]{6}$/i.test(customColor)) return customColor;
  return VERDE;
}

// Contenedor de respuesta del asistente por proveedor. Sólo se pinta la negrita
// DENTRO de estos: así el chrome de la UI (botones, nav, headers) no se pone
// verde, y en cualquier web que no sea una AI no pasa nada.
const HOST_SCOPE = [
  ['chatgpt.com', '.markdown, [data-message-author-role="assistant"]'],
  ['chat.openai.com', '.markdown, [data-message-author-role="assistant"]'],
  ['claude.ai', '.font-claude-message, [data-testid="message-content"], .prose'],
  ['chat.deepseek.com', '.ds-markdown'],
  ['gemini.google.com', '.model-response-text, message-content'],
  ['chat.qwen.ai', '.markdown-content-container, .response-message-body, [class*="markdownRender"]'],
  ['kimi.com', '.markdown, .segment-content-box, [class*="markdown"]'],
  ['kimi.ai', '.markdown, .segment-content-box, [class*="markdown"]'],
  ['kimi.moonshot.cn', '.markdown, .segment-content-box, [class*="markdown"]'],
  ['meta.ai', '.ur-markdown, .markdown-content, [data-testid="assistant-message"]'],
  ['grok.com', '.response-content-markdown, .streamdown-chat-md, [class*="markdown"]'],
  ['x.ai', '.response-content-markdown, .streamdown-chat-md, [class*="markdown"]'],
  // x.com: Grok embebido con CSS atómico de Twitter. La negrita es una clase
  // hasheada (hoy r-qvutc0 = font-weight:700), scoped al texto de la respuesta
  // (.r-1wbh5a2). Puede romperse cuando Twitter re-despliegue; si no colorea,
  // revisar qué clase r-* trae la negrita.
  ['x.com', '.r-1wbh5a2, [class*="streamdown"], .response-content-markdown'],
  ['perplexity.ai', '.prose, [class*="answer"], [id^="markdown-content"]'],
  ['poe.com', '[class*="Message_botMessageBubble"], [class*="Markdown_markdownContainer"]'],
  ['copilot.microsoft.com', '[class*="markdown"], .prose'],
  ['you.com', '[class*="markdown"], .prose'],
];
const FALLBACK_SCOPE = '.markdown, .prose, [class*="markdown"], [class*="Markdown"]';

function scopeFor() {
  const host = location.hostname;
  // En x.com sólo aplica en la vista de Grok — si no, teñiría las negritas de
  // todos los tweets del timeline.
  if (host === 'x.com' || host.endsWith('.x.com')) {
    if (!/\/i\/grok|[?&]conversation=/.test(location.href)) return '';
  }
  for (const [h, sel] of HOST_SCOPE) {
    if (host === h || host.endsWith('.' + h)) return sel;
  }
  return FALLBACK_SCOPE;
}

// Meta renderiza **negrita** como <span class="font-semibold"> (peso 600), no
// <strong>. Dentro del contenedor de respuesta es negrita de markdown; el 600
// suelto de la UI queda fuera porque el scope no lo alcanza.
// x.com/Grok: la negrita es la clase atómica r-b88u0q de Twitter
// (font-weight:700). Verificado por CDP en una respuesta real.
const BOLD = 'strong, b, [class*="font-bold"], [class*="fontBold"], [class*="font-semibold"], '
  + '[class~="r-b88u0q"], '
  + '[style*="font-weight: 700"], [style*="font-weight:700"], [style*="font-weight: 800"], [style*="font-weight:800"], '
  + '[style*="font-weight: 600"], [style*="font-weight:600"]';

function updateStyles() {
  if (!chrome.runtime?.id) return;
  let styleEl = document.getElementById('bold-dynamic-style');
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = 'bold-dynamic-style';
    (document.head || document.documentElement).appendChild(styleEl);
  }
  const animar = mode === 'aurora' && auroraAnimated;
  const pintar = animar
    ? 'animation: aurora-bold-shift 8s ease-in-out infinite !important;'
    : `color: ${boldColor()} !important;`;
  const roots = scopeFor().split(',').map(s => s.trim()).filter(Boolean).map(root => `
    ${root} :is(${BOLD}) { ${pintar} }
    ${root} :is(pre, code, a, h1, h2, h3, h4) :is(${BOLD}) { animation: none !important; color: inherit !important; }
  `).join('\n');
  // ChatGPT DIL (2026): las negritas son nodos data-d-default-strong,
  // no elementos <strong>. Limitar a mensajes del asistente para no pintar la UI.
  const dilBold = (location.hostname === 'chatgpt.com' || location.hostname === 'chat.openai.com')
    ? `[data-markdown-text-style="assistant-message"] [data-d-default-strong] { ${pintar} }`
    : '';
  styleEl.textContent = (animar ? AURORA_SHIFT + '\n' : '') + roots + '\n' + dilBold;
}

function applyConfig(config) {
  if (config?.mode === 'green' || config?.mode === 'aurora' || config?.mode === 'custom') mode = config.mode;
  if (/^#[0-9a-f]{6}$/i.test(config?.boldColor || '')) customColor = config.boldColor;
  if (esColorCss(config?.auroraAccent)) auroraAccent = config.auroraAccent;
  if (typeof config?.auroraAnimated === 'boolean') auroraAnimated = config.auroraAnimated;
  updateStyles();
}

function quitarStyle() {
  try { document.getElementById('bold-dynamic-style')?.remove(); } catch (_) {}
}

function loadSettings() {
  if (!chrome.runtime?.id) return;
  chrome.runtime.sendMessage({ type: 'AURORA_BOLD_GET_CONFIG' }, (reply) => {
    if (chrome.runtime.lastError) return;
    // El SW es la autoridad de si el add-on está encendido (lo empuja la UI).
    // Cubre la carrera: bold-hud corre en document_end antes de que
    // addons-isolated haya podido escribir el dataset.
    if (reply && reply.enabled === false) { quitarStyle(); return; }
    if (/^#[0-9a-f]{6}$/i.test(reply?.auroraAccent || '')) auroraAccent = reply.auroraAccent;
    if (typeof reply?.auroraAnimated === 'boolean') auroraAnimated = reply.auroraAnimated;
    applyConfig(reply?.ok ? reply.config : null);
  });
}

function onMessage(msg) {
  if (msg?.action === 'update' && msg.settings) { applyConfig(msg.settings); return; }
  if (msg?.type === 'AURORA_THEME_TOKENS' || msg?.type === 'AURORA_THEME_CHANGED') {
    let cambio = false;
    if (esColorCss(msg.tokens?.accent)) { auroraAccent = msg.tokens.accent.trim(); cambio = true; }
    if (typeof msg.tokens?.animated === 'boolean' && msg.tokens.animated !== auroraAnimated) {
      auroraAnimated = msg.tokens.animated; cambio = true;
    }
    if (cambio && mode === 'aurora') updateStyles();
  }
}
chrome.runtime.onMessage.addListener(onMessage);

globalThis.__auroraBoldHud = {
  reload: loadSettings,
  dispose() {
    try { chrome.runtime.onMessage.removeListener(onMessage); } catch (_) {}
    try { document.getElementById('bold-dynamic-style')?.remove(); } catch (_) {}
    globalThis.__auroraBoldHud = null;
  },
};

loadSettings();
}
