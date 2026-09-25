import assert from 'node:assert/strict';
import { nativePreferences } from '../../pi/aurora-preferences.ts';

const values: Record<string, unknown> = {
  MermaidRenderingMode: 'streaming',
  ShowCacheMissNotices: false,
  ShowImages: true,
  ImageWidthCells: 60,
  EditorPaddingX: 0,
  OutputPad: 1,
  AutocompleteMaxVisible: 5,
};
let flushed = 0;
const settings = new Proxy({
  getWarnings: () => ({ anthropicExtraUsage: true }),
  setWarnings: () => {},
  flush: async () => { flushed += 1; },
}, {
  get(target, property: string) {
    if (property in target) return (target as any)[property];
    if (property.startsWith('get')) return () => values[property.slice(3)];
    if (property.startsWith('set')) return (value: unknown) => { values[property.slice(3)] = value; };
  },
});

const options = await nativePreferences(settings);
for (const id of ['mermaid-rendering', 'cache-miss-notices', 'show-images', 'image-width-cells',
  'editor-padding', 'output-padding', 'autocomplete-max-visible']) {
  assert(options.some(option => option.id === id), `missing ${id}`);
}
await nativePreferences(settings, { id: 'mermaid-rendering', value: 'final' });
await nativePreferences(settings, { id: 'image-width-cells', value: '120' });
assert.equal(values.MermaidRenderingMode, 'final');
assert.equal(values.ImageWidthCells, 120);
assert.equal(flushed, 2);
await assert.rejects(nativePreferences(settings, { id: 'image-width-cells', value: '121' }), /Valor no admitido/);
await assert.rejects(nativePreferences(settings, { id: 'unknown', value: 'true' }), /Configuración desconocida/);
console.log('PI_NATIVE_PREFERENCES_OK');
