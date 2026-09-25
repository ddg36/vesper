(() => {
  'use strict';

  const SELECTORS = Object.freeze({
    assistantMarkdown: ['.ds-assistant-message-main-content', '.ds-markdown'],
    message: ['.ds-message'],
    userFallback: ['._9663006', '.fbb737a4'],
    input: ['textarea[name="search"]', 'textarea[placeholder]', 'textarea', 'div[contenteditable="true"]'],
    sendStop: ['.ds-button--primary.ds-button--filled.ds-button--circle'],
    thinking: ['.ds-think-content', '[class*="thinking" i]', '[class*="chain-of-thought" i]', '[class*="reasoning" i]'],
    fileInput: ['input[type="file"]'],
    attachmentPreview: ['.ds-animated-size-item', '[class*="file-item" i]', '[class*="attachment" i]'],
    errorAction: ['.ds-button--warning', 'button[class*="retry" i]', 'button[class*="error" i]'],
    errorText: ['._1ce76f5'],
    modelName: ['.the-header ._46a12ab', '.the-header span:last-child'],
    modeToggle: ['.ds-toggle-button'],
    completionAction: [
      '[class*="action-bar" i] button', '[class*="turn-actions" i] button',
      'button[class*="copy" i]', 'button[class*="regenerate" i]',
      'button[class*="thumb" i]', 'button[class*="feedback" i]',
    ],
    // DeepSeek 2026-08 renderiza la barra final como DIVs role=button sin
    // aria-label/title. Son cinco controles terciarios fuera del markdown.
    completionToolbar: ['[role="button"].ds-button--iconLabelTertiary'],
    toolWorking: [
      '[class*="loading-spinner" i]', '[class*="tool-call" i]', '[class*="tool-result" i]',
      '[class*="agent-tool" i]', '[class*="spin" i]',
    ],
  });

  const lsGet = clave => {
    try { return globalThis.localStorage?.getItem(clave) ?? null; } catch (_) { return null; }
  };
  const modelFromStorage = () => {
    try {
      const raw = JSON.parse(lsGet('__ds_remote_feature_store_model') || '{}');
      const configs = raw?.entries?.model_configs?.value;
      if (!Array.isArray(configs)) return null;
      return configs.map(entry => String(entry?.name || '')).filter(Boolean);
    } catch (_) { return null; }
  };
  const thinkingFromStorage = () => {
    const raw = lsGet('thinkingEnabled');
    if (raw === null) return null;
    try { return JSON.parse(raw).value === true; } catch (_) { return null; }
  };
  const toggleState = etiqueta => {
    for (const toggle of all(SELECTORS.modeToggle)) {
      if (!new RegExp(`^${etiqueta}$`, 'i').test((toggle.textContent || '').trim())) continue;
      return toggle.getAttribute('aria-pressed') === 'true'
        || toggle.className.includes('ds-toggle-button--selected');
    }
    return null;
  };

  const BACKEND_BUSY = /server is busy|servidor (?:est[áa] )?ocupado|try again later|int[ée]ntalo de nuevo m[áa]s tarde|rate.?limit|too many requests/i;
  const visibleErrorAction = boton => {
    if (!boton || boton.isConnected === false || boton.hidden) return false;
    if (boton.getAttribute?.('aria-hidden') === 'true') return false;
    if (typeof boton.getClientRects === 'function' && boton.getClientRects().length === 0) return false;
    return true;
  };
  const providerErrorState = () => {
    const botones = all(SELECTORS.errorAction).filter(visibleErrorAction);
    for (let i = botones.length - 1; i >= 0; i--) {
      const boton = botones[i];
      const fila = boton.closest('[data-virtual-list-item-key]')
        || boton.closest('.ds-message') || boton.parentElement;
      if (!fila) continue;
      const texto = ((fila.innerText || fila.textContent || '')).replace(/\s+/g, ' ').trim();
      const key = fila.closest?.('[data-virtual-list-item-key]')?.getAttribute('data-virtual-list-item-key') || '';
      return { boton, fila, texto, id: `${key}\u0000${texto.slice(-160)}` };
    }
    const textos = all(SELECTORS.errorText);
    for (let i = textos.length - 1; i >= 0; i--) {
      const nodo = textos[i];
      if (!BACKEND_BUSY.test(nodo.textContent || '')) continue;
      const fila = nodo.closest('[data-virtual-list-item-key]') || nodo;
      const texto = ((fila.innerText || fila.textContent || '')).replace(/\s+/g, ' ').trim();
      const key = fila.closest?.('[data-virtual-list-item-key]')?.getAttribute('data-virtual-list-item-key') || '';
      return { boton: null, fila, texto, id: `${key}\u0000${texto.slice(-160)}` };
    }
    return null;
  };

  const STOP_PATH = 'M2 4.88';
  const SEND_PATH = 'M8.3125';

  const first = (selectors, root = document) => selectors.map(s => {
    try { return root.querySelector(s); } catch (_) { return null; }
  }).find(Boolean) || null;
  const all = (selectors, root = document) => {
    const out = [];
    for (const selector of selectors) {
      try { out.push(...root.querySelectorAll(selector)); } catch (_) { }
    }
    return [...new Set(out)];
  };
  const outermost = nodes => nodes.filter(node => !nodes.some(other => other !== node && other.contains?.(node)));
  const inDocumentOrder = nodes => [...nodes].sort((a, b) => {
    if (a === b) return 0;
    const position = a.compareDocumentPosition?.(b) || 0;
    if (position & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
    if (position & Node.DOCUMENT_POSITION_PRECEDING) return 1;
    return 0;
  });

  // La barra final (copiar/regenerar/feedback) es hermana de .ds-message y
  // vive en la fila virtual. Anclar al .ds-message hacía imposible verla y el
  // core esperaba el timeout del marcador aun cuando DeepSeek ya había acabado.
  const assistantTurn = markdown => markdown?.closest?.('[data-virtual-list-item-key]')
    || markdown?.closest?.(SELECTORS.message.join(',')) || markdown;
  const assistantTurns = () => {
    const visibles = all(SELECTORS.assistantMarkdown)
      .filter(md => !md.closest(SELECTORS.thinking.join(',')));
    // Durante DeepThink la respuesta final todavía no existe. El thinking por
    // sí solo debe crear un turno para que Vesper pueda transmitirlo.
    const thinkingVisibles = all(SELECTORS.thinking)
      .filter(node => (node.innerText || node.textContent || '').trim());
    // `visibles` y `thinkingVisibles` vienen de consultas separadas. Unirlos
    // sin reordenar hacía que todos los turnos finales quedaran primero y los
    // thinkings después; `.at(-1)` podía seleccionar un thinking histórico
    // aunque hubiera una tool más nueva visible. La autoridad es el orden del
    // documento, no el orden en que se ejecutaron los selectores.
    return inDocumentOrder(outermost(
      [...new Set([...visibles, ...thinkingVisibles].map(assistantTurn))],
    ));
  };
  const userTurns = () => {
    // DeepSeek 2026: cada turno vive en [data-virtual-list-item-key]; el de
    // usuario tiene key NEGATIVA (-2, -4...) y NO contiene markdown de
    // asistente ni thinking. El `util` alcanza para distinguirlo sin depender
    // de clases hasheadas.
    const errorFila = providerErrorState()?.fila || null;
    const esFilaDeError = fila => {
      if (!errorFila) return false;
      return fila === errorFila
        || Boolean(fila.contains?.(errorFila) || errorFila.contains?.(fila));
    };
    const util = fila => !esFilaDeError(fila)
      && !all(SELECTORS.assistantMarkdown, fila).length
      && all(SELECTORS.thinking, fila).length === 0
      && (fila.innerText || fila.textContent || '').trim();
    const vfilas = all(['[data-virtual-list-item-key]']).filter(fila => {
      const key = Number(fila.getAttribute('data-virtual-list-item-key'));
      return Number.isFinite(key) && key < 0 && util(fila);
    });
    if (vfilas.length) return outermost(vfilas);
    const filas = all(SELECTORS.message).filter(util);
    if (filas.length) return outermost(filas);
    return outermost(all(SELECTORS.userFallback).filter(util));
  };

  const conversationId = () => (location.pathname.match(/\/chat\/s\/([\w-]+)/)?.[1] || location.pathname || 'root');
  const turnId = turn => {
    const key = turn?.closest?.('[data-virtual-list-item-key]')?.getAttribute('data-virtual-list-item-key');
    // key positiva = asistente, negativa = usuario. Ambas son turnos válidos y
    // distintos (2 vs -2); sólo se descarta el 0 / no numérico.
    return key && Number.isFinite(Number(key)) && Number(key) !== 0
      ? `${conversationId()}:${key}` : '';
  };

  const controlCircular = () => {
    const button = first(SELECTORS.sendStop);
    return button?.isConnected ? button : null;
  };
  const iconPath = button => {
    for (const path of button?.querySelectorAll?.('path') || []) {
      const d = path.getAttribute('d') || '';
      if (d.startsWith(STOP_PATH)) return 'stop';
      if (d.startsWith(SEND_PATH)) return 'send';
    }
    return '';
  };
  const stopControl = () => {
    const button = controlCircular();
    return button && iconPath(button) === 'stop' ? button : null;
  };
  const sendControl = () => {
    const button = controlCircular();
    if (!button || iconPath(button) === 'stop') return null;
    if (button.classList.contains('ds-button--disabled')) return null;
    return iconPath(button) === 'send' ? button : null;
  };

  const markdownNodesOf = turn => {
    if (!turn) return null;
    const descendants = all(SELECTORS.assistantMarkdown, turn);
    if (turn.matches?.(SELECTORS.assistantMarkdown.join(','))) descendants.unshift(turn);
    const nodes = outermost([...new Set(descendants)])
      .filter(md => !SELECTORS.thinking.some(selector => md.closest?.(selector)));
    const finales = nodes.filter(node => node.matches?.('.ds-assistant-message-main-content'));
    return finales.length ? finales : nodes;
  };
  const bestTextNode = turn => {
    const nodes = markdownNodesOf(turn) || [];
    return nodes.length === 1 ? nodes[0] : (turn || null);
  };

  const TOOL_EN_TEXTO = /\{\s*"tool"\s*:/;
  const ES_FEEDBACK_VESPER = /\[tool:[a-z_]+\s+(OK|ERROR)/i;
  function extraerObjetoTool(texto) {
    const inicio = String(texto || '').search(TOOL_EN_TEXTO);
    if (inicio < 0) return '';
    let profundidad = 0, enCadena = false, escapado = false;
    for (let i = inicio; i < texto.length; i++) {
      const c = texto[i];
      if (escapado) { escapado = false; continue; }
      if (c === '\\') { escapado = true; continue; }
      if (c === '"') { enCadena = !enCadena; continue; }
      if (enCadena) continue;
      if (c === '{') profundidad++;
      else if (c === '}' && --profundidad === 0) {
        const bruto = texto.slice(inicio, i + 1);
        // CAPA 2: contrato unico en vez de JSON.parse crudo.
        const utils = globalThis.__vesperRelayV2?.utils;
        if (utils?.objetoEsTool ? utils.objetoEsTool(bruto) : (() => {
          try { const v = JSON.parse(bruto); return v && typeof v === 'object' && typeof v.tool === 'string'; } catch (_) { return false; }
        })()) return bruto;
        return '';
      }
    }
    return '';
  }
  // DeepSeek suele narrar en su bloque "Thought for…" cosas como
  // `Emisión de tool: {"tool":"bash","args":{"command":"..."}}` antes de
  // escribir el JSON real en la respuesta visible. Si se busca en
  // turn.textContent completo, extraerObjetoTool encuentra ese mención de
  // ejemplo (con "..." de placeholder) porque aparece primero, y nunca llega
  // al bloque real más abajo. El razonamiento no cuenta como solicitud.
  const textoSinThinking = turn => {
    if (!turn) return '';
    const clon = turn.cloneNode(true);
    all(SELECTORS.thinking, clon).forEach(n => n.remove());
    return clon.textContent || '';
  };
  const conToolRescatada = (turn, texto) => {
    if (!turn || /```json\s*\{[\s\S]*?"tool"\s*:[\s\S]*?\}\s*```\s*$/i.test(texto)) return texto;
    // domToMarkdown puede representar el bloque final como JSON suelto aun
    // cuando visualmente DeepSeek lo dibuja dentro de su widget de código. Si
    // ya existe una solicitud completa FUERA del thinking, no la anexamos de
    // nuevo: hacerlo producía una copia suelta + una fenced y el validador la
    // rechazaba correctamente como dos tools independientes.
    const visibleSinThinking = String(texto || '')
      .replace(/\[thinking\][\s\S]*?\[\/thinking\]/gi, '')
      .trim();
    if (extraerObjetoTool(visibleSinThinking)) return texto;
    const crudo = textoSinThinking(turn);
    if (!TOOL_EN_TEXTO.test(crudo) || ES_FEEDBACK_VESPER.test(crudo)) return texto;
    const tool = extraerObjetoTool(crudo);
    if (!tool) return texto;
    const limpio = String(texto || '').replace(tool, '').replace(/```json\s*```/gi, '')
      .replace(/\[thinking\]\s*\[\/thinking\]/g, '').trim();
    return `${limpio}\n\n\`\`\`json\n${tool}\n\`\`\``.trim();
  };

  const thinkingByTurn = new WeakMap();
  const thinkingNodesOf = turn => outermost(all(SELECTORS.thinking, turn))
    .filter(node => (node.innerText || node.textContent || '').trim());

  const CODE_LANG_LABELS = new Set([
    'python', 'javascript', 'typescript', 'jsx', 'tsx', 'go', 'golang', 'rust',
    'json', 'bash', 'shell', 'sh', 'zsh', 'powershell', 'java', 'c++', 'cpp',
    'c#', 'csharp', 'c', 'html', 'css', 'scss', 'sql', 'ruby', 'php', 'kotlin',
    'swift', 'plaintext', 'text', 'yaml', 'yml', 'toml', 'xml', 'markdown', 'md',
    'dockerfile', 'makefile', 'lua', 'perl', 'r', 'scala', 'dart', 'vue', 'diff',
  ]);
  const NORMALIZE_LANG = Object.freeze({ golang: 'go', cpp: 'c++', csharp: 'c#', yml: 'yaml', md: 'markdown', sh: 'bash', zsh: 'bash' });
  const CODE_ACTIONS = /(?:copy|copiar|copiado|copied|download|descargar|edit|editar|run|ejecutar)+\s*$/i;
  const codeLangLabel = preEl => {
    const block = preEl?.closest?.('.md-code-block') || preEl?.parentElement || null;
    const banner = block?.querySelector?.('.md-code-block-banner-wrap, .md-code-block-banner, .md-code-block-infostring, [class*="banner" i]');
    let texto = (banner?.textContent || '').trim().toLowerCase();
    let previo;
    do { previo = texto; texto = texto.replace(CODE_ACTIONS, '').trim(); } while (texto !== previo);
    texto = texto.split(/\s+/)[0] || '';
    if (CODE_LANG_LABELS.has(texto)) return NORMALIZE_LANG[texto] || texto;
    let mejor = '';
    for (const lang of CODE_LANG_LABELS) {
      if (texto.startsWith(lang) && lang.length > mejor.length) mejor = lang;
    }
    return mejor ? (NORMALIZE_LANG[mejor] || mejor) : '';
  };

  const observe = Object.freeze({
    getInput: () => first(SELECTORS.input),
    getSendControl: sendControl,
    getStopControl: stopControl,
    getLatestAssistant: () => assistantTurns().at(-1) || null,
    getAssistantTurns: assistantTurns,
    getUserTurns: () => userTurns(),
    getUserTurnCount() {
      let maxKey = 0;
      for (const wrapper of all(['[data-virtual-list-item-key]'])) {
        const key = Number(wrapper.getAttribute('data-virtual-list-item-key'));
        if (Number.isFinite(key) && key > maxKey) maxKey = key;
      }
      return maxKey || userTurns().length;
    },
    getNewUserTurnIds: baseline => userTurns().map(node => turnId(node)).filter(id => id && !baseline?.has(id)),
    findAssistantAfterUserIds(ids, turns = assistantTurns()) {
      const users = userTurns().filter(node => ids?.includes(turnId(node)));
      const user = users.at(-1);
      return user ? turns.filter(turn => user.compareDocumentPosition(turn) & Node.DOCUMENT_POSITION_FOLLOWING).at(-1) || null : null;
    },
    getTextNode: bestTextNode,
    readAssistant: turn => {
      const domToMarkdown = globalThis.__vesperRelayV2?.utils?.domToMarkdown;
      const ACCION = '(?:Copy|Copiar|Copiado|Copied|Download|Descargar|Edit|Editar|Run|Ejecutar)';
      const limpiar = raw => raw.replace(
        new RegExp(`(?:^|\\n)[ \\t]*([A-Za-z][\\w+#-]*?)(?:[ \\t]*\\n+[ \\t]*${ACCION}|[ \\t]*${ACCION})*[ \\t]*\\n+\`\`\`([\\w+#-]*)`, 'g'),
        (whole, label, fenceLang) => {
          const etiqueta = label.toLowerCase();
          if (!CODE_LANG_LABELS.has(etiqueta)) return whole;
          const lang = fenceLang || NORMALIZE_LANG[etiqueta] || etiqueta;
          return (!fenceLang || etiqueta === fenceLang.toLowerCase()) ? '\n```' + lang : whole;
        }).replace(/^\n+/, '').trim();
      const nodes = markdownNodesOf(turn) || [];
      const thinkingNodes = thinkingNodesOf(turn);
      // Conserva el fallback para bloques de código aislados usados por el
      // renderer, pero nunca convierte la fila completa en "respuesta" cuando
      // todavía contiene únicamente thinking.
      const selected = nodes.length ? nodes : (thinkingNodes.length ? [] : [bestTextNode(turn)].filter(Boolean));
      const answer = selected.map(node => domToMarkdown
        ? domToMarkdown(node, { detectLang: codeLangLabel })
        : (node?.innerText || '')).map(limpiar).filter(Boolean).join('\n\n').trim();
      const tool = extraerObjetoTool(textoSinThinking(turn));
      let streamedThinking = thinkingNodes.map(node => {
        const rendered = domToMarkdown ? domToMarkdown(node, { detectLang: codeLangLabel }) : '';
        return rendered || node?.innerText || node?.textContent || '';
      }).map(limpiar).filter(Boolean).join('\n\n').trim();
      // Cualquier JSON con forma de tool mencionado DENTRO del razonamiento
      // (ej. "Emisión de tool: {...}") se saca del texto exportado sin
      // importar si es el que se termina rescatando como real — si no se
      // saca de acá, queda flotando dentro de [thinking]...[/thinking] y
      // Vesper (que no distingue thinking del resto) lo vuelve a confundir
      // con una segunda solicitud, tal como pasaba antes de excluir el
      // thinking de la búsqueda del tool real.
      const toolEnThinking = extraerObjetoTool(streamedThinking);
      if (toolEnThinking) streamedThinking = streamedThinking.replace(toolEnThinking, '').trim();
      if (streamedThinking && turn) thinkingByTurn.set(turn, streamedThinking);
      const thinking = streamedThinking || (turn ? thinkingByTurn.get(turn) : '') || '';
      const visible = [
        thinking ? `[thinking]\n${thinking}\n[/thinking]` : '',
        answer,
      ].filter(Boolean).join('\n\n').trim();
      return conToolRescatada(turn, visible);
    },
    detectCodeLang: codeLangLabel,
    getTurnId: turnId,
    isGenerating: () => Boolean(stopControl()),
    isComplete: turn => {
      if (!turn) return false;
      if (first(SELECTORS.completionAction, turn)) return true;
      const toolbar = all(SELECTORS.completionToolbar, turn)
        .filter(control => !control.closest?.('.ds-markdown, .ds-think-content'));
      return toolbar.length >= 3;
    },
    isToolWorking: () => Boolean(first(SELECTORS.toolWorking)),
    getConversationKey: () => location.pathname,
    isConversationThread: () => /\/chat\/s\/[^/]+/.test(location.pathname),
    getConversationTitle: () => document.title,
    isNewConversationReady(snapshot) {
      const count = assistantTurns().length;
      const routeClean = !/\/chat\/s\//.test(location.pathname);
      return Boolean(observe.getInput() && !stopControl()
        && (count === 0 || count < (snapshot?.beforeCount || 0))
        && (routeClean || location.href !== snapshot?.beforeUrl));
    },
    getGeneratedImages: () => [], getGeneratedImageSources: () => [], isGeneratedImagePending: () => false,
    readInputText: (input = observe.getInput()) => {
      if (!input) return '';
      if (input.getAttribute?.('contenteditable') === 'true') {
        return String(input.innerText ?? input.textContent ?? '').trim();
      }
      return String(input.value ?? input.innerText ?? input.textContent ?? '').trim();
    },
    getTextAttachmentCount: input => 0,
    // DeepSeek no envuelve su composer en un <form>, así que el fallback caía
    // en un div que NO contiene la bandeja de adjuntos: había 2 tarjetas en la
    // página y esta función devolvía false. Se sube por los ancestros hasta
    // encontrar uno que tenga tarjetas, con tope para no terminar mirando el
    // historial del chat y contar los adjuntos de mensajes viejos.
    hasAttachments: (input = observe.getInput()) => {
      if (!input) return false;
      let nodo = input.closest?.('form') || input.parentElement;
      for (let nivel = 0; nodo && nivel < 8 && nodo !== document.body; nivel++) {
        if (all(SELECTORS.attachmentPreview, nodo).length > 0) return true;
        nodo = nodo.parentElement;
      }
      return false;
    },

    getProviderError() {
      const state = providerErrorState();
      if (!state) return null;
      const { texto } = state;
      const match = texto.match(BACKEND_BUSY);
      return {
        id: state.id,
        kind: match ? 'backend-busy' : 'provider-error',
        message: (match ? texto.slice(texto.search(BACKEND_BUSY)) : texto).slice(0, 200),
        retryable: Boolean(match && state.boton),
      };
    },
    getActiveModel() {
      const nodo = first(SELECTORS.modelName);
      let name = (nodo?.textContent || '').trim();
      const catalogo = modelFromStorage();
      if (name && catalogo?.length && !catalogo.some(m => m.toLowerCase() === name.toLowerCase())) name = '';
      const deepThink = toggleState('DeepThink');
      const search = toggleState('Search');
      const thinking = thinkingFromStorage();
      const modifiers = [];
      if (thinking ?? deepThink) modifiers.push('deepthink');
      if (search) modifiers.push('search');
      if (!name && !modifiers.length) return null;
      return {
        provider: 'deepseek',
        name: name || null,
        label: [name || 'desconocido', ...modifiers].join(' + '),
        modifiers,
        available: catalogo || undefined,
      };
    },
    retryLastTurn(expected = null) {
      const state = providerErrorState();
      if (!state?.boton || !BACKEND_BUSY.test(state.texto)) return false;
      if (expected?.id && expected.id !== state.id) return false;
      state.boton.click();
      return true;
    },
  });

  const act = Object.freeze({
    async insertText(input, text) {
      if (!input) return false;
      const value = String(text ?? '');
      const normalizar = s => String(s).replace(/\r\n?/g, '\n');
      if (input instanceof HTMLTextAreaElement || input instanceof HTMLInputElement) {
        const proto = input instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        if (setter) setter.call(input, value); else input.value = value;
        input.dispatchEvent(new InputEvent('input', {
          bubbles: true, inputType: 'insertText', data: value,
        }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
        return normalizar(input.value) === normalizar(value);
      }
      const preserveFocus = typeof window !== 'undefined' && Boolean(window.__vesperPreserveFocus);
      // No existe todavía una vía contenteditable sin Selection confirmada
      // para DeepSeek. Bajo CDP automático se rechaza este fallback.
      if (preserveFocus) return false;
      input.focus();
      if (input.getAttribute?.('contenteditable') === 'true') {
        const semantic = s => normalizar(s).replace(/\n+$/g, '');
        const currentText = () => normalizar(input.innerText ?? input.textContent ?? '');
        if (currentText()) {
          try {
            const range = document.createRange?.();
            const sel = globalThis.getSelection?.();
            if (range && sel) {
              range.selectNodeContents(input);
              sel.removeAllRanges();
              sel.addRange(range);
            }
            document.execCommand?.('selectAll', false, null);
            document.execCommand?.('delete', false, null);
            if (currentText()) return false;
          } catch (_) {}
        }
        if (typeof DataTransfer === 'function' && typeof ClipboardEvent === 'function') {
          const transfer = new DataTransfer();
          transfer.setData('text/plain', value);
          try {
            const evt = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: transfer });
            input.dispatchEvent(evt);
            if (semantic(currentText()) === semantic(value)) return true;
          } catch (_) {}
        }
        try {
          document.execCommand?.('insertText', false, value);
          if (currentText()) return true;
        } catch (_) {}
        return false;
      }
      return false;
    },
    submit(input = observe.getInput()) {
      if (!input) return false;
      const value = (input.value ?? input.innerText ?? '').trim();
      if (!value) return true;
      const button = sendControl();
      if (button) {
        // DeepSeek re-enfoca su <textarea name="search"> síncrono al enviar
        // (confirmado en vivo) — si el usuario escribe un attach message en el
        // panel de Vesper, se le va el foco. Se devuelve en la misma pasada.
        const click = globalThis.__vesperRelayV2?.utils?.clickKeepingFocus;
        if (click) click(button); else button.click();
        return true;
      }
      return globalThis.__vesperRelayV2?.utils?.dispatchEnter(input) || false;
    },
    stopGeneration() {
      const button = stopControl();
      if (!button) return false;
      const click = globalThis.__vesperRelayV2?.utils?.clickKeepingFocus;
      if (click) click(button); else button.click();
      return true;
    },
    async attachFiles(payload) {
      const utils = globalThis.__vesperRelayV2?.utils;
      const files = await utils.normalizeAttachments(payload);
      if (!files.length) return true;
      // El paste de imagen lo escucha el composer (igual que ChatGPT/Gemini),
      // no el <input type="file"> oculto — un paste ahí no dispara nada,
      // los navegadores no ofrecen upload-por-paste en inputs de archivo.
      const input = observe.getInput();
      if (!input) return false;
      // "no text extracted" NO es un rechazo: DeepSeek le corre OCR a las
      // imágenes para buscar texto legible, y avisa esto cuando no encuentra
      // ninguno — es el estado normal de una foto sin texto (como este caso),
      // no una falla de adjunto. Tratarlo como rechazo hacía que attachFiles
      // devolviera false con imágenes perfectamente subidas.
      const RECHAZO = /parsing failed|unsupported|too large|error/i;
      const decodificada = card => {
        const img = card.querySelector?.('img');
        return Boolean(img && img.complete && img.naturalWidth > 0);
      };
      if (all(SELECTORS.attachmentPreview).length >= files.length) {
        const listas = await utils.waitFor(
          () => all(SELECTORS.attachmentPreview).every(decodificada), { timeoutMs: 8000 });
        if (listas) {
          const puestas = all(SELECTORS.attachmentPreview);
          return !puestas.some(card => RECHAZO.test(card.innerText || card.textContent || ''));
        }
      }
      // La verificación es mirar el DOM, no el retorno del paste: dispatchEvent
      // da false cuando el composer llamó preventDefault(), o sea justo cuando
      // aceptó el archivo. Y el tiempo de subida escala con el peso — una
      // captura de pantalla de 1.6 MB no entra en los 6 s que había fijos, así
      // que se daba por fallido un adjunto que estaba subiendo bien.
      for (const file of files) {
        const before = all(SELECTORS.attachmentPreview).length;
        utils.pasteFiles(input, [file]);
        const holgura = Math.min(30000, 6000 + Math.round((file.size || 0) / 1024 / 1024) * 8000);
        const incremento = await utils.waitFor(
          () => all(SELECTORS.attachmentPreview).length > before, { timeoutMs: holgura });
        if (!incremento) return false;
        await utils.sleep(file.type?.startsWith('image/') ? 3000 : 5000);
      }
      const pesoTotal = files.reduce((n, f) => n + (f.size || 0), 0);
      const esperaDecodificado = Math.min(60000, 20000 + Math.round(pesoTotal / 1024 / 1024) * 10000);
      const ready = await utils.waitFor(() => {
        const cards = all(SELECTORS.attachmentPreview);
        return cards.length > 0 && cards.every(decodificada);
      }, { timeoutMs: esperaDecodificado });
      if (!ready) return false;
      const rechazadas = all(SELECTORS.attachmentPreview)
        .filter(card => RECHAZO.test((card.innerText || card.textContent || '')));
      return rechazadas.length === 0;
    },
    removeUnexpectedTextAttachments(input, { baseline = 0 } = {}) {
      if (!input) return 0;
      const root = input.closest?.('form') || input.parentElement?.parentElement || document;
      const labels = [...root.querySelectorAll('*')].filter(node => {
        if (input?.contains?.(node) || node.children.length) return false;
        return /^(pasted text|texto pegado)$/i.test((node.textContent || '').trim());
      });
      let removed = 0;
      for (const label of labels.slice(Math.max(0, Number(baseline) || 0))) {
        let container = label.parentElement;
        for (let depth = 0; container && depth < 6; depth++, container = container.parentElement) {
          const button = [...container.querySelectorAll('button')].find(candidate => {
            const name = `${candidate.getAttribute('aria-label') || ''} ${candidate.getAttribute('title') || ''}`;
            return /(remove|quitar).*(file|archivo|attachment|adjunto)/i.test(name);
          });
          if (button) { button.click(); removed++; break; }
        }
      }
      return removed;
    },
    startNewConversation() {
      const nv = document.querySelector?.('[class*="new-chat" i]') || document.querySelector?.('[aria-label*="New chat" i]');
      if (nv) { nv.click(); return true; }
      location.assign('/');
      return true;
    },
  });

  const adapter = Object.freeze({
    id: 'deepseek', version: 16,
    matches: loc => /(^|\.)deepseek\.com$/i.test(loc.hostname),
    capabilities: Object.freeze({ text: true, images: false, files: true, newChat: true, streaming: true }),
    codeBlock: Object.freeze({ readers: Object.freeze([
      Object.freeze({ kind: 'selector', selector: '.md-code-block pre code, .md-code-block pre, pre code, pre' }),
    ]) }),
    policies: Object.freeze({
      authoritativeStop: true,
      providerErrorRetry: Object.freeze({
        kinds: Object.freeze(['backend-busy']),
        delaysMs: Object.freeze([2000, 5000, 10000, 20000]),
        maxAttempts: 4,
        transitionTimeoutMs: 6000,
      }),
      requireCompletionMarker: true,
      completionMarkerTimeoutMs: 4000,
      stopSettleMs: 500,
      maxSubmitAttempts: 1,
      minSubmitConfirmMs: 1000,
      submitConfirmTimeoutMs: 8000,
      inputSettleMs: 0,
      toolFeedbackCooldownMs: 0,
      composerCooldownMs: 0,
      sendReadyWaitMs: 0,
      anchorAfterUser: true,
      sequentialAttachments: true,
      attachmentSettleMs: { image: 3000, file: 5000 },
      finIdleMs: 25000,
      domReadThrottleMs: 300,
    }),
    observe, act,
  });
  globalThis.__vesperRelayV2?.registerProvider(adapter);
  document.documentElement.dataset[typeof chrome !== 'undefined' && chrome.runtime ? 'vesperRelayProviderIsolated' : 'vesperRelayProviderMain'] = `${adapter.id}@${adapter.version}`;
  document.documentElement.dataset.vesperRelayProvider = JSON.stringify({ id: adapter.id, version: adapter.version, capabilities: adapter.capabilities });
})();
