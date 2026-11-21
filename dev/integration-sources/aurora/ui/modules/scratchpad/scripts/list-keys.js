// Teclas del modelo de filas para el textarea único de un bloque de notas.
// Puras y sin DOM -> testeables (ver deml/tests/test-scratchpad-list-keys.mjs).

export const LIST_INDENT = '  ';

// block.text es un prop cerrado en el ultimo render de esa fila -- con
// tipeo rapido el commit de Preact para la tecla anterior puede no haber
// aterrizado todavia cuando llega la siguiente, y toStorageText() termina
// comparando contra una version vieja (con contenido repetitivo, el diff
// por prefijo/sufijo elige mal el corte: un salto duro se guarda como
// suave o al reves). Este mapa guarda el ULTIMO storage realmente escrito
// por bloque, actualizado en el mismo tick de cada tecla -- ver
// components/scratchpad/index.js (commitEditable, handleTextInput).
//
// El undo/redo estructural (notas.js: deshacer/rehacer) restaura
// block.text directo desde un snapshot viejo, SIN pasar por estos mismos
// puntos -- si no se invalida este cache ahi, queda mas NUEVO que el
// dato recien restaurado (al reves del caso normal) y el proximo edit
// vuelve a comparar contra la base equivocada. deshacer()/rehacer() llaman
// invalidateLiveBlockText() despues de restaurar.
const liveBlockText = new Map();

export function currentBlockText(block) {
  return liveBlockText.has(block.id) ? liveBlockText.get(block.id) : String(block.text || '');
}

export function setLiveBlockText(blockId, text) {
  liveBlockText.set(blockId, text);
}

export function invalidateLiveBlockText(blockId = null) {
  if (blockId == null) liveBlockText.clear();
  else liveBlockText.delete(blockId);
}
export const LIST_SOFT_BREAK = ' ';

// Tab / Shift+Tab sobre las líneas que toca la selección [selStart, selEnd].
// Devuelve el nuevo value y dónde queda la selección.
export function applyBlockIndent(value, selStart, selEnd, outdent) {
  const from = value.lastIndexOf('\n', selStart - 1) + 1;
  let to = value.indexOf('\n', selEnd);
  if (to < 0) to = value.length;
  const lines = value.slice(from, to).split('\n');
  let firstDelta = 0;
  let totalDelta = 0;
  const out = lines.map((ln, i) => {
    if (outdent) {
      const cut = (ln.match(/^( {1,2}|\t)/) || [''])[0].length;
      if (i === 0) firstDelta = -cut;
      totalDelta -= cut;
      return ln.slice(cut);
    }
    if (i === 0) firstDelta = LIST_INDENT.length;
    totalDelta += LIST_INDENT.length;
    return LIST_INDENT + ln;
  });
  const next = value.slice(0, from) + out.join('\n') + value.slice(to);
  return {
    value: next,
    start: Math.max(from, selStart + firstDelta),
    end: Math.max(from, selEnd + totalDelta),
  };
}

// Inserta un separador en el caret: '\n' (fila nueva) o LIST_SOFT_BREAK
// (salto suave dentro de la fila).
export function insertAtCaret(value, selStart, selEnd, ch) {
  return {
    value: value.slice(0, selStart) + ch + value.slice(selEnd),
    caret: selStart + ch.length,
  };
}

// U+2028 no se ve como salto de línea dentro de un <textarea> (el navegador
// sólo reconoce "\n"/"\r\n") -- por eso Shift+Enter se mostraba como un
// espacio invisible en vez de partir la línea. displayText() es lo único que
// va al DOM (textarea.value / el atributo value=); toStorageText() reconstruye
// el valor real a partir de lo que el usuario tipeó, preservando los saltos
// suaves que ya existían fuera de la zona editada.
export function displayText(storageText) {
  return String(storageText || '').replace(/\u2028/g, '\n');
}

export function toStorageText(newDisplayText, previousStorageText) {
  const prevStorage = String(previousStorageText || '');
  const oldDisplay = displayText(prevStorage);
  const next = String(newDisplayText || '');
  let start = 0;
  const maxStart = Math.min(oldDisplay.length, next.length);
  while (start < maxStart && oldDisplay[start] === next[start]) start++;
  let oldEnd = oldDisplay.length;
  let nextEnd = next.length;
  while (oldEnd > start && nextEnd > start && oldDisplay[oldEnd - 1] === next[nextEnd - 1]) {
    oldEnd--;
    nextEnd--;
  }
  // displayText() es una sustitución 1 a 1 (misma longitud, mismos índices) --
  // el prefijo/sufijo sin tocar por la edición se toma tal cual del storage
  // viejo (saltos suaves intactos); sólo lo nuevo tipeado/pegado en el medio
  // se agrega literal (un "\n" pegado ahí es una fila nueva de verdad).
  return prevStorage.slice(0, start) + next.slice(start, nextEnd) + prevStorage.slice(oldEnd);
}

// Índice de item (separado por "\n") donde cae un offset del textarea.
export function itemIndexAt(value, offset) {
  return value.slice(0, offset).split('\n').length - 1;
}

// Offsets [start, end) del item `index` (separado por "\n"). `end` incluye el
// "\n" final si existe -> seleccionar la fila por el numeral y borrar quita la
// fila entera, no deja un renglón vacío.
export function lineSpan(text, index) {
  const s = String(text || '');
  let start = 0;
  for (let i = 0; i < index; i++) {
    const nl = s.indexOf('\n', start);
    if (nl < 0) { start = s.length; break; }
    start = nl + 1;
  }
  const nl = s.indexOf('\n', start);
  return { start, end: nl < 0 ? s.length : nl + 1 };
}

// Offsets que cubren los items entre `a` y `b` (en cualquier orden).
export function lineRangeSpan(text, a, b) {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  return { start: lineSpan(text, lo).start, end: lineSpan(text, hi).end };
}

// Splice de los arrays paralelos de una tarea (checkedItems / todoNotes) para
// que sigan alineados con los items cuando Enter parte uno o Backspace fusiona.
// Devuelve un patch parcial ({checkedItems?, todoNotes?}) o undefined.
export function spliceTodoArrays(block, at, deleteCount, insertCount) {
  const patch = {};
  for (const key of ['checkedItems', 'todoNotes']) {
    if (!Array.isArray(block[key])) continue;
    const arr = [...block[key]];
    const fill = key === 'checkedItems' ? false : '';
    while (arr.length < at) arr.push(fill);
    arr.splice(at, deleteCount, ...Array(insertCount).fill(fill));
    patch[key] = arr;
  }
  return Object.keys(patch).length ? patch : undefined;
}
