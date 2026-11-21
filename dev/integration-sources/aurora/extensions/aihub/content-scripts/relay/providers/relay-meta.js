(() => {
  'use strict';

  const SELECTORS = Object.freeze({
    assistant: ['[data-testid="assistant-message"]'],
    user: ['[class~="group/user-message"]'],
    input: ['[data-testid="composer-input"]'],
    send: ['[data-testid="composer-send-button"]'],
    stop: ['[data-testid="composer-stop-button"]'],
    text: ['.markdown-content'],
    thinking: ['[data-testid="thinking-status"]', '[data-testid="subagent-cot-list"]'],
    newChat: ['[data-testid="new-chat-button"]'],
    // Widget de código de Meta: cabecera con toolbar Tree/Raw y, sólo en Raw,
    // un <pre class="language-xxx"> con la fuente limpia.
    codeWidget: ['.ur-code-block'],
    rawTabButton: ['.ur-json-tree-toolbar__button'],
  });

  const first = (selectors, root = document) => selectors.map(s => {
    try { return root.querySelector(s); } catch (_) { return null; }
  }).find(Boolean) || null;
  const all = (selectors, root = document) => {
    const out = [];
    for (const s of selectors) {
      try { out.push(...root.querySelectorAll(s)); } catch (_) {}
    }
    return [...new Set(out)];
  };
  const visible = node => Boolean(node && node.isConnected !== false && !node.hidden
    && node.getAttribute?.('aria-hidden') !== 'true'
    && (typeof node.getClientRects !== 'function' || node.getClientRects().length));

  const composer = () => first(SELECTORS.input);
  const stopControl = () => { const b = first(SELECTORS.stop); return b && visible(b) ? b : null; };
  const sendControl = () => {
    const b = first(SELECTORS.send);
    return b && visible(b) && !b.disabled && b.getAttribute('aria-disabled') !== 'true' ? b : null;
  };

  // El turno no trae id propio (ni user ni assistant). Se genera uno estable
  // por nodo mientras el DOM siga vivo, como en Gemini.
  const generados = new WeakMap();
  let seq = 0;
  const turnId = turn => {
    if (!turn) return '';
    if (!generados.has(turn)) generados.set(turn, `meta-turn-${++seq}`);
    return generados.get(turn);
  };

  // Meta muestra el código en vista "Tree" (un token por línea, ilegible como
  // JSON). "Raw" renderiza un <pre> con la fuente. Sólo se clickea "Raw" en el
  // momento en que Aurora va a LEER un turno (readAssistant / getTextNode).
  // Es idempotente: si Raw YA está activo no se toca, porque el control es un
  // toggle y re-clickearlo devolvería el widget a Tree (perdiendo la fuente
  // limpia justo cuando llega otra tool). La detección de "ya en Raw" combina
  // --active, aria-selected/aria-pressed y la presencia de <pre>, porque Meta
  // no siempre marca la clase. Un MutationObserver (abajo, debounced a rAF y
  // limitado al último turno) lo fuerza al instante en que aparece el widget,
  // sin esperar a la próxima lectura del relay. .click() (método JS)
  // no mueve document.activeElement, así que esto no roba el foco de quien
  // está escribiendo en el panel de Aurora.
  // El control Tree/Raw es un TOGGLE y el click dispara un setState de React
  // que re-renderiza en el SIGUIENTE frame. Si en la misma pasada (o antes de
  // que React pinte) reevaluaramos "no hay <pre> todavia" y clickearamos otra
  // vez, devolveriamos el widget a Tree justo cuando llega otra tool. Por eso
  // recordamos en un WeakSet los widgets a los que YA les pedimos Raw: una vez
  // pedido no se vuelve a clickear hasta que el <pre> aparezca.
  // El latch guarda, por widget, cuántas veces pedimos Raw y sobre qué FIRMA de
  // contenido. Un WeakSet no alcanzaba: si el click no prendía (React no
  // repintó, o Meta REUSÓ el mismo .ur-code-block para la tool siguiente y lo
  // devolvió a Tree), el widget quedaba marcado "ya pedido" para siempre y
  // nadie volvía a clickear — la tool siguiente se leía en Tree (un token por
  // línea, ilegible) y validar.js no veía el JSON. Ahora: reintento acotado
  // (RAW_MAX_INTENTOS) y reset automático cuando el contenido del widget
  // cambia (firma distinta = contenido nuevo = nueva tool que hay que pasar a Raw).
  const rawPedido = new WeakMap();
  const RAW_MAX_INTENTOS = 3;
  const firmaContenidoWidget = w => {
    const code = w.querySelector?.('pre code, pre, code');
    return String(code?.textContent || '').slice(0, 200);
  };
  const esBotonRawActivo = b => b.className.includes('--active')
    || b.getAttribute('aria-selected') === 'true'
    || b.getAttribute('aria-pressed') === 'true';
  // Cambiar a Raw debe ser SILENCIOSO: si el usuario esta escribiendo en el
  // panel de Aurora, forzar el click no puede robarle el foco. Preferimos
  // clickKeepingFocus (relay-utils), que captura el foco real perforando shadow
  // roots y lo devuelve si el sitio se lo lleva; si no hay utils, guardamos y
  // restauramos activeElement a mano alrededor del click. Nunca se usa
  // button.click() pelado porque el handler de React puede re-enfocar su
  // composer.
  const focoProfundo = () => {
    let el = document.activeElement;
    while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
    return el;
  };
  const clickSilencioso = button => {
    if (!button) return false;
    const before = focoProfundo();
    try { button.click(); } catch (_) { return false; }
    const after = focoProfundo();
    // Restaurar SIEMPRE (no solo si el foco estaba en un panel de Aurora):
    // el toggle Raw se dispara mientras el usuario puede estar escribiendo en
    // cualquier lado, y no queremos que el cambio de vista le mueva el cursor.
    if (before && before !== after && before.isConnected && typeof before.focus === 'function') {
      try { after?.blur?.(); } catch (_) {}
      try { before.focus({ preventScroll: true }); } catch (_) { try { before.focus(); } catch (_) {} }
    }
    return true;
  };
  const trazados = new Set();
  const traza = (evento, firma, datos = {}) => {
    const key = `${evento}:${firma}`;
    if (trazados.has(key)) return;
    if (trazados.size > 200) trazados.clear();
    trazados.add(key);
    console.log('[VTRACE]', `meta_${evento}`, { ...datos, ts: Date.now() });
  };
  const arbolAJson = w => {
    const tree = w.querySelector?.('.ur-json-tree');
    if (!tree) return null;
    const c = tree.cloneNode(true);
    c.querySelectorAll('.ur-json-node__toggle, .ur-json-node__spacer').forEach(n => n.remove());
    const text = c.textContent.trim();
    try { JSON.parse(text); return text; } catch (_) { return null; }
  };
  const forzarRaw = (root = document) => {
    let cambio = false;
    for (const w of all(SELECTORS.codeWidget, root)) {
      const botones = [...w.querySelectorAll(SELECTORS.rawTabButton.join(','))];
      // Ya en Raw por cualquiera de las senales -> nada que forzar; se limpia el
      // latch para que si Meta vuelve a Tree podamos pedirlo otra vez.
      const enTree = Boolean(w.querySelector('.ur-json-tree'));
      const yaRaw = Boolean(w.querySelector('pre'))
        || (!enTree && botones.some(b => /^raw$/i.test((b.textContent || '').trim()) && esBotonRawActivo(b)));
      if (yaRaw) { rawPedido.delete(w); continue; }
      const raw = botones.find(b => /^raw$/i.test((b.textContent || '').trim()));
      // Sin boton Raw no hay nada que forzar (widget ya plano o sin toolbar).
      if (!raw) continue;
      if (arbolAJson(w) !== null) continue;
      // Reintento: si ya pedimos Raw sobre ESTE mismo contenido y todavia no
      // aparecio el <pre>, permitimos hasta RAW_MAX_INTENTOS clicks en lecturas
      // sucesivas (readAssistant se llama en cada polling). Si el CONTENIDO
      // cambio (firma distinta), es una tool nueva: arranca el conteo de cero y
      // se clickea de entrada. Eso arregla "se le olvida en la siguiente tool".
      const firma = firmaContenidoWidget(w);
      const previo = rawPedido.get(w);
      if (previo && previo.firma === firma && previo.intentos >= RAW_MAX_INTENTOS) continue;
      const intentos = (previo && previo.firma === firma) ? previo.intentos + 1 : 1;
      rawPedido.set(w, { firma, intentos });
      traza('raw_click', `${firma}:${intentos}`, { intentos, firma: firma.slice(0, 40) });
      if (clickSilencioso(raw)) cambio = true;
      else rawPedido.delete(w);
    }
    return cambio;
  };

  const answerRoot = turn => {
    const nodes = all(SELECTORS.text, turn).filter(node =>
      !SELECTORS.thinking.some(sel => node.closest?.(sel)));
    const roots = nodes.filter(node => !nodes.some(other => other !== node && other.contains?.(node)));
    return roots.at(-1) || turn || null;
  };

  // El lenguaje del bloque vive en el <pre class="language-xxx"> o en el label
  // .ur-code-block__metadata ("JSON"), NUNCA en el <code> (que sólo trae clases
  // de conteo de líneas). Sin esto la fence sale sin idioma y validar.js —que
  // exige ```json— no ve la tool.
  const detectLang = node => {
    const m = String(node?.className || '').match(/language-([\w+#-]+)/i);
    if (m) return m[1].toLowerCase();
    const label = node?.closest?.('.ur-code-block')
      ?.querySelector('.ur-code-block__metadata')?.textContent?.trim().toLowerCase();
    return label || '';
  };

  const observe = Object.freeze({
    getInput: composer,
    getSendControl: sendControl,
    getStopControl: stopControl,
    getLatestAssistant: () => all(SELECTORS.assistant).at(-1) || null,
    getAssistantTurns: () => all(SELECTORS.assistant),
    getUserTurns: () => all(SELECTORS.user),
    readUser: turn => {
      const body = turn?.querySelector?.('[class~="bg-accent-surface"]') || turn;
      return String(body?.innerText ?? body?.textContent ?? '').trim();
    },
    getUserTurnCount: () => all(SELECTORS.user).length,
    getNewUserTurnIds: baseline => all(SELECTORS.user).map(turnId).filter(id => id && !baseline?.has(id)),
    findAssistantAfterUserIds(ids, turns = all(SELECTORS.assistant)) {
      const user = all(SELECTORS.user).filter(node => ids?.includes(turnId(node))).at(-1);
      return user
        ? turns.filter(turn => user.compareDocumentPosition(turn) & Node.DOCUMENT_POSITION_FOLLOWING).at(-1) || null
        : null;
    },
    getTextNode: answerRoot,
    readAssistant: turn => {
      forzarRaw(turn || document);
      const node = answerRoot(turn);
      if (!node) return '';
      const utils = globalThis.__auroraRelayV2?.utils;
      // Se lee sobre un clon sin la cabecera del widget: su label ("JSON") y el
      // toolbar (Tree/Raw) se colaban como texto suelto encima de la fence.
      let fuente = node;
      try {
        fuente = node.cloneNode(true);
        fuente.querySelectorAll('.ur-code-block').forEach(w => {
          const json = arbolAJson(w);
          if (json === null) {
            if (w.querySelector('.ur-json-tree')) traza('json_tree_parse_failed', w.textContent.length, { chars: w.textContent.length });
            return;
          }
          traza('json_tree_ok', `${json.length}:${json.slice(0, 60)}`, { chars: json.length, head: json.slice(0, 60) });
          const pre = document.createElement('pre');
          pre.className = 'language-json';
          const code = document.createElement('code');
          code.textContent = json;
          pre.append(code);
          w.replaceWith(pre);
        });
        fuente.querySelectorAll('.ur-code-block__header, .ur-json-tree-toolbar').forEach(n => n.remove());
      } catch (_) { fuente = node; }
      const raw = (utils?.domToMarkdown
        ? utils.domToMarkdown(fuente, { detectLang })
        : (fuente.innerText || fuente.textContent || '')).trim();
      // Fence sin idioma cuyo contenido es JSON -> se etiqueta json para que el
      // parser de tools la reconozca. Y se saca el chip de idioma suelto
      // ("json") que Meta deja arriba del bloque.
      return raw
        .replace(/```[ \t]*\n(\s*[[{][\s\S]*?)\n```/g, (whole, body) => {
          try { JSON.parse(body.trim()); return '```json\n' + body + '\n```'; } catch (_) { return whole; }
        })
        .replace(/(^|\n)[ \t]*[A-Za-z][\w+#-]*[ \t]*\n+(?=```)/g, '$1')
        .trim();
    },
    getTurnId: turnId,
    isGenerating: () => Boolean(stopControl()),
    isComplete: turn => {
      if (!turn) return false;
      const state = turn.getAttribute('data-streaming-state');
      const done = turn.getAttribute('data-streaming-complete');
      return done === 'true' || state === 'DONE';
    },
    getConversationKey: () => location.pathname,
    getConversationTitle: () => document.title,
    isNewConversationReady(snapshot) {
      const count = all(SELECTORS.assistant).length;
      const routeClean = !/^\/(?:prompt|c)\//.test(location.pathname);
      return Boolean(composer() && !stopControl()
        && (count === 0 || count < (snapshot?.beforeCount || 0))
        && (routeClean || location.href !== snapshot?.beforeUrl));
    },
    getGeneratedImages: () => [], getGeneratedImageSources: () => [], isGeneratedImagePending: () => false,
  });

  // Meta usa un <textarea> controlado por React detrás de un wrapper oculto.
  // Un <textarea> NUNCA necesita enfocarse para que el setter nativo + evento
  // 'input' funcionen (a diferencia de un contenteditable, no hay Selection ni
  // modelo de editor). Por eso acá nunca se enfoca el input: no aporta nada y
  // roba la atención del usuario. Mismo criterio que la rama deepseek de
  // deml/cdp-tools/01_escritor.py.
  const igualSinVariacion = (a, b) => {
    const limpio = v => String(v ?? '').replace(/[\uFE0E\uFE0F]/g, '');
    return limpio(a) === limpio(b);
  };
  const escribirNativo = (input, value) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    if (setter) setter.call(input, value); else input.value = value;
    input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value || null }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return igualSinVariacion(input.value, value);
  };

  // Meta re-enfoca su propio composer de forma síncrona al enviar — confirmado
  // en vivo. Si el usuario escribe un "attach message" en el panel de Aurora,
  // ese foco se le va. clickKeepingFocus (relay-utils) captura el foco real
  // perforando shadow roots y lo devuelve en la misma pasada. Cubre Enviar y
  // Detener. Fallback a .click() para adapters viejos sin utils.
  const clickSinRobarFoco = button => {
    const fn = globalThis.__auroraRelayV2?.utils?.clickKeepingFocus;
    if (fn) { fn(button); return; }
    clickSilencioso(button);
  };

  const act = Object.freeze({
    async insertText(input, text) {
      if (!input || input !== composer()) return false;
      const value = String(text ?? '');
      if (value.length > COMPOSER_MAX_CHARS) return false;
      if (!(input instanceof HTMLTextAreaElement)) return false;
      try {
        if (!escribirNativo(input, value)) return false;
      } catch (_) { return false; }
      const waitFor = globalThis.__auroraRelayV2?.utils?.waitFor;
      if (typeof waitFor === 'function') {
        await waitFor(() => igualSinVariacion(input.value, value), { timeoutMs: 500 });
      }
      return igualSinVariacion(input.value, value);
    },
    submit(input = composer()) {
      if (!input) return false;
      const button = sendControl();
      if (button) { clickSinRobarFoco(button); return true; }
      return globalThis.__auroraRelayV2?.utils?.dispatchEnter(input) || false;
    },
    stopGeneration() {
      const button = stopControl();
      if (!button || button.disabled) return false;
      clickSinRobarFoco(button);
      return true;
    },
    startNewConversation() {
      const button = first(SELECTORS.newChat);
      if (button) { button.click(); return true; }
      location.assign('/');
      return true;
    },
  });

  // El <textarea> no tiene tope (probado: 8 MB en una línea, sin maxlength, sin
  // truncar). El límite real es del backend al enviar; 150 KB pasan, 400 KB ya
  // se comporta raro. Se corta conservador y Aurora parte lo grande con su
  // envío multiparte.
  const COMPOSER_MAX_CHARS = 200_000;

  const adapter = Object.freeze({
    id: 'meta', version: 1,
    matches: loc => /(^|\.)meta\.ai$/i.test(loc.hostname),
    capabilities: Object.freeze({ text: true, images: false, files: false, newChat: true, streaming: true }),
    codeBlock: Object.freeze({ readers: Object.freeze([
      Object.freeze({ kind: 'selector', selector: '.ur-code-block pre code, .ur-code-block pre, pre code, pre' }),
    ]) }),
    policies: Object.freeze({
      authoritativeStop: true,
      stopConfirmsSubmit: true,
      requireCompletionMarker: true,
      completionMarkerTimeoutMs: 4000,
      completionSettleMs: 500,
      finIdleMs: 3000,
      domReadThrottleMs: 100,
      maxSubmitAttempts: 1,
      anchorAfterUser: true,
      sequentialAttachments: false,
      composerMaxChars: COMPOSER_MAX_CHARS,
    }),
    observe, act,
  });
  globalThis.__auroraRelayV2?.registerProvider(adapter);

  let rawFrame = 0;
  new MutationObserver(() => {
    if (rawFrame) return;
    rawFrame = requestAnimationFrame(() => {
      rawFrame = 0;
      const turn = observe.getLatestAssistant();
      if (turn) forzarRaw(turn);
    });
  }).observe(document.documentElement, { childList: true, subtree: true });

  document.documentElement.dataset[typeof chrome !== 'undefined' && chrome.runtime
    ? 'auroraRelayProviderIsolated' : 'auroraRelayProviderMain'] = `${adapter.id}@${adapter.version}`;
  document.documentElement.dataset.auroraRelayProvider = JSON.stringify({
    id: adapter.id, version: adapter.version, capabilities: adapter.capabilities,
  });
})();
