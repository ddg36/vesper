const { html } = globalThis;
const { useRef, useState, useEffect } = globalThis.preactHooks;

const JS_KEYWORDS = new Set([
  'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue',
  'default', 'delete', 'do', 'else', 'export', 'extends', 'finally', 'for',
  'from', 'function', 'if', 'import', 'in', 'instanceof', 'let', 'new',
  'of', 'return', 'static', 'super', 'switch', 'throw', 'try', 'typeof',
  'var', 'void', 'while', 'with', 'yield',
]);

const JS_LITERALS = new Set(['false', 'null', 'true', 'undefined', 'NaN', 'Infinity']);

function pushToken(tokens, type, text) {
  if (!text) return;
  const last = tokens[tokens.length - 1];
  if (last?.type === type) last.text += text;
  else tokens.push({ type, text });
}

function quotedEnd(source, start, quote) {
  let index = start + 1;
  while (index < source.length) {
    if (source[index] === '\\') index += 2;
    else if (source[index++] === quote) break;
  }
  return index;
}

function tokenizeTag(source) {
  const tokens = [];
  let index = 0;
  while (index < source.length) {
    const rest = source.slice(index);
    let match;
    if ((match = rest.match(/^<!--[\s\S]*?(?:-->|$)/))) {
      pushToken(tokens, 'comment', match[0]);
    } else if ((match = rest.match(/^<\/?/))) {
      pushToken(tokens, 'punctuation', match[0]);
    } else if ((match = rest.match(/^\/?\s*>/))) {
      pushToken(tokens, 'punctuation', match[0]);
    } else if ((match = rest.match(/^\s+/))) {
      pushToken(tokens, 'plain', match[0]);
    } else if (rest[0] === '"' || rest[0] === "'") {
      const end = quotedEnd(source, index, rest[0]);
      pushToken(tokens, 'string', source.slice(index, end));
      index = end;
      continue;
    } else if ((match = rest.match(/^[A-Za-z][\w:-]*/))) {
      const previous = source.slice(0, index).trimEnd();
      pushToken(tokens, /^<\/?$/.test(previous) ? 'tag' : 'attribute', match[0]);
    } else if ((match = rest.match(/^(?:=|\{|\})/))) {
      pushToken(tokens, 'operator', match[0]);
    } else {
      pushToken(tokens, 'plain', rest[0]);
      index += 1;
      continue;
    }
    index += match[0].length;
  }
  return tokens;
}

function tokenizeCss(source) {
  const tokens = [];
  let index = 0;
  let depth = 0;
  while (index < source.length) {
    const rest = source.slice(index);
    let match;
    if ((match = rest.match(/^\/\*[\s\S]*?(?:\*\/|$)/))) {
      pushToken(tokens, 'comment', match[0]);
    } else if (rest[0] === '"' || rest[0] === "'") {
      const end = quotedEnd(source, index, rest[0]);
      pushToken(tokens, 'string', source.slice(index, end));
      index = end;
      continue;
    } else if ((match = rest.match(/^@[\w-]+/))) {
      pushToken(tokens, 'keyword', match[0]);
    } else if ((match = rest.match(/^#[\da-fA-F]{3,8}\b/))) {
      pushToken(tokens, 'number', match[0]);
    } else if ((match = rest.match(/^-?(?:\d*\.)?\d+(?:e[+-]?\d+)?(?:%|[a-z]+)?/i))) {
      pushToken(tokens, 'number', match[0]);
    } else if ((match = rest.match(/^--?[\w-]+(?=\s*:)/))) {
      pushToken(tokens, 'property', match[0]);
    } else if ((match = rest.match(/^[A-Za-z][\w-]*(?=\s*:)/))) {
      pushToken(tokens, 'property', match[0]);
    } else if ((match = rest.match(/^[A-Za-z_-][\w-]*/))) {
      pushToken(tokens, depth ? 'value' : 'selector', match[0]);
    } else if ((match = rest.match(/^\s+/))) {
      pushToken(tokens, 'plain', match[0]);
    } else {
      const char = rest[0];
      if (char === '{') depth += 1;
      if (char === '}') depth = Math.max(0, depth - 1);
      pushToken(tokens, /[{}:;,()]/.test(char) ? 'punctuation' : (/[>+~=]/.test(char) ? 'operator' : 'selector'), char);
      index += 1;
      continue;
    }
    index += match[0].length;
  }
  return tokens;
}

function tokenizeJavascript(source) {
  const tokens = [];
  let index = 0;
  while (index < source.length) {
    const rest = source.slice(index);
    let match;
    if ((match = rest.match(/^\/\/[^\n]*/)) || (match = rest.match(/^\/\*[\s\S]*?(?:\*\/|$)/))) {
      pushToken(tokens, 'comment', match[0]);
    } else if (rest[0] === '"' || rest[0] === "'") {
      const end = quotedEnd(source, index, rest[0]);
      pushToken(tokens, 'string', source.slice(index, end));
      index = end;
      continue;
    } else if (rest[0] === '`') {
      const end = quotedEnd(source, index, '`');
      const template = source.slice(index + 1, Math.max(index + 1, end - 1));
      const htmlTemplate = /\bhtml\s*$/.test(source.slice(0, index));
      pushToken(tokens, 'string', '`');
      (htmlTemplate ? tokenizeHtml(template) : [{ type: 'string', text: template }])
        .forEach(token => pushToken(tokens, token.type, token.text));
      if (end > index + 1 && source[end - 1] === '`') pushToken(tokens, 'string', '`');
      index = end;
      continue;
    } else if ((match = rest.match(/^\b(?:0x[\da-f]+|0b[01]+|(?:\d*\.)?\d+(?:e[+-]?\d+)?)\b/i))) {
      pushToken(tokens, 'number', match[0]);
    } else if ((match = rest.match(/^[A-Za-z_$][\w$]*/))) {
      const word = match[0];
      const after = rest.slice(word.length);
      const type = JS_KEYWORDS.has(word) ? 'keyword'
        : JS_LITERALS.has(word) ? 'literal'
          : /^\s*\(/.test(after) ? 'function' : 'plain';
      pushToken(tokens, type, word);
    } else if ((match = rest.match(/^\s+/))) {
      pushToken(tokens, 'plain', match[0]);
    } else {
      const char = rest[0];
      pushToken(tokens, /[{}()[\],.;]/.test(char) ? 'punctuation' : (/[+\-*\/%=!<>?:|&]/.test(char) ? 'operator' : 'plain'), char);
      index += 1;
      continue;
    }
    index += match[0].length;
  }
  return tokens;
}

function tokenizeHtml(source) {
  const tokens = [];
  let index = 0;
  while (index < source.length) {
    const rest = source.slice(index);
    if (rest.startsWith('<!--')) {
      const end = rest.indexOf('-->');
      const length = end < 0 ? rest.length : end + 3;
      pushToken(tokens, 'comment', rest.slice(0, length));
      index += length;
      continue;
    }
    if (rest[0] !== '<') {
      const next = rest.indexOf('<');
      const length = next < 0 ? rest.length : next;
      pushToken(tokens, 'plain', rest.slice(0, length));
      index += length;
      continue;
    }
    const tagEnd = rest.indexOf('>');
    if (tagEnd < 0) {
      tokenizeTag(rest).forEach(token => pushToken(tokens, token.type, token.text));
      break;
    }
    const tagSource = rest.slice(0, tagEnd + 1);
    tokenizeTag(tagSource).forEach(token => pushToken(tokens, token.type, token.text));
    index += tagSource.length;
    const opening = tagSource.match(/^<\s*(style|script)\b/i)?.[1]?.toLowerCase();
    if (!opening) continue;
    const remaining = source.slice(index);
    const closingMatch = new RegExp(`<\\/\\s*${opening}\\s*>`, 'i').exec(remaining);
    const bodyEnd = closingMatch ? closingMatch.index : remaining.length;
    const body = remaining.slice(0, bodyEnd);
    (opening === 'style' ? tokenizeCss(body) : tokenizeJavascript(body))
      .forEach(token => pushToken(tokens, token.type, token.text));
    index += bodyEnd;
  }
  return tokens;
}

// El highlight se pinta con innerHTML en vez de una lista de vnodes.
//
// Preact reconcilia arrays de vnodes con `key`; si los tokens cambian de
// forma (un typo que fusiona o parte un token en cada keystroke), intenta
// mover nodos que ya no existen y lanza `insertBefore: parameter 1 is not of
// type 'Node'`. Esa excepción abortaba el render del highlight — el textarea
// seguía transparente y lo tecleado quedaba invisible. Serializar a HTML
// evita la reconciliación: cada update reemplaza el bloque completo.
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

function tokensToHtml(tokens) {
  let out = '';
  for (const token of tokens) {
    out += `<span class="au-syntax-token au-syntax-${escapeHtml(token.type)}">${escapeHtml(token.text)}</span>`;
  }
  return out + '\n';
}

export function tokenizeSyntax(source, language = 'javascript') {
  const value = String(source ?? '');
  if (language === 'css') return tokenizeCss(value);
  if (language === 'html' || language === 'htm') return tokenizeHtml(value);
  return tokenizeJavascript(value);
}

export function SyntaxEditor({
  value = '', language = 'javascript', onInput, onChange, onKeyDown,
  placeholder = '', disabled = false, title = '', ariaLabel = 'Editor de código', class: className = '',
  lineNumbers = false, wrap = false, autoIndent = false,
  focusLine = 0, focusToken = 0,
}) {
  const highlightRef = useRef(null);
  const gutterRef = useRef(null);
  const textareaRef = useRef(null);
  // El textarea pinta con `color: transparent`: quien muestra el texto es el
  // <pre class="au-syntax-editor-highlight">, generado a partir de esta prop
  // `value`. Si el editor dependía SOLO de esa prop, cualquier padre que
  // tarde (o no) en reflejar el input dejaba el highlight congelado: lo
  // tecleado era invisible (letra transparente sobre el mismo fondo). Eso se
  // veía como "letra negra sobre fondo negro" / "editor bloqueado".
  //
  // Ahora el editor es semi-controlado: mantiene un espejo interno del valor
  // que se actualiza en el mismo keystroke que el highlight, y sigue
  // notificando al padre por onInput/onChange. Cuando el padre SÍ refleja el
  // cambio, el espejo se sincroniza por la prop (no pelea).
  const [mirror, setMirror] = useState(value);
  const lastPropRef = useRef(value);
  useEffect(() => {
    if (value !== lastPropRef.current) {
      lastPropRef.current = value;
      setMirror(value);
    }
  }, [value]);
  const shown = mirror === value ? value : mirror;
  const tokens = tokenizeSyntax(shown, language);
  const lineCount = lineNumbers ? String(shown || '').split('\n').length : 0;

  function handleInput(event) {
    const next = event.currentTarget.value;
    setMirror(next);
    lastPropRef.current = value;
    onInput?.(event);
  }

  function syncScroll(event) {
    const layer = highlightRef.current;
    if (layer) {
      layer.scrollTop = event.currentTarget.scrollTop;
      layer.scrollLeft = event.currentTarget.scrollLeft;
    }
    const gutter = gutterRef.current;
    if (gutter) gutter.scrollTop = event.currentTarget.scrollTop;
  }

  function handleKeyDown(event) {
    onKeyDown?.(event);
    if (event.defaultPrevented) return;
    const editor = event.currentTarget;
    // Tab / Shift+Tab: indentar o desindentar (opt-in via autoIndent)
    if (event.key === 'Tab' && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      const start = editor.selectionStart;
      const end = editor.selectionEnd;
      if (autoIndent && event.shiftKey) {
        const lineStart = editor.value.lastIndexOf('\n', start - 1) + 1;
        const lead = editor.value.slice(lineStart).match(/^ {1,2}/);
        if (lead) {
          editor.setRangeText('', lineStart, lineStart + lead[0].length, 'preserve');
          editor.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
        }
      } else {
        const insertion = '  ';
        editor.setRangeText(insertion, start, end, 'end');
        editor.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: insertion }));
      }
      return;
    }
    // Enter: auto-indent (opt-in)
    if (event.key === 'Enter' && autoIndent && !event.shiftKey) {
      const pos = editor.selectionStart;
      const lineStart = editor.value.lastIndexOf('\n', pos - 1) + 1;
      const before = editor.value.slice(lineStart, pos);
      const indent = (before.match(/^[ \t]*/) || [''])[0];
      const extra = /[{[(]\s*$/.test(before) ? '  ' : '';
      if (indent || extra) {
        event.preventDefault();
        const insertion = '\n' + indent + extra;
        editor.setRangeText(insertion, pos, editor.selectionEnd, 'end');
        editor.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertLineBreak', data: '\n' }));
      }
    }
  }

  // Auto-descubridor: salta y selecciona la línea de la definición real sin
  // que el usuario tenga que buscarla a mano. `focusToken` cambia en cada
  // pedido (aunque sea la misma línea de nuevo) para re-disparar el efecto.
  useEffect(() => {
    if (!focusLine) return;
    const editor = textareaRef.current;
    if (!editor) return;
    const lines = shown.split('\n');
    const lineIndex = Math.max(0, Math.min(focusLine - 1, lines.length - 1));
    let offset = 0;
    for (let i = 0; i < lineIndex; i += 1) offset += lines[i].length + 1;
    const lineLength = lines[lineIndex]?.length || 0;
    editor.focus({ preventScroll: true });
    editor.setSelectionRange(offset, offset + lineLength);
    const lineHeight = editor.scrollHeight / Math.max(1, lines.length);
    const target = Math.max(0, lineHeight * lineIndex - editor.clientHeight / 2);
    editor.scrollTop = target;
    if (highlightRef.current) highlightRef.current.scrollTop = target;
    if (gutterRef.current) gutterRef.current.scrollTop = target;
  }, [focusToken]);

  return html`
    <div class=${`au-syntax-editor ${className}`.trim() + (lineNumbers ? ' has-gutter' : '') + (wrap ? ' is-wrap' : '')} data-language=${language}>
      ${lineNumbers && html`
        <div ref=${gutterRef} class="au-syntax-gutter" aria-hidden="true">
          ${Array.from({ length: lineCount }, (_, i) => html`<span key=${i}>${i + 1}</span>`)}
        </div>
      `}
      <div class="au-syntax-editor-layers">
        <pre ref=${highlightRef} class="au-syntax-editor-highlight" aria-hidden="true"><code dangerouslySetInnerHTML=${{ __html: tokensToHtml(tokens) }}></code></pre>
        <textarea
          ref=${textareaRef}
          class="au-syntax-editor-input"
          value=${shown}
          onInput=${handleInput}
          onChange=${onChange}
          onKeyDown=${handleKeyDown}
          onScroll=${syncScroll}
          placeholder=${placeholder}
          disabled=${disabled}
          title=${title}
          aria-label=${ariaLabel}
          autocomplete="off"
          autocapitalize="off"
          autocorrect="off"
          spellcheck="false"
          data-gramm="false"
          data-gramm_editor="false"
          wrap=${wrap ? 'soft' : 'off'}
        ></textarea>
      </div>
    </div>
  `;
}
