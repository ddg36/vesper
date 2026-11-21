// What a preview shows, read from Preact's own tree: in dev every element
// carries where its JSX was written (`__source`, from the JSX dev
// transform), so a click on the page can open that line, and the preview
// has a tree of real components. Preact's internals are dev-only and
// unofficial (`__k` children, `__e` DOM): a newer Preact may rename them,
// and then the tree comes back empty, never wrong.

export interface Source { file: string; line: number; col: number }
export interface Layer { id: number; name: string; source?: Source; dom?: Element; children: Layer[]; basic: boolean }
export interface Picked { tag: string; source?: Source; owners: { name: string; source?: Source }[] }

interface VNode { type: unknown; __k?: (VNode | null)[] | null; __e?: Element | Text | null; __source?: { fileName: string; lineNumber: number; columnNumber: number } }

/** Absolute paths from the JSX transform, relative to the repository. */
export const relativeTo = (root: string) => (raw: string) => {
  const abs = raw.split('?')[0];
  return abs.startsWith(`${root}/`) ? abs.slice(root.length + 1) : abs;
};

const nameOf = (type: unknown) => (typeof type === 'function' ? ((type as { displayName?: string }).displayName || (type as { name: string }).name || 'Anonymous') : String(type));

/** The component tree under the page's root, and every element → where it
 *  was written plus the components around it. */
export function readTree(doc: Document, rel: (abs: string) => string): { root: Layer | null; elements: Map<Element, Picked>; count: number } {
  const elements = new Map<Element, Picked>();
  const start = (doc.getElementById('app') as (Element & { __k?: VNode }) | null)?.__k;
  let id = 0;
  const src = (v: VNode): Source | undefined => (v.__source ? { file: rel(v.__source.fileName), line: v.__source.lineNumber, col: v.__source.columnNumber + 1 } : undefined);
  const firstDom = (v: VNode): Element | undefined => {
    if (v.__e && (v.__e as Element).nodeType === 1) return v.__e as Element;
    for (const c of v.__k ?? []) { const d = c && firstDom(c); if (d) return d; }
    return undefined;
  };
  const walk = (v: VNode | null | undefined, parent: Layer, owners: Picked['owners']) => {
    if (!v) return;
    if (typeof v.type === 'function') {
      const source = src(v);
      const layer: Layer = { id: id++, name: nameOf(v.type), source, dom: firstDom(v), children: [], basic: !!source?.file.startsWith('ui/components/') };
      parent.children.push(layer);
      const next = [{ name: layer.name, source }, ...owners];
      for (const c of v.__k ?? []) walk(c, layer, next);
      return;
    }
    if (typeof v.type === 'string' && v.__e && (v.__e as Element).nodeType === 1) elements.set(v.__e as Element, { tag: v.type, source: src(v), owners });
    for (const c of v.__k ?? []) walk(c, parent, owners);
  };
  if (!start) return { root: null, elements, count: 0 };
  const root: Layer = { id: id++, name: 'root', children: [], basic: false };
  walk(start, root, []);
  return { root: root.children[0] ?? null, elements, count: id - 1 };
}

/** The nearest element (itself or an ancestor) the tree knows. */
export function pick(el: Element | null, elements: Map<Element, Picked>): { el: Element; picked: Picked } | null {
  for (let e = el; e; e = e.parentElement) {
    const picked = elements.get(e);
    if (picked) return { el: e, picked };
  }
  return null;
}

/** Where to go for a pick: the element's own line, unless it was written
 *  inside a basic — then the first component around it that was not. */
export function codeOf(p: Picked): Source | undefined {
  if (p.source && !p.source.file.startsWith('ui/components/basics/')) return p.source;
  return p.owners.find(o => o.source && !o.source.file.startsWith('ui/components/basics/'))?.source ?? p.source;
}

/** The layers a filter keeps: a match keeps its path from the root. Basics'
 *  own insides (their JSX inside ui/components/) fold into the basic. */
export function visible(root: Layer, filter: string, insides: boolean): Layer | null {
  const q = filter.trim().toLowerCase();
  const keep = (l: Layer): Layer | null => {
    const hidden = !insides && l.basic;
    const kids = l.children.map(keep).filter((c): c is Layer => !!c).flatMap(c => (c.id < 0 ? c.children : [c]));
    const hit = !q || l.name.toLowerCase().includes(q) || !!l.source?.file.toLowerCase().includes(q);
    if (hidden) return kids.length ? { ...l, id: -1, children: kids } : null;
    if (hit || kids.length) return { ...l, children: kids };
    return null;
  };
  return keep(root);
}

export interface Related { file: string; line?: number; col?: number; why: 'component' | 'parent' | 'style' | 'text' | 'basic' }

const LOCALES = ['ui/src/locales/en.json', 'ui/src/locales/es.json'];

export function joinPath(dir: string, rel: string): string {
  const out = dir.split('/').filter(Boolean);
  for (const part of rel.split('/')) { if (part === '..') out.pop(); else if (part !== '.' && part) out.push(part); }
  return out.join('/');
}

export const cssImports = (file: string, text: string): string[] =>
  [...text.matchAll(/import\s+['"](\.[^'"]+\.css)['"]/g)].map(m => joinPath(file.slice(0, file.lastIndexOf('/')), m[1]));

/** The `t('key')` calls within a few lines of `line`. */
export function textKeys(text: string, line: number, span = 3): string[] {
  const lines = text.split('\n').slice(Math.max(0, line - 1 - span), line + span);
  return [...new Set(lines.flatMap(l => [...l.matchAll(/\bt\(\s*['"]([\w.-]+)['"]/g)].map(m => m[1])))];
}

export const keyLine = (json: string, key: string): number | undefined => {
  const at = json.split('\n').findIndex(l => l.includes(`"${key}"`));
  return at < 0 ? undefined : at + 1;
};

/** Everything around a pick, closest first: its component, the parents
 *  that are not basics, the styles that component imports, the texts
 *  it shows (both languages) and the basics it is made of. */
export async function related(p: Picked, read: (file: string) => Promise<string>, max = 8): Promise<Related[]> {
  const out: Related[] = [];
  const add = (r: Related) => { if (out.length < max && !out.some(o => o.file === r.file)) out.push(r); };
  const own = codeOf(p);
  if (own) add({ ...own, why: 'component' });
  p.owners.filter(o => o.source && /^ui\/src\/modules\//.test(o.source.file)).slice(0, 3).forEach(o => add({ ...o.source!, why: 'parent' }));
  if (own) {
    const text = await read(own.file).catch(() => '');
    for (const css of cssImports(own.file, text)) add({ file: css, why: 'style' });
    for (const key of textKeys(text, own.line)) {
      for (const file of LOCALES) {
        const line = keyLine(await read(file).catch(() => ''), key);
        if (line) add({ file, line, col: 1, why: 'text' });
      }
    }
  }
  p.owners.filter(o => o.source?.file.startsWith('ui/components/basics/')).slice(0, 2).forEach(o => add({ ...o.source!, why: 'basic' }));
  return out;
}
