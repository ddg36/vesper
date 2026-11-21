// The UI Studio's gallery: every `demo.tsx` under ui/components/ (but _shared) — a new component with a demo
// shows up by itself — and every blueprint (ui/blueprints/*.json). A module holds no demos: a demo is a visual,
// and visuals live in components (basics, complex, demo_uistudio for the hand-made ones, demo_constructor for
// what the Constructor builds). Relative glob: the `/ui` alias does not apply to it.
import { useEffect, useState } from 'preact/hooks';

const found = import.meta.glob<{ Demo?: any }>(
  ['../../../../components/**/demo.tsx', '!**/_shared/**'],
  { eager: true },
);

const pascal = (s: string) => s.split(/[-_]/).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join('');

/** `/ui/components/basics/slider/demo.tsx` → basics · Slider;
 *  `/ui/components/complex/backgrounds/castle/demo.tsx` → backgrounds · Castle;
 *  `/ui/components/demo_uistudio/ai-chat-chat/demo.tsx` → demo_uistudio · AiChatChat. */
function place(path: string) {
  const parts = path.split('/');
  const folder = parts[parts.length - 2];
  const group = parts[3] === 'complex' ? parts[4] : parts[3];
  return { group, name: pascal(folder) };
}

const normal = (key: string) => '/ui/' + key.replace(/^(\.\.\/)+/, '');

export const entries = Object.entries(found)
  .filter(([, mod]) => typeof mod.Demo === 'function')
  .map(([key, mod]) => { const path = normal(key); return { path, Demo: mod.Demo, ...place(path) }; })
  .sort((a, b) => a.name.localeCompare(b.name));

// The shared layers first, then blueprints, then every module with demos.
const FIXED = ['basics', 'ornaments', 'backgrounds', 'skins', 'demo_uistudio', 'demo_constructor', 'blueprints'];
export const groups = [...FIXED, ...[...new Set(entries.map(e => e.group))].filter(g => !FIXED.includes(g)).sort()];
const LABELS: Record<string, string> = { demo_uistudio: 'Hand-made', demo_constructor: 'Constructor' };
export const groupLabel = (group: string) => LABELS[group] ?? pascal(group);

export interface BlueprintEntry { name: string; title?: string; about?: string; page: string; files: string[]; edits: number }
export interface BlueprintLists { drafts: BlueprintEntry[]; applied: BlueprintEntry[] }

// Blueprints are asked of the dev server, never imported: a module that
// imported them would reload the Studio page each time the Code tool writes
// one. The plugin says when one is written, applied or removed.
let lists: BlueprintLists = { drafts: [], applied: [] };
const watchers = new Set<(l: BlueprintLists) => void>();
export function refreshBlueprints() {
  return fetch('/__blueprints/list', { method: 'POST' }).then(r => r.json()).then((l: BlueprintLists) => {
    lists = { drafts: l.drafts ?? [], applied: l.applied ?? [] };
    watchers.forEach(w => w(lists));
  }, () => {});
}
export function useBlueprints(): BlueprintLists {
  const [now, setNow] = useState(lists);
  useEffect(() => { watchers.add(setNow); refreshBlueprints(); return () => { watchers.delete(setNow); }; }, []);
  return now;
}
if (import.meta.hot) import.meta.hot.on('vesper:blueprint', () => { refreshBlueprints(); });
