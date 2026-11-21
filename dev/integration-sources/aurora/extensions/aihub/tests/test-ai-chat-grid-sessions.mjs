import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');

const deck = read('ui/components/ai-chat/AuroraSessionDeck.js');
const view = read('ui/modules/ai-chat/view/ai-chat.js');
const css = read('ui/components/ai-chat/aurora-grid-sessions.css');
const bridge = read('extensions/aihub/aurora-bridge.js');

assert.match(deck, /overviewFocusId = null/);
assert.match(deck, /onOverviewFocusChange\?\.\(null\)/,
  'minimizar debe limpiar sólo el foco interno');
assert.doesNotMatch(deck, /pane-label[\s\S]{0,300}onModeChange\?\.\('focus'\)/,
  'abrir un pane no debe abandonar GridSessions');
assert.match(deck, /sessions\.map\(session => \{/,
  'los mismos panes deben permanecer montados en panorama y foco');

assert.match(view, /cloudViewBeforeGridRef\.current = \{ expanded: cloudExpanded, hidden: cloudHidden \}/,
  'GridSessions debe recordar la vista anterior');
assert.match(view, /setCloudExpanded\(previous\.expanded\)[\s\S]*setCloudHidden\(previous\.hidden\)/,
  'al salir debe restaurar Mini, Oculto o Full');
assert.match(view, /interactive: !cloudZoomPreview && \(cloudDeckMode === 'overview'[\s\S]*cloudGridFocusId[\s\S]*session\.id/,
  'sólo el pane enfocado puede recibir puntero en el grid, y zoom preview debe desactivar interacción');
assert.match(view, /presentation: cloudDeckMode === 'overview'[\s\S]*sessionPresentations/,
  'cada pane debe publicar si muestra el sitio o Aurora Chat');
assert.match(view, /occluded: cloudDeckMode === 'overview'[\s\S]*cloudGridFocusId/,
  'las sesiones detrás de una ventana deben conservarse vivas sin atravesarla');
assert.match(view, /p\.zoom, p\.presentation, p\.occluded/,
  'zoom, presentación y oclusión deben formar parte de la firma de sincronización');
assert.match(deck, /renderAuroraPane/);
assert.match(deck, /aurora-session-deck__pane-open-surface[\s\S]*selectFromDeck\(session\.id, session\)/,
  'toda la superficie del pane debe poder abrir su ventana');
assert.match(deck, /if \(focused\) setGridMaximized\(value => !value\)/,
  'el control cuadrado debe alternar maximizar y restaurar');
assert.match(css, /has-grid-focus\.is-grid-maximized[\s\S]*inset:\s*4px/,
  'la ventana maximizada debe ocupar toda el área útil del grid');
assert.match(css, /slot:hover\s*>\s*\.aurora-session-deck__pane[\s\S]*border-color:\s*var\(--aurora-accent/,
  'hover debe distinguir el pane usando el tema de Aurora');
assert.match(bridge, /coveredByAurora[\s\S]*__auroraPresentationRequested/,
  'el host debe conservar vivo el iframe debajo de Aurora Chat');
assert.match(bridge, /coveredByGridWindow[\s\S]*__auroraOccludedRequested/,
  'el host debe recortar sólo visualmente los panes detrás de la ventana');

assert.match(css, /grid-template-columns: repeat\(4, minmax\(0, 1fr\)\)/,
  'el panorama debe conservar dieciséis ranuras en cuatro columnas');
assert.match(css, /aurora-session-deck__slot[\s\S]*aspect-ratio:\s*1/,
  'cada ranura del panorama debe ser cuadrada');
assert.match(css, /grid-template-columns:\s*minmax\(0, 1fr\)/,
  'Web y Aurora Chat deben compartir una única columna sin franjas negras');
assert.match(css, /slot\.is-grid-source[\s\S]*position:\s*static/,
  'la ranura original debe conservar su lugar al elevar una ventana');
assert.match(css, /pane\.is-grid-focused[\s\S]*position:\s*absolute/,
  'el foco debe ser una ventana flotante sobre el grid estable');
assert.doesNotMatch(css, /is-grid-rail/,
  'el foco no debe reconstruir el panorama como rieles laterales');
assert.doesNotMatch(css, /aurora-session-deck__pane\s*\{[^}]*display:\s*none/,
  'GridSessions nunca debe desmontar u ocultar panes completos');

console.log('OK — GridSessions: panorama, foco reversible y panes persistentes');
