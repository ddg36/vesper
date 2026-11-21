// Espacio de pestañas propio de cada LLM.
//
// Las tools de navegador de Aurora sólo sabían mirar pestañas que el usuario ya
// tenía abiertas: el modelo veía su navegación personal y no podía ir a ningún
// lado por su cuenta. Por eso quedaron catalogadas como "no general purpose" —
// no es que estén mal hechas, es que son observacionales.
//
// Acá cada proveedor (deepseek, chatgpt, …) recibe su propio grupo de pestañas,
// como el workspace de un compañero de trabajo: puede abrir, navegar, romper y
// cerrar ahí adentro sin tocar lo del usuario. El grupo además hace visible qué
// está haciendo — se ve en la barra, con nombre y color.
(() => {
  'use strict';

  const CLAVE_GRUPOS = 'aurora:llm_workspace_groups_v1';
  const MAX_PESTANAS = 8;   // techo por proveedor; evita que un bucle abra 300
  const COLORES = ['blue', 'cyan', 'purple', 'pink', 'orange', 'green', 'yellow', 'red'];

  const soportaGrupos = () => Boolean(chrome.tabGroups && chrome.tabs?.group);

  const normalizar = valor => String(valor || '').trim().toLowerCase()
    .replace(/[^a-z0-9._-]/g, '') || 'llm';

  function color(duenio) {
    let h = 0;
    for (let i = 0; i < duenio.length; i++) h = (h * 31 + duenio.charCodeAt(i)) >>> 0;
    return COLORES[h % COLORES.length];
  }

  async function _leerMapa() {
    const guardado = await chrome.storage.session.get([CLAVE_GRUPOS]);
    const mapa = guardado?.[CLAVE_GRUPOS];
    return mapa && typeof mapa === 'object' ? mapa : {};
  }

  async function _guardarMapa(mapa) {
    await chrome.storage.session.set({ [CLAVE_GRUPOS]: mapa });
  }

  // El grupo puede desaparecer si el usuario cierra sus pestañas: nunca se
  // asume que el id guardado sigue vivo.
  async function _grupoVivo(groupId) {
    if (groupId == null || !soportaGrupos()) return false;
    try { await chrome.tabGroups.get(groupId); return true; } catch (_) { return false; }
  }

  // El grupo del navegador ES el registro. chrome.storage.session no sobrevive
  // a una recarga de la extensión —y en MV3 el service worker se reinicia
  // solo—, así que una lista guardada aparte se pierde y deja pestañas
  // huérfanas: sin dueño, sin poder cerrarlas, y cada recarga abriendo un grupo
  // nuevo al lado. Se busca el grupo por su título, que es dato del navegador y
  // sobrevive a todo.
  const TITULO = duenio => `🤖 ${duenio}`;

  async function _grupoDe(duenio) {
    if (!soportaGrupos()) return null;
    try {
      const grupos = await chrome.tabGroups.query({ title: TITULO(duenio) });
      return grupos?.[0]?.id ?? null;
    } catch (_) { return null; }
  }

  async function pestanasDe(duenio) {
    const clave = normalizar(duenio);
    const groupId = await _grupoDe(clave);
    if (groupId != null) {
      const tabs = await chrome.tabs.query({ groupId });
      return tabs.map(t => ({
        tabId: t.id, url: t.url || '', title: t.title || '',
        status: t.status || '', windowId: t.windowId,
      }));
    }
    // Sin soporte de grupos se cae a la lista guardada, que es lo único que hay.
    const mapa = await _leerMapa();
    const ids = Array.isArray(mapa[clave]?.tabIds) ? mapa[clave].tabIds : [];
    const vivas = [];
    for (const tabId of ids) {
      try {
        const tab = await chrome.tabs.get(tabId);
        vivas.push({
          tabId: tab.id, url: tab.url || '', title: tab.title || '',
          status: tab.status || '', windowId: tab.windowId,
        });
      } catch (_) { /* la cerraron */ }
    }
    if (vivas.length !== ids.length) {
      mapa[clave] = { ...(mapa[clave] || {}), tabIds: vivas.map(t => t.tabId) };
      await _guardarMapa(mapa);
    }
    return vivas;
  }

  async function _agrupar(duenio, tabId) {
    if (!soportaGrupos()) return null;
    const clave = normalizar(duenio);
    const mapa = await _leerMapa();
    let groupId = mapa[clave]?.groupId;
    if (!(await _grupoVivo(groupId))) groupId = await _grupoDe(clave);
    try {
      groupId = await chrome.tabs.group(
        groupId == null ? { tabIds: [tabId] } : { tabIds: [tabId], groupId },
      );
      await chrome.tabGroups.update(groupId, {
        title: TITULO(clave), color: color(clave), collapsed: false,
      });
      mapa[clave] = { ...(mapa[clave] || {}), groupId };
      await _guardarMapa(mapa);
      return groupId;
    } catch (_) {
      // Sin grupos (fork de Chromium que no los implementa) el workspace sigue
      // funcionando: se pierde la etiqueta visual, no el aislamiento.
      return null;
    }
  }

  async function abrir(duenio, url, { activar = false } = {}) {
    const clave = normalizar(duenio);
    if (!/^https?:\/\//i.test(String(url || ''))) {
      throw new Error('se requiere una URL http(s) completa');
    }
    const abiertas = await pestanasDe(clave);
    if (abiertas.length >= MAX_PESTANAS) {
      throw new Error(
        `${clave} ya tiene ${abiertas.length} pestañas abiertas (máximo ${MAX_PESTANAS}). `
        + 'Cerrá las que no uses con workspace_close antes de abrir otra.',
      );
    }
    const tab = await chrome.tabs.create({ url, active: Boolean(activar) });
    const mapa = await _leerMapa();
    const ids = Array.isArray(mapa[clave]?.tabIds) ? mapa[clave].tabIds : [];
    mapa[clave] = { ...(mapa[clave] || {}), tabIds: [...new Set([...ids, tab.id])] };
    await _guardarMapa(mapa);
    await _agrupar(clave, tab.id);
    return tab;
  }

  // Sólo cierra lo que el propio LLM abrió: si le pasan el id de una pestaña
  // del usuario, se rechaza. Es la garantía que hace seguro darle esta tool.
  async function cerrar(duenio, tabId = null) {
    const clave = normalizar(duenio);
    const abiertas = await pestanasDe(clave);
    const propias = new Set(abiertas.map(t => t.tabId));
    const objetivo = tabId == null ? [...propias] : [Number(tabId)];
    const cerradas = [];
    for (const id of objetivo) {
      if (!propias.has(id)) {
        throw new Error(`la pestaña ${id} no pertenece al workspace de ${clave}`);
      }
      try { await chrome.tabs.remove(id); cerradas.push(id); } catch (_) {}
    }
    const mapa = await _leerMapa();
    const quedan = (mapa[clave]?.tabIds || []).filter(id => !cerradas.includes(id));
    mapa[clave] = { ...(mapa[clave] || {}), tabIds: quedan };
    await _guardarMapa(mapa);
    return cerradas;
  }

  async function esPropia(duenio, tabId) {
    const abiertas = await pestanasDe(duenio);
    return abiertas.some(t => t.tabId === Number(tabId));
  }

  // User-authorized tabs must never include an agent's private workspace.
  // Groups survive extension reloads; session IDs cover ungrouped workspaces.
  async function personalTabs() {
    const map = await _leerMapa();
    const privateIds = new Set(Object.values(map).flatMap(entry =>
      Array.isArray(entry?.tabIds) ? entry.tabIds : []));
    const privateGroups = new Set(Object.values(map).map(entry => entry?.groupId).filter(Number.isInteger));
    if (soportaGrupos()) {
      const groups = await chrome.tabGroups.query({});
      for (const group of groups) {
        if (group.title?.startsWith('🤖 ')) privateGroups.add(group.id);
      }
    }
    return (await chrome.tabs.query({})).filter(tab => !privateIds.has(tab.id) && !privateGroups.has(tab.groupId));
  }

  globalThis.AuroraLlmWorkspace = Object.freeze({
    abrir, cerrar, pestanasDe, esPropia, normalizar, personalTabs,
    MAX_PESTANAS, CLAVE_GRUPOS, soportaGrupos,
  });
})();
