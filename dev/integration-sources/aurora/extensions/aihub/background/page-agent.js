// Vista de página indexada para el LLM: "Aurora in Chrome".
//
// La idea viene de browser-use (MIT): en vez de dar coordenadas y pedirle al
// modelo que acierte un x/y, se le entrega una lista numerada de los elementos
// con los que SE PUEDE interactuar, y el modelo dice "clic en el 3". Para un
// LLM de texto —que es lo que Aurora maneja— esto es estrictamente mejor que
// clickear pixeles: no necesita visión, es determinista y se puede verificar.
//
// El índice vive en el DOM (data-aurora-idx) y se recalcula en cada snapshot,
// así que un índice sólo vale para el snapshot que lo produjo. Actuar con un
// índice viejo sobre una página que cambió es el error clásico: por eso cada
// acción devuelve la firma del snapshot y se rechaza si no coincide.
(() => {
  'use strict';

  // Única definición de "acción irreversible": manda, borra, paga o acepta
  // algo. Deliberadamente amplia — preferimos pedir permiso de más que de
  // menos. Las funciones de abajo se inyectan en la página y no pueden cerrar
  // sobre este scope, así que viaja como argumento en vez de duplicarse.
  const PATRON_RIESGO = [
    'delete', 'borrar', 'eliminar', 'remove', 'quitar',
    'send', 'enviar', 'submit', 'publish', 'publicar', 'post', 'tweet',
    'confirm', 'confirmar', 'accept', 'aceptar', 'agree', 'acepto',
    'buy', 'comprar', 'pay', 'pagar', 'checkout', 'order', 'purchase',
    'transfer', 'transferir', 'withdraw', 'retirar', 'deposit',
    'subscribe', 'suscribir', 'sign up', 'registrar', 'crear cuenta',
    'log ?in', 'iniciar sesi', 'sign in', 'allow', 'permitir', 'authorize',
  ].join('|');

  // Indicador "Aurora está actuando acá". La técnica del borde viene del
  // agent-visual-indicator de Claude in Chrome: div fijo con inset:0,
  // pointer-events:none, triple box-shadow hacia adentro y un pulso suave, todo
  // en Shadow DOM para que los estilos de la página no lo toquen ni al revés.
  // El cursor es agregado nuestro: ellos no pintan ninguno, pero un clic por
  // CDP es invisible — sin un punto que marque dónde cayó, el usuario no puede
  // auditar lo que hizo el modelo.
  function _indicador(accion, x, y, idx) {
    // Contra-escalado por devicePixelRatio, que en Chrome es el zoom del
    // navegador. Así el cursor mantiene 40px VISUALES sin importar el zoom
    // (chrome.tabs.getZoom puede fallar sin permiso; devicePixelRatio siempre
    // está). Se calcula dentro del script inyectado, no desde el SW.
    const inv = 1 / (Number(globalThis.devicePixelRatio) || 1);
    if (idx != null && !Number.isFinite(x)) {
      const el = document.querySelector(`[data-aurora-idx="${idx}"]`);
      if (el) {
        const r = el.getBoundingClientRect();
        x = Math.round(r.left + r.width / 2);
        y = Math.round(r.top + r.height / 2);
      }
    }
    const ID = '__aurora_actuando';
    let host = document.getElementById(ID);
    // Si el host quedó de una versión anterior del script (sin __raiz) hay que
    // descartarlo: sin esto, host.__raiz es undefined y todo el pintado del
    // cursor falla en silencio, dejándolo congelado donde apareció primero.
    if (host && !host.__raiz) { host.remove(); host = null; }
    if (!host) {
      host = document.createElement('div');
      host.id = ID;
      host.style.cssText = 'position:fixed;inset:0;z-index:2147483646;pointer-events:none;contain:layout style paint;';
      const raiz = host.attachShadow({ mode: 'closed' });
      raiz.innerHTML = `
        <style>
          :host { all:initial }
          .rail { position:absolute; top:0; bottom:0; width:3px; opacity:.9; }
          .left { left:0; background:linear-gradient(180deg,#7c3aed 0%,#f59e0b 48%,#06b6d4 100%); }
          .right { right:0; background:linear-gradient(180deg,#06b6d4 0%,#f59e0b 52%,#7c3aed 100%); }
          .label { position:absolute; top:8px; left:50%; transform-origin:top center;
            font:600 11px/1 system-ui,-apple-system,sans-serif; color:#f8fafc;
            background:#18181b; border:1px solid rgba(245,158,11,.55); padding:5px 9px;
            border-radius:7px; white-space:nowrap; }
          .cursor { position:absolute; display:none;
            filter:drop-shadow(0 0 5px rgba(6,182,212,.6)) drop-shadow(0 0 10px rgba(124,58,237,.4)); }
        </style>
        <div class="rail left"></div><div class="rail right"></div>
        <div class="label"></div>
        <svg class="cursor" viewBox="0 0 24 24" aria-hidden="true">
          <defs>
            <linearGradient id="auroraCursorGrad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stop-color="#06b6d4"/>
              <stop offset="52%" stop-color="#f59e0b"/>
              <stop offset="100%" stop-color="#7c3aed"/>
            </linearGradient>
          </defs>
          <path d="M5 2 L5 19 L9.5 14.5 L12.5 21.5 L15.5 20.2 L12.6 13.6 L19 13.4 Z"
                fill="none" stroke="#fff" stroke-width="4" stroke-linejoin="round"/>
          <path d="M5 2 L5 19 L9.5 14.5 L12.5 21.5 L15.5 20.2 L12.6 13.6 L19 13.4 Z"
                fill="url(#auroraCursorGrad)"/>
        </svg>`;
      document.documentElement.appendChild(host);
      host.__raiz = raiz;
    }
    const raiz = host.__raiz;
    const label = raiz.querySelector('.label');
    label.style.display = 'block';
    label.style.transform = `translateX(-50%) scale(${inv})`;
    label.textContent = `Aurora: ${accion}`;
    if (Number.isFinite(x) && Number.isFinite(y)) {
      const cur = raiz.querySelector('.cursor');
      // En vez de transform scale (que complica el origen), calculamos ancho
      // y alto en px CSS: con dpr 0.5 duplicamos, con dpr 2 reducimos a la
      // mitad. El tip del SVG (path "M5 2") está en (5/24, 2/24) del viewBox;
      // lo compensamos con margen negativo para que caiga justo en (x, y).
      const W = 40 * inv, H = 40 * inv;
      const tipX = W * 5 / 24, tipY = H * 2 / 24;
      cur.style.display = 'block';
      cur.style.width = `${W}px`;
      cur.style.height = `${H}px`;
      cur.style.marginLeft = `${-tipX}px`;
      cur.style.marginTop = `${-tipY}px`;
      cur.style.left = `${x}px`;
      cur.style.top = `${y}px`;
      cur.style.transform = 'none';
    }
    clearTimeout(host.__hideLabel);
    host.__hideLabel = setTimeout(() => { if (label) label.style.display = 'none'; }, 1600);
    clearTimeout(host.__quitar);
    host.__quitar = setTimeout(() => host.remove(), 120000);
    return true;
  }

  function _apagarIndicador() {
    document.getElementById('__aurora_actuando')?.remove();
    return true;
  }

  // Pestañas donde Aurora está trabajando ahora. Una navegación destruye el
  // overlay inyectado, así que hay que reponerlo cuando la página nueva carga —
  // si no, justo después de un clic que navega (el momento más importante para
  // que se vea) el borde desaparece.
  const activos = new Map();
  const VIGENCIA_MS = 90000;

  async function indicar(tabId, accion, x = null, y = null, idx = null) {
    activos.set(tabId, { accion, hasta: Date.now() + VIGENCIA_MS });
    try {
      await chrome.scripting.executeScript({
        target: { tabId }, func: _indicador, args: [accion, x, y, idx],
      });
    } catch (_) { /* el indicador nunca puede romper la acción real */ }
  }

  async function apagarIndicador(tabId) {
    activos.delete(tabId);
    try {
      await chrome.scripting.executeScript({ target: { tabId }, func: _apagarIndicador });
    } catch (_) {}
  }

  chrome.tabs.onUpdated.addListener((tabId, info) => {
    if (info.status !== 'complete') return;
    const activo = activos.get(tabId);
    if (!activo) return;
    if (Date.now() > activo.hasta) { activos.delete(tabId); return; }
    chrome.scripting.executeScript({
      target: { tabId }, func: _indicador, args: [activo.accion, null, null, null],
    }).catch(() => {});
  });

  chrome.tabs.onRemoved.addListener(tabId => activos.delete(tabId));

  // Se inyecta como función en la pestaña; no puede cerrar sobre nada de acá.
  function _indexar(_patronRiesgo) {
    const ATRIBUTO = 'data-aurora-idx';
    const REF = 'data-aurora-ref';
    const NODE = 'data-aurora-node';
    const SELECTOR = [
      'a[href]', 'button', 'input', 'select', 'textarea',
      '[role="button"]', '[role="link"]', '[role="tab"]', '[role="checkbox"]',
      '[role="radio"]', '[role="menuitem"]', '[role="option"]', '[role="switch"]',
      '[contenteditable="true"]', '[onclick]', '[tabindex]:not([tabindex="-1"])',
    ].join(',');
    const IRREVERSIBLE = new RegExp(_patronRiesgo, 'i');
    const roots = () => {
      const out = [document];
      const seen = new Set(out);
      for (let i = 0; i < out.length; i++) {
        for (const node of out[i].querySelectorAll?.('*') || []) {
          const shadow = node.shadowRoot;
          if (shadow && !seen.has(shadow)) { seen.add(shadow); out.push(shadow); }
        }
      }
      return out;
    };
    const deepQuerySelectorAll = selector => {
      const found = [];
      const seen = new Set();
      for (const root of roots()) {
        for (const el of root.querySelectorAll?.(selector) || []) {
          if (!seen.has(el)) { seen.add(el); found.push(el); }
        }
      }
      return found;
    };
    const deepText = () => {
      // Una página no es una cadena gigante de text nodes: excluir menús,
      // controles, widgets, pie de página y paneles ocultos. Conservar saltos
      // entre bloques ayuda al modelo a reconocer secciones sin repetir UI.
      const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE',
        'SVG', 'NAV', 'FOOTER', 'ASIDE', 'BUTTON', 'INPUT',
        'TEXTAREA', 'SELECT', 'OPTION', 'IFRAME']);
      const BLOCK = new Set(['ARTICLE', 'SECTION', 'P', 'DIV', 'LI', 'UL', 'OL',
        'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'PRE', 'BLOCKQUOTE',
        'TR', 'TABLE', 'TD', 'TH', 'DT', 'DD', 'LABEL', 'FIGCAPTION']);
      const extraer = root => {
        const partes = [];
        const walk = node => {
          if (!node) return;
          if (node.nodeType === 3) {
            const text = String(node.nodeValue || '').replace(/\s+/g, ' ');
            if (text.trim()) partes.push(text);
            return;
          }
          if (node.nodeType !== 1 && node.nodeType !== 9 && node.nodeType !== 11) return;
          const tag = String(node.tagName || '').toUpperCase();
          if (tag === 'IMG') {
            const alt = String(node.getAttribute?.('alt') || '').trim();
            if (alt.length > 2) partes.push(' [imagen: ' + alt.slice(0, 180) + '] ');
            return;
          }
          if (node.nodeType === 1) {
            if (SKIP.has(tag) || node.hidden || node.inert
                || node.getAttribute?.('aria-hidden') === 'true'
                || node.getAttribute?.('role') === 'navigation'
                || node.getAttribute?.('role') === 'contentinfo'
                || node.isContentEditable) return;
            const st = getComputedStyle(node);
            if (st.visibility === 'hidden' || st.display === 'none'
                || Number(st.opacity) <= 0.05) return;
          }
          if (BLOCK.has(tag)) partes.push('\n');
          for (const child of node.childNodes || []) walk(child);
          if (node.shadowRoot) walk(node.shadowRoot);
          if (BLOCK.has(tag) || tag === 'BR') partes.push('\n');
        };
        walk(root);
        const lineas = partes.join('').split(/\n+/).map(s => s.replace(/[ \t]+/g, ' ').trim()).filter(Boolean);
        // Eliminar solo repeticiones consecutivas, sin borrar frases que
        // podrían ser importantes al estar en otras secciones.
        return lineas.filter((linea, i) => linea !== lineas[i - 1]).join('\n');
      };
      // Dialogs/formularios visibles suelen ser la tarea actual del agente;
      // no leer el artículo del fondo mientras intenta interactuar con ellos.
      const dialogo = document.querySelector('dialog[open],[role="dialog"]:not([aria-hidden="true"])');
      const principal = dialogo || document.querySelector('main,[role="main"],article');
      return (principal && extraer(principal)) || extraer(document.body || document.documentElement);
    };
    const visible = el => {
      if (el.closest?.('[aria-hidden="true"],[inert],[hidden]')) return false;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return false;
      const st = getComputedStyle(el);
      return st.visibility !== 'hidden' && st.display !== 'none' && Number(st.opacity) > 0.05;
    };
    const etiqueta = el => {
      for (const attr of ['aria-label', 'placeholder', 'title', 'alt']) {
        const value = String(el.getAttribute?.(attr) || '').trim();
        if (value) return value.replace(/\s+/g, ' ').slice(0, 160);
      }
      const tag = String(el.tagName || '').toLowerCase();
      const tipo = String(el.getAttribute?.('type') || '').toLowerCase();
      const editable = el.isContentEditable || tag === 'textarea'
        || (tag === 'input' && !['button','submit','reset','checkbox','radio'].includes(tipo));
      if (editable) {
        const label = el.labels?.[0]?.innerText || el.getAttribute?.('name') || el.getAttribute?.('id');
        return String(label || '').trim().replace(/\s+/g, ' ').slice(0, 160);
      }
      const text = String(el.innerText || el.textContent || '').trim().replace(/\s+/g, ' ');
      if (text) return text.slice(0, 160);
      return ['button', 'submit', 'reset'].includes(tipo)
        ? String(el.value ?? '').trim().slice(0, 160) : '';
    };
    const roleOf = (el, tag, type) => el.getAttribute?.('role')
      || (tag === 'a' ? 'link' : tag === 'button' || type === 'button' || type === 'submit' ? 'button'
        : tag === 'textarea' || tag === 'input' ? 'textbox' : tag === 'select' ? 'combobox' : '');
    const hash = raw => {
      let h = 2166136261;
      for (let i = 0; i < raw.length; i++) { h ^= raw.charCodeAt(i); h = Math.imul(h, 16777619); }
      return (h >>> 0).toString(36);
    };

    deepQuerySelectorAll(`[${ATRIBUTO}],[${REF}]`).forEach(el => {
      el.removeAttribute(ATRIBUTO); el.removeAttribute(REF);
    });
    const occurrences = new Map();
    const elementos = [];
    for (const el of deepQuerySelectorAll(SELECTOR)) {
      if (!visible(el) || el.disabled) continue;
      const tag = el.tagName.toLowerCase();
      const tipo = String(el.getAttribute('type') || '').toLowerCase();
      if (tag === 'input' && ['hidden', 'password'].includes(tipo)) continue;
      const idx = elementos.length;
      const texto = etiqueta(el);
      const href = tag === 'a' ? String(el.href || el.getAttribute('href') || '').slice(0, 500) : '';
      const role = roleOf(el, tag, tipo);
      const key = `${role}|${tag}|${tipo}|${texto}|${href}`;
      const ordinal = (occurrences.get(key) || 0) + 1;
      occurrences.set(key, ordinal);
      const ref = `e-${hash(key)}-${ordinal}`;
      // Este identificador vive en el nodo DOM, NO en la posición. Si React
      // reemplaza el botón por otro idéntico, no ejecutamos un clic antiguo.
      const identities = (globalThis.__auroraElementIds ??= new WeakMap());
      let nodeId = identities.get(el);
      if (!nodeId) {
        nodeId = (globalThis.crypto?.randomUUID?.() ||
          `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`);
        identities.set(el, nodeId);
      }
      // Attribute for lookup only: identity itself stays in a WeakMap.
      // cloneNode(true) copies attributes, never the WeakMap entry.
      el.setAttribute(NODE, nodeId);
      el.setAttribute(ATRIBUTO, String(idx));
      el.setAttribute(REF, ref);
      const r = el.getBoundingClientRect();
      const esCampo = tag === 'textarea' || el.isContentEditable
        || (tag === 'input' && !['button', 'submit', 'checkbox', 'radio', 'reset'].includes(tipo));
      const contexto = [texto, el.getAttribute('title'), el.getAttribute('aria-label'),
        el.getAttribute('name'), el.getAttribute('value'),
        tag === 'a' ? href : '', el.getAttribute('formaction'),
        el.getAttribute('data-action')].filter(Boolean).join(' ');
      const defaultSubmit = tag === 'button' && tipo !== 'button' && tipo !== 'reset' && Boolean(el.form);
      const unknownAction = !texto && !href && (tag === 'button' || role === 'button');
      const riesgoso = IRREVERSIBLE.test(contexto) || tipo === 'submit'
        || defaultSubmit || unknownAction;
      elementos.push({
        idx, ref, nodeId, role,
        zona: el.closest?.('nav,[role="navigation"],header,aside,footer') ? 'navegacion'
          : el.closest?.('main,[role="main"],article') ? 'principal' : 'otro',
        tag: tipo && tag === 'input' ? `input:${tipo}` : tag,
        texto, campo: esCampo, editable: esCampo,
        riesgoso: Boolean(riesgoso) && !esCampo,
        href: href || undefined,
        // Nunca devolver texto escrito por el usuario en un input o composer.
        valor: esCampo ? (el.value ? '(con contenido)' : '') : undefined,
        checked: typeof el.checked === 'boolean' ? el.checked : undefined,
        selected: typeof el.selected === 'boolean' ? el.selected : undefined,
        expanded: el.getAttribute?.('aria-expanded') ?? undefined,
        bbox: {
          x: Math.round(r.left), y: Math.round(r.top),
          width: Math.round(r.width), height: Math.round(r.height),
          cx: Math.round(r.left + r.width / 2), cy: Math.round(r.top + r.height / 2),
        },
      });
      if (elementos.length >= 1500) break;
    }
    const extraido = deepText();
    // Se pagina en el backend, no cortar a 14k sin forma de continuar.
    const cuerpo = extraido.slice(0, 250000);
    let h = 5381;
    const base = elementos.map(e => `${e.ref}|${e.nodeId}|${e.tag}|${e.texto}`).join('~');
    for (let i = 0; i < base.length; i++) h = ((h * 33) ^ base.charCodeAt(i)) >>> 0;
    return {
      url: location.href, titulo: document.title,
      firma: `${h.toString(36)}-${elementos.length}`,
      elementos, elementos_truncados: elementos.length >= 1500,
      texto: cuerpo, texto_truncado: extraido.length > cuerpo.length,
      iframes: Number(document.querySelectorAll?.('iframe')?.length || 0),
      viewport: { width: Number(globalThis.innerWidth) || 0, height: Number(globalThis.innerHeight) || 0, ratio: Number(globalThis.devicePixelRatio) || 1 },
      scroll: { x: Math.round(Number(globalThis.scrollX) || 0), y: Math.round(Number(globalThis.scrollY) || 0), alto: Math.round(document.body.scrollHeight) },
    };
  }

  function _resolver(payload) {
    const roots = () => {
      const out = [document];
      const seen = new Set(out);
      for (let i = 0; i < out.length; i++) {
        for (const node of out[i].querySelectorAll?.('*') || []) {
          const shadow = node.shadowRoot;
          if (shadow && !seen.has(shadow)) { seen.add(shadow); out.push(shadow); }
        }
      }
      return out;
    };
    const deepQuerySelector = selector => {
      for (const root of roots()) {
        const hit = root.querySelector?.(selector);
        if (hit) return hit;
      }
      return null;
    };
    const deepQuerySelectorAll = selector => roots().flatMap(root => [...(root.querySelectorAll?.(selector) || [])]);
    const { idx, ref, firmaEsperada, expectedNodeId, expectedUrl, expectedLabel, expectedHref } = payload || {};
    if (expectedUrl && expectedUrl !== location.href)
      return { ok: false, error: 'La URL cambió antes de actuar; volvé a leer.' };
    const selector = ref ? `[data-aurora-ref="${CSS.escape(String(ref))}"]` : `[data-aurora-idx="${Number(idx)}"]`;
    const el = deepQuerySelector(selector);
    if (!el) return { ok: false, error: `el elemento ${ref || idx} ya no existe; pedí aurora.browser.read` };
    const labelOf = node => {
      for (const attr of ['aria-label', 'placeholder', 'title', 'alt']) {
        const value = String(node.getAttribute?.(attr) || '').trim();
        if (value) return value.replace(/\s+/g, ' ').slice(0, 160);
      }
      const tag = String(node.tagName || '').toLowerCase();
      const tipo = String(node.getAttribute?.('type') || '').toLowerCase();
      const editable = node.isContentEditable || tag === 'textarea'
        || (tag === 'input' && !['button','submit','reset','checkbox','radio'].includes(tipo));
      if (editable) {
        const label = node.labels?.[0]?.innerText || node.getAttribute?.('name') || node.getAttribute?.('id');
        return String(label || '').trim().replace(/\s+/g, ' ').slice(0, 160);
      }
      const value = String(node.innerText || node.textContent || '').trim().replace(/\s+/g, ' ');
      if (value) return value.slice(0, 160);
      return ['button','submit','reset'].includes(tipo) ? String(node.value ?? '').trim().slice(0, 160) : '';
    };
    if (expectedNodeId && (el.getAttribute('data-aurora-node') !== expectedNodeId
        || globalThis.__auroraElementIds?.get(el) !== expectedNodeId))
      return { ok: false, error: 'El nodo fue sustituido; volvé a leer.' };
    if (expectedLabel !== undefined && labelOf(el) !== expectedLabel)
      return { ok: false, error: 'La etiqueta del control cambió; volvé a leer.' };
    if (expectedHref !== undefined && expectedHref !== null
        && el.tagName.toLowerCase() === 'a'
        && String(el.href || el.getAttribute('href') || '').slice(0, 500) !== expectedHref)
      return { ok: false, error: 'El enlace cambió; volvé a leer.' };
    // Cuando se ha validado la identidad del nodo no bloquear por cambios
    // ajenos (relojes, badges, animaciones) en otra parte del DOM.
    // Clientes legacy sin nodeId siguen usando la firma global.
    if (firmaEsperada && !expectedNodeId) {
      const nodos = deepQuerySelectorAll('[data-aurora-idx]');
      let h = 5381;
      const base = nodos.map(n => {
        const tag = n.tagName.toLowerCase();
        const tipo = String(n.getAttribute('type') || '').toLowerCase();
        const label = labelOf(n);
        return `${n.getAttribute('data-aurora-ref') || ''}|${n.getAttribute('data-aurora-node') || ''}|${tipo && tag === 'input' ? `input:${tipo}` : tag}|${label}`;
      }).join('~');
      for (let i = 0; i < base.length; i++) h = ((h * 33) ^ base.charCodeAt(i)) >>> 0;
      const actual = `${h.toString(36)}-${nodos.length}`;
      if (actual !== firmaEsperada) return { ok: false, cambiada: true, firmaActual: actual, error: 'la página cambió desde el snapshot; pedí aurora.browser.read antes de actuar' };
    }
    el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    const r = el.getBoundingClientRect();
    const tag = el.tagName.toLowerCase();
    const tipo = String(el.getAttribute('type') || '').toLowerCase();
    const texto = labelOf(el);
    const IRREVERSIBLE = new RegExp(payload.patronRiesgo || '', 'i');
    const campo = tag === 'textarea' || el.isContentEditable
      || (tag === 'input' && !['button','submit','checkbox','radio','reset'].includes(tipo));
    const href = tag === 'a' ? String(el.href || el.getAttribute('href') || '').slice(0, 500) : '';
    const role = el.getAttribute('role') || (tag === 'button' ? 'button' : '');
    const contexto = [texto, el.getAttribute('title'), el.getAttribute('aria-label'),
      el.getAttribute('name'), el.getAttribute('value'), href,
      el.getAttribute('formaction'), el.getAttribute('data-action')].filter(Boolean).join(' ');
    const defaultSubmit = tag === 'button' && tipo !== 'button' && tipo !== 'reset' && Boolean(el.form);
    const unknownAction = !texto && !href && (tag === 'button' || role === 'button');
    return {
      ok: true, idx: Number(el.getAttribute('data-aurora-idx')), ref: el.getAttribute('data-aurora-ref') || '',
      x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2),
      bbox: { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) },
      tag, tipo, texto, campo,
      riesgoso: !campo && Boolean(IRREVERSIBLE.test(contexto) || tipo === 'submit' || defaultSubmit || unknownAction),
      valor: campo ? (el.value ? '(con contenido)' : '') : '',
    };
  }

  // Última validación justo antes de enviar el evento CDP. Las páginas
  // SPA pueden reemplazar el nodo entre el snapshot y el clic.
  function _confirmarObjetivo(ref, nodeId, x, y) {
    if (!ref || !nodeId || location.href === 'about:blank') return false;
    const selector = '[data-aurora-ref="' + CSS.escape(ref) + '"]';
    let selected = document.querySelector?.(selector);
    // También funcionar con Web Components y shadow roots abiertos.
    if (!selected) {
      const roots = [document];
      for (let i = 0; i < roots.length && !selected; i++) {
        for (const node of roots[i].querySelectorAll?.('*') || []) {
          if (node.shadowRoot) {
            selected = node.shadowRoot.querySelector?.(selector);
            if (selected) break;
            roots.push(node.shadowRoot);
          }
        }
      }
    }
    if (!selected || selected.getAttribute('data-aurora-node') !== nodeId
        || globalThis.__auroraElementIds?.get(selected) !== nodeId) return false;
    let element = document.elementFromPoint?.(x, y);
    while (element?.shadowRoot) {
      const nested = element.shadowRoot.elementFromPoint?.(x, y);
      if (!nested || nested === element) break;
      element = nested;
    }
    while (element) {
      if (element === selected) return true;
      element = element.parentElement || element.getRootNode?.().host || null;
    }
    return false;
  }

  // Compatibilidad de tests/diagnóstico legacy: las acciones reales ya no
  // mutan DOM; se resuelven y se despachan por CDP en actuar().
  function _actuar() { return { ok: false, error: 'legacy_dom_action_disabled' }; }

  // Modo visión (estilo Claude in Chrome): el modelo mira un screenshot y pide
  // un clic en x/y. El agujero de ese enfoque es que una coordenada no dice QUÉ
  // se está por tocar, así que se pierde el gate de irreversibles que sí existe
  // en el modo indexado. Acá no: antes de disparar el clic se pregunta qué
  // elemento hay bajo el píxel y se lo clasifica con el mismo criterio.
  function _queHayEn(_patronRiesgo, x, y) {
    const deepElementFromPoint = (root, px, py) => {
      let el = root.elementFromPoint?.(px, py) || null;
      while (el?.shadowRoot) {
        const inner = el.shadowRoot.elementFromPoint?.(px, py) || null;
        if (!inner || inner === el) break;
        el = inner;
      }
      return el;
    };
    const closestDeep = (node, selector) => {
      let current = node;
      while (current) {
        if (current.matches?.(selector)) return current;
        current = current.parentElement || current.getRootNode?.().host || null;
      }
      return null;
    };
    const el = deepElementFromPoint(document, x, y);
    if (!el) return { hay: false };
    const IRREVERSIBLE = new RegExp(_patronRiesgo, 'i');
    // El clickeable puede estar dentro de Shadow DOM (Aurora steering, web
    // components) o ser un ancestro del pixel exacto (icono dentro de botón).
    const clickeable = closestDeep(el, 'a[href],button,input,[role="button"],[onclick],[type="submit"]') || el;
    const tipo = (clickeable.getAttribute?.('type') || '').toLowerCase();
    const tag = clickeable.tagName.toLowerCase();
    const href = tag === 'a' ? String(clickeable.href || clickeable.getAttribute('href') || '') : '';
    const texto = String(clickeable.getAttribute?.('aria-label')
      || clickeable.getAttribute?.('placeholder')
      || clickeable.getAttribute?.('title') || clickeable.getAttribute?.('alt')
      || clickeable.innerText || clickeable.textContent || '').trim()
      .replace(/\s+/g, ' ').slice(0, 160);
    const contexto = [texto, href, clickeable.getAttribute?.('name'),
      clickeable.getAttribute?.('value'), clickeable.getAttribute?.('formaction'),
      clickeable.getAttribute?.('data-action')].filter(Boolean).join(' ');
    const defaultSubmit = tag === 'button' && tipo !== 'button' && tipo !== 'reset' && Boolean(clickeable.form);
    const unknown = !texto && !href && (tag === 'button' || clickeable.getAttribute?.('role') === 'button');
    return {
      hay: true,
      tag,
      tipo,
      texto,
      riesgoso: Boolean(IRREVERSIBLE.test(contexto) || tipo === 'submit' || defaultSubmit || unknown),
    };
  }

  // Scroll del CONTENEDOR bajo el cursor, no de la ventana. La técnica es la
  // de Claude in Chrome: subir por los ancestros hasta encontrar uno con
  // overflow auto|scroll cuyo contenido además desborde, y recién si no hay
  // ninguno mover la ventana. Sin esto, scrollear dentro de un panel de chat o
  // un modal no hace nada — la ventana ya está al tope y el contenedor no se
  // entera.
  function _scroll(x, y, dx, dy) {
    const scrolleable = el => {
      const s = getComputedStyle(el);
      return (['auto', 'scroll'].includes(s.overflowY) || ['auto', 'scroll'].includes(s.overflowX))
        && (el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth);
    };
    const deepElementFromPoint = (root, px, py) => {
      let el = root.elementFromPoint?.(px, py) || null;
      while (el?.shadowRoot) {
        const inner = el.shadowRoot.elementFromPoint?.(px, py) || null;
        if (!inner || inner === el) break;
        el = inner;
      }
      return el;
    };
    const desde = deepElementFromPoint(document, x, y);
    let cont = null;
    if (desde && desde !== document.body && desde !== document.documentElement) {
      let n = desde;
      while (n && !scrolleable(n)) n = n.parentElement || n.getRootNode?.().host || null;
      if (n && scrolleable(n)) cont = n;
    }
    const antes = cont ? cont.scrollTop : scrollY;
    (cont || window).scrollBy({ left: dx, top: dy, behavior: 'instant' });
    const despues = cont ? cont.scrollTop : scrollY;
    return {
      ok: true,
      contenedor: cont ? (cont.tagName.toLowerCase()
        + (cont.className && typeof cont.className === 'string'
          ? '.' + cont.className.trim().split(/\s+/)[0] : '')) : 'ventana',
      // Cuánto se movió DE VERDAD: si da 0 es que ya estaba al final, y el
      // modelo tiene que saberlo en vez de seguir pidiendo scroll.
      movido: Math.round(despues - antes),
      posicion: Math.round(despues),
      alto_total: Math.round(cont ? cont.scrollHeight : document.body.scrollHeight),
    };
  }

  async function scrollear(tabId, x, y, dx, dy) {
    const vp = await _viewport(tabId);
    const scale = _ratioPorTab.has(tabId)
      ? (await _zoomActual(tabId)) / _ratioPorTab.get(tabId)
      : 1 / (Number(vp.ratio) || 1);
    const cssX = Math.round(Number(x) * scale), cssY = Math.round(Number(y) * scale);
    await indicar(tabId, `scroll ${dy > 0 ? '↓' : dy < 0 ? '↑' : ''}${dx ? (dx > 0 ? '→' : '←') : ''}`, cssX, cssY);
    const res = await chrome.scripting.executeScript({
      target: { tabId }, func: _scroll, args: [cssX, cssY, dx, dy],
    });
    return { ...(res?.[0]?.result || { ok: false, error: 'sin respuesta' }), scale, css: { x: cssX, y: cssY } };
  }

  async function queHayEn(tabId, x, y) {
    const res = await chrome.scripting.executeScript({
      target: { tabId }, func: _queHayEn, args: [PATRON_RIESGO, x, y],
    });
    return res?.[0]?.result || { hay: false };
  }

  async function queHayEnImagen(tabId, x, y) {
    const vp = await _viewport(tabId);
    const scale = _ratioPorTab.has(tabId)
      ? (await _zoomActual(tabId)) / _ratioPorTab.get(tabId)
      : 1 / (Number(vp.ratio) || 1);
    const cssX = Math.round(Number(x) * scale), cssY = Math.round(Number(y) * scale);
    const bajo = await queHayEn(tabId, cssX, cssY);
    return { bajo, css: { x: cssX, y: cssY }, scale };
  }

  // Screenshot por CDP y no por captureVisibleTab: éste último sólo saca la
  // pestaña ACTIVA, y las del workspace viven en segundo plano. Con el
  // debugger se captura sin robarle el foco al usuario.
  // El screenshot sale en pixeles de dispositivo; los eventos de entrada se
  // despachan en pixeles CSS. En una pantalla HiDPI (ratio 2) el modelo lee un
  // (400,300) de la imagen que en realidad es (200,150) para el navegador, y el
  // clic cae a mitad de camino. Se sondea el ratio y se convierte del lado de
  // Aurora: pedirle al modelo que haga la cuenta es garantía de que la erre.
  function _leerViewport() {
    return {
      ancho: window.innerWidth, alto: window.innerHeight,
      ratio: window.devicePixelRatio || 1,
      scrollX: Math.round(scrollX), scrollY: Math.round(scrollY),
    };
  }

  // Ratio REAL del screenshot (píxeles de imagen / CSS del viewport). Los
  // clics por coordenadas vienen del screenshot que el modelo leyó, no del
  // devicePixelRatio: en pantallas con zoom del navegador o DPR no estándar
  // (visto en la práctica: 0.886) la API miente y el cursor cae a mitad de
  // camino. Guardamos el ratio efectivo por tab al capturar, y clic/mover/
  // scroll lo reusan tal cual.
  const _ratioPorTab = new Map();

  function _pngSize(b64) {
    try {
      const raw = atob(String(b64 || '').slice(0, 64));
      if (raw.charCodeAt(0) !== 0x89 || raw.charCodeAt(1) !== 0x50) return null;
      const w = ((raw.charCodeAt(16) << 24) | (raw.charCodeAt(17) << 16) | (raw.charCodeAt(18) << 8) | raw.charCodeAt(19)) >>> 0;
      const h = ((raw.charCodeAt(20) << 24) | (raw.charCodeAt(21) << 16) | (raw.charCodeAt(22) << 8) | raw.charCodeAt(23)) >>> 0;
      return (w > 0 && h > 0) ? { width: w, height: h } : null;
    } catch (_) { return null; }
  }

  async function _viewport(tabId) {
    const res = await chrome.scripting.executeScript({
      target: { tabId }, func: _leerViewport,
    });
    return res?.[0]?.result || { ancho: 0, alto: 0, ratio: 1, scrollX: 0, scrollY: 0 };
  }

  // CDP escala Input.dispatchMouseEvent cuando devicePixelRatio > 1 (zoom de
  // navegador >100%). Medido en vivo: a 125% (dpr 1.23) un input en x=1257
  // caía en 1021 = 1257/1.23; a 80% (dpr 0.79) el input cae tal cual, sin
  // escalar. Por eso el factor es max(1, dpr): nunca encoge, sólo compensa
  // cuando el navegador agranda.
  async function _zoomActual(tabId) {
    try {
      const vp = await _viewport(tabId);
      const dpr = Number(vp?.ratio) || 1;
      return Math.max(1, dpr);
    } catch (_) { return 1; }
  }

  // Several MCP clients may call the same tab simultaneously. Without a
  // per-tab queue, one call can detach Chrome's debugger while another still
  // sends commands, causing intermittent failures and costly retries.
  const _cdpQueues = new Map();
  async function _conCdp(tabId, fn, input = false) {
    const previous = _cdpQueues.get(tabId);
    let release;
    const done = new Promise(resolve => { release = resolve; });
    _cdpQueues.set(tabId, done);
    if (previous) await previous;
    const target = { tabId };
    let attachedHere = false;
    let focusEmulated = false;
    try {
      try {
        await chrome.debugger.attach(target, '1.3');
        attachedHere = true;
      } catch (error) {
        const msg = String(error?.message || error || '');
        if (!/already attached|debugger is already attached|another debugger/i.test(msg)) throw error;
      }
      if (input) {
        // Chromium can defer Input.dispatchMouseEvent for ~5 s on background
        // tabs. Focus emulation removes that wait without activating the tab.
        try {
          await chrome.debugger.sendCommand(target, 'Emulation.setFocusEmulationEnabled', { enabled: true });
          focusEmulated = true;
        } catch (_) { /* Use normal input when this CDP feature is unavailable. */ }
      }
      return await fn(target);
    } finally {
      if (focusEmulated) {
        try { await chrome.debugger.sendCommand(target, 'Emulation.setFocusEmulationEnabled', { enabled: false }); } catch (_) {}
      }
      if (attachedHere) { try { await chrome.debugger.detach(target); } catch (_) {} }
      release();
      if (_cdpQueues.get(tabId) === done) _cdpQueues.delete(tabId);
    }
  }

  async function _clickCdp(target, x, y) {
    await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    for (const type of ['mousePressed', 'mouseReleased']) {
      await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', {
        type, x, y, button: 'left', clickCount: 1,
      });
    }
  }

  async function _resolverElemento(tabId, payload = {}) {
    const res = await chrome.scripting.executeScript({
      target: { tabId }, func: _resolver,
      args: [{ ...payload, patronRiesgo: PATRON_RIESGO }],
    });
    return res?.[0]?.result || { ok: false, error: 'sin respuesta al resolver elemento' };
  }

  async function capturar(tabId, clip = null) {
    const vp = await _viewport(tabId);
    return _conCdp(tabId, async target => {
      const params = { format: 'png', captureBeyondViewport: false };
      const x = Number(clip?.left ?? clip?.x);
      const y = Number(clip?.top ?? clip?.y);
      const width = Number(clip?.width);
      const height = Number(clip?.height);
      const hasClip = [x, y, width, height].every(Number.isFinite) && width > 1 && height > 1;
      if (hasClip) {
        params.clip = {
          x: Math.max(0, x), y: Math.max(0, y),
          width: Math.min(width, Math.max(1, vp.ancho - Math.max(0, x))),
          height: Math.min(height, Math.max(1, vp.alto - Math.max(0, y))),
          scale: 1,
        };
      }
      const shot = await chrome.debugger.sendCommand(target, 'Page.captureScreenshot', params);
      const baseW = hasClip ? params.clip.width : vp.ancho;
      const baseH = hasClip ? params.clip.height : vp.alto;
      const dims = _pngSize(shot.data);
      const imageWidth = dims?.width ?? Math.round(baseW * vp.ratio);
      const imageHeight = dims?.height ?? Math.round(baseH * vp.ratio);
      _ratioPorTab.set(tabId, imageWidth / Math.max(1, baseW));
      return {
        dataUrl: `data:image/png;base64,${shot.data}`,
        viewport: vp,
        clip: hasClip ? { ...params.clip } : null,
        imagen: { ancho: imageWidth, alto: imageHeight },
      };
    });
  }

  async function clicEn(tabId, x, y, expected = null, aprobado = false) {
    const vp = await _viewport(tabId);
    const scale = _ratioPorTab.has(tabId)
      ? (await _zoomActual(tabId)) / _ratioPorTab.get(tabId)
      : 1 / (Number(vp.ratio) || 1);
    const cssX = Math.round(x * scale), cssY = Math.round(y * scale);
    const actual = await queHayEn(tabId, cssX, cssY);
    if (!actual?.hay) return { ok: false, error: 'El control desapareció antes del clic.' };
    if (expected && (expected.tag !== actual.tag || expected.texto !== actual.texto || expected.tipo !== actual.tipo))
      return { ok: false, error: 'El control bajo esas coordenadas cambió; tomá otra captura.' };
    if (actual.riesgoso && !aprobado)
      return { ok: false, riesgoso: true, error: 'El control requiere confirmación.' };
    await indicar(tabId, `clic en (${cssX}, ${cssY})`, cssX, cssY);
    await _conCdp(tabId, target => _clickCdp(target, cssX, cssY), true);
    return { ok: true, css: { x: cssX, y: cssY }, scale };
  }

  async function snapshot(tabId) {
    const res = await chrome.scripting.executeScript({
      target: { tabId }, func: _indexar, args: [PATRON_RIESGO] });
    return res?.[0]?.result || null;
  }

  async function actuar(tabId, payload) {
    const resolved = await _resolverElemento(tabId, payload);
    if (!resolved?.ok) return resolved;
    if (payload.accion === 'clic' && resolved.riesgoso && payload.aprobado !== true) {
      return { ok: false, riesgoso: true, error: `el elemento ${resolved.ref || resolved.idx} es irreversible y requiere aprobación` };
    }
    if (payload.expectedNodeId) {
      const verify = await chrome.scripting.executeScript({
        target: { tabId }, func: _confirmarObjetivo,
        args: [resolved.ref, payload.expectedNodeId, resolved.x, resolved.y],
      });
      if (verify?.[0]?.result !== true)
        return { ok: false, error: 'El control se movió o quedó tapado antes del clic; volvé a leer.' };
    }
    await indicar(tabId, payload.accion === 'escribir' ? 'escribiendo' : 'clic', resolved.x, resolved.y, resolved.idx);
    if (payload.accion === 'escribir') {
      if (!resolved.campo) return { ok: false, error: 'el elemento elegido no es un campo editable' };
      await _conCdp(tabId, async target => {
        await _clickCdp(target, resolved.x, resolved.y);
        await chrome.debugger.sendCommand(target, 'Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', modifiers: 2 });
        await chrome.debugger.sendCommand(target, 'Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', modifiers: 2 });
        await chrome.debugger.sendCommand(target, 'Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace' });
        await chrome.debugger.sendCommand(target, 'Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace' });
        if (String(payload.texto || '')) await chrome.debugger.sendCommand(target, 'Input.insertText', { text: String(payload.texto || '') });
      }, true);
      return { ok: true, hecho: 'escribir', ref: resolved.ref, idx: resolved.idx, valor: String(payload.texto || '').slice(0, 120) };
    }
    await _conCdp(tabId, target => _clickCdp(target, resolved.x, resolved.y), true);
    await new Promise(resolve => setTimeout(resolve, 100));
    let url = '';
    try { url = (await chrome.tabs.get(tabId))?.url || ''; } catch (_) {}
    return { ok: true, hecho: 'clic', ref: resolved.ref, idx: resolved.idx, url };
  }

  async function hover(tabId, payload = {}) {
    const resolved = await _resolverElemento(tabId, payload);
    if (!resolved?.ok) return resolved;
    await indicar(tabId, 'hover', resolved.x, resolved.y, resolved.idx);
    await _conCdp(tabId, target => chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', {
      type: 'mouseMoved', x: resolved.x, y: resolved.y,
    }), true);
    return { ok: true, ref: resolved.ref, idx: resolved.idx, x: resolved.x, y: resolved.y, texto: resolved.texto };
  }

  // KEY_MAP: navegación segura siempre; letras/números/puntuación/F-keys sólo
  // en modo 'allow' (ver gate en tecla()).
  const KEY_MAP = Object.freeze({
    Enter: ['Enter', 'Enter', 13], Escape: ['Escape', 'Escape', 27], Tab: ['Tab', 'Tab', 9],
    Backspace: ['Backspace', 'Backspace', 8], Delete: ['Delete', 'Delete', 46],
    ArrowUp: ['ArrowUp', 'ArrowUp', 38], ArrowDown: ['ArrowDown', 'ArrowDown', 40],
    ArrowLeft: ['ArrowLeft', 'ArrowLeft', 37], ArrowRight: ['ArrowRight', 'ArrowRight', 39],
    Home: ['Home', 'Home', 36], End: ['End', 'End', 35], PageUp: ['PageUp', 'PageUp', 33], PageDown: ['PageDown', 'PageDown', 34],
    F1: ['F1', 'F1', 112], F2: ['F2', 'F2', 113], F3: ['F3', 'F3', 114], F4: ['F4', 'F4', 115],
    F5: ['F5', 'F5', 116], F6: ['F6', 'F6', 117], F7: ['F7', 'F7', 118], F8: ['F8', 'F8', 119],
    F9: ['F9', 'F9', 120], F10: ['F10', 'F10', 121], F11: ['F11', 'F11', 122], F12: ['F12', 'F12', 123],
    Space: [' ', 'Space', 32],
    Digit0: ['0', 'Digit0', 48], Digit1: ['1', 'Digit1', 49], Digit2: ['2', 'Digit2', 50],
    Digit3: ['3', 'Digit3', 51], Digit4: ['4', 'Digit4', 52], Digit5: ['5', 'Digit5', 53],
    Digit6: ['6', 'Digit6', 54], Digit7: ['7', 'Digit7', 55], Digit8: ['8', 'Digit8', 56], Digit9: ['9', 'Digit9', 57],
    KeyA: ['a', 'KeyA', 65], KeyB: ['b', 'KeyB', 66], KeyC: ['c', 'KeyC', 67], KeyD: ['d', 'KeyD', 68],
    KeyE: ['e', 'KeyE', 69], KeyF: ['f', 'KeyF', 70], KeyG: ['g', 'KeyG', 71], KeyH: ['h', 'KeyH', 72],
    KeyI: ['i', 'KeyI', 73], KeyJ: ['j', 'KeyJ', 74], KeyK: ['k', 'KeyK', 75], KeyL: ['l', 'KeyL', 76],
    KeyM: ['m', 'KeyM', 77], KeyN: ['n', 'KeyN', 78], KeyO: ['o', 'KeyO', 79], KeyP: ['p', 'KeyP', 80],
    KeyQ: ['q', 'KeyQ', 81], KeyR: ['r', 'KeyR', 82], KeyS: ['s', 'KeyS', 83], KeyT: ['t', 'KeyT', 84],
    KeyU: ['u', 'KeyU', 85], KeyV: ['v', 'KeyV', 86], KeyW: ['w', 'KeyW', 87], KeyX: ['x', 'KeyX', 88],
    KeyY: ['y', 'KeyY', 89], KeyZ: ['z', 'KeyZ', 90],
    Minus: ['-', 'Minus', 189], Equal: ['=', 'Equal', 187],
    BracketLeft: ['[', 'BracketLeft', 219], BracketRight: [']', 'BracketRight', 221],
    Semicolon: [';', 'Semicolon', 186], Quote: ["'", 'Quote', 222],
    Comma: [',', 'Comma', 188], Period: ['.', 'Period', 190], Slash: ['/', 'Slash', 191],
    Backslash: ['\\', 'Backslash', 220], Backquote: ['`', 'Backquote', 192],
  });

  // Teclas de escritura que sólo se aceptan con modificador (Ctrl/Alt/Meta).
  const SOLO_CON_MODIFICADOR = new Set([
    'KeyA','KeyB','KeyC','KeyD','KeyE','KeyF','KeyG','KeyH','KeyI','KeyJ','KeyK','KeyL','KeyM',
    'KeyN','KeyO','KeyP','KeyQ','KeyR','KeyS','KeyT','KeyU','KeyV','KeyW','KeyX','KeyY','KeyZ',
    'Digit0','Digit1','Digit2','Digit3','Digit4','Digit5','Digit6','Digit7','Digit8','Digit9',
    'Minus','Equal','BracketLeft','BracketRight','Semicolon','Quote','Comma','Period','Slash','Backslash','Backquote',
  ]);

  async function tecla(tabId, key, modifiers = [], aprobado = false, modo = 'ask') {
    if (modo === 'blocked') throw new Error('las teclas están bloqueadas en Ajustes → Permisos de ejecución → Atajos del navegador');
    const spec = KEY_MAP[String(key || '')];
    if (!spec) throw new Error(`tecla no permitida: ${key}`);
    const mods = new Set(Array.isArray(modifiers) ? modifiers.map(String) : []);
    const conModificador = mods.has('Alt') || mods.has('Control') || mods.has('Meta');
    if (modo === 'ask') {
      if (conModificador) {
        throw new Error('los atajos con modificador requieren modo “Permitir” en Ajustes → Permisos de ejecución → Atajos del navegador');
      }
      if (SOLO_CON_MODIFICADOR.has(String(key || '')) || String(key || '').startsWith('F')) {
        throw new Error(`la tecla ${key} requiere modo “Permitir” (Ajustes → Permisos de ejecución → Atajos del navegador)`);
      }
    }
    if (spec[0] === 'Enter' && aprobado !== true) {
      throw new Error('Enter puede enviar formularios o confirmar acciones; usa aurora.browser.key_confirm con aprobación humana');
    }
    const mask = (mods.has('Alt') ? 1 : 0) | (mods.has('Control') ? 2 : 0) | (mods.has('Meta') ? 4 : 0) | (mods.has('Shift') ? 8 : 0);
    await indicar(tabId, `tecla ${spec[0]}`);
    await _conCdp(tabId, async target => {
      const base = { key: spec[0], code: spec[1], windowsVirtualKeyCode: spec[2], nativeVirtualKeyCode: spec[2], modifiers: mask };
      await chrome.debugger.sendCommand(target, 'Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
      if (spec[0] === 'Enter') await chrome.debugger.sendCommand(target, 'Input.dispatchKeyEvent', { type: 'char', text: '\r', ...base });
      await chrome.debugger.sendCommand(target, 'Input.dispatchKeyEvent', { type: 'keyUp', ...base });
    }, true);
    return { ok: true, key: spec[0], modifiers: [...mods] };
  }

  // Zoom del navegador: CDP no puede (va a la página, no al UI), pero la API
  // chrome.tabs.setZoom sí. factor 1 = 100%; 0.9 = 90%, etc.
  async function zoom(tabId, factor) {
    const f = Number(factor);
    if (!Number.isFinite(f) || f < 0.25 || f > 5) {
      throw new Error('factor de zoom fuera de rango (0.25 – 5.0)');
    }
    await indicar(tabId, `zoom ${Math.round(f * 100)}%`);
    await chrome.tabs.setZoom(tabId, f);
    return { ok: true, factor: f };
  }

  async function navegar(tabId, url) {
    const parsed = new URL(String(url || ''));
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('sólo se permiten URLs http(s)');
    await indicar(tabId, 'navegando');
    await chrome.tabs.update(tabId, { url: parsed.href });
    return esperar(tabId, { kind: 'load', timeoutMs: 20000 });
  }

  async function historial(tabId, accion) {
    const op = String(accion || '');
    await indicar(tabId, op);
    if (op === 'back') await chrome.tabs.goBack(tabId);
    else if (op === 'forward') await chrome.tabs.goForward(tabId);
    else if (op === 'reload') await chrome.tabs.reload(tabId);
    else throw new Error(`acción de historial inválida: ${op}`);
    return esperar(tabId, { kind: 'load', timeoutMs: 15000 });
  }

  async function esperar(tabId, { kind = 'load', value = '', timeoutMs = 10000 } = {}) {
    const timeout = Math.max(250, Math.min(30000, Number(timeoutMs) || 10000));
    const deadline = Date.now() + timeout;
    if (kind === 'load') {
      try { const current = await chrome.tabs.get(tabId); if (current?.status === 'complete') return { ok: true, kind, url: current.url || '' }; } catch (_) {}
      return new Promise(resolve => {
        let timer;
        const done = async ok => {
          clearTimeout(timer);
          chrome.tabs.onUpdated.removeListener(onUpdated);
          let tab = null; try { tab = await chrome.tabs.get(tabId); } catch (_) {}
          resolve({ ok, kind, url: tab?.url || '', timeout: !ok });
        };
        const onUpdated = (id, info) => { if (id === tabId && info.status === 'complete') done(true); };
        chrome.tabs.onUpdated.addListener(onUpdated);
        timer = setTimeout(() => done(false), timeout);
      });
    }
    while (Date.now() < deadline) {
      try {
        if (kind === 'url') {
          const tab = await chrome.tabs.get(tabId);
          if (String(tab?.url || '').includes(String(value || ''))) return { ok: true, kind, value, url: tab.url || '' };
        } else {
          const result = await chrome.scripting.executeScript({
            target: { tabId },
            func: (k, v) => {
              const roots = () => {
                const out = [document];
                const seen = new Set(out);
                for (let i = 0; i < out.length; i++) {
                  for (const node of out[i].querySelectorAll?.('*') || []) {
                    const shadow = node.shadowRoot;
                    if (shadow && !seen.has(shadow)) { seen.add(shadow); out.push(shadow); }
                  }
                }
                return out;
              };
              if (k === 'selector') {
                return roots().some(root => { try { return Boolean(root.querySelector?.(v)); } catch (_) { return false; } });
              }
              const parts = [];
              const walk = node => {
                if (!node) return;
                if (node.nodeType === Node.TEXT_NODE) { const text = String(node.nodeValue || '').trim(); if (text) parts.push(text); return; }
                if (node.nodeType !== Node.ELEMENT_NODE && node.nodeType !== Node.DOCUMENT_FRAGMENT_NODE && node.nodeType !== Node.DOCUMENT_NODE) return;
                if (node.nodeType === Node.ELEMENT_NODE) {
                  const st = getComputedStyle(node);
                  if (st.visibility === 'hidden' || st.display === 'none' || Number(st.opacity) <= 0.05) return;
                }
                for (const child of node.childNodes || []) walk(child);
                if (node.shadowRoot) walk(node.shadowRoot);
              };
              walk(document.body || document.documentElement);
              return parts.join(' ').replace(/\s+/g, ' ').includes(v);
            },
            args: [kind, String(value || '')],
          });
          if (result?.[0]?.result === true) return { ok: true, kind, value };
        }
      } catch (_) {}
      await new Promise(resolve => setTimeout(resolve, 180));
    }
    return { ok: false, kind, value, timeout: true };
  }

  // Mover el cursor real de CDP, además del indicador visual.
  async function mover(tabId, x, y) {
    const vp = await _viewport(tabId);
    const ratio = Number(vp.ratio) || 1;
    // Use the viewport already sampled above. _zoomActual() reads the same
    // viewport a second time and adds a Chrome extension RPC to every move.
    const scale = _ratioPorTab.has(tabId)
      ? Math.max(1, ratio) / _ratioPorTab.get(tabId)
      : 1 / ratio;
    const cssX = Math.round(Number(x) * scale), cssY = Math.round(Number(y) * scale);
    const bajo = await queHayEn(tabId, cssX, cssY);
    await indicar(tabId, 'mirando', cssX, cssY);
    await _conCdp(tabId, target => chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x: cssX, y: cssY }), true);
    return { ok: true, bajo, x, y, css: { x: cssX, y: cssY }, scale };
  }

  globalThis.AuroraPageAgent = Object.freeze({
    snapshot, actuar, capturar, clicEn, queHayEn, queHayEnImagen, indicar, apagarIndicador,
    scrollear, mover, hover, tecla, navegar, historial, esperar, zoom,
  });

})();
