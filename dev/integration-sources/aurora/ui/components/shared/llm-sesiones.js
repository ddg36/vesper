
import { getJSON } from './api.js';
import { onEvento } from './eventos-ws.js';

let mapa = null;
let promesa = null;
const subs = new Set();

export function cargarSesiones() {
  promesa ??= getJSON('/db/llm/history?slot=sniffer').then(rows => {
    mapa = {};
    for (const r of rows || []) mapa[r.ai_id] = r.url;
    onEvento('llm_history', d => {
      if (d.slot !== 'sniffer') return;
      mapa[d.ai_id] = d.url;
      for (const cb of subs) { try { cb(mapa); } catch (_) {} }
    });
    return mapa;
  }).catch(() => (mapa = {}));
  return promesa;
}

export function onSesiones(cb) {
  subs.add(cb);
  return () => subs.delete(cb);
}

export function claveSesion(host, surface, paneId = '') {
  const pane = String(paneId || '').trim();
  if (surface && pane) return `${surface}:${pane}:${host}`;
  return surface ? `${surface}:${host}` : host;
}

export const MARCA_RESTAURACION_FRIA = '__vigilia_cold=1';

export async function urlRestaurada(urlBase, surface) {
  const m = await cargarSesiones();
  try {
    const restaurada = m[claveSesion(new URL(urlBase).host, surface)];
    return restaurada ? `${restaurada.split('#')[0]}#${MARCA_RESTAURACION_FRIA}` : urlBase;
  } catch { return urlBase; }
}
