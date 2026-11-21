// Modo split: si el panel vecino al chat es un módulo Aurora con acciones IA
// registradas, esta nota se antepone al turno para que la IA lo opere con las
// tools restringidas de Duo, sin buscar botones en el DOM ni apuntar a otra
// vista que no sea el compañero visible.
// ponytail: nota corta cada turno; si crece, cachear por companion id.
export function duoCompanionNote({ splitOn, panes, describe } = {}) {
  if (!splitOn || typeof describe !== 'function') return '';
  const { a, b } = panes || {};
  const sibling = a === 'aiChat' ? b : b === 'aiChat' ? a : null;
  if (!sibling || sibling === 'aiChat') return '';
  const vista = describe(sibling);
  if (!vista || !vista.active) return '';
  const acciones = Object.entries(vista.actions || {})
    .map(([id, act]) => `${id}${act.readOnly ? '' : '*'} (${act.description || 's/desc'})`)
    .join('; ');
  return `[Aurora Duo] Panel companero: modulo "${sibling}"${vista.description ? ` — ${vista.description}` : ''}. `
    + 'Operalo sin DOM con aurora_duo_companion_describe y aurora_duo_companion_invoke. '
    + `Acciones (*=escribe): ${acciones || 'ninguna'}.`;
}
