(() => {
  'use strict';

  const SELECTORS = Object.freeze({
    // Nuevo ChatGPT UI (post-2025 rediseño)
    assistant: ['DIV.block-BQZwFn', '[data-message-author-role="assistant"]', '[data-testid="conversation-turn-assistant"]',
                'section[data-testid^="conversation-turn-"]'],
    user: ['DIV.block-BQZwFn', '[data-message-author-role="user"]'],
    // Selectores específicos para el nuevo ChatGPT
    turnWrapper: ['DIV.block-BQZwFn'],
    turnLabel: ['H4.sr-only'],
    messageText: ['DIV.text-size-chat'],
    toolSyntax: ['SPAN.text-codex-syntax-string'],
    input: ['#prompt-textarea', 'div[contenteditable="true"][data-testid]', 'div[contenteditable="true"][role="textbox"]', 'div[contenteditable="true"]', 'textarea[placeholder]'],
    send: ['#composer-submit-button', 'button[data-testid="send-button"]', 'button[aria-label*="Send" i]', 'button[aria-label*="Enviar" i]', 'form button[type="submit"]', 'button[title*="send" i]'],
    stop: ['button[data-testid="stop-button"]', 'button[aria-label*="Stop" i]', 'button[aria-label*="Detener" i]'],
    completionAction: [
      'button[data-testid="copy-turn-action-button"]',
      'button[data-testid="good-response-turn-action-button"]',
      'button[data-testid="bad-response-turn-action-button"]',
    ],
    text: ['.markdown', '.prose'],
    generatedImage: ['[class*="imagegen"] img', '[data-testid*="image"] img', '.group\\/imagegen-image img'],
    imageWork: ['[class*="imagegen"]', '[class*="image-gen"]'],
    attachmentPreview: ['[data-testid*="preview" i]', '[class*="attachment" i]', 'button[aria-label^="Remove file" i]', 'button[aria-label^="Remove image" i]', 'button[aria-label^="Quitar archivo" i]'],
    toolWorking: ['.loading-shimmer-tertiary'],
  });

  const first = (selectors, root = document) => selectors.map(s => root.querySelector(s)).find(Boolean) || null;
  const all = (selectors, root = document) => [...root.querySelectorAll(selectors.join(','))];
  const visibleStop = (root = document) => {
    const button = first(SELECTORS.stop, root);
    return button?.isConnected && !button.hidden && button.getAttribute('aria-hidden') !== 'true' ? button : null;
  };
  // El botón de regenerar vive en la botonera del turno, al lado de Copiar. No
  // se fija un data-testid porque cambia entre rediseños: se busca por nombre
  // accesible entre los botones de esa section, igual que lo haría alguien
  // mirando la barra. Un rediseño que renombre el botón rompe esto y hay que
  // sumar el nombre nuevo al patrón — no inventar un selector.
  const PATRON_REGENERAR = /(regenerate|regenerar|volver a generar|try again|reintentar)/i;
  const PATRON_EDITAR = /(edit message|editar mensaje|^edit$|^editar$)/i;
  const PATRON_MAS_ACCIONES = /(more actions|más acciones|mas acciones)/i;
  // Sin anclar: el rótulo puede ser "Send" o "Send message". Alcanza porque se
  // busca dentro de la section del turno, donde el único otro botón es Cancelar
  // — el send del composer de abajo queda fuera del scope.
  const PATRON_GUARDAR = /(send|enviar|save|guardar|confirm|confirmar)/i;

  const nombreAccesible = el => String(
    el.getAttribute?.('aria-label') || el.getAttribute?.('title') || el.textContent || ''
  ).replace(/\s+/g, ' ').trim();

  const botonPorNombre = (scope, patron) =>
    [...(scope?.querySelectorAll('button, [role="button"], [role="menuitem"]') || [])]
      .find(b => !b.disabled && patron.test(nombreAccesible(b))) || null;

  const normalizar = texto => String(texto || '').replace(/\s+/g, ' ').trim();

  // El botón de editar de ChatGPT aparece al pasar el mouse por el turno. Está
  // en el DOM pero puede montarse recién con el hover, así que se simula antes
  // de buscarlo en vez de asumir que ya está.
  const cerrarMenu = () => {
    try {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    } catch (_) {}
  };

  const hover = el => {
    for (const tipo of ['pointerover', 'mouseover', 'mouseenter', 'mousemove']) {
      try { el.dispatchEvent(new MouseEvent(tipo, { bubbles: true, cancelable: true })); } catch (_) {}
    }
  };

  // execCommand en vez de asignar .value: el editor del turno es un componente
  // controlado, y una asignación directa deja el texto visible pero sin los
  // eventos que React escucha — el botón de guardar se queda apagado.
  const escribirEn = (campo, valor) => {
    campo.focus();
    try { document.execCommand('selectAll', false, null); } catch (_) {}
    try { document.execCommand('insertText', false, valor); } catch (_) { return false; }
    const leido = campo.value ?? campo.innerText ?? campo.textContent;
    return normalizar(leido) === normalizar(valor);
  };

  const esperar = async (fn, timeoutMs = 3000) => {
    const hasta = Date.now() + timeoutMs;
    while (Date.now() < hasta) {
      const valor = fn();
      if (valor) return valor;
      await new Promise(r => setTimeout(r, 80));
    }
    return null;
  };

  // Algunos rediseños no regeneran al primer click: abren un menú (Reintentar /
  // probar con otro modelo). Si aparece, se elige la opción de reintentar.
  const esperarOpcionMenu = async (patron, timeoutMs = 1200) => {
    const hasta = Date.now() + timeoutMs;
    while (Date.now() < hasta) {
      const menu = document.querySelector('[role="menu"], [data-radix-menu-content]');
      const opcion = menu && botonPorNombre(menu, patron);
      if (opcion) return opcion;
      await new Promise(r => setTimeout(r, 100));
    }
    return null;
  };

  const CHATGPT_LANG_LABELS = new Set([
    'python', 'javascript', 'typescript', 'go', 'golang', 'rust', 'json',
    'bash', 'shell', 'sh', 'java', 'c++', 'c#', 'c', 'html', 'css', 'sql',
    'ruby', 'php', 'kotlin', 'swift', 'plaintext', 'text',
  ]);
  const chatgptLangLabel = preEl => {
    for (const el of preEl.querySelectorAll('div, span')) {
      const texto = (el.textContent || '').trim().toLowerCase();
      if (CHATGPT_LANG_LABELS.has(texto)) return texto === 'golang' ? 'go' : texto;
    }
    return '';
  };

  const largoReal = node => {
    if (!node) return 0;
    let largo = (node.textContent || '').trim().length;
    for (const rotulo of node.querySelectorAll?.('.sr-only') || []) {
      largo -= (rotulo.textContent || '').trim().length;
    }
    return Math.max(0, largo);
  };

  const sinRotulo = texto => String(texto || '')
    .replace(/^(?:####\s*)?(?:ChatGPT|You)\s+said:\s*/i, '')
    .trim();

  const TOOL_EN_TEXTO = /\{\s*"tool"\s*:/;
  const ES_FEEDBACK_AURORA = /\[tool:[a-z_]+\s+(OK|ERROR)/i;
  const CHATGPT_COOLDOWN = /we(?:'|’)re doing a quick check to keep chatgpt reliable\.?.*?try again in\s+(\d+)\s*(seconds?|minutes?|hours?)/i;
  const COOLDOWN_RECOVERY_STORE = 'aurora:chatgpt-cooldown-recovery:v1';
  const COOLDOWN_CONTINUATION = '[Aurora recovery: the ChatGPT cooldown has ended. Continue the original task from the last completed step. Do not repeat tools whose results are already present. If work remains, use the next required tool.]';

  const cooldownState = () => {
    const candidates = [...document.querySelectorAll('span, [role="alert"]')];
    for (let index = candidates.length - 1; index >= 0; index--) {
      const node = candidates[index];
      const text = String(node.innerText || node.textContent || '').replace(/\s+/g, ' ').trim();
      const match = text.match(CHATGPT_COOLDOWN);
      if (!match) continue;
      const amount = Math.max(1, Number(match[1]) || 1);
      const unit = match[2].toLowerCase();
      const multiplier = unit.startsWith('hour') ? 60 * 60 * 1000
        : unit.startsWith('minute') ? 60 * 1000 : 1000;
      const turn = node.closest?.('[data-testid^="conversation-turn-"]') || node.parentElement;
      const id = turn?.getAttribute?.('data-testid') || `${location.pathname}:${text}`;
      return { node, turn, id, text, retryAfterMs: amount * multiplier };
    }
    return null;
  };

  const recoveryContextKey = () => {
    let context = null;
    try { context = globalThis.__auroraRelaySurfaceContext?.() || null; } catch (_) {}
    const surface = context?.channelId
      || [context?.surface || (globalThis.top === globalThis ? 'tab' : 'embedded'),
        context?.surfaceInstanceId, context?.paneId].filter(Boolean).join(':');
    return `${surface || 'provider'}|${location.pathname}`;
  };
  const readRecoveryMap = () => {
    try {
      const value = JSON.parse(globalThis.sessionStorage?.getItem(COOLDOWN_RECOVERY_STORE) || '{}');
      return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    } catch (_) { return {}; }
  };
  const writeRecoveryMap = value => {
    try { globalThis.sessionStorage?.setItem(COOLDOWN_RECOVERY_STORE, JSON.stringify(value)); return true; }
    catch (_) { return false; }
  };
  const recoveryRecord = () => readRecoveryMap()[recoveryContextKey()] || null;
  const saveRecoveryRecord = record => {
    const map = readRecoveryMap();
    map[recoveryContextKey()] = record;
    return writeRecoveryMap(map);
  };
  const clearRecoveryRecord = () => {
    const map = readRecoveryMap();
    delete map[recoveryContextKey()];
    writeRecoveryMap(map);
  };

  function extraerObjetoTool(texto) {
    return extraerObjetosTool(texto)[0] || '';
  }

  // Todos los objetos {"tool":...} balanceados del texto, en orden. ChatGPT en
  // modo razonamiento emite varias tools en el thinking y las colapsa al
  // terminar: si sólo rescatáramos la primera, el resto se pierde.
  function extraerObjetosTool(texto) {
    const s = String(texto || '');
    const out = [];
    let desde = 0;
    while (true) {
      const rel = s.slice(desde).search(TOOL_EN_TEXTO);
      if (rel < 0) break;
      const inicio = desde + rel;
      let profundidad = 0;
      let enCadena = false;
      let escapado = false;
      let fin = -1;
      for (let i = inicio; i < s.length; i++) {
        const c = s[i];
        if (escapado) { escapado = false; continue; }
        if (c === '\\') { escapado = true; continue; }
        if (c === '"') { enCadena = !enCadena; continue; }
        if (enCadena) continue;
        if (c === '{') profundidad++;
        else if (c === '}' && --profundidad === 0) { fin = i; break; }
      }
      if (fin < 0) break;
      const bruto = s.slice(inicio, fin + 1);
      // CAPA 2: contrato unico en vez de JSON.parse crudo. Cada objeto balanceado
      // es una tool; varias tools en el mismo mensaje son varios objetos.
      const utils = globalThis.__auroraRelayV2?.utils;
      const ok = (utils?.objetoEsTool ? utils.objetoEsTool(bruto) : (() => {
        try { const v = JSON.parse(bruto); return v && typeof v === 'object' && typeof v.tool === 'string'; } catch (_) { return false; }
      })());
      if (ok) out.push(bruto);
      desde = fin + 1;
    }
    return out;
  }

  function conToolRescatada(turn, texto, fuenteExtra = '') {
    if (!turn || /```(?:json\b)?[ \t]*\n\s*\{[\s\S]*?"tool"\s*:[\s\S]*?\}\s*```\s*$/i.test(texto)) return texto;
    // CodeMirror conserva saltos de línea que textContent aplasta; cuando está
    // disponible debe ser la fuente canónica para extraer la(s) tool(s).
    const crudo = `${fuenteExtra || ''}\n${turn.textContent || ''}`;
    if (!TOOL_EN_TEXTO.test(crudo) || ES_FEEDBACK_AURORA.test(crudo)) return texto;
    const objetos = extraerObjetosTool(crudo);
    if (!objetos.length) return texto;
    const vistos = new Set();
    const unicos = [];
    for (const o of objetos) {
      const clave = o.replace(/\s+/g, '');
      if (vistos.has(clave)) continue;
      vistos.add(clave);
      unicos.push(o);
    }
    let limpio = String(texto || '');
    for (const o of unicos) limpio = limpio.split(o).join('');
    limpio = limpio.replace(/```json\s*```/gi, '').replace(/\[thinking\]\s*\[\/thinking\]/g, '').trim();
    // Si el turno entero fue JSON desnudo, conservarlo desnudo permite que el
    // validador lo ejecute con la advertencia específica de formato. Si había
    // prosa u otras tools, mantenemos el cerco explícito para que el parser
    // pueda aplicar sus reglas de lote sin perder llamadas.
    if (unicos.length === 1 && String(texto || '').trim() === unicos[0].trim()) return unicos[0];
    const cercos = unicos.map(o => `\`\`\`json\n${o}\n\`\`\``).join('\n\n');
    return `${limpio}\n\n${cercos}`.trim();
  }

  const conTexto = turnos => turnos.filter(turno => largoReal(turno) > 0);

  // Dos desplegables nativos de ChatGPT, distintos aunque los dos empiecen
  // colapsados: "Thought for…"/"Pensó…" es el razonamiento del modelo (se
  // sigue tratando como [thinking], intacto). "Worked for…"/"Trabajó…" es el
  // resumen de una tool NATIVA suya (browsing, python, etc.) — no es
  // razonamiento, es contenido real que hay que leer como respuesta.
  const ES_BOTON_PENSAMIENTO = /thought for|pens|razon/i;
  const ES_BOTON_TRABAJO = /worked for|trabaj/i;
  const ES_BOTON_RAZONAMIENTO = /worked for|thought for|trabaj|pens|razon/i;

  const botonesDeRazonamiento = raiz => [...(raiz?.querySelectorAll?.('button,[role="button"]') || [])]
    .filter(boton => ES_BOTON_RAZONAMIENTO.test(boton.textContent || ''));
  const botonesDePensamiento = raiz => [...(raiz?.querySelectorAll?.('button,[role="button"]') || [])]
    .filter(boton => ES_BOTON_PENSAMIENTO.test(boton.textContent || '') && !ES_BOTON_TRABAJO.test(boton.textContent || ''));
  const botonesDeTrabajo = raiz => [...(raiz?.querySelectorAll?.('button,[role="button"]') || [])]
    .filter(boton => ES_BOTON_TRABAJO.test(boton.textContent || ''));

  const tieneRazonamiento = raiz => botonesDeRazonamiento(raiz).length > 0;

  const tieneRazonamientoColapsado = raiz =>
    botonesDeRazonamiento(raiz).some(boton => boton.getAttribute('aria-expanded') === 'false');

  // ChatGPT a veces mete la respuesta REAL (con tool incluida) dentro de su
  // indicador de "sigue pensando" en vivo -- no es razonamiento real (el CoT
  // verdadero de OpenAI nunca se expone): es un error de clasificación suyo,
  // el modelo escribe directo y el cliente lo trata como pensamiento. Cuando
  // termina de streamear sin haber producido un mensaje final "de verdad", ese
  // contenido se borra del DOM sin dejar ni un <pre> ni un botón "Thought
  // for…" -- Aurora se queda sin nada que leer y el ciclo agéntico se muere
  // ahí, desperdiciando la tool que sí estaba completa. Se captura en vivo,
  // mientras streamea, el mayor snapshot visto de cada turno assistant; si al
  // asentarse queda vacío, se usa ese snapshot como si fuera la respuesta real
  // -- porque lo es. Exclusivo de ChatGPT: otros proveedores (DeepSeek) sí
  // exponen su pensamiento real, y ese si debe seguir ignorado.
  // Un solo casillero global, no por turno: cuando ChatGPT borra el turno al
  // asentarse reemplaza el nodo DOM entero (no lo muta in-place), así que
  // cualquier caché indexada por referencia de nodo (WeakMap) o por
  // data-message-id deja de encontrar lo que capturó -- el id también puede
  // cambiar en el swap. Sólo puede haber una generación activa a la vez, así
  // que "el último snapshot visto mientras generaba, todavía sin consumir" ya
  // identifica sin ambigüedad a qué turno pertenece.
  const pensamientoFalsoCapturado = { texto: '' };
  let observadorPensamientoFalso = null;
  let _generandoPrevio = false;
  const _statsCaptura = { callbacks: 0, generando: 0, sets: 0 };
  let ultimoBarrerWorked = 0;
  let ultimoSnapshot = 0;
  const instalarCapturaPensamientoFalso = () => {
    if (observadorPensamientoFalso || typeof MutationObserver !== 'function') return;
    // ChatGPT can emit hundreds of DOM mutations per second. Keep the
    // generation-start signal and rescue logic, but evaluate the DOM at
    // most once every 75 ms rather than for every mutation.
    let ultimoChequeo = 0;
    let chequeoPendiente = null;
    let cambiosDom = 0;
    let ultimoBarridoDom = -1;
    const inspeccionarCaptura = () => {
      _statsCaptura.callbacks++;
      const generandoAhora = Boolean(visibleStop());
      if (generandoAhora && !_generandoPrevio) {
        // Arranca una generación nueva: lo que quedó del turno anterior ya no
        // aplica.
        pensamientoFalsoCapturado.texto = '';
        // El botón Stop es la señal más simple y siempre presente de que algo
        // arrancó a generar. En modo CDP autoritativo el sensor DOM que
        // normalmente pediría este watch está deshabilitado a propósito -- si
        // nadie más lo pide (el mensaje no lo mandó Aurora), el turno que
        // responda se queda sin nadie mirándolo. Pedirlo acá cierra ese hueco
        // sin necesitar el sensor ni el ciclo: background dedupea si ya había
        // uno para este owner.
        //
        // Sin baseline, background trata cualquier tool que encuentre como
        // "ya estaba ahí al conectar" y NUNCA la autoejecuta (guard
        // deliberado contra ejecutar historial viejo). Una respuesta corta
        // puede terminar de generar antes de que el watch llegue a hacer su
        // primer poll con generating=true -- sin evidencia de haber "visto"
        // la generación, quedaría atrapada en ese guard para siempre. Mandar
        // los turnIds de ANTES de que arranque esta respuesta le da a
        // background la comparación que necesita para reconocerla como nueva.
        try {
          const turnIdsAntes = observe.getAssistantTurns().map(observe.getTurnId).filter(Boolean);
          window.postMessage({
            type: 'AURORA_VIGILIA_STEERING', action: 'ensure_watch',
            baselineTurnIds: turnIdsAntes, baselineTurnId: turnIdsAntes.at(-1) || '',
          }, '*');
        } catch (_) {}
      }
      _generandoPrevio = generandoAhora;
      // Auto-expandir "Worked for…" apenas aparece colapsado -- no hace
      // falta esperar a que alguien lea el turno (Reprocesar, el ciclo, o un
      // humano mirando la pantalla). No depende de si sigue generando: el
      // panel sólo aparece colapsado una vez que esa tool nativa YA terminó.
      const now = Date.now();
      if (now - ultimoBarrerWorked >= 1000) {
        ultimoBarrerWorked = now;
        for (const turno of [...document.querySelectorAll('section[data-turn="assistant"]')].slice(-2)) {
          try { expandirTrabajoNativo(turno); } catch (_) {}
        }
      }
      if (!generandoAhora || now - ultimoSnapshot < 250) return;
      ultimoSnapshot = now;
      _statsCaptura.generando++;
      // data-testid^="conversation-turn-" también matea secciones de USUARIO;
      // data-turn="assistant" es lo único que identifica sin ambigüedad la
      // section del asistente que está streameando ahora mismo.
      const turnos = [...document.querySelectorAll('section[data-turn="assistant"]')];
      const turno = turnos.at(-1);
      // innerText no rinde cercos ```json -- ChatGPT sólo antepone la
      // etiqueta visual "JSON" sin backticks -- así que un rescate en texto
      // plano nunca pasaba el validador (ningún cerco que reconstruir). Se
      // usa el mismo camino que readAssistant en el caso normal: leer los
      // roots .markdown/.prose y reconstruir el markdown con sus cercos.
      const utils = globalThis.__auroraRelayV2?.utils;
      const texto = markdownRoots(textRoots(turno), utils);
      // Último visto, no el más largo: el streaming no siempre crece
      // monótono (React puede redibujar más corto a mitad de camino) y
      // quedarse con un pico intermedio deja el JSON de la tool a medio
      // cerrar. Lo último que existió justo antes de que ChatGPT lo borre
      // es lo más parecido a lo que en verdad terminó de escribir.
      if (texto) {
        pensamientoFalsoCapturado.texto = texto;
        _statsCaptura.sets++;
      }
    };
    observadorPensamientoFalso = new MutationObserver(() => {
      cambiosDom++;
      const transcurrido = Date.now() - ultimoChequeo;
      if (transcurrido >= 75) {
        if (chequeoPendiente !== null) clearTimeout(chequeoPendiente);
        chequeoPendiente = null;
        ultimoChequeo = Date.now();
        inspeccionarCaptura();
      } else if (chequeoPendiente === null) {
        chequeoPendiente = setTimeout(() => {
          chequeoPendiente = null;
          ultimoChequeo = Date.now();
          inspeccionarCaptura();
        }, 75 - transcurrido);
      }
    });
    try {
      observadorPensamientoFalso.observe(document.querySelector('main') || document.body, {
        childList: true, subtree: true, characterData: true,
      });
    } catch (_) {}
    // MutationObserver sólo reacciona a mutaciones NUEVAS: un "Worked for…"
    // que ya estaba colapsado antes de instalar esto (la conversación cargó
    // con historial, o el usuario llega a mitad de sesión) nunca dispararía
    // el callback por sí solo, y una página quieta (nadie escribe, nadie
    // scrollea) puede quedarse sin ninguna mutación más para siempre. Un pase
    // inicial más un latido cada 3 s cubren ambos huecos sin depender de que
    // algo más mute el DOM.
    const barrerWorked = () => {
      const turns = document.querySelectorAll('section[data-turn="assistant"]');
      for (let i = Math.max(0, turns.length - 8); i < turns.length; i++) {
        try { expandirTrabajoNativo(turns[i]); } catch (_) {}
      }
    };
    barrerWorked();
    ultimoBarridoDom = cambiosDom;
    try { globalThis.setInterval?.(() => {
      // No repeated full-document selector walks while ChatGPT is idle.
      // A fresh mutation is required to create a new collapsed Worked panel;
      // the initial sweep above already handles previously loaded history.
      if (!document.hidden && ultimoBarridoDom !== cambiosDom) {
        ultimoBarridoDom = cambiosDom;
        barrerWorked();
      }
    }, 5000); } catch (_) {}
  };
  const limpiarMarcaPensando = texto => String(texto || '')
    .replace(/\n?\s*Thinking\s*$/i, '').trim();
  // Sentinela interno: permite que Vigilia distinga una respuesta normal de
  // una respuesta/tool que ChatGPT dibujó como thinking transitorio y luego
  // desmontó. El parser lo elimina antes de interpretar el contenido; sólo
  // conserva la procedencia para adjuntar una advertencia al resultado.
  const MARCA_RESCATE_PENSAMIENTO_FALSO = '\u2063[AURORA_INTERNAL_FAKE_THINKING_RESCUE_V1]\u2063';
  // Sólo se ofrece por el camino de último recurso: si el turno sí conserva
  // contenido visible, readAssistant nunca llega acá. Es idempotente a
  // propósito: el watcher de background exige 2 lecturas
  // IDÉNTICAS seguidas antes de actuar (anti-flapping). Si esto se marcara
  // "consumido" tras la primera lectura, la segunda vería vacío -- nunca
  // coinciden y el watcher nunca entrega ni el resultado ni el feedback de
  // error. Lo que evita que se cuele en el SIGUIENTE turno es únicamente el
  // reset al arrancar una generación nueva (pensamientoFalsoCapturado.texto
  // se vacía ahí), no un flag de una sola lectura.
  const recuperarPensamientoFalso = () => {
    const texto = limpiarMarcaPensando(pensamientoFalsoCapturado.texto);
    return texto ? `${MARCA_RESCATE_PENSAMIENTO_FALSO}\n${texto}` : '';
  };

  const soloTurnosDeAsistente = nodos => {
    const esAsistente = n => n.getAttribute?.('data-message-author-role') === 'assistant';
    const elegidos = nodos.filter(nodo => {
      if (esAsistente(nodo)) return true;
      const internos = [...(nodo.querySelectorAll?.('[data-message-author-role]') || [])];
      if (internos.length && !internos.some(esAsistente)) return false;
      // En ChatGPT el razonamiento es hermano del div con role=assistant.
      // Conservamos la section exterior para poder leer ambos sin perder el
      // mensaje final; el filtro de abajo elimina luego el div duplicado.
      if (tieneRazonamiento(nodo)) return true;
      if (internos.filter(esAsistente).some(hijo => largoReal(hijo) > 0)) return false;
      return largoReal(nodo) > 0 || tieneRazonamientoColapsado(nodo);
    });
    return elegidos.filter(nodo => !elegidos.some(otro => otro !== nodo && otro.contains(nodo)));
  };

  const textRoots = turn => {
    const nodes = [...(turn?.querySelectorAll?.(SELECTORS.text.join(',')) || [])];
    return nodes.filter(node => !nodes.some(other => other !== node && other.contains?.(node)));
  };
  const bestTextNode = turn => {
    const roots = textRoots(turn);
    return roots.length === 1 ? roots[0] : (turn || null);
  };
  const markdownRoots = (roots, utils) => roots.map(node => (utils?.domToMarkdown
    ? utils.domToMarkdown(node, { detectLang: chatgptLangLabel })
    : (node?.innerText || ''))).map(sinRotulo).filter(Boolean).join('\n\n').trim();
  const separarRazonamiento = (turn, roots) => {
    // Sólo "Thought for…"/"Pensó…" se saca como [thinking]. El contenido de
    // "Worked for…"/"Trabajó…" (ya expandido por expandirRazonamientoSiSeguro)
    // se queda en answerRoots — es la tool nativa contando lo que hizo, no el
    // razonamiento del modelo.
    const hosts = botonesDePensamiento(turn).map(button => button.parentElement || button);
    const thinkingRoots = roots.filter(node => hosts.some(host => host.contains?.(node)));
    const thinkingSet = new Set(thinkingRoots);
    return { thinkingRoots, answerRoots: roots.filter(node => !thinkingSet.has(node)) };
  };
  const thinkingByTurn = new WeakMap();
  // ChatGPT desmonta el contenido de "Worked for…" mientras está plegado.
  // Enumerar turnos es una consulta pura; la única acción admisible es abrirlo
  // justo al leer un turno concreto y sólo cuando el proveedor ya terminó.
  const expandirRazonamientoSiSeguro = turn => {
    if (!turn || visibleStop()) return false;
    let expandido = false;
    for (const boton of botonesDeRazonamiento(turn)) {
      if (boton.getAttribute('aria-expanded') !== 'false') continue;
      try {
        boton.click();
        expandido = true;
      } catch (_) {}
    }
    return expandido;
  };
  // La captura automática por CDP (tool_snapshot/search_tool_last) lee con
  // innerText, que no ve contenido de un desplegable colapsado. "Worked
  // for…"/"Trabajó…" no es razonamiento en curso: si aparece colapsado es
  // porque la tool nativa YA terminó, así que abrirlo no interfiere con un
  // streaming activo. Distinto de expandirRazonamientoSiSeguro (que también
  // abre "Thought for…") — este sólo toca el panel de trabajo, nunca el de
  // pensamiento, para poder llamarse desde la captura ligera sin violar la
  // regla de "la lectura automática no muta razonamiento".
  const expandirTrabajoNativo = turn => {
    if (!turn) return false;
    let expandido = false;
    for (const boton of botonesDeTrabajo(turn)) {
      if (boton.getAttribute('aria-expanded') !== 'false') continue;
      try {
        boton.click();
        expandido = true;
      } catch (_) {}
    }
    return expandido;
  };
  const generatedImages = ({ includePending = false } = {}) => all(SELECTORS.generatedImage)
    .filter(img => includePending || ((img.naturalWidth || img.width || 0) > 200 && img.complete))
    .map(img => img.src).filter(src => src && !src.startsWith('data:'));
  const FAST_PASTE_MAX_CHARS = 6 * 1024 * 1024;
  const FAST_PASTE_CHUNK_CHARS = 8_000;
  const FAST_PASTE_YIELD_CHUNKS = 4;

  async function yieldComposerThread() {
    if (typeof globalThis.scheduler?.yield === 'function') {
      await globalThis.scheduler.yield();
      return;
    }
    if (typeof MessageChannel === 'function') {
      await new Promise(resolve => {
        const channel = new MessageChannel();
        channel.port1.onmessage = () => {
          channel.port1.close();
          channel.port2.close();
          resolve();
        };
        channel.port2.postMessage(0);
      });
      return;
    }
    await new Promise(resolve => setTimeout(resolve, 0));
  }

  const CR = '\r';

  function prepararParaComposer(value) {
    return String(value).replace(/\r?\n/g, CR);
  }


  function densePasteChunks(value) {
    const chunks = [];
    for (let start = 0; start < value.length;) {
      let end = Math.min(value.length, start + FAST_PASTE_CHUNK_CHARS);
      if (end < value.length
          && /[\uD800-\uDBFF]/.test(value[end - 1])
          && /[\uDC00-\uDFFF]/.test(value[end])) end--;
      chunks.push(value.slice(start, end));
      start = end;
    }
    return chunks;
  }

  const composerRoot = input => input?.closest?.('form') || input?.parentElement?.parentElement || document;

  // "El adjunto ya está EN EL SERVIDOR", medido sobre el DOM real de ChatGPT
  // (MutationObserver, imagen de 1.6 MB, 2026-08-17):
  //
  //   t=29049  img.src = blob:https://chatgpt.com/b2e77…      preview local
  //   t=29903  <circle stroke-dashoffset> animando            anillo de progreso
  //   t=33227  img.src = https://chatgpt.com/backend-api/…    SUBIDA COMPLETA
  //
  // La señal es el cambio de src: mientras siga en blob:, el archivo existe
  // sólo en el navegador. Enviar ahí manda el mensaje sin adjunto real.
  //
  // Lo que NO sirve, y por eso el bug duró tanto:
  //  - "la miniatura decodificó": el blob decodifica al instante (naturalWidth
  //    > 0 a los ~500 ms), así que da verde 4 segundos antes de tiempo.
  //  - "el botón enviar se habilitó": se habilita apenas aparece la tarjeta.
  //  - [role=progressbar]/[aria-busy]: ChatGPT no los usa; su progreso es un
  //    <circle> SVG animando stroke-dashoffset.
  function adjuntosListos(root) {
    if (!root) return false;
    if (!all(SELECTORS.attachmentPreview, root).length) return false;
    const enSubida = [...root.querySelectorAll('img[src]')]
      .some(img => String(img.getAttribute('src') || '').startsWith('blob:'));
    return !enSubida;
  }
  const pastedTextLabels = input => {
    const root = composerRoot(input);
    return [...root.querySelectorAll('*')].filter(node => {
      if (input?.contains?.(node) || node.children.length) return false;
      return /^(pasted text|texto pegado)$/i.test((node.textContent || '').trim());
    });
  };

  const observe = Object.freeze({
    getInput: () => first(SELECTORS.input),
    getSendControl: ({ visible = false } = {}) => SELECTORS.send.map(selector => document.querySelector(selector))
      .find(button => button && !button.disabled && (!visible || button.offsetParent !== null)) || null,
    getStopControl: visibleStop,
    getLatestAssistant: () => conTexto(soloTurnosDeAsistente(all(SELECTORS.assistant))).at(-1) || null,
    getAssistantTurns: () => soloTurnosDeAsistente(all(SELECTORS.assistant)),
    // Incluye placeholders vacíos creados por ChatGPT. getAssistantTurns()
    // filtra esos nodos para no exponerlos como respuestas, pero el transporte
    // CDP necesita saber que el turno ya nació para poder diagnosticarlo.
    getAssistantTurnCount: () => all(SELECTORS.assistant).length,
    getUserTurns: () => all(SELECTORS.user),
    getUserTurnCount: () => all(SELECTORS.user).length,
    getNewUserTurnIds: baseline => all(SELECTORS.user).map(node => node.dataset.messageId).filter(id => id && !baseline?.has(id)),
    findAssistantAfterUserIds(ids, turns = all(SELECTORS.assistant)) {
      const users = all(SELECTORS.user).filter(node => ids?.includes(node.dataset.messageId));
      const user = users.at(-1);
      if (!user) return null;
      const posteriores = turns.filter(turn => user.compareDocumentPosition(turn) & Node.DOCUMENT_POSITION_FOLLOWING);
      return conTexto(posteriores).at(-1) || null;
    },
    getTextNode: bestTextNode,
    expandNativeToolSummary: expandirTrabajoNativo,
    // Para que la captura CDP pueda re-cercar <pre> del turno ENTERO (incluye
    // "Worked for…", hermano del div de respuesta) sin colar los <pre> de
    // "Thought for…" (que sí son hermanos y sí hay que seguir ignorando).
    getThinkingHosts: turn => botonesDePensamiento(turn).map(boton => boton.parentElement || boton),
    readUser: turn => sinRotulo(turn?.innerText || turn?.textContent || ''),
    readAssistant: turn => {
      const utils = globalThis.__auroraRelayV2?.utils;
      expandirRazonamientoSiSeguro(turn);
      const codeMirror = utils?.readCodeMirrorText?.(turn);
      const roots = textRoots(turn);
      const { thinkingRoots, answerRoots } = separarRazonamiento(turn, roots);
      const streamedThinking = markdownRoots(thinkingRoots, utils);
      if (streamedThinking && turn) thinkingByTurn.set(turn, streamedThinking);
      const thinking = streamedThinking || (turn ? thinkingByTurn.get(turn) : '') || '';
      const answer = markdownRoots(answerRoots, utils);
      const markdown = [
        thinking ? `[thinking]\n${thinking}\n[/thinking]` : '',
        answer,
      ].filter(Boolean).join('\n\n').trim();
      if (markdown) return conToolRescatada(turn, markdown, codeMirror);
      if (codeMirror) return conToolRescatada(turn, sinRotulo(codeMirror), codeMirror);
      const node = bestTextNode(turn);
      const textoPlano = sinRotulo(node?.textContent || '');
      if (textoPlano) return conToolRescatada(turn, textoPlano, codeMirror);
      // Nada visible quedó: si ChatGPT borró un "pensamiento falso" que en
      // verdad era la respuesta, esto es lo único que queda de ella.
      if (!visibleStop()) {
        const rescatado = recuperarPensamientoFalso();
        if (rescatado) return conToolRescatada(turn, rescatado, codeMirror);
      }
      return conToolRescatada(turn, '', codeMirror);
    },
    getTurnId: turn => turn?.getAttribute?.('data-message-id')
      || turn?.querySelector?.('[data-message-author-role]')?.getAttribute?.('data-message-id')
      || turn?.getAttribute?.('data-turn-id')
      || turn?.id || '',
    isGenerating: () => Boolean(visibleStop()),
    isComplete: turn => {
      if (!turn) return false;
      // Los botones Copiar/Me gusta viven en la section del turno, no dentro
      // del div data-message-author-role que contiene la respuesta. Buscar
      // sólo en ese div obligaba al core a esperar siempre el timeout de 15 s.
      const scope = turn.closest?.('section[data-testid^="conversation-turn-"]') || turn;
      return Boolean(first(SELECTORS.completionAction, scope));
    },
    getConversationKey: () => location.pathname,
    getConversationTitle: () => document.title,
    isNewConversationReady(snapshot) {
      const routeClean = !/^\/c\//.test(location.pathname);
      const count = all(SELECTORS.assistant).length;
      return Boolean(observe.getInput() && !visibleStop() && (count === 0 || count < (snapshot?.beforeCount || 0)) && (routeClean || location.href !== snapshot?.beforeUrl));
    },
    getGeneratedImages: () => generatedImages(),
    getGeneratedImageSources: () => generatedImages({ includePending: true }),
    isGeneratedImagePending: () => Boolean(first(SELECTORS.imageWork)) && generatedImages().length === 0,
    detectCodeLang: chatgptLangLabel,
    isToolWorking: () => Boolean(first(SELECTORS.toolWorking)),
    getTextAttachmentCount: input => pastedTextLabels(input).length,
    readInputText: (input = first(SELECTORS.input)) => {
      const node = input?.pmViewDesc?.node;
      if (node?.textBetween && node?.content) {
        try { return node.textBetween(0, node.content.size, '\n', '\n'); } catch (_) {}
      }
      return String(input?.innerText ?? input?.textContent ?? input?.value ?? '');
    },
    hasAttachments: (input = observe.getInput()) => {
      const root = composerRoot(input);
      if (!input || !root || !root.contains?.(input)) return false;
      return Boolean(first(SELECTORS.attachmentPreview, root));
    },
    getProviderError() {
      const state = cooldownState();
      return state ? {
        id: state.id,
        kind: 'provider-cooldown',
        message: state.text.slice(0, 240),
        retryable: true,
        retryAfterMs: state.retryAfterMs,
      } : null;
    },
    retryLastTurn(expected = null) {
      const state = cooldownState();
      if (!state || (expected?.id && expected.id !== state.id)) return false;
      const now = Date.now();
      const stored = saveRecoveryRecord({
        conversation: location.pathname,
        errorId: state.id,
        createdAt: now,
        resumeAfter: now + 1200,
        expiresAt: now + 10 * 60 * 1000,
        attempts: 0,
      });
      if (!stored || typeof location.reload !== 'function') return false;
      location.reload();
      return true;
    },
  });

  const act = Object.freeze({
    async insertText(input, text) {
      if (!input) return false;
      const preserveFocus = Boolean(globalThis.__auroraPreserveFocus);
      if (input.getAttribute('contenteditable') === 'true') {
        const value = prepararParaComposer(String(text || ''));
        if (value.length > FAST_PASTE_MAX_CHARS) return false;
        const leer = () => {
          const visible = String(input.innerText ?? input.textContent ?? '');
          let pm = '';
          const node = input.pmViewDesc?.node;
          if (node?.textBetween && node?.content) {
            try { pm = node.textBetween(0, node.content.size, '\n', '\n'); } catch (_) {}
          }
          const peso = value => String(value || '').replace(/\s+/g, '').length;
          return peso(visible) > peso(pm) ? visible : (pm || visible);
        };
        const firma = value => String(value || '').replace(/\s+/g, '');
        const view = globalThis.__pmView;
        // El __pmView capturado por CDP puede quedar STALE: ChatGPT reemplaza
        // el nodo del composer al recargar/cambiar de conversación y la
        // instancia vieja sigue en globalThis, desconectada del DOM. Un
        // dispatch contra un view muerto no tira error pero tampoco escribe
        // nada (y leer() lee del nodo viejo, confirmando un falso éxito).
        // Validamos montaje real antes de confiar en él.
        const viewVivo = view?.mounted === true
          && view?.dom?.isConnected === true
          && view?.state?.tr && typeof view.dispatch === 'function';
        if (viewVivo) {
          try {
            const size = Number(view.state.doc?.content?.size || 0);
            const tr = view.state.tr.insertText(value, 0, Math.max(0, size - 1));
            view.dispatch(tr);
            const esperado = firma(value);
            const puesto = firma(leer());
            if (esperado ? puesto.includes(esperado) : !puesto) return true;
          } catch (_) {}
        } else if (view) {
          // View stale: descartarlo para que un próximo CDP lo recapture.
          try { delete globalThis.__pmView; } catch (_) { globalThis.__pmView = undefined; }
        }
        // Fuera de CDP ChatGPT normalmente procesa un único paste como una
        // transacción ProseMirror completa. Es más fiel y mucho más rápido que
        // alimentar miles de caracteres por execCommand. Que dispatchEvent
        // devuelva false no indica error: el editor hace preventDefault cuando
        // acepta el contenido; verificamos el resultado leído del propio DOM.
        // Los fallbacks paste/execCommand exigen foco real en el composer de
        // ChatGPT — no hay vía sin foco para ProseMirror sin __pmView. Se
        // captura el foco del usuario (perforando shadow roots, p. ej. el panel
        // de Aurora) y se devuelve apenas el texto quedó en el doc.
        const utils = globalThis.__auroraRelayV2?.utils;
        const focoAntes = utils?.activeElementDeep?.() || document.activeElement;
        const devolverFoco = () => {
          const ahora = utils?.activeElementDeep?.() || document.activeElement;
          if (focoAntes && focoAntes !== ahora && typeof focoAntes.focus === 'function') {
            try { focoAntes.focus({ preventScroll: true }); } catch (_) { try { focoAntes.focus(); } catch (_) {} }
          }
        };
        // Fallback SIEMPRE disponible, incluso con preserveFocus. Antes se
        // abortaba con preserveFocus=true, lo que dejaba sin entrega cualquier
        // tool cuando el dispatch de __pmView fallaba (view stale, cambio de
        // conversación): el HUD se quedaba colgado en "Enviando resultado"
        // para siempre. Ahora se captura el foco del usuario, se inserta, y se
        // devuelve el foco — mismo efecto que preserveFocus sin perder la
        // entrega.
        //
        // ORDEN IMPORTA: execCommand('insertText') primero (inline, como el
        // original). El paste event queda de ÚLTIMO recurso porque ChatGPT lo
        // interpreta como "Pasted text" (adjunto) cuando el texto es grande —
        // eso rompe la entrega de tools, que debe ser texto plano inline.
        input.focus();
        // execCommand('selectAll'/'insertText') actúa sobre lo que tenga el foco
        // en el documento. Si algo se lo llevó del composer entre el focus() y
        // acá (la guarda de foco del panel de Aurora, clickKeepingFocus, el
        // propio re-foco del sitio), estos comandos escribirían el resultado de
        // la tool DENTRO de ese otro campo — p. ej. el attach-message. Abortar
        // para que el caller reintente en vez de corromper otro input.
        if ((utils?.activeElementDeep?.() || document.activeElement) !== input) {
          devolverFoco();
          return false;
        }
        try { document.execCommand('selectAll', false, null); } catch (_) {}
        try { document.execCommand('insertText', false, value); } catch (_) {}
        {
          const esperado = firma(value);
          const puesto = firma(leer());
          if (esperado ? puesto.includes(esperado) : !puesto) { devolverFoco(); return true; }
        }
        // Último recurso: paste (puede crear adjunto "Pasted text" en ChatGPT,
        // pero es mejor que abortar la entrega).
        if (typeof DataTransfer === 'function' && typeof ClipboardEvent === 'function') {
          try {
            const transfer = new DataTransfer();
            transfer.setData('text/plain', value);
            input.focus();
            input.dispatchEvent(new ClipboardEvent('paste', {
              bubbles: true, cancelable: true, composed: true, clipboardData: transfer,
            }));
            const esperado = firma(value);
            const puesto = firma(leer());
            if (esperado ? puesto.includes(esperado) : !puesto) { devolverFoco(); return true; }
          } catch (_) {}
        }
        devolverFoco();
        return false;
      }
      const value = String(text || '');
      const proto = input instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) setter.call(input, value); else input.value = value;
      input.dispatchEvent(new InputEvent('input', {
        bubbles: true, inputType: 'insertText', data: value,
      }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return String(input.value ?? '') === value;
    },
    submit(input = observe.getInput()) {
      const button = SELECTORS.send.map(s => document.querySelector(s)).find(b => b && !b.disabled);
      if (button && !visibleStop()) {
        // ChatGPT re-enfoca su composer al enviar (confirmado en vivo). Se
        // devuelve el foco al usuario si estaba escribiendo en el panel de
        // Aurora.
        const click = globalThis.__auroraRelayV2?.utils?.clickKeepingFocus;
        if (click) click(button); else button.click();
        return true;
      }
      return globalThis.__auroraRelayV2?.utils?.dispatchEnter(input) || false;
    },
    // Solo el último turno: ChatGPT no ofrece regenerar más arriba, así que
    // pedirlo ahí no es un fallo de Aurora, es que el botón no existe.
    async regenerateLast({ turnId = '' } = {}) {
      if (visibleStop()) return { ok: false, error: 'ChatGPT todavía está generando.' };
      // Aurora conserva el turnId real del proveedor. Si llega, no se permite
      // caer silenciosamente al último turno: eso regeneraría otro mensaje.
      const esperado = String(turnId || '').trim();
      const candidatos = all(SELECTORS.assistant).map(turno => ({
        turno,
        scope: turno.closest?.('section[data-testid^="conversation-turn-"]') || turno,
      })).filter(({ scope }) => first(SELECTORS.completionAction, scope));
      const elegido = esperado
        ? candidatos.find(({ turno }) => String(observe.getTurnId(turno) || '') === esperado)
        : candidatos.at(-1);
      if (esperado && !elegido) return { ok: false, error: 'El turno de ChatGPT ya no está disponible para regenerar.' };
      const scope = elegido?.scope || null;
      if (!scope) return { ok: false, error: 'Ningún turno del asistente tiene barra de acciones.' };

      const directo = botonPorNombre(scope, PATRON_REGENERAR);
      if (directo) {
        directo.click();
        const opcion = await esperarOpcionMenu(PATRON_REGENERAR);
        if (opcion) opcion.click();
        return { ok: true, via: opcion ? 'menu' : 'boton' };
      }

      // La barra medida es Copy response · Share · More actions: si regenerar
      // existe, está dentro de ese menú, no suelto en la barra.
      const mas = botonPorNombre(scope, PATRON_MAS_ACCIONES);
      if (!mas) return { ok: false, error: 'ChatGPT no muestra regenerar en este turno.' };
      mas.click();
      const opcion = await esperarOpcionMenu(PATRON_REGENERAR, 1500);
      if (opcion) { opcion.click(); return { ok: true, via: 'more-actions' }; }
      cerrarMenu();
      return { ok: false, error: 'Esta versión de ChatGPT no ofrece regenerar; su menú sólo trae Branch in new chat y Read aloud.' };
    },
    // Editar un turno del usuario: ChatGPT lo ofrece en casi todos, y al
    // guardar rebranchea el hilo y responde de nuevo desde ahí. Se identifica
    // por texto y se exige que sea único: con dos mensajes idénticos no hay
    // forma de saber cuál pidió Aurora, y editar el equivocado es peor que no
    // editar nada.
        async editTurn({ original = '', texto = '', turnId = '' } = {}) {
      const buscado = normalizar(original);
      const nuevo = String(texto || '').trim();
      const esperado = String(turnId || '').trim();
      if (!esperado && !buscado) return { ok: false, error: 'Falta el texto original del turno.' };
      if (!nuevo) return { ok: false, error: 'Falta el texto nuevo.' };
      if (visibleStop()) return { ok: false, error: 'ChatGPT todavía está generando.' };

      const turnos = all(SELECTORS.user);
      const textoDe = turno => normalizar(sinRotulo(turno.textContent));
      let turno = esperado
        ? turnos.find(item => String(observe.getTurnId(item) || '') === esperado)
        : null;
      if (esperado && !turno) return { ok: false, error: 'El mensaje de ChatGPT ya no está disponible para editar.' };
      if (!turno) {
        // Legacy: sólo cuando Aurora no tenía turnId se permite resolver por
        // texto, y aun así la coincidencia debe ser única.
        let candidatos = turnos.filter(item => textoDe(item) === buscado);
        if (!candidatos.length) {
          const prefijo = buscado.slice(0, 80);
          candidatos = turnos.filter(item => textoDe(item).startsWith(prefijo));
        }
        if (!candidatos.length) return { ok: false, error: 'No encontré ese mensaje en el hilo de ChatGPT.' };
        if (candidatos.length > 1) {
          return { ok: false, error: 'Hay varios mensajes iguales en el hilo; no puedo saber cuál editar.' };
        }
        turno = candidatos[0];
      }

      const scope = turno.closest?.('section[data-testid^="conversation-turn-"]') || turno.parentElement || turno;
      hover(scope);
      const lapiz = await esperar(() => botonPorNombre(scope, PATRON_EDITAR), 2000);
      if (!lapiz) return { ok: false, error: 'ChatGPT no ofrece editar este mensaje.' };
      lapiz.click();

      // Al abrir el editor React puede reemplazar la section entera y dejar
      // `scope` desconectado: buscar ahí no encontraría nunca el campo. Si eso
      // pasa se busca en el documento, excluyendo el composer de abajo — que es
      // el único textarea que no hay que tocar.
      const composer = observe.getInput();
      const campo = await esperar(() => {
        const dentro = scope.isConnected && scope.querySelector('textarea, [contenteditable="true"]');
        if (dentro && dentro !== composer) return dentro;
        return [...document.querySelectorAll('textarea, [contenteditable="true"]')]
          .find(el => el !== composer && el.closest('section[data-testid^="conversation-turn-"]')) || null;
      }, 3000);
      if (!campo) return { ok: false, error: 'El editor de ChatGPT no se abrió.' };
      if (!escribirEn(campo, nuevo)) return { ok: false, error: 'No pude escribir el texto nuevo en el editor.' };

      // El botón de guardar vive dentro del editor del turno. Buscarlo en todo
      // el document agarraría el send del composer de abajo y mandaría un
      // mensaje nuevo en vez de editar el que se pidió. El ámbito se recalcula
      // desde el campo por lo mismo de arriba.
      const ambito = () => campo.closest?.('section[data-testid^="conversation-turn-"]')
        || campo.parentElement?.parentElement
        || scope;
      const guardar = await esperar(() => botonPorNombre(ambito(), PATRON_GUARDAR), 2000);
      if (!guardar) return { ok: false, error: 'No encontré el botón de guardar del editor.' };
      guardar.click();
      return { ok: true };
    },
    stopGeneration() {
      const button = visibleStop();
      if (!button || button.disabled) return false;
      const click = globalThis.__auroraRelayV2?.utils?.clickKeepingFocus;
      if (click) click(button); else button.click();
      return true;
    },
    // Antes esto esperaba a que apareciera la tarjeta y despues dormia 3 s
    // fijos, devolviendo true pasara lo que pasara. Con una captura de 2 MB la
    // subida no termina en 3 s: Aurora enviaba el mensaje con el adjunto a
    // medias, y ChatGPT quedaba sin poder responder. Ahora no hay temporizador
    // ciego — se espera a que la propia pagina diga que termino.
    async attachFiles(payload) {
      const utils = globalThis.__auroraRelayV2?.utils;
      const files = await utils.normalizeAttachments(payload);
      if (!files.length) return true;
      const input = observe.getInput();
      const root = composerRoot(input);
      if (!input || !root) return false;

      for (const file of files) {
        const antes = all(SELECTORS.attachmentPreview, root).length;
        utils.pasteFiles(input, [file]);
        // La tarjeta aparece rapido (es el placeholder local, no la subida).
        const aparecio = await utils.waitFor(
          () => all(SELECTORS.attachmentPreview, root).length > antes,
          { timeoutMs: 15000 },
        );
        if (!aparecio) return false;
      }

      // Margen antes de empezar a verificar. NO es el temporizador que sacamos:
      // aquel decidía que ya estaba listo, éste sólo evita muestrear el DOM en
      // el instante entre "apareció la tarjeta" y "arrancó la subida" — ahí
      // todavía no hay src blob: y un adjunto viejo ya subido daría verde por
      // el nuevo. Después manda la detección real, no el reloj.
      await utils.sleep(3000);

      // La subida de verdad. El techo es generoso a propósito: no mide cuánto
      // tarda, marca cuándo nos rendimos.
      return utils.waitFor(() => adjuntosListos(root), { timeoutMs: 120000 });
    },
    removeUnexpectedTextAttachments(input, { baseline = 0 } = {}) {
      const labels = pastedTextLabels(input);
      let removed = 0;
      for (const label of labels.slice(Math.max(0, Number(baseline) || 0))) {
        let container = label.parentElement;
        for (let depth = 0; container && depth < 6; depth++, container = container.parentElement) {
          const button = [...container.querySelectorAll('button')].find(candidate => {
            const name = `${candidate.getAttribute('aria-label') || ''} ${candidate.getAttribute('title') || ''}`;
            return /(remove|quitar).*(file|archivo|attachment|adjunto)/i.test(name);
          });
          if (!button) continue;
          button.click();
          removed++;
          break;
        }
      }
      return removed;
    },
    startNewConversation() {
      const semantic = document.querySelector('[data-testid="create-new-chat-button"]')
        || [...document.querySelectorAll('a,button,[role="button"]')].find(node =>
          /^(?:new chat|nuevo chat|nueva conversación)$/i.test(
            String(node.getAttribute?.('aria-label') || node.textContent || '').trim(),
          ));
      if (semantic) { semantic.click(); return true; }
      location.assign('/');
      return true;
    },
    answerNow() {
      const btn = [...document.querySelectorAll('button')]
        .find(b => /answer now|responder ahora/i.test((b.textContent || '').trim()));
      if (!btn) return false;
      btn.click();
      return true;
    },
  });


  // En un iframe third-party Chrome puede aislar las cookies de ChatGPT aunque
  // exista una tab top-level ya autenticada. Storage Access permite que ESTE
  // iframe reutilice esa sesión sin copiar cookies ni mezclar su identidad con
  // `Tab · ChatGPT`. La concesión requiere gesto humano, por eso se muestra un
  // control dentro del propio proveedor y se recarga sólo el iframe al aceptar.
  const STORAGE_ACCESS_BUTTON_ID = '__aurora_chatgpt_storage_access';
  async function hasUnpartitionedStorageAccess() {
    if (globalThis.top === globalThis) return true;
    if (typeof document.hasStorageAccess !== 'function') return false;
    try { return await document.hasStorageAccess(); } catch (_) { return false; }
  }
  function removeStorageAccessPrompt() {
    try { document.getElementById(STORAGE_ACCESS_BUTTON_ID)?.remove(); } catch (_) {}
  }
  async function installStorageAccessPrompt() {
    if (globalThis.top === globalThis) return;
    if (await hasUnpartitionedStorageAccess()) {
      removeStorageAccessPrompt();
      return;
    }
    if (typeof document.requestStorageAccess !== 'function') return;
    if (document.getElementById(STORAGE_ACCESS_BUTTON_ID)) return;

    const host = document.createElement('div');
    host.id = STORAGE_ACCESS_BUTTON_ID;
    host.setAttribute('role', 'region');
    host.setAttribute('aria-label', 'Acceso a la sesión de ChatGPT del navegador');
    host.style.cssText = [
      'position:fixed','right:16px','bottom:84px','z-index:2147483646',
      'display:flex','align-items:center','gap:8px','max-width:320px',
      'padding:10px 12px','border:1px solid rgba(127,127,127,.35)',
      'border-radius:12px','background:rgba(24,24,24,.94)','color:#fff',
      'font:12px/1.35 system-ui,sans-serif','box-shadow:0 8px 28px rgba(0,0,0,.28)'
    ].join(';');

    const text = document.createElement('span');
    text.textContent = 'Aurora puede usar la sesión de ChatGPT que ya está abierta en este navegador.';
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Usar sesión abierta';
    button.style.cssText = 'flex:0 0 auto;border:0;border-radius:8px;padding:7px 9px;background:#fff;color:#111;font:600 11px system-ui,sans-serif;cursor:pointer';
    button.addEventListener('click', async event => {
      event.preventDefault();
      event.stopPropagation();
      button.disabled = true;
      button.textContent = 'Conectando…';
      try {
        await document.requestStorageAccess();
        button.textContent = 'Listo';
        setTimeout(() => location.reload(), 120);
      } catch (error) {
        button.disabled = false;
        button.textContent = 'Reintentar';
        host.title = error?.message || String(error);
      }
    });
    host.append(text, button);
    (document.body || document.documentElement).appendChild(host);
  }

  if (globalThis.top !== globalThis) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => installStorageAccessPrompt().catch(() => {}), { once: true });
    } else {
      installStorageAccessPrompt().catch(() => {});
    }
    window.addEventListener('pageshow', () => installStorageAccessPrompt().catch(() => {}));
  }

  const adapter = Object.freeze({
    id: 'chatgpt', version: 16,
    matches: loc => /(^|\.)(chatgpt\.com|chat\.openai\.com)$/i.test(loc.hostname),
    capabilities: Object.freeze({ text: true, images: true, files: true, newChat: true, streaming: true }),
    codeBlock: Object.freeze({ readers: Object.freeze([
      Object.freeze({ kind: 'codemirror' }),
      Object.freeze({ kind: 'selector', selector: 'pre code, pre' }),
    ]) }),
    policies: Object.freeze({ authoritativeStop: true, providerErrorRetry: Object.freeze({ kinds: Object.freeze(['provider-cooldown']), delaysMs: Object.freeze([15 * 60 * 1000]), maxAttempts: 1, useErrorDelay: true, errorDelayBufferMs: 15000, notifySubmit: false }), requireCompletionMarker: true, completionMarkerTimeoutMs: 3000, stopSettleMs: 350, maxSubmitAttempts: 1, minSubmitConfirmMs: 1000, submitConfirmTimeoutMs: 8000, inputSettleMs: 0, toolFeedbackCooldownMs: 0, anchorAfterUser: true, sequentialAttachments: true, attachmentSettleMs: { image: 3000, file: 5000 } }),
    observe, act,
  });

  globalThis.__auroraRelayV2?.registerProvider(adapter);
  instalarCapturaPensamientoFalso();
  globalThis.__auroraPensamientoFalsoDebug = {
    instalado: () => Boolean(observadorPensamientoFalso),
    peek: () => ({ ...pensamientoFalsoCapturado }),
    stats: () => ({ ..._statsCaptura }),
  };
  document.documentElement.dataset[typeof chrome !== 'undefined' && chrome.runtime ? 'auroraRelayProviderIsolated' : 'auroraRelayProviderMain'] = `${adapter.id}@${adapter.version}`;
  document.documentElement.dataset.auroraRelayProvider = JSON.stringify({ id: adapter.id, version: adapter.version, capabilities: adapter.capabilities });
})();
