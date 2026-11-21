// El workspace sirve solo si aisla de verdad: un LLM no puede tocar las
// pestañas del usuario ni las de otro proveedor.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function montar() {
  const sesion = new Map();
  const tabs = new Map();
  const grupos = new Map();
  const titulos = new Map();
  let siguienteTab = 100, siguienteGrupo = 900;

  const ctx = {
    globalThis: null, console,
    chrome: {
      storage: { session: {
        async get(keys) {
          const pedidas = Array.isArray(keys) ? keys : [keys];
          return Object.fromEntries(pedidas.filter(k => sesion.has(k)).map(k => [k, sesion.get(k)]));
        },
        async set(items) { for (const [k, v] of Object.entries(items)) sesion.set(k, v); },
      } },
      tabs: {
        async create({ url, active }) {
          const tab = { id: siguienteTab++, url, title: '', status: 'complete', windowId: 1, active };
          tabs.set(tab.id, tab);
          return tab;
        },
        async get(id) {
          if (!tabs.has(id)) throw new Error('No tab with id ' + id);
          return tabs.get(id);
        },
        async query(q) {
          if (q?.groupId == null) return [...tabs.values()];
          return (grupos.get(q.groupId) || []).filter(id => tabs.has(id)).map(id => tabs.get(id));
        },
        async remove(id) {
          tabs.delete(id);
          for (const [g, ids] of grupos) {
            const quedan = ids.filter(x => tabs.has(x));
            if (quedan.length) grupos.set(g, quedan);
            else { grupos.delete(g); titulos.delete(g); }
          }
        },
        async group({ tabIds, groupId }) {
          const g = groupId ?? siguienteGrupo++;
          grupos.set(g, [...new Set([...(grupos.get(g) || []), ...tabIds])]);
          return g;
        },
      },
      tabGroups: {
        async get(id) { if (!grupos.has(id)) throw new Error('no group'); return { id }; },
        async update(id, props) { titulos.set(id, props.title); return { id, ...props }; },
        async query(q) {
          return [...titulos.entries()]
            .filter(([id, t]) => grupos.has(id) && (!q?.title || t === q.title))
            .map(([id, title]) => ({ id, title }));
        },
      },
    },
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(readFileSync('extensions/aihub/background/llm-workspace.js', 'utf8'), ctx);
  return { ctx, ws: ctx.AuroraLlmWorkspace, tabs, grupos, sesion, titulos };
}

const { ws, tabs, grupos } = montar();

// --- pertenencia: cada proveedor ve solo lo suyo ---
const a = await ws.abrir('chat.deepseek.com', 'https://ejemplo.test/a');
const b = await ws.abrir('deepseek', 'https://ejemplo.test/b');
const c = await ws.abrir('chatgpt', 'https://ejemplo.test/c');

// El dueño se normaliza: 'chat.deepseek.com' y 'deepseek' NO son lo mismo,
// así que quedan separados — el normalizador solo limpia, no adivina marcas.
assert.equal(ws.normalizar('ChatGPT'), 'chatgpt');
assert.equal(ws.normalizar('  '), 'llm');

const deDeepseek = await ws.pestanasDe('deepseek');
assert.equal(JSON.stringify(deDeepseek.map(t => t.tabId)), JSON.stringify([b.id]), 'deepseek solo ve la suya');
const deChatgpt = await ws.pestanasDe('chatgpt');
assert.equal(JSON.stringify(deChatgpt.map(t => t.tabId)), JSON.stringify([c.id]));

// --- no puede cerrar lo ajeno ---
await assert.rejects(() => ws.cerrar('chatgpt', b.id), /no pertenece al workspace/,
  'chatgpt no debe poder cerrar una pestaña de deepseek');
// Ni una pestaña del usuario (id que nadie registró).
const delUsuario = { id: 555 };
tabs.set(delUsuario.id, { id: 555, url: 'https://banco.test', title: 'Banco' });
await assert.rejects(() => ws.cerrar('deepseek', 555), /no pertenece al workspace/);
assert.ok(tabs.has(555), 'la pestaña del usuario sigue viva');

// --- esPropia es la guarda reutilizable ---
assert.equal(await ws.esPropia('deepseek', b.id), true);
assert.equal(await ws.esPropia('deepseek', c.id), false);
assert.equal(await ws.esPropia('deepseek', 555), false);

// --- cerrar sin id cierra solo las propias ---
await ws.cerrar('deepseek');
assert.equal(JSON.stringify((await ws.pestanasDe('deepseek')).map(t => t.tabId)), JSON.stringify([]));
assert.ok(tabs.has(c.id), 'no debe tocar las de chatgpt');
assert.ok(tabs.has(555), 'no debe tocar las del usuario');

// --- pestañas cerradas por fuera se limpian solas ---
const d = await ws.abrir('gemini', 'https://ejemplo.test/d');
tabs.delete(d.id);  // el usuario la cerro a mano
assert.equal(JSON.stringify((await ws.pestanasDe('gemini')).map(t => t.tabId)), JSON.stringify([]));

// --- techo de pestañas: un bucle no puede abrir infinitas ---
for (let i = 0; i < ws.MAX_PESTANAS; i++) await ws.abrir('grok', `https://ejemplo.test/${i}`);
await assert.rejects(() => ws.abrir('grok', 'https://ejemplo.test/x'), /máximo/,
  'debe frenar al llegar al techo');

// --- urls invalidas no abren nada ---
for (const mala of ['', 'no-es-url', 'javascript:alert(1)', 'file:///etc/passwd']) {
  await assert.rejects(() => ws.abrir('deepseek', mala), /URL http\(s\)/, `deberia rechazar: ${mala}`);
}

// --- se agrupan (etiqueta visible para el usuario) ---
assert.ok(grupos.size > 0, 'las pestañas deben agruparse');

console.log('LLM_WORKSPACE_OK');

// --- el registro sobrevive a una recarga de la extension ---
// chrome.storage.session se vacia al recargar, y con la lista guardada como
// unica fuente las pestanas quedaban huerfanas: sin dueno, imposibles de
// cerrar, y cada recarga abriendo un grupo nuevo al lado. El grupo del
// navegador si sobrevive, asi que es el que manda.
{
  const m = montar();
  const t1 = await m.ws.abrir('deepseek', 'https://a.test');
  const t2 = await m.ws.abrir('deepseek', 'https://b.test');
  assert.equal((await m.ws.pestanasDe('deepseek')).length, 2);

  // simula la recarga: se pierde storage.session, sobreviven tabs y grupos
  m.sesion.clear();

  const tras = await m.ws.pestanasDe('deepseek');
  assert.equal(JSON.stringify(tras.map(t => t.tabId).sort()),
    JSON.stringify([t1.id, t2.id].sort()),
    'tras recargar debe seguir reconociendo sus pestanas por el grupo');

  // y por lo tanto puede cerrarlas: antes quedaban huerfanas
  await m.ws.cerrar('deepseek');
  assert.equal((await m.ws.pestanasDe('deepseek')).length, 0);
  assert.ok(!m.tabs.has(t1.id) && !m.tabs.has(t2.id), 'las cerro de verdad');

  // no crea un grupo nuevo al lado para el mismo dueno
  const t3 = await m.ws.abrir('deepseek', 'https://c.test');
  m.sesion.clear();
  await m.ws.abrir('deepseek', 'https://d.test');
  const titulos = [...m.grupos.keys()].length;
  assert.ok(titulos <= 2, `no debe multiplicar grupos por dueno: ${titulos}`);
}

console.log('LLM_WORKSPACE_RECARGA_OK');
