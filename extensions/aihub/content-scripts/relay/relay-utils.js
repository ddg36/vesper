(() => {
  'use strict';
  const relay = globalThis.__vesperRelayV2 ||= {};

  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

  async function waitFor(resolver, { timeoutMs = 20000, intervalMs = 100, signal } = {}) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (signal?.aborted || signal?.cancelled) return null;
      const value = await resolver();
      if (value) return value;
      await sleep(intervalMs);
    }
    return null;
  }

  function esBloqueToolPendiente(texto) {
    // Este respaldo sólo corre durante la carrera de arranque, antes de que
    // Vigilia publique su API. Mantiene exactamente el mismo contrato: un
    // bloque ```json``` explícito y un envelope {tool,args}; jamás recorta un
    // objeto desde prosa o desde una respuesta histórica.
    const validar = globalThis.__vigiliaValidar?.validar;
    if (typeof validar === 'function') {
      try { return validar(texto)?.ok === true; } catch (_) { return false; }
    }
    const s = String(texto || '');
    // El cerco ```json abre al comienzo de su línea; un ```json dentro de un
    // valor de string no cuenta (mismo criterio que __vigiliaValidar).
    const aperturas = [...s.matchAll(/(?:^|\n)[ \t]{0,3}```[ \t]*json\b[ \t]*\r?\n?/gi)];
    if (!aperturas.length) return false;
    const apertura = aperturas.at(-1);
    const inicio = apertura.index + apertura[0].length;
    let cierre = -1;
    for (let p = s.indexOf('```', inicio); p >= 0; p = s.indexOf('```', p + 3)) {
      if (p === 0 || s[p - 1] === '\n') { cierre = p; break; }
    }
    if (cierre < 0) return false;
    const bruto = s.slice(inicio, cierre).trim();
    if (!bruto.startsWith('{')) return false;
    let valor;
    try { valor = JSON.parse(bruto); } catch (_) { return false; }
    if (!valor || typeof valor !== 'object' || Array.isArray(valor)) return false;
    if (Object.keys(valor).some(key => !['tool', 'args'].includes(key))) return false;
    if (typeof valor.tool !== 'string' || !valor.tool.trim()) return false;
    if (!Object.prototype.hasOwnProperty.call(valor, 'args')
        || !valor.args || typeof valor.args !== 'object' || Array.isArray(valor.args)) return false;
    return true;
  }

  // CAPA 2 (comun a todos los relays): decidir "¿esto es una Vesper Tool?" es
  // una pregunta COMUN, no especifica de la pagina. Los adapters solo deben
  // declarar COMO se renderiza su codigo (codeBlock.readers), nunca reimplementar
  // la deteccion. El contrato unico es __vigiliaValidar.validar: si el validador
  // acepta algo nuevo (multilinea, control chars, xml...), todos los relays lo
  // heredan sin tocarlos. Antes cada provider usaba JSON.parse crudo y divergia.
  function esToolValida(texto) {
    const validar = globalThis.__vigiliaValidar?.validar;
    if (typeof validar !== 'function') return false;
    try { return validar(String(texto || ''))?.ok === true; } catch (_) { return false; }
  }

  // Lee el bloque de codigo configurado del turno y lo valida con el contrato
  // unico. Devuelve el texto del bloque si es una tool valida, o null. Envuelve
  // el bloque en una fence ```json para que el validador lo reconozca aunque el
  // sitio no etiquete el lenguaje. Usado por relay-core y por los providers que
  // necesitan saber si el turno termino con una tool (Gemini isToolTurnFinalized,
  // etc.).
  function leerToolDeTurno(root, config) {
    const cuerpo = readConfiguredCodeBlock(root, config);
    if (!cuerpo) return null;
    return esToolValida('```json\n' + cuerpo + '\n```') ? cuerpo : null;
  }

  // Valida un objeto suelto (texto crudo rescatado por balanceo de llaves) contra
  // el contrato unico. Usa el validador; si todavia no arranco (carrera durante
  // la carga de Vigilia), cae a una heuristica minima equivalente a la vieja
  // JSON.parse, para no perder el rescate durante el arranque.
  function objetoEsTool(bruto) {
    const texto = String(bruto || '').trim();
    if (!texto.startsWith('{')) return false;
    if (typeof globalThis.__vigiliaValidar?.validar === 'function') {
      return esToolValida('```json\n' + texto + '\n```');
    }
    try {
      const v = JSON.parse(texto);
      return Boolean(v && typeof v === 'object' && !Array.isArray(v)
        && typeof v.tool === 'string' && v.tool.trim()
        && v.args && typeof v.args === 'object' && !Array.isArray(v.args));
    } catch (_) { return false; }
  }

  function fingerprint(text) {
    let hash = 5381;
    const value = String(text || '');
    for (let index = 0; index < value.length; index++) hash = ((hash << 5) + hash) ^ value.charCodeAt(index);
    return (hash >>> 0).toString(36);
  }

  // Transporte DOM: dispatchEnter/pasteFiles entregan por el DOM y dependen del
  // FOCO del iframe. Hay un plan para un transporte alternativo por CDP que
  // entrega SIN foco (probado en vivo con DeepSeek y Gemini), lo que permitiria
  // paneles genuinamente ocultos. Diseno, PoC y plan por fases en:
  //   deml/docs/ideas/cdp-transport.md
  function dispatchEnter(element) {
    if (!element) return false;
    for (const type of ['keydown', 'keyup']) element.dispatchEvent(new KeyboardEvent(type, {
      key: 'Enter', code: 'Enter', keyCode: 13, which: 13,
      bubbles: true, cancelable: true, composed: true,
    }));
    return true;
  }

  // El foco "real": si el elemento activo es el host de un shadow root (como el
  // panel de steering de Vesper), perfora hacia adentro hasta el elemento
  // realmente enfocado — document.activeElement por sí solo se detiene en el
  // host. Ver deml/cdp-tools/03_enviador.py.
  function activeElementDeep() {
    let el = document.activeElement;
    while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
    return el;
  }

  // Varios sitios re-enfocan SU composer al enviar — si el usuario escribe un
  // attach message en el panel de Vesper, ese foco se le va. Gemini/DeepSeek/
  // Meta lo hacen SÍNCRONO dentro del handler de click; ChatGPT lo hace ASYNC
  // (una o más microtareas después). Se devuelve el foco al toque y además se
  // vigila ~350ms: cualquier focusin que se lo lleve de nuevo se revierte.
  // ¿El foco estaba dentro de un panel de Vesper (steering)? Sólo en ese caso
  // hay algo que devolverle al usuario. Si estaba en el composer del sitio, en
  // el body o en ningún lado, vigilar focusin sólo provoca una guerra de foco
  // (blur↔focus) con el propio re-foco del sitio que dispara CPU/RAM sin fin —
  // justo lo que pasa en un reprocess/submit conducido por Vesper, sin humano.
  function focoEnPanelVesper(el) {
    for (let n = el, hop = 0; n && hop < 20; hop++) {
      const raiz = n.getRootNode?.();
      const host = raiz && raiz.host;
      if (host && typeof host.id === 'string' && host.id.startsWith('vesper-')) return true;
      n = host || n.parentNode;
    }
    return false;
  }

  let guardaFocoActiva = false;

  function clickKeepingFocus(button) {
    if (!button || typeof button.click !== 'function') return false;
    const before = activeElementDeep();
    if (!focoEnPanelVesper(before)) { button.click(); return true; }
    if (guardaFocoActiva) { button.click(); return true; }
    const restore = () => {
      const ahora = activeElementDeep();
      if (!before || before === ahora || typeof before.focus !== 'function') return;
      // Sacar el foco del composer del sitio ANTES de devolverlo corta el bucle
      // de re-foco de ChatGPT (que sólo re-enfoca si sigue teniendo el foco).
      try { ahora?.blur?.(); } catch (_) {}
      try { before.focus({ preventScroll: true }); } catch (_) { try { before.focus(); } catch (_) {} }
    };
    button.click();
    restore();
    if (before && typeof before.focus === 'function') {
      guardaFocoActiva = true;
      let cancelled = false;
      let restauraciones = 0;
      // Si el usuario hace un click real en otro lado, deja de pelear el foco.
      const abort = e => { if (e && e.isTrusted) { cancelled = true; cleanup(); } };
      const guard = () => {
        if (cancelled) return;
        globalThis.__vesperCircuito?.tick();
        // Tope duro: si tras varias restauraciones el sitio sigue robando el
        // foco, cortamos en vez de entrar en un bucle blur↔focus infinito.
        if (++restauraciones > 12) { cleanup(); return; }
        restore();
      };
      const timers = [];
      const cleanup = () => {
        guardaFocoActiva = false;
        document.removeEventListener('focusin', guard, true);
        document.removeEventListener('pointerdown', abort, true);
        timers.forEach(clearTimeout);
      };
      document.addEventListener('focusin', guard, true);
      document.addEventListener('pointerdown', abort, true);
      // microtarea + setTimeout (no rAF: la pestaña puede no estar visible).
      // Cubre el re-foco síncrono, en microtarea y diferido de ChatGPT.
      try { queueMicrotask(guard); } catch (_) {}
      Promise.resolve().then(guard).catch(() => {});
      for (const ms of [0, 8, 24, 60, 130, 260, 400]) timers.push(setTimeout(guard, ms));
      timers.push(setTimeout(cleanup, 500));
    }
    return true;
  }

  async function dataUrlToFile(dataUrl, name, typeFallback = 'application/octet-stream') {
    const url = String(dataUrl || '').startsWith('data:') ? dataUrl : `data:${typeFallback};base64,${dataUrl}`;
    const comma = url.indexOf(',');
    if (comma < 0) throw new Error('data URL inválida');
    const meta = url.slice(5, comma);
    const mime = meta.split(';')[0] || typeFallback;
    const encoded = url.slice(comma + 1);
    let bytes;
    if (/;base64(?:;|$)/i.test(meta)) {
      const binary = atob(encoded);
      bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
    } else bytes = new TextEncoder().encode(decodeURIComponent(encoded));
    return new File([bytes], name, { type: mime });
  }

  async function normalizeAttachments({ images = [], files = [] } = {}) {
    const normalized = [];
    for (let index = 0; index < images.length; index++) {
      normalized.push(await dataUrlToFile(images[index], `img-${index}.png`, 'image/png'));
    }
    for (let index = 0; index < files.length; index++) {
      const file = files[index] || {};
      normalized.push(typeof file.content === 'string' && file.content.startsWith('data:')
        ? await dataUrlToFile(file.content, file.name || `file-${index}`, file.type)
        : new File([file.content || ''], file.name || `file-${index}.txt`, { type: file.type || 'text/plain' }));
    }
    return normalized;
  }

  // Devuelve si se pudo DESPACHAR el evento, no si el sitio lo aceptó.
  //
  // dispatchEvent() da false cuando alguien llamó preventDefault(), y un
  // composer que maneja bien un paste de archivo hace exactamente eso. Usar ese
  // valor como "falló" invierte el significado: DeepSeek rechazaba adjuntos que
  // en realidad estaba subiendo, solo que tardaban. Si hace falta saber si el
  // archivo entró, hay que MIRAR el DOM (que aparezca la tarjeta del adjunto),
  // no preguntarle al evento.
  function pasteFiles(input, files) {
    if (!input || !files.length) return false;
    const transfer = new DataTransfer();
    files.forEach(file => transfer.items.add(file));
    // Igual que insertText: la entrega de fondo (una tool con imagen,
    // corriendo con la pestaña atrás) marca __vesperPreserveFocus para no
    // robarle el foco real de pantalla al usuario. Un focus() incondicional
    // acá hacía exactamente eso en cada adjunto -- attachFiles nunca
    // respetaba la bandera porque nadie la miraba en este punto.
    const preserveFocus = Number.isInteger(window.__vesperPreserveFocus) && window.__vesperPreserveFocus > 0;
    if (!preserveFocus) try { input.focus(); } catch (_) {}
    try {
      input.dispatchEvent(new ClipboardEvent('paste', {
        bubbles: true, cancelable: true, composed: true, clipboardData: transfer,
      }));
      return true;
    } catch (_) {
      return false;
    }
  }

  function expandMonacoAndRead(viewLinesEl) {
    const editor = viewLinesEl.closest?.('.monaco-editor') || null;
    const scroller = viewLinesEl.closest?.('.monaco-scrollable-element') || null;
    const restoreEditorStyle = editor ? editor.getAttribute('style') : null;
    const restoreScrollerHeight = scroller ? scroller.style.height : null;
    try {
      if (editor) { editor.style.width = '100000px'; editor.style.height = '100000px'; }
      if (scroller) scroller.style.height = '100000px';
      if (editor) void editor.offsetHeight;
      return (viewLinesEl.innerText || '').replace(/ /g, ' ').trim();
    } finally {
      if (editor) {
        if (restoreEditorStyle !== null) editor.setAttribute('style', restoreEditorStyle);
        else editor.removeAttribute('style');
      }
      if (scroller) scroller.style.height = restoreScrollerHeight || '';
    }
  }

  function readMonacoText(root) {
    const lines = [...(root?.querySelectorAll?.('.view-lines') || [])]
      .map(expandMonacoAndRead).filter(Boolean);
    return lines.length ? lines.join('\n') : null;
  }

  function readCodeMirrorText(root) {
    const editores = [...(root?.querySelectorAll?.('.cm-content') || [])];
    if (!editores.length) return null;
    const textos = editores.map(editor => {
      const lineas = [...editor.querySelectorAll('.cm-line')];
      if (lineas.length) return lineas.map(l => l.textContent || '').join('\n');
      return editor.textContent || '';
    }).filter(texto => texto.trim());
    return textos.length ? textos.join('\n') : null;
  }

  // Contrato único para bloques de código de todos los providers. El relay
  // declara cómo renderiza código y Vesper sólo consulta esa descripción.
  // Así CDP/Vigilia no necesita conocer selectores ni widgets de cada sitio.
  function readConfiguredCodeBlock(root, config = {}) {
    // Compatibilidad con adaptadores anteriores que aún estén vivos durante
    // una recarga en caliente. Los providers migrados siempre declaran esto.
    const readers = Array.isArray(config?.readers) ? config.readers : [
      { kind: 'selector', selector: 'pre code, pre' },
    ];
    for (const reader of readers) {
      const kind = String(reader?.kind || '').trim().toLowerCase();
      let text = '';
      if (kind === 'monaco') {
        const nodes = [...(root?.querySelectorAll?.('.view-lines') || [])];
        for (let i = nodes.length - 1; i >= 0; i -= 1) {
          const value = expandMonacoAndRead(nodes[i]).trim();
          if (value) { text = value; break; }
        }
      } else if (kind === 'codemirror') {
        const editors = [...(root?.querySelectorAll?.('.cm-content') || [])];
        for (let i = editors.length - 1; i >= 0; i -= 1) {
          const lines = [...editors[i].querySelectorAll('.cm-line')];
          const value = (lines.length
            ? lines.map(line => line.textContent || '').join('\n')
            : editors[i].textContent || '').trim();
          if (value) { text = value; break; }
        }
      } else if (kind === 'selector') {
        const selector = String(reader?.selector || '').trim();
        if (!selector) continue;
        let nodes = [];
        try {
          nodes = [...(root?.querySelectorAll?.(selector) || [])];
          if (root?.matches?.(selector)) nodes.unshift(root);
        } catch (_) { nodes = []; }
        for (let i = nodes.length - 1; i >= 0; i -= 1) {
          const value = readCodeText(nodes[i]).trim();
          if (value) { text = value; break; }
        }
      }
      if (String(text || '').trim()) return String(text).trim();
    }
    return null;
  }

  // Lee el texto de un bloque de código SIN colapsar espacios. innerText
  // colapsa cada corrida de whitespace —saltos de línea incluidos— a un solo
  // espacio cuando el turno no está "layouted" (streaming, item de lista
  // virtual fuera de pantalla, content-visibility). En código eso rompe
  // heredocs, JSON multilínea y todo lo que dependa de los \n. textContent
  // nunca colapsa; los <br> (si el renderer los usa en vez de \n) se mapean
  // a mano.
  function readCodeText(target) {
    if (!target) return '';
    if (!target.querySelector?.('br')) return target.textContent || '';
    const buf = [];
    const w = n => {
      if (n.nodeType === Node.TEXT_NODE) { buf.push(n.textContent); return; }
      if (n.nodeType !== Node.ELEMENT_NODE) return;
      if (n.tagName.toLowerCase() === 'br') { buf.push('\n'); return; }
      n.childNodes.forEach(w);
    };
    target.childNodes.forEach(w);
    return buf.join('');
  }

  function domToMarkdown(root, { detectLang } = {}) {
    if (!root) return '';
    const out = [];
    function walk(node) {
      if (node.nodeType === Node.TEXT_NODE) { out.push(node.textContent); return; }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const tag = node.tagName.toLowerCase();
      if (tag === 'button' || tag === 'script' || tag === 'style' || node.getAttribute('aria-hidden') === 'true') return;
      if (tag === 'pre') {
        const code = node.querySelector('code'); const target = code || node;
        const m = (target.className || '').match(/language-([\w+#-]+)/i);
        const lang = m ? m[1] : (detectLang?.(node) || '');
        const txt = readCodeText(target).replace(/\n+$/, '');
        out.push('\n\n```' + lang + '\n' + txt + '\n```\n\n'); return;
      }
      if (tag === 'code') { out.push('`' + readCodeText(node) + '`'); return; }
      const h = { h1: '\n\n# ', h2: '\n\n## ', h3: '\n\n### ', h4: '\n\n#### ', h5: '\n\n##### ', h6: '\n\n###### ' }[tag];
      if (h) { out.push(h); node.childNodes.forEach(walk); out.push('\n\n'); return; }
      if (tag === 'p' || tag === 'div') { node.childNodes.forEach(walk); out.push('\n\n'); return; }
      if (tag === 'br') { out.push('\n'); return; }
      if (tag === 'hr') { out.push('\n\n---\n\n'); return; }
      if (tag === 'table') {
        // Sin este caso, table/tr/td caían al fallback genérico de abajo
        // (recorre hijos sin agregar separador) — el resultado era todo el
        // texto de la tabla pegoteado sin | ni saltos de línea. Confirmado
        // en vivo contra una tabla real de DeepSeek.
        const filas = [...node.querySelectorAll('tr')];
        const celdasDe = fila => [...fila.children].filter(c => {
          const t = c.tagName?.toLowerCase();
          return t === 'th' || t === 'td';
        });
        const cabecera = celdasDe(filas[0] || { children: [] });
        if (!filas.length || !cabecera.length) { node.childNodes.forEach(walk); return; }
        const celdaTexto = celda => {
          const buf = [];
          const w = n => {
            if (n.nodeType === Node.TEXT_NODE) { buf.push(n.textContent); return; }
            if (n.nodeType !== Node.ELEMENT_NODE) return;
            const t = n.tagName.toLowerCase();
            if (t === 'br') { buf.push(' '); return; }
            if (t === 'code') { buf.push('`' + (n.innerText || n.textContent || '') + '`'); return; }
            if (t === 'strong' || t === 'b') { buf.push('**'); n.childNodes.forEach(w); buf.push('**'); return; }
            if (t === 'em' || t === 'i') { buf.push('*'); n.childNodes.forEach(w); buf.push('*'); return; }
            if (t === 'a') { buf.push('['); n.childNodes.forEach(w); buf.push('](' + (n.getAttribute('href') || '') + ')'); return; }
            n.childNodes.forEach(w);
          };
          w(celda);
          return buf.join('').replace(/\s+/g, ' ').trim().replace(/\|/g, '\\|');
        };
        const filaMd = celdas => '| ' + celdas.map(celdaTexto).join(' | ') + ' |';
        const cuerpo = filas.slice(1).map(celdasDe).filter(c => c.length);
        out.push('\n\n' + filaMd(cabecera) + '\n'
          + '| ' + cabecera.map(() => '---').join(' | ') + ' |\n'
          + cuerpo.map(filaMd).join('\n') + '\n\n');
        return;
      }
      if (tag === 'strong' || tag === 'b') { out.push('**'); node.childNodes.forEach(walk); out.push('**'); return; }
      if (tag === 'em' || tag === 'i') { out.push('*'); node.childNodes.forEach(walk); out.push('*'); return; }
      if (tag === 'a') { out.push('['); node.childNodes.forEach(walk); out.push('](' + (node.getAttribute('href') || '') + ')'); return; }
      if (tag === 'ul' || tag === 'ol') {
        out.push('\n'); const ordered = tag === 'ol'; let i = 1;
        for (const li of node.children) {
          if (li.tagName?.toLowerCase() !== 'li') continue;
          out.push(ordered ? `${i}. ` : '- ');
          for (const child of li.childNodes) {
            if (child.nodeType === Node.TEXT_NODE && !child.textContent?.trim()) continue;
            const childTag = child.nodeType === Node.ELEMENT_NODE ? child.tagName.toLowerCase() : '';
            if (childTag === 'p' || childTag === 'div') child.childNodes.forEach(walk);
            else walk(child);
          }
          out.push('\n'); i++;
        }
        out.push('\n'); return;
      }
      node.childNodes.forEach(walk);
    }
    walk(root);
    const md = out.join('').replace(/\n{3,}/g, '\n\n').replace(/[ \t]+\n/g, '\n').trim();
    const lineas = md.split('\n');
    let contador = 0, dentroDeLista = false;
    for (let idx = 0; idx < lineas.length; idx++) {
      const m = lineas[idx].match(/^(\s*)(\d+)\.(\s+)/);
      if (m) {
        contador = dentroDeLista ? contador + 1 : 1;
        dentroDeLista = true;
        lineas[idx] = lineas[idx].replace(/^(\s*)(\d+)\.(\s+)/, `${m[1]}${contador}.${m[3]}`);
        continue;
      }
      if (dentroDeLista && (/^\s*#{1,6}\s/.test(lineas[idx]) || /^\s*[-*•]\s/.test(lineas[idx]))) dentroDeLista = false;
    }
    return lineas.join('\n');
  }

  relay.utils = Object.freeze({ sleep, waitFor, fingerprint, dispatchEnter, activeElementDeep, clickKeepingFocus, dataUrlToFile, normalizeAttachments, pasteFiles, domToMarkdown, readMonacoText, readCodeMirrorText, readConfiguredCodeBlock, esBloqueToolPendiente, esToolValida, leerToolDeTurno, objetoEsTool });
})();
