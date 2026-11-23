// Run: node --experimental-strip-types app/ui/src/modules/ai-chat/scripts/canvas/canvasRenderMemo.test.ts
import assert from 'node:assert/strict';
import { sameCanvasRenderInputs } from './canvasRenderMemo.ts';
const noop = () => {};
const canvas = { folder: '.vesper/canvas/example', files: [], notes: [], versions: [] };
const live = {
  picker: false, canvas, focus: null, request: null, canvases: [], versionFiles: {},
  activity: null, critiquing: false, wish: [], output: [], open: true, notes: [],
  instruct: noop, edit: noop, take: noop,
};
const callbacks = { onWide: noop, onClose: noop, onSendToNote: noop, onComposerDraft: noop };
const liveRef = { current: live };
const prev = { live, liveRef, wide: false, composerDocked: true, ...callbacks };
assert.equal(sameCanvasRenderInputs(prev as any, prev as any), true);
const newHooks = { ...live, instruct: () => {}, edit: () => {}, take: () => {}, notes: [] };
assert.equal(sameCanvasRenderInputs(prev as any, { ...prev, live: newHooks } as any), true,
  'callbacks reconstructed during typing must not repaint the canvas');
assert.equal(sameCanvasRenderInputs(prev as any, { ...prev, live: { ...newHooks, canvas: { ...canvas } } } as any), false,
  'editing canvas files must repaint');
assert.equal(sameCanvasRenderInputs(prev as any, { ...prev, live: { ...newHooks, request: { id: 'look', action: 'look' } } } as any), false,
  'agent requests must repaint');
assert.equal(sameCanvasRenderInputs(prev as any, { ...prev, live: { ...newHooks, notes: [{ id: 'n1' }] } } as any), false,
  'a newly visible margin note must repaint');
assert.equal(sameCanvasRenderInputs(prev as any, { ...prev, onClose: () => {} } as any), false,
  'changed external handlers cannot be ignored');
console.log('canvas selective rendering comparator ok');
