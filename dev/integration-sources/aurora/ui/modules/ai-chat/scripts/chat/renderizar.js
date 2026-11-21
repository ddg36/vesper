import { copiarTexto } from '../../../../components/shared/clipboard.js';
import { iconSvg } from '../../../../components/Icon.js';
import { renderPiMermaid } from '../../../../components/ai-chat/PiMermaid.js';

const uiIcon = name => iconSvg(name, { size: 13, strokeWidth: 1.8 });

const KW_POR_LENGUAJE = {
  py:     'def|class|return|if|elif|else|for|while|import|from|as|with|try|except|finally|raise|pass|break|continue|lambda|yield|None|True|False|self|async|await|and|or|not|in|is|print|len|range',
  python: 'def|class|return|if|elif|else|for|while|import|from|as|with|try|except|finally|raise|pass|break|continue|lambda|yield|None|True|False|self|async|await|and|or|not|in|is|print|len|range',
  go:     'func|package|import|var|const|type|struct|interface|return|if|else|for|range|switch|case|break|continue|defer|go|chan|map|nil|true|false|error|string|int|float64|bool',
  rs:     'fn|let|mut|const|pub|use|mod|struct|enum|impl|trait|if|else|match|for|while|loop|return|break|continue|true|false|None|Some|Ok|Err|self|async|await|where|type',
  rust:   'fn|let|mut|const|pub|use|mod|struct|enum|impl|trait|if|else|match|for|while|loop|return|break|continue|true|false|None|Some|Ok|Err|self|async|await|where|type',
};

const KW_DEFAULT = 'const|let|var|function|return|if|else|for|while|do|switch|case|break|continue|class|new|this|typeof|import|export|default|from|async|await|try|catch|finally|throw|null|undefined|true|false|void|delete|in|of|yield';

const LENGUAJES_EJECUTABLES = new Set(['bash', 'sh', 'shell', 'zsh', 'console']);

function escape(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function hrefSeguro(hrefYaEscapado) {
  const valor = String(hrefYaEscapado || '').trim();
  if (!valor || /[\u0000-\u001f\u007f]/.test(valor) || valor.startsWith('//')) return null;

  const esquema = valor.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/);
  if (esquema && !new Set(['http', 'https', 'mailto']).has(esquema[1].toLowerCase())) return null;

  return valor.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function wrap(className, text) {
  return `<span class="hl-${className}">${text}</span>`;
}

function highlightCode(raw, lang) {
  const l = (lang || '').toLowerCase();

  if (!l || l === 'text' || l === 'plain') return escape(raw);
  if (raw.length > 20000) return escape(raw);

  if (l === 'json') {
    return escape(raw)
      .replace(/&quot;([^&\n]*)&quot;(\s*:)/g,
        (_, k, c) => wrap('key', `&quot;${k}&quot;`) + c)
      .replace(/:\s*&quot;([^&\n]*)&quot;/g,
        (m, v) => m.replace(`&quot;${v}&quot;`, wrap('str', `&quot;${v}&quot;`)))
      .replace(/\b(true|false|null)\b/g,   m => wrap('kw',  m))
      .replace(/\b(-?\d+(?:\.\d+)?)\b/g,    m => wrap('num', m));
  }

  const kwStr = KW_POR_LENGUAJE[l] || KW_DEFAULT;
  const kwRe = new RegExp(`\\b(${kwStr})\\b`, 'g');
  const esPython = l === 'py' || l === 'python';

  const stash = [];
  const guardar = (type, s) => {
    const i = stash.length;
    stash.push(wrap(type, escape(s)));
    return `\x01STASH${i}\x01`;
  };

  let out = raw
    .replace(/\/\*[\s\S]*?\*\//g, m => guardar('cm', m))
    .replace(/\/\/[^\n]*/g,        m => guardar('cm', m));

  if (esPython) out = out.replace(/#[^\n]*/g, m => guardar('cm', m));

  out = out.replace(/(["'`])(?:\\.|(?!\1)[^\\\n])*\1/g, m => guardar('str', m));

  out = escape(out)
    .replace(kwRe, m => wrap('kw', m))
    .replace(/\b(\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\b/g, m => wrap('num', m));

  return out.replace(/\x01STASH(\d+)\x01/g, (_, i) => stash[+i]);
}

export function renderMarkdownLight(text) {
  const CODE_RE = /```(\w*)\n?([\s\S]*?)```/g;
  const parts = [];
  let last = 0, m;

  while ((m = CODE_RE.exec(text)) !== null) {
    if (m.index > last) parts.push({ t: 'text', c: text.slice(last, m.index) });
    parts.push({ t: 'code', lang: m[1], c: m[2].replace(/\n$/, '') });
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push({ t: 'text', c: text.slice(last) });

  return parts.map(p => {
    if (p.t === 'code') {
      const lang = p.lang || 'code';
      const hl = highlightCode(p.c, p.lang);
      const raw = escape(p.c).replace(/"/g, '&quot;');
      const runBtn = LENGUAJES_EJECUTABLES.has(lang.toLowerCase())
        ? `<button class="js-run-code" title="Ejecutar en el entorno local">${uiIcon('play')} Ejecutar</button>`
        : '';
      const codeBlock = `<div class="" data-code="${raw}" data-lang="${escape(lang)}">` +
               `<div class="">` +
                 `<span class="">${escape(lang)}</span>` +
                 `<button class="js-copy-code"     title="Copiar código">${uiIcon('copy')} Copiar</button>` +
                 `<button class="js-code-to-notes" title="Enviar a Scratchpad">${uiIcon('note')} Scratchpad</button>` +
                 `<button class="js-open-canvas"   title="Abrir en Canvas">${uiIcon('code')} Canvas</button>` +
                 runBtn +
               `</div>` +
               `<pre>${hl}</pre>` +
             `</div>`;
      if (lang.toLowerCase() !== 'mermaid') return codeBlock;
      const diagram = renderPiMermaid(p.c);
      return diagram
        ? `<div class="pi-mermaid-block">${diagram}<div class="">${codeBlock}</div></div>`
        : codeBlock;
    }
    return renderBloqueTexto(p.c);
  }).join('');
}

function inline(s) {
  return escape(s)
    .replace(/`([^`\n]+)`/g,       '<code>$1</code>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*\n]+)\*/g,     '<em>$1</em>')
    .replace(/\[([^\]\n]+)\]\(([^)\n]+)\)/g, (_, etiqueta, destino) => {
      const href = hrefSeguro(destino);
      return href
        ? `<a class="" href="${href}" target="_blank" rel="noopener noreferrer">${etiqueta}</a>`
        : `<span class="md-link--blocked" title="Enlace bloqueado por seguridad">${etiqueta}</span>`;
    });
}

function parseFilaTabla(linea) {
  let celdas = linea.split('|');
  if (celdas.length && celdas[0].trim() === '') celdas = celdas.slice(1);
  if (celdas.length && celdas[celdas.length - 1].trim() === '') celdas = celdas.slice(0, -1);
  return celdas.map(c => c.trim());
}

const SEPARADOR_TABLA = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const RE_ENCABEZADO   = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const RE_BULLET       = /^\s*[-*•]\s+(.+)$/;
const RE_NUMERADA     = /^\s*\d+\.\s+(.+)$/;

function renderBloqueTexto(texto) {
  const lineas = texto.split('\n');
  const html = [];
  let i = 0;

  while (i < lineas.length) {
    const linea = lineas[i];

    if (!linea.trim()) { i++; continue; }

    const encabezado = linea.match(RE_ENCABEZADO);
    if (encabezado) {
      const nivel = encabezado[1].length;
      html.push(`<h${nivel} class="">${inline(encabezado[2])}</h${nivel}>`);
      i++;
      continue;
    }

    if (linea.includes('|') && lineas[i + 1] && SEPARADOR_TABLA.test(lineas[i + 1])) {
      const cabecera = parseFilaTabla(linea);
      i += 2;
      const filas = [];
      while (i < lineas.length && lineas[i].includes('|')) {
        filas.push(parseFilaTabla(lineas[i]));
        i++;
      }
      html.push(
        '<div class=""><table class=""><thead><tr>' +
        cabecera.map(c => `<th>${inline(c)}</th>`).join('') +
        '</tr></thead><tbody>' +
        filas.map(fila => '<tr>' + fila.map(c => `<td>${inline(c)}</td>`).join('') + '</tr>').join('') +
        '</tbody></table></div>'
      );
      continue;
    }

    if (RE_BULLET.test(linea) || RE_NUMERADA.test(linea)) {
      const numerada = RE_NUMERADA.test(linea);
      const tag = numerada ? 'ol' : 'ul';
      const re = numerada ? RE_NUMERADA : RE_BULLET;
      const items = [];
      let esteEstilo = false;
      while (i < lineas.length) {
        const m = lineas[i].match(re);
        if (m) { items.push(inline(m[1])); i++; continue; }
        if (!lineas[i].trim() && items.length) { i++; continue; }
        if (items.length && lineas[i].trim() && !RE_ENCABEZADO.test(lineas[i]) &&
            !(lineas[i].includes('|') && lineas[i + 1] && SEPARADOR_TABLA.test(lineas[i + 1]))) {
          const siguienteEsItem = lineas.slice(i + 1).some(l => re.test(l));
          if (!esteEstilo && !siguienteEsItem) break;
          if (siguienteEsItem) esteEstilo = true;
          items[items.length - 1] += `<br>${inline(lineas[i])}`;
          i++;
          continue;
        }
        break;
      }
      html.push(`<${tag} class="">${items.map(it => `<li>${it}</li>`).join('')}</${tag}>`);
      continue;
    }

    const parrafo = [];
    while (i < lineas.length && lineas[i].trim() &&
           !RE_ENCABEZADO.test(lineas[i]) && !RE_BULLET.test(lineas[i]) && !RE_NUMERADA.test(lineas[i])) {
      parrafo.push(lineas[i]);
      i++;
    }
    html.push(`<p class="">${parrafo.map(inline).join('<br>')}</p>`);
  }

  return html.join('');
}

function _normalizarChatGPT(texto) {
  return texto
    .replace(/^(\d+\.\s+)([^–\-\n]{3,60})\s*[–—-]\s*/gm, (_, num, titulo) => {
      return `${num}**${titulo.trim()}** — `;
    })
    .replace(/^([•·]\s*)([^–\-\n]{3,60})\s*[–—-]\s*/gm, (_, bullet, titulo) => {
      return `${bullet}**${titulo.trim()}** — `;
    });
}

// Keep completed Markdown blocks intact while Pi appends tokens. A blank
// line outside fenced code seals a paragraph or code block; lists and tables
// stay in the mutable tail because later lines can change their grouping.
// Rendering the tail still uses the same renderer as persisted messages.
export function createMarkdownStream(render = renderMarkdownLight) {
  let previous = '';
  let scan = 0;
  let lineStart = 0;
  let fenced = false;
  let sealed = 0;

  return {
    update(input) {
      const text = String(input || '');
      if (!text.startsWith(previous)) {
        previous = '';
        scan = 0;
        lineStart = 0;
        fenced = false;
        sealed = 0;
        // The caller must discard committed DOM when the text is replaced.
        return { ...this.update(text), reset: true };
      }
      const committed = [];
      for (let i = scan; i < text.length; i++) {
        if (text[i] !== '\n') continue;
        const line = text.slice(lineStart, i);
        if (/^ {0,3}```/.test(line)) fenced = !fenced;
        if (!line.trim() && !fenced) {
          const candidate = text.slice(sealed, i + 1);
          // The Markdown renderer can merge list items across blank lines,
          // and table cells can span the next line. Keep those unsealed.
          if (candidate.trim() &&
              !/(^|\n)\s*(?:[-*•]\s+|\d+\.\s+|\|)/m.test(candidate) &&
              !/\|[^\n]*\n\s*\|?\s*:?-{2,}/m.test(candidate)) {
            committed.push(render(candidate));
            sealed = i + 1;
          }
        }
        lineStart = i + 1;
      }
      previous = text;
      scan = text.length;
      return { committed, tail: render(text.slice(sealed)), reset: false };
    },
  };
}

// Render completed paragraphs only once, leaving interactive code actions,
// scroll position and DOM nodes from earlier paragraphs untouched. The parent
// already publishes Pi events at <=25 fps; we reuse that batching.
export function StreamingMarkdown({ text = '' }) {
  const rootRef = globalThis.preactHooks.useRef(null);
  const streamRef = globalThis.preactHooks.useRef(null);
  globalThis.preactHooks.useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    if (!streamRef.current || streamRef.current.root !== root) {
      const tail = document.createElement('div');
      tail.style.display = 'contents';
      root.replaceChildren(tail);
      streamRef.current = { root, tail, parser: createMarkdownStream(), lastTail: null };
    }
    const state = streamRef.current;
    const update = state.parser.update(text);
    if (update.reset) {
      root.replaceChildren(state.tail);
      state.lastTail = null;
    }
    for (const html of update.committed) {
      state.tail.insertAdjacentHTML('beforebegin', html);
    }
    if (state.lastTail !== update.tail) {
      state.tail.innerHTML = update.tail;
      state.lastTail = update.tail;
    }
  }, [text]);
  return globalThis.html`<div class="" ref=${rootRef}></div>`;
}

const _cacheRender = new Map();
const _CACHE_MAX = 300;

export function renderizarContenido(texto, opts = {}) {
  if (!texto) return '';
  const key = (opts.externo ? 'e:' : 'n:') + texto;
  const hit = _cacheRender.get(key);
  if (hit !== undefined) return hit;
  const procesado = opts.externo ? _normalizarChatGPT(texto) : texto;
  const html = renderMarkdownLight(procesado);
  if (_cacheRender.size >= _CACHE_MAX) _cacheRender.delete(_cacheRender.keys().next().value);
  _cacheRender.set(key, html);
  return html;
}

export function formatearArgsToolCall(toolCalls) {
  if (!toolCalls?.length) return '';
  return toolCalls.map(tc => {
    const name = tc.function?.name || '?';
    const args = tc.function?.arguments || {};
    const preview = Object.entries(args)
      .slice(0, 2)
      .map(([k, v]) => `${k}: ${String(v).slice(0, 30)}`)
      .join(', ');
    return `${name}(${preview})`;
  }).join(' · ');
}

export function scrollAlFondo(containerEl) {
  if (!containerEl) return;
  containerEl.scrollTop = containerEl.scrollHeight;
}

export function estaCercaDelFondo(containerEl, margen = 120) {
  if (!containerEl) return true;
  const { scrollTop, scrollHeight, clientHeight } = containerEl;
  return scrollHeight - scrollTop - clientHeight < margen;
}

// dangerouslySetInnerHTML reemplaza TODO el subárbol en cada actualización
// (cada chunk mientras streamea) — eso resetea el scrollLeft de cualquier
// .md-table-wrap a 0. Con una tabla ya escrita arriba y el mensaje todavía
// generando abajo, tratar de desplazar la tabla a la derecha se sentía como
// si "no dejara" — cada 120ms el contenido se reemplazaba y la tiraba de
// vuelta al inicio. Guarda scrollLeft por índice de tabla (por mensaje) y lo
// reaplica después de cada reemplazo del innerHTML.
//
// UN SOLO observer sobre el contenedor del chat entero — no uno por mensaje.
// La primera versión enganchaba un MutationObserver + listener de scroll por
// cada .message-content vía ref, sin desconectarlos nunca al desmontarse
// (MAX_RENDER recorta mensajes viejos de la lista, pero el ref no avisa cuál
// nodo se fue). Medido en vivo: JSEventListeners subía sin parar con cada
// mensaje nuevo. Acá, containerEl es el .chat-container estable (nunca se
// desmonta mientras el chat existe), así que no hay nada que limpiar.
export function preservarScrollTablas(containerEl) {
  if (!containerEl || containerEl.__auroraScrollGuard) return;
  containerEl.__auroraScrollGuard = true;
  const posicionesPorMensaje = new WeakMap();
  containerEl.addEventListener('scroll', e => {
    const wrap = e.target.closest?.('.md-table-wrap');
    const msgEl = wrap?.closest('.message-content');
    if (!wrap || !msgEl) return;
    const idx = [...msgEl.querySelectorAll('.md-table-wrap')].indexOf(wrap);
    if (idx < 0) return;
    let posiciones = posicionesPorMensaje.get(msgEl);
    if (!posiciones) posicionesPorMensaje.set(msgEl, posiciones = new Map());
    posiciones.set(idx, wrap.scrollLeft);
  }, true);
  new MutationObserver(muts => {
    for (const mut of muts) {
      const nodo = mut.target.nodeType === 1 ? mut.target : mut.target.parentElement;
      const msgEl = nodo?.closest?.('.message-content');
      const posiciones = msgEl && posicionesPorMensaje.get(msgEl);
      if (!posiciones?.size) continue;
      msgEl.querySelectorAll('.md-table-wrap').forEach((wrap, idx) => {
        const pos = posiciones.get(idx);
        if (pos) wrap.scrollLeft = pos;
      });
    }
  }).observe(containerEl, { childList: true, subtree: true });
}

export function inicializarEventosCodigo(containerEl, { onNotas, onRun } = {}) {
  if (!containerEl) return;

  containerEl.querySelectorAll('.js-copy-code').forEach(btn => {
    if (btn._wired) return;
    btn._wired = true;
    btn.addEventListener('click', async () => {
      const raw = btn.closest('.code-block')?.dataset.code || '';
      const ok = await copiarTexto(raw);
      btn.innerHTML = ok ? `${uiIcon('check')} Copiado` : `${uiIcon('warning')} No se pudo copiar`;
      setTimeout(() => { btn.innerHTML = `${uiIcon('copy')} Copiar`; }, 1500);
    });
  });

  containerEl.querySelectorAll('.js-code-to-notes').forEach(btn => {
    if (btn._wired) return;
    btn._wired = true;
    btn.addEventListener('click', async () => {
      const raw = btn.closest('.code-block')?.dataset.code || '';
      if (!raw) return;
      try {
        await onNotas?.('```\n' + raw + '\n```');
        btn.innerHTML = `${uiIcon('check')} En Scratchpad`;
      } catch {
        btn.innerHTML = `${uiIcon('warning')} Error`;
      }
      setTimeout(() => { btn.innerHTML = `${uiIcon('note')} Notas`; }, 1500);
    });
  });

  containerEl.querySelectorAll('.js-run-code').forEach(btn => {
    if (btn._wired) return;
    btn._wired = true;
    btn.addEventListener('click', async () => {
      const raw = btn.closest('.code-block')?.dataset.code || '';
      if (!raw) return;
      btn.disabled = true;
      btn.innerHTML = `${uiIcon('refresh')} Ejecutando…`;
      try {
        await onRun?.(raw);
        btn.innerHTML = `${uiIcon('check')} Ejecutado`;
      } catch {
        btn.innerHTML = `${uiIcon('warning')} Error`;
      }
      setTimeout(() => { btn.disabled = false; btn.innerHTML = `${uiIcon('play')} Ejecutar`; }, 2000);
    });
  });

  containerEl.querySelectorAll('.js-open-canvas').forEach(btn => {
    if (btn._wired) return;
    btn._wired = true;
    btn.addEventListener('click', e => {
      e.stopPropagation();
      const raw = btn.closest('.code-block')?.dataset.code || '';
      const lang = btn.closest('.code-block')?.dataset.lang || 'text';
      document.dispatchEvent(new CustomEvent('aiChat:canvas', {
        detail: { code: raw, lang },
      }));
    });
  });
}
