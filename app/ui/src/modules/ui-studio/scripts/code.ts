// Code mode (Aurora's Live Code, reshaped): the real files of ui/ in an
// editor, every change kept as a blueprint's edits (never a copy), the page
// with that blueprint beside it. The blueprint on disk is the saved state:
// opening it again rebuilds every tab from the originals plus its edits.
// Dev server only (its plugin lists, reads and checks files, and writes
// blueprints: dev/blueprints.ts); Pi is reached through a new chat.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { api } from '../../../api';
import { navigate } from '../../../navigate';
import { recall, remember } from '../../../place';
import { applyEdits, type Edit, toEdits } from '../../../shared/edits.ts';

export interface FileEntry { path: string; size: number }
export interface Tab { file: string; original: string; text: string; conflict?: string }
/** A syntax check and the exact text it read. */
export interface Check { ok: boolean; message?: string; line?: number; column?: number; text?: string }
export interface Outcome { ok: boolean; message: string }
export interface Draft { name: string; title?: string; page: string; files: string[]; edits: number }
export interface Meta { title: string; about: string; page: string }
export interface Version { at: number; edits: Edit[] }
interface Blueprint extends Partial<Meta> { edits: Edit[] }

export const WIDTHS = ['fill', 375, 768, 1366, 1440, 1920] as const;
export type Width = (typeof WIDTHS)[number];
export type Compare = 'variant' | 'side' | 'swipe' | 'dual';
export type View = 'code' | 'split' | 'preview';
export type Ask = 'explain' | 'improve' | 'bugs' | 'variant' | 'demo' | 'mockup' | 'custom';

/** POST to the dev server's own endpoints (it answers only its pages). */
export async function dev<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
  const value = await r.json().catch(() => ({ ok: false, message: `HTTP ${r.status}` }));
  if (!r.ok && r.status !== 409) throw new Error(value?.message ?? `HTTP ${r.status}`);
  return value as T;
}

/** VS Code opens these files (the dev server runs `code`, no URL handler needed). */
export const openInVscode = (targets: { file: string; line?: number; col?: number }[]) =>
  dev<{ ok: boolean; message?: string }>('/__code/open', { targets });

/** A page with a blueprint: the query goes before the `#tab`. */
export function withQuery(page: string, pair: string): string {
  const [path, hash] = page.split('#');
  return `${path}${path.includes('?') ? '&' : '?'}${pair}${hash === undefined ? '' : `#${hash}`}`;
}

export const withBlueprint = (page: string, name: string) => withQuery(page, `bp=${name}`);

export const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'code';

/** The words Pi gets for a question about the code (the person can still
 *  change them in the chat before sending). */
export function askText(ask: Ask, file: string, code: string, where: string, blueprint: string, words = ''): string {
  const fence = '```';
  const lang = file.split('.').pop() ?? '';
  const what = {
    explain: 'Explain what this code does and why, briefly.',
    improve: 'Suggest how to make this code simpler or clearer; show the changed code.',
    bugs: 'Look for bugs in this code: list each one with the line and a fix.',
    variant: `Make a variant of this view as a vesper blueprint: write \`ui/blueprints/${blueprint}-pi.json\` as {"title", "about", "page", "edits": [{"file", "old", "new"}]}, each \`old\` an exact text that appears once in the file (docs/UI_STUDIO.md). Do not edit the file itself.`,
    demo: 'Write a `demo.tsx` for this component (it exports `Demo()`, the showcase only, English strings).',
    mockup: `Write a mockup of this idea as a hand-made visual: a new folder \`ui/components/demo_uistudio/<short-kebab-name>/\` with a \`demo.tsx\` that exports \`Demo()\`, built only from basics, data as props, no API calls, English strings. It shows up in the UI Studio gallery under Hand-made.${words ? ` The idea: ${words}` : ''}`,
    custom: words,
  }[ask];
  return `${what}${words && ask === 'variant' ? `\n\nChange wanted: ${words}` : ''}\n\n\`${file}\`${where ? ` (${where})` : ''}:\n\n${fence}${lang}\n${code}\n${fence}\n`;
}

const MAX_ASK = 24_000;

export function useCode(session: string) {
  const [name, setName] = useState(() => `code-${slug(session)}`);
  const [meta, setMeta] = useState<Meta>({ title: '', about: '', page: '/' });
  const [files, setFiles] = useState<FileEntry[]>([]);
  const [root, setRoot] = useState('');
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [exists, setExists] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saved, setSaved] = useState<{ state: 'idle' | 'saving' | 'saved' | 'held' | 'error'; message?: string }>({ state: 'idle' });
  const [checks, setChecks] = useState<Record<string, Check>>({});
  const [versions, setVersions] = useState<Version[]>([]);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [notice, setNotice] = useState<Outcome | null>(null);
  const [jump, setJump] = useState<{ line: number; col?: number } | null>(null);
  const lastSaved = useRef('');
  const loadGeneration = useRef(0);
  const saveQueue = useRef<Promise<void>>(Promise.resolve());
  // The files this window had open (not only the changed ones the
  // blueprint brings back) and the one in front.
  const place = `studio.code.${slug(session)}.tabs`;
  const restored = useRef(false);

  const edits = useMemo(() => tabs.flatMap(t => toEdits(t.file, t.original, t.text)), [tabs]);
  const tab = tabs.find(t => t.file === active) ?? null;
  const signature = JSON.stringify([meta, edits]);
  const latest = useRef({ name, signature });
  latest.current = { name, signature };

  const read = (file: string) => dev<{ text: string }>('/__code/read', { file }).then(r => r.text);

  /** Tabs rebuilt from the files as they are now plus these edits. */
  const fromEdits = async (list: Edit[], keep: Tab[] = []) => {
    const names = [...new Set(list.map(e => e.file))];
    const built = await Promise.all(names.map(async file => {
      const original = keep.find(t => t.file === file)?.original ?? await read(file);
      const r = applyEdits(original, file, list);
      return { file, original, text: r.conflicts.length ? original : r.code, conflict: r.conflicts.join('\n') || undefined };
    }));
    return [...built, ...keep.filter(t => !names.includes(t.file)).map(t => ({ ...t, text: t.original }))];
  };

  const load = async (bp: string) => {
    const generation = ++loadGeneration.current;
    setLoading(true);
    try {
      const found = await dev<Blueprint>(`/__blueprints/get/${bp}`).catch(() => null);
      if (generation !== loadGeneration.current) return;
      if (found) {
        const next = await fromEdits(found.edits);
        if (generation !== loadGeneration.current) return;
        const m = { title: found.title ?? '', about: found.about ?? '', page: found.page ?? '/' };
        setTabs(next);
        setActive(next[0]?.file ?? null);
        setMeta(m);
        lastSaved.current = JSON.stringify([m, next.flatMap(t => toEdits(t.file, t.original, t.text))]);
      } else {
        setTabs(ts => ts.map(t => ({ ...t, text: t.original, conflict: undefined })));
        setMeta(m => { const next = { ...m, title: '', about: '' }; lastSaved.current = JSON.stringify([next, []]); return next; });
      }
      setExists(!!found);
      setVersions(found ? [{ at: Date.now(), edits: found.edits }] : []);
      setSaved({ state: found ? 'saved' : 'idle' });
    } catch (err) {
      if (generation === loadGeneration.current) setNotice({ ok: false, message: String((err as Error).message) });
    } finally {
      if (generation === loadGeneration.current) setLoading(false);
    }
  };

  const refreshDrafts = () => dev<{ drafts: Draft[] }>('/__blueprints/list').then(r => setDrafts(r.drafts), () => {});

  useEffect(() => {
    dev<{ root: string; files: FileEntry[] }>('/__code/files').then(r => { setRoot(r.root); setFiles(r.files); }, err => setNotice({ ok: false, message: String(err.message) }));
    refreshDrafts();
  }, []);
  useEffect(() => {
    void load(name);
    return () => { loadGeneration.current++; };
  }, [name]);
  useEffect(() => {
    if (loading || restored.current) return;
    restored.current = true;
    const was = recall<{ files: string[]; active: string | null } | null>(place, null, v => !!v && Array.isArray((v as { files?: unknown }).files));
    if (!was) return;
    (async () => {
      const known = new Set(files.length ? files.map(f => f.path) : was.files);
      const more = await Promise.all(was.files.filter(f => known.has(f)).map(async file => ({ file, text: await read(file).catch(() => null) })));
      setTabs(ts => [...ts, ...more.filter(m => m.text !== null && !ts.some(t => t.file === m.file)).map(m => ({ file: m.file, original: m.text!, text: m.text! }))]);
      if (was.active) setActive(was.active);
    })();
  }, [loading]);
  useEffect(() => { if (restored.current && !loading) remember(place, { files: tabs.map(t => t.file), active }); }, [tabs.map(t => t.file).join('\n'), active, loading]);

  // Every change is saved as the blueprint a moment after typing stops;
  // its pages reload on their own. Held while a tab's edits no longer apply
  // (saving would drop them) and until every changed file parses: a
  // blueprint that does not would fail in Vite, whose error covers every
  // page of the dev server, the person's own included.
  // ponytail: last writer wins when two pages edit one blueprint (one
  // per workspace session); a revision check if two devices ever share one.
  const changed = tabs.filter(t => t.text !== t.original);
  const broken = changed.filter(t => checks[t.file]?.text === t.text && !checks[t.file].ok);
  const unchecked = changed.some(t => checks[t.file]?.text !== t.text);
  useEffect(() => {
    if (loading || tabs.some(t => t.conflict) || signature === lastSaved.current) return;
    if (!exists && !edits.length) return;
    if (broken.length) { setSaved({ state: 'held', message: broken.map(t => `${t.file}: ${checks[t.file].message}`).join('\n') }); return; }
    if (unchecked) return;
    const timer = setTimeout(() => {
      // Serialise writes so an older, slower response cannot overwrite the
      // newest Blueprint. A queued stale draft is skipped before it is sent.
      const save = async () => {
        const current = () => latest.current.name === name && latest.current.signature === signature;
        if (!current()) return;
        setSaved({ state: 'saving' });
        try {
          const out = await dev<Outcome>(`/__blueprints/save/${name}`, { ...meta, title: meta.title || name, edits });
          if (!current()) return;
          if (!out.ok) {
            setSaved({ state: 'error', message: out.message });
            return;
          }
          lastSaved.current = signature;
          setExists(true);
          setSaved({ state: 'saved', message: out.message });
          setVersions(v => (JSON.stringify(v[v.length - 1]?.edits) === JSON.stringify(edits) ? v : [...v.slice(-29), { at: Date.now(), edits }]));
          refreshDrafts();
        } catch (err) {
          if (current()) setSaved({ state: 'error', message: String((err as Error).message) });
        }
      };
      saveQueue.current = saveQueue.current.then(save, save);
    }, 700);
    return () => clearTimeout(timer);
  }, [signature, loading, checks]);

  // Syntax, a moment after typing stops (esbuild on the dev server): the
  // file in front and every changed one (an undo or a restore can change a
  // file that is not in front).
  useEffect(() => {
    const due = tabs.filter(t => (t.file === active || t.text !== t.original) && checks[t.file]?.text !== t.text);
    if (!due.length) return;
    const timer = setTimeout(() => due.forEach(({ file, text }) =>
      dev<Check>('/__code/check', { file, text }).then(c => setChecks(all => ({ ...all, [file]: { ...c, text } })), () => {})), 500);
    return () => clearTimeout(timer);
  }, [tabs, active]);

  const setText = (file: string, text: string) => setTabs(ts => ts.map(t => (t.file === file ? { ...t, text } : t)));

  const open = async (file: string, at?: { line: number; col?: number }) => {
    if (!tabs.some(t => t.file === file)) {
      try {
        const text = await read(file);
        setTabs(ts => (ts.some(t => t.file === file) ? ts : [...ts, { file, original: text, text }]));
      } catch (err) { setNotice({ ok: false, message: String((err as Error).message) }); return; }
    }
    setActive(file);
    setJump(at ?? null);
  };

  const nextName = async () => {
    const list = await dev<{ drafts: Draft[]; applied: Draft[] }>('/__blueprints/list');
    const taken = new Set([...list.drafts, ...list.applied].map(d => d.name));
    const base = name.replace(/-\d+$/, '');
    let n = 2;
    while (taken.has(`${base}-${n}`)) n++;
    return `${base}-${n}`;
  };

  return {
    session, name, meta, files, root, tabs, tab, active, exists, loading, saved, checks, versions, drafts, notice, jump, edits,
    setActive, setNotice, setText, open, read,
    setMeta: (patch: Partial<Meta>) => setMeta(m => ({ ...m, ...patch })),
    close: (file: string) => {
      const rest = tabs.filter(t => t.file !== file);
      setTabs(rest);
      if (active === file) setActive(rest[rest.length - 1]?.file ?? null);
    },
    revertFile: (file: string) => setTabs(ts => ts.map(t => (t.file === file ? { ...t, text: t.original, conflict: undefined } : t))),
    /** Take back one edit: the file becomes its original with the others. */
    undoEdit: (edit: Edit) => {
      const t = tabs.find(x => x.file === edit.file);
      if (!t) return;
      const rest = toEdits(t.file, t.original, t.text).filter(e => e.old !== edit.old || e.new !== edit.new);
      setText(t.file, applyEdits(t.original, t.file, rest).code);
    },
    /** Drop the edits that no longer apply to a changed file. */
    dropConflict: (file: string) => setTabs(ts => ts.map(t => (t.file === file ? { ...t, conflict: undefined } : t))),
    restore: async (v: Version) => { setTabs(await fromEdits(v.edits, tabs)); },
    switchTo: (bp: string) => { if (bp !== name) setName(bp); },
    fresh: async () => setName(await nextName()),
    refreshDrafts,
    check: () => dev<Outcome>(`/__blueprints/check/${name}`).then(setNotice),
    /** "I like it": the edits land on the real files; the next change is a new blueprint. */
    keep: async () => {
      const out = await dev<Outcome>(`/__blueprints/apply/${name}`);
      setNotice(out);
      if (!out.ok) return;
      setTabs(ts => ts.map(t => ({ ...t, original: t.text })));
      setName(await nextName());
      refreshDrafts();
    },
    discard: async () => {
      const out = await dev<Outcome>(`/__blueprints/discard/${name}`);
      setNotice(out);
      setTabs(ts => ts.map(t => ({ ...t, text: t.original, conflict: undefined })));
      setExists(false);
      setVersions([]);
      lastSaved.current = JSON.stringify([meta, []]);
      refreshDrafts();
    },
    /** A new chat with the question and the code written in, opened. */
    askPi: async (ask: Ask, code: string, where: string, words = '') => {
      if (!tab) return;
      const text = askText(ask, tab.file, code.length > MAX_ASK ? `${code.slice(0, MAX_ASK)}\n…` : code, where, name, words);
      const chat = await api<{ id: string }>('/ai-chat/chats', { title: '' });
      await api(`/ai-chat/chats/${chat.id}`, { draft: text }, 'PATCH');
      navigate({ view: 'ai-chat', id: chat.id });
    },
  };
}

export type CodeState = ReturnType<typeof useCode>;
