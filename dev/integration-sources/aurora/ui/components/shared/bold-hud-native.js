// Bold Green (extensions/aihub/content-scripts/bold-hud.js) sólo corre en
// páginas de proveedores de IA (content script) -- la terminal de Aurora
// (ui/modules/terminal, xterm.js) vive en el propio origen de Aurora, así
// que ese content script nunca la toca. Este módulo replica la MISMA
// resolución de color (green/aurora+animado/custom) para el mismo elemento
// visual (spans en negrita de xterm), pero nativo, sin necesitar CDP ni
// content script -- ya estamos en el mismo documento.

import { getJSON } from './api.js';
import { onEvento } from './eventos-ws.js';
import { theme } from '../../store.js';
import { THEMES } from '../themes/index.js';

const VERDE = '#3ecf6a';
const STYLE_ID = 'aurora-bold-hud-native-terminal';
const SELECTOR = '.xterm span[style*="font-weight: bold"], .xterm span[style*="font-weight:bold"], .xterm-bold';
const SHIFT_KEYFRAMES = `@keyframes aurora-bold-shift-native {
  0%{color:#00e5cc} 20%{color:#00ff88} 40%{color:#a855f7}
  60%{color:#ec4899} 80%{color:#06b6d4} 100%{color:#00e5cc}
}`;

let mode = 'green';
let customColor = '';

function accentParaTema(id) {
  return THEMES.find(t => t.id === id)?.accent || '#00e5cc';
}

function colorResuelto() {
  if (mode === 'custom' && customColor) return customColor;
  if (mode === 'aurora') return accentParaTema(theme.value);
  return VERDE;
}

function animado() {
  return mode === 'aurora' && theme.value === 'aurora';
}

function aplicar() {
  let style = document.getElementById(STYLE_ID);
  if (!style) {
    style = document.createElement('style');
    style.id = STYLE_ID;
    document.head.appendChild(style);
  }
  const css = animado()
    ? `${SHIFT_KEYFRAMES}\n${SELECTOR} { animation: aurora-bold-shift-native 8s linear infinite !important; }`
    : `${SELECTOR} { color: ${colorResuelto()} !important; }`;
  if (style.textContent !== css) style.textContent = css;
}

async function cargarConfig() {
  try {
    const state = await getJSON('/db/extensions/bold');
    const cfg = state?.config || {};
    if (['green', 'aurora', 'custom'].includes(cfg.mode)) mode = cfg.mode;
    if (/^#[0-9a-fA-F]{6}$/.test(cfg.boldColor || '')) customColor = cfg.boldColor;
  } catch (_) {}
  aplicar();
}

let iniciado = false;
export function initTerminalBoldHud() {
  if (iniciado) return;
  iniciado = true;
  cargarConfig();
  theme.subscribe(aplicar);
  onEvento('ajuste', ({ clave } = {}) => {
    if (clave === 'extension:bold:state') cargarConfig();
  });
}
