
import { surfaceKind, activeTab, activeSessionLabel } from '../../store.js';

// "Aurora" (document.title) es igual en TODAS las superficies -- no sirve
// para distinguir una de otra en un picker. surfaceKind distingue "estoy
// dentro de VS Code" de "soy una pestaña de navegador"; activeSessionLabel
// (publicado por ai-chat.js) es el nombre real de la sesión -- "DeepSeek",
// "Tab · ChatGPT" -- que SÍ distingue dos pestañas de navegador entre sí.
// Si no hay sesión de chat activa (ej. estás en Labs), cae a activeTab.
const NOMBRE_SURFACE = { vscode: 'VS Code', sidepanel: 'Sidepanel', newtab: 'Pestaña nueva', standalone: 'Navegador' };
function etiquetaSuperficie() {
  const detalle = activeSessionLabel.value || activeTab.value;
  return `${NOMBRE_SURFACE[surfaceKind] || surfaceKind} · ${detalle}`;
}

let ws = null;
let intento = 0;
let timer = null;
let sessionId = null;

const listeners = new Map();

export function onEvento(tipo, cb) {
  if (!listeners.has(tipo)) listeners.set(tipo, new Set());
  listeners.get(tipo).add(cb);
  return () => listeners.get(tipo)?.delete(cb);
}

// El backend genera un id fresco por conexión (no sobrevive a un reload a
// propósito -- "otra ventana" es otra sesión, punto). Sirve para poder
// dirigir un mensaje a ESTA superficie puntual en vez de a todas.
export function idDeSesion() { return sessionId; }

function enviarIdentidad() {
  try { ws.send(JSON.stringify({ tipo: 'identidad', datos: { surface: surfaceKind, label: etiquetaSuperficie() } })); }
  catch (_) {}
}
activeTab.subscribe(() => { if (sessionId) enviarIdentidad(); });
activeSessionLabel.subscribe(() => { if (sessionId) enviarIdentidad(); });

function despachar(evento) {
  if (evento.tipo === 'sesion_id') {
    sessionId = evento.datos?.sessionId || null;
    enviarIdentidad();
  }
  for (const t of [evento.tipo, '*']) {
    for (const cb of listeners.get(t) || []) {
      try { cb(evento.datos, evento); } catch (e) { console.error('[eventos]', t, e); }
    }
  }
}

function reintentar() {
  clearTimeout(timer);
  const espera = Math.min(30000, 1000 * 2 ** intento++);
  timer = setTimeout(abrir, espera);
}

function abrir() {
  const token = globalThis.AURORA_TOKEN();
  if (!token) return reintentar();
  const apiBase = globalThis.AURORA_BASE || location.origin;
  const runtimeUrl = new URL(apiBase, location.href);
  const base = runtimeUrl.origin.replace(/^http/, 'ws');
  ws = new WebSocket(`${base}/eventos?token=${encodeURIComponent(token)}`);
  ws.onopen = () => { intento = 0; };
  ws.onmessage = (e) => {
    try { despachar(JSON.parse(e.data)); } catch { }
  };
  ws.onclose = reintentar;
}

export function conectarEventos() {
  if (ws) return;
  abrir();
}
