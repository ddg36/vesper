// The UI Studio's gallery: every `demo.tsx` under ui/components/ (but
// _shared) and ui/src/modules/ — a new component with a demo shows up by
// itself — and every blueprint (ui/blueprints/*.json). Relative globs: the
// `/ui` alias does not apply to them.

const found = import.meta.glob<{ Demo?: any }>(
  ['../../../../components/**/demo.tsx', '../../**/demo.tsx', '!**/_shared/**'],
  { eager: true },
);

const pascal = (s: string) => s.split(/[-_]/).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join('');

/** `/ui/components/basics/slider/demo.tsx` → basics · Slider;
 *  `/ui/components/complex/backgrounds/castle/demo.tsx` → backgrounds · Castle;
 *  `/ui/src/modules/settings/view/appearance/demo.tsx` → settings · Appearance. */
function place(path: string) {
  const parts = path.split('/');
  const folder = parts[parts.length - 2];
  const group = path.startsWith('/ui/src/modules/') ? parts[4] : parts[3] === 'complex' ? parts[4] : parts[3];
  return { group, name: pascal(folder) };
}

const normal = (key: string) => '/ui/' + key.replace(/^(\.\.\/)+/, '').replace(/^(?!components\/|src\/)/, 'src/modules/');

export const entries = Object.entries(found)
  .filter(([, mod]) => typeof mod.Demo === 'function')
  .map(([key, mod]) => { const path = normal(key); return { path, Demo: mod.Demo, ...place(path) }; })
  .sort((a, b) => a.name.localeCompare(b.name));

// The shared layers first, then blueprints, then every module with demos.
const FIXED = ['basics', 'ornaments', 'backgrounds', 'skins', 'blueprints'];
export const groups = [...FIXED, ...[...new Set(entries.map(e => e.group))].filter(g => !FIXED.includes(g)).sort()];
export const groupLabel = pascal;

export interface BlueprintEntry { name: string; title?: string; about?: string; page?: string; edits: { file: string }[] }

const load = (list: Record<string, BlueprintEntry>) => Object.entries(list)
  .filter(([path]) => !path.endsWith('.revert.json'))
  .map(([path, bp]) => ({ ...bp, name: path.split('/').pop()!.replace(/\.json$/, '') }))
  .sort((a, b) => a.name.localeCompare(b.name));

export const blueprintList = load(import.meta.glob<BlueprintEntry>('../../../../blueprints/*.json', { eager: true, import: 'default' }));
export const appliedList = load(import.meta.glob<BlueprintEntry>('../../../../blueprints/applied/*.json', { eager: true, import: 'default' }));
