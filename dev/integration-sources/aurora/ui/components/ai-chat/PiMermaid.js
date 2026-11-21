// Render ligero y seguro para los flowcharts Mermaid que Pi muestra en su TUI.
// Devuelve SVG estático: no ejecuta directivas, HTML ni scripts del diagrama.
const xml = value => String(value ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function token(raw) {
  const value = String(raw || '').trim();
  const match = value.match(/^([\w.-]+)(?:\[([^\]]+)\]|\(([^)]+)\)|\{([^}]+)\})?$/);
  if (!match) return null;
  return {
    id: match[1],
    label: match[2] || match[3] || match[4] || match[1],
    shape: match[4] ? 'diamond' : match[3] ? 'round' : 'box',
  };
}

function sourceHash(source) {
  let hash = 2166136261;
  for (const char of source) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return (hash >>> 0).toString(36);
}

export function renderPiMermaid(source) {
  const lines = String(source || '').split(/\r?\n/);
  const header = lines.shift()?.trim().match(/^(?:graph|flowchart)\s+(TD|TB|BT|LR|RL)\b/i);
  if (!header) return '';

  const direction = header[1].toUpperCase();
  const nodes = new Map();
  const edges = [];
  const remember = item => {
    if (!item) return null;
    const previous = nodes.get(item.id);
    if (!previous || previous.label === previous.id) nodes.set(item.id, item);
    return item.id;
  };

  for (const input of lines) {
    const line = input.trim().replace(/;$/, '');
    if (!line || line.startsWith('%%') || /^(?:classDef|class|style|linkStyle)\b/.test(line)) continue;
    const edge = line.match(/^(.+?)\s*(-->|---|-\.->|==>)\s*(?:\|([^|]*)\|\s*)?(.+)$/);
    if (edge) {
      const from = remember(token(edge[1]));
      const to = remember(token(edge[4]));
      if (from && to) edges.push({ from, to, label: edge[3] || '', dashed: edge[2].includes('.') });
      continue;
    }
    remember(token(line));
  }
  if (!nodes.size || !edges.length || nodes.size > 40) return '';

  const horizontal = direction === 'LR' || direction === 'RL';
  const reverse = direction === 'BT' || direction === 'RL';
  const ordered = [...nodes.values()];
  if (reverse) ordered.reverse();
  const cellW = 172, cellH = 76, margin = 28;
  const width = horizontal ? margin * 2 + cellW * ordered.length : 420;
  const height = horizontal ? 132 : margin * 2 + cellH * ordered.length;
  const positions = new Map(ordered.map((item, index) => [item.id, horizontal
    ? { x: margin + index * cellW + cellW / 2, y: height / 2 }
    : { x: width / 2, y: margin + index * cellH + cellH / 2 }]));
  const marker = `pi-mermaid-arrow-${sourceHash(source)}`;

  const edgeSvg = edges.map(edge => {
    const a = positions.get(edge.from), b = positions.get(edge.to);
    if (!a || !b) return '';
    const x1 = horizontal ? a.x + Math.sign(b.x - a.x) * 58 : a.x;
    const y1 = horizontal ? a.y : a.y + Math.sign(b.y - a.y) * 22;
    const x2 = horizontal ? b.x - Math.sign(b.x - a.x) * 64 : b.x;
    const y2 = horizontal ? b.y : b.y - Math.sign(b.y - a.y) * 28;
    return `<g class=""><line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"` +
      `${edge.dashed ? ' stroke-dasharray="5 4"' : ''} marker-end="url(#${marker})"/>` +
      (edge.label ? `<text x="${(x1 + x2) / 2}" y="${(y1 + y2) / 2 - 6}">${xml(edge.label)}</text>` : '') +
      '</g>';
  }).join('');

  const nodeSvg = ordered.map(item => {
    const p = positions.get(item.id);
    const shape = item.shape === 'diamond'
      ? `<polygon points="${p.x},${p.y - 28} ${p.x + 66},${p.y} ${p.x},${p.y + 28} ${p.x - 66},${p.y}"/>`
      : `<rect x="${p.x - 64}" y="${p.y - 24}" width="128" height="48" rx="${item.shape === 'round' ? 24 : 8}"/>`;
    const label = item.label.length > 28 ? `${item.label.slice(0, 27)}…` : item.label;
    return `<g class="">${shape}<text x="${p.x}" y="${p.y + 4}">${xml(label)}</text></g>`;
  }).join('');

  return `<div class="" role="img" aria-label="Diagrama Mermaid">` +
    `<svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid meet">` +
    `<defs><marker id="${marker}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z"/></marker></defs>` +
    edgeSvg + nodeSvg + '</svg></div>';
}
