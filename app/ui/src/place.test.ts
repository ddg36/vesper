import assert from 'node:assert/strict';

const store = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, String(v)); } }; };
const device = store();
let n = 0;
/** A fresh copy of place.ts as a surface loads it: its address, framed or not, its window's storage. */
async function open(search: string, framed: boolean, session = store()) {
  const w: any = {};
  w.self = w;
  w.top = framed ? {} : w;
  Object.assign(globalThis, { location: { search }, window: w });
  Object.defineProperty(globalThis, 'sessionStorage', { value: session, configurable: true });
  Object.defineProperty(globalThis, 'localStorage', { value: device, configurable: true });
  return { place: await import(`./place.ts?surface-${n++}`), session };
}

const a = await open('', false);
assert.equal(a.place.recall('tab', 'ai-chat'), 'ai-chat', 'nothing yet: the default');
a.place.remember('tab', 'music');
assert.equal(a.place.recall('tab', 'ai-chat'), 'music');

const b = await open('', false);
assert.equal(b.place.recall('tab', 'ai-chat'), 'music', 'a new window starts where the last one was');
b.place.remember('tab', 'wiki');

const aAgain = await open('', false, a.session);
assert.equal(aAgain.place.recall('tab', 'ai-chat'), 'music', 'window A reloaded is where A was, not where B went');

const panel = await open('?surface=sidebar', true);
assert.equal(panel.place.surface, 'sidebar');
assert.equal(panel.place.recall('tab', 'ai-chat'), 'ai-chat', 'a side panel does not start from the app');
panel.place.remember('tab', 'scratchpad');
assert.equal(panel.place.recall('tab', 'ai-chat'), 'scratchpad', 'a named surface remembers even inside a frame');
assert.equal((await open('', false)).place.recall('tab', 'ai-chat'), 'wiki', 'and the app never sees it');

const preview = await open('?bp=x', true, a.session);
preview.place.remember('tab', 'stats');
assert.equal(preview.place.recall('tab', 'ai-chat'), 'ai-chat', 'an unnamed frame remembers nothing');
assert.equal((await open('', false, a.session)).place.recall('tab', 'ai-chat'), 'music', 'a preview inside window A did not move it');

a.place.remember('ratio', 'wide');
assert.equal(a.place.recall('ratio', 0.5, (v: unknown) => typeof v === 'number'), 0.5, 'a value a newer vesper does not understand is refused');

assert.equal((await open('?surface=<x>', false)).place.surface, 'x', 'the surface name is cleaned');

const blocked = await open('', false);
Object.defineProperty(globalThis, 'sessionStorage', { get() { throw new Error('blocked'); }, configurable: true });
Object.defineProperty(globalThis, 'localStorage', { get() { throw new Error('blocked'); }, configurable: true });
assert.equal(blocked.place.recall('tab', 'ai-chat'), 'ai-chat', 'blocked storage: the default');
blocked.place.remember('tab', 'music');
