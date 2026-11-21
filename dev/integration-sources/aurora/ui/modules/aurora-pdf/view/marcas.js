// Pi devuelve el MISMO texto con ** alrededor de las frases marcadas. Para
// poder pintar esas marcas encima del PDF hay que saber a qué caracteres del
// texto ORIGINAL corresponden -- y el texto que vuelve puede diferir en
// espacios/saltos aunque el contenido sea idéntico (por eso la verificación
// del backend normaliza). Este módulo hace esa alineación de forma
// determinista: dos punteros que avanzan sólo sobre caracteres no-espacio.

const esEspacio = (c) => /\s/.test(c);

/**
 * Devuelve los rangos [inicio, fin) del texto ORIGINAL que Pi marcó.
 * Si la alineación se rompe (el modelo alteró el texto), devuelve [] en vez
 * de rangos inventados: mejor no marcar nada que marcar lo que no es.
 */
export function rangosMarcados(original, marcado) {
  const rangos = [];
  let i = 0;           // puntero sobre `original`
  let j = 0;           // puntero sobre `marcado`
  let dentro = false;
  let inicio = 0;

  while (j < marcado.length) {
    if (marcado[j] === '*' && marcado[j + 1] === '*') {
      if (dentro) {
        if (i > inicio) rangos.push([inicio, i]);
        dentro = false;
      } else {
        // Un ** justo antes de espacios debe abrir en el primer carácter real.
        let k = i;
        while (k < original.length && esEspacio(original[k])) k++;
        inicio = k;
        dentro = true;
      }
      j += 2;
      continue;
    }

    const cm = marcado[j];
    const co = original[i];

    if (co === undefined) break;

    if (cm === co) { i++; j++; continue; }
    // Diferencias de espaciado no rompen la alineación: se saltan de a uno.
    if (esEspacio(cm)) { j++; continue; }
    if (esEspacio(co)) { i++; continue; }

    // Un carácter real distinto = el modelo alteró el texto. Abortar.
    return [];
  }

  if (dentro && i > inicio) rangos.push([inicio, i]);
  return fusionar(rangos);
}

function fusionar(rangos) {
  const ordenados = [...rangos].sort((a, b) => a[0] - b[0]);
  const salida = [];
  for (const [ini, fin] of ordenados) {
    const ultimo = salida[salida.length - 1];
    if (ultimo && ini <= ultimo[1]) ultimo[1] = Math.max(ultimo[1], fin);
    else salida.push([ini, fin]);
  }
  return salida;
}

/**
 * Parte el texto de un item del PDF en tramos {texto, marcado}, según los
 * rangos globales de la página. `desde` es el offset del item dentro del
 * texto completo de la página.
 */
export function tramosDeItem(texto, desde, rangos) {
  const hasta = desde + texto.length;
  const propios = rangos
    .filter(([ini, fin]) => fin > desde && ini < hasta)
    .map(([ini, fin]) => [Math.max(ini, desde) - desde, Math.min(fin, hasta) - desde]);
  if (!propios.length) return [{ texto, marcado: false }];

  const tramos = [];
  let cursor = 0;
  for (const [ini, fin] of propios) {
    if (ini > cursor) tramos.push({ texto: texto.slice(cursor, ini), marcado: false });
    tramos.push({ texto: texto.slice(ini, fin), marcado: true });
    cursor = fin;
  }
  if (cursor < texto.length) tramos.push({ texto: texto.slice(cursor), marcado: false });
  return tramos;
}
