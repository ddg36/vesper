// The Canvas from inside Pi (docs/ideas.md § Canvas). The model writes a
// canvas's files with its own write / edit, in a folder under
// .vesper/canvas/; the `canvas` tool adds what those cannot: show a file in
// the panel beside the chat, point at lines, leave a margin note, ask with
// buttons, have the person point at an element, and look at the page or
// read its console the way the person sees it. Events reach the panel as
// setStatus('vesper-canvas', …); what the panel answers (a picture, the
// console, a pick) comes back through the control channel.
// The panel's own control actions: read a canvas's files, save the
// person's edits, answer a request, and shape the next turn (no thinking,
// the scope lock: an anchored instruction may only edit its lines). Right
// before each prompt the panel says what the person has open (canvas-state);
// when that changed since the model was last told, the model gets a note
// with the prompt (Canvas mode: appended, so prompt caches stay warm).
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { nextTurnThinking } from './reasoning-control.ts';

export const CANVAS_KEY = 'vesper-canvas';
const CANVAS_DIR = ['.vesper', 'canvas'];
const TEXT = new Set(['.html', '.htm', '.css', '.js', '.mjs', '.md', '.csv', '.mmd', '.svg', '.json', '.txt', '.py', '.sh', '.ts']);
const IMAGES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };
const ORDER = ['.html', '.htm', '.css', '.js', '.mjs'];
const MAX_TEXT = 400_000;
const MAX_IMAGE = 3_000_000;
const MAX_FILES = 40;
// How long the model waits for the panel: a picture or the console come at
// once when the chat is open; a pick waits for the person.
const WAIT_MS: Record<string, number> = { look: 45_000, console: 15_000, pick: 300_000 };

export interface Lines { from: number; to: number }
export interface Note { id: string; path: string; lines: Lines; text: string; by: string }

const slash = (path: string) => path.split(sep).join('/');

/** The path, resolved, only when it stays inside the chat's folder. */
export function inside(cwd: string, path: string): string | null {
  if (!path) return null;
  const full = resolve(cwd, path);
  const rel = relative(resolve(cwd), full);
  return rel && !rel.startsWith('..') && !isAbsolute(rel) ? full : null;
}

/** Inside the chat's .vesper/canvas/ folder. */
export function underCanvas(cwd: string, full: string): boolean {
  const parts = relative(resolve(cwd), full).split(sep);
  return parts.length > 2 && parts[0] === CANVAS_DIR[0] && parts[1] === CANVAS_DIR[1];
}

/** The lines `old` spans in `text` (1-based), or null when it is not there. */
export function linesOfText(text: string, old: string): Lines | null {
  const at = old ? text.indexOf(old) : -1;
  if (at < 0) return null;
  const from = text.slice(0, at).split('\n').length;
  return { from, to: from + old.replace(/\n$/, '').split('\n').length - 1 };
}

/** What a variant says it is: the first line when it is a comment. */
export function noteOf(text: string): string {
  const m = /^\s*(?:<!--\s*(.*?)\s*-->|\/\*\s*(.*?)\s*\*\/|\/\/\s*(.*)|#\s+(.*))/.exec(text);
  return (m && (m[1] ?? m[2] ?? m[3] ?? m[4])) || '';
}

function readFolder(cwd: string, folder: string, depth = 1): { path: string; text: string }[] {
  const out: { path: string; text: string }[] = [];
  const walk = (dir: string, level: number) => {
    for (const name of readdirSync(dir).sort()) {
      if (out.length >= MAX_FILES || name.startsWith('.')) continue;
      const full = join(dir, name);
      const st = statSync(full);
      if (st.isDirectory()) { if (level < depth) walk(full, level + 1); continue; }
      const ext = extname(name).toLowerCase();
      if (TEXT.has(ext) && st.size <= MAX_TEXT) out.push({ path: slash(relative(cwd, full)), text: readFileSync(full, 'utf8') });
      else if (IMAGES[ext] && st.size <= MAX_IMAGE) out.push({ path: slash(relative(cwd, full)), text: `data:${IMAGES[ext]};base64,${readFileSync(full).toString('base64')}` });
    }
  };
  walk(folder, 0);
  const rank = (p: string) => { const i = ORDER.indexOf(extname(p).toLowerCase()); return i < 0 ? ORDER.length : i; };
  return out.sort((a, b) => rank(a.path) - rank(b.path) || a.path.localeCompare(b.path));
}

const notes = new Map<string, Note[]>();

/** A canvas as the panel draws it: its files, the proposals waiting (suggest
 *  mode: `<file>.proposal.<ext>`), its variants (sibling folders
 *  `<name>.a`, `<name>.b`…), its brief (BRIEF.md) and the margin notes. */
export function canvasFiles(cwd: string, request: { path?: string }) {
  const full = inside(cwd, String(request.path ?? ''));
  if (!full || !underCanvas(cwd, full) || !existsSync(full)) throw new Error('canvas.not_found');
  let folder = statSync(full).isDirectory() ? full : dirname(full);
  const base = folder.replace(/\.[a-z]$/, '');
  if (base !== folder && existsSync(base)) folder = base;
  const all = readFolder(cwd, folder);
  const isProposal = (p: string) => /\.proposal\.[^./]+$/.test(p);
  const variants = readdirSync(dirname(folder))
    .filter(name => new RegExp(`^${basename(folder).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.([a-z])$`).test(name))
    .sort()
    .map(name => {
      const files = readFolder(cwd, join(dirname(folder), name)).filter(f => !isProposal(f.path) && !f.path.endsWith('/BRIEF.md'));
      const letter = name.slice(-1);
      return { id: letter, label: letter.toUpperCase(), note: noteOf(files[0]?.text ?? ''), files };
    });
  return {
    folder: slash(relative(cwd, folder)),
    files: all.filter(f => !isProposal(f.path) && !f.path.endsWith('/BRIEF.md')),
    proposals: all.filter(f => isProposal(f.path)).map(f => ({ path: f.path.replace(/\.proposal(\.[^./]+)$/, '$1'), text: f.text })),
    variants,
    brief: all.find(f => f.path.endsWith('/BRIEF.md'))?.text ?? '',
    notes: notes.get(slash(relative(cwd, folder))) ?? [],
    versions: listVersions(canvasRootOf(cwd, folder) ?? folder),
  };
}

// Files the person changed from the panel since the model was last told
// (canvas notice: "edited by the person"), so it reads them before editing.
const editedByPerson = new Set<string>();

/** The person's own edit from the panel: only inside the chat's canvases. */
export function canvasWrite(cwd: string, request: { path?: string; text?: string; delete?: boolean }) {
  const full = inside(cwd, String(request.path ?? ''));
  if (!full || !underCanvas(cwd, full)) throw new Error('canvas.not_a_canvas');
  const rel = slash(relative(cwd, full));
  if (!/\.proposal\.[^./]+$/.test(rel)) editedByPerson.add(rel);
  if (request.delete) {
    if (existsSync(full)) unlinkSync(full);
    return { path: rel, deleted: true };
  }
  if (typeof request.text !== 'string' || request.text.length > MAX_TEXT) throw new Error('canvas.invalid_text');
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, request.text);
  return { path: rel };
}

// History: snapshots of a canvas's text files in <canvas>/.history/<id>.json,
// listed in its index.json. Taken before the model's first change of a run (the
// person's state) and when the run ends (the model's), on a checkpoint and
// around a restore. An unchanged state is not kept twice; the newest
// MAX_VERSIONS stay. The panel lists them cheaply and loads one when opened.
const HISTORY = '.history';
const MAX_VERSIONS = 50;
const VERSION_ID = /^\d+-\d+$/;
export interface VersionMeta { id: string; at: number; by: 'model' | 'you'; label?: string; message?: string }
let versionSeq = 0;

/** The canvas folder a path is in (`.vesper/canvas/<name>`), or null; variants are not canvases. */
export function canvasRootOf(cwd: string, full: string): string | null {
  const parts = relative(resolve(cwd), full).split(sep);
  if (parts.length < 3 || parts[0] !== CANVAS_DIR[0] || parts[1] !== CANVAS_DIR[1] || /\.[a-z]$/.test(parts[2])) return null;
  return join(resolve(cwd), ...parts.slice(0, 3));
}

const indexOf = (root: string): VersionMeta[] => {
  try { return JSON.parse(readFileSync(join(root, HISTORY, 'index.json'), 'utf8')); } catch { return []; }
};
const textFilesOf = (cwd: string, root: string) =>
  readFolder(cwd, root).filter(f => !f.text.startsWith('data:') && !/\.proposal\.[^./]+$/.test(f.path));
const savedFiles = (root: string, id: string): { path: string; text: string }[] =>
  JSON.parse(readFileSync(join(root, HISTORY, `${id}.json`), 'utf8')).files;

export function listVersions(root: string): VersionMeta[] {
  return existsSync(root) ? indexOf(root) : [];
}

/** Keeps the canvas's current state. The same state as the newest version is
 *  not kept again: a checkpoint names that version instead. */
export function snapshot(cwd: string, root: string, meta: Omit<VersionMeta, 'id' | 'at'>): VersionMeta | null {
  const files = textFilesOf(cwd, root);
  if (!files.length) return null;
  const dir = join(root, HISTORY);
  const index = indexOf(root);
  const last = index.at(-1);
  let same = false;
  try { same = Boolean(last) && JSON.stringify(savedFiles(root, last!.id)) === JSON.stringify(files); } catch {}
  if (same) {
    if (!meta.label) return null;
    last!.label = meta.label;
    writeFileSync(join(dir, 'index.json'), JSON.stringify(index));
    return last!;
  }
  mkdirSync(dir, { recursive: true });
  const at = Date.now();
  const version: VersionMeta = { id: `${at}-${++versionSeq}`, at, ...meta };
  writeFileSync(join(dir, `${version.id}.json`), JSON.stringify({ ...version, files }));
  const kept = [...index, version];
  for (const old of kept.splice(0, Math.max(0, kept.length - MAX_VERSIONS))) rmSync(join(dir, `${old.id}.json`), { force: true });
  writeFileSync(join(dir, 'index.json'), JSON.stringify(kept));
  return version;
}

/** The canvas folder a control request names, checked. */
function rootOfRequest(cwd: string, folder: unknown): string {
  const full = inside(cwd, String(folder ?? ''));
  const root = full && canvasRootOf(cwd, full);
  if (!root || !existsSync(root)) throw new Error('canvas.not_found');
  return root;
}
const versionIdOf = (id: unknown) => {
  if (!VERSION_ID.test(String(id))) throw new Error('canvas.no_version');
  return String(id);
};

/** One version's files, for the panel to show. The version travels as
 *  `version`: the control channel keeps `id` for itself. */
export function canvasVersion(cwd: string, request: { folder?: string; version?: string }) {
  const root = rootOfRequest(cwd, request.folder);
  const id = versionIdOf(request.version);
  if (!indexOf(root).some(v => v.id === id)) throw new Error('canvas.no_version');
  return { id, files: savedFiles(root, id) };
}

export function canvasCheckpoint(cwd: string, request: { folder?: string; label?: string }) {
  const root = rootOfRequest(cwd, request.folder);
  const version = snapshot(cwd, root, { by: 'you', label: String(request.label ?? '').trim().slice(0, 80) || 'checkpoint' });
  if (!version) throw new Error('canvas.empty');
  return { version };
}

/** Puts a version back: the current state is kept first, so a restore can be undone too. */
export function canvasRestore(cwd: string, request: { folder?: string; version?: string }) {
  const root = rootOfRequest(cwd, request.folder);
  const id = versionIdOf(request.version);
  const target = indexOf(root).find(v => v.id === id);
  if (!target) throw new Error('canvas.no_version');
  const files = savedFiles(root, id).filter(f => {
    const full = inside(cwd, f.path);
    return full && canvasRootOf(cwd, full) === root;
  });
  const keep = countUndone(cwd, root, files);
  snapshot(cwd, root, { by: 'you' });
  for (const f of textFilesOf(cwd, root)) if (!files.some(s => s.path === f.path)) unlinkSync(resolve(cwd, f.path));
  for (const f of files) {
    mkdirSync(dirname(resolve(cwd, f.path)), { recursive: true });
    writeFileSync(resolve(cwd, f.path), f.text);
    editedByPerson.add(f.path);
  }
  const back = new Date(target.at).toTimeString().slice(0, 5);
  return { version: snapshot(cwd, root, { by: 'you', message: `back to ${target.label ?? back}` }), keep };
}

// The person taking back the model's change to the same file again and again
// is a wish: after UNDONE_ASK times the panel offers a line for the brief.
const UNDONE_ASK = 2;

/** Counts the files a restore takes back from the model's newest version; the
 *  ones that reached UNDONE_ASK are returned (and counted from zero again). */
function countUndone(cwd: string, root: string, restored: { path: string; text: string }[]): string[] {
  if (indexOf(root).at(-1)?.by !== 'model') return [];
  const file = join(root, HISTORY, 'undone.json');
  let undone: Record<string, number> = {};
  try { undone = JSON.parse(readFileSync(file, 'utf8')); } catch {}
  const now = textFilesOf(cwd, root);
  for (const f of restored) {
    const current = now.find(n => n.path === f.path);
    if (current && current.text !== f.text) undone[f.path] = (undone[f.path] ?? 0) + 1;
  }
  const keep = Object.keys(undone).filter(p => undone[p] >= UNDONE_ASK);
  for (const p of keep) delete undone[p];
  writeFileSync(file, JSON.stringify(undone));
  return keep.map(p => p.slice(slash(relative(cwd, root)).length + 1));
}

/** The canvases of the chat's folder, newest first (`<name>.a` folders are variants of theirs). */
export function canvasList(cwd: string) {
  const root = join(cwd, ...CANVAS_DIR);
  if (!existsSync(root)) return { canvases: [] };
  const canvases = readdirSync(root)
    .filter(name => !name.startsWith('.') && !/\.[a-z]$/.test(name) && statSync(join(root, name)).isDirectory())
    .map(name => {
      const dir = join(root, name);
      const files = readdirSync(dir).filter(f => !f.startsWith('.') && statSync(join(dir, f)).isFile());
      const updated = Math.max(statSync(dir).mtimeMs, ...files.map(f => statSync(join(dir, f)).mtimeMs));
      return { folder: slash(relative(cwd, dir)), name, files: files.length, updated: Math.round(updated) };
    })
    .sort((a, b) => b.updated - a.updated);
  return { canvases };
}

export interface PanelState { open: boolean; folder: string | null; file: string | null; lines: Lines | null; errors?: number; edited?: string[] }
// Unknown until a panel says: nothing is told on a guess.
let panel: PanelState | null = null;

/** What the person has open, said by the panel right before each prompt. */
export function canvasState(cwd: string, request: { open?: boolean; folder?: string; file?: string; lines?: Lines | null; errors?: number }) {
  const full = request.open && request.folder ? inside(cwd, request.folder) : null;
  const folder = full && underCanvas(cwd, full) ? slash(relative(cwd, full)) : null;
  const file = folder && request.file && inside(cwd, request.file) ? String(request.file) : null;
  const lines = file && request.lines ? { from: Number(request.lines.from), to: Number(request.lines.to) } : null;
  const errors = folder ? Math.max(0, Math.trunc(Number(request.errors) || 0)) : 0;
  const edited = folder ? [...editedByPerson].filter(p => p.startsWith(`${folder}/`)) : [];
  panel = { open: Boolean(folder), folder, file, lines, errors, edited };
  return panel;
}

/** The note for the model's next turn: one terse line whose words the tool's
 *  description explains (cheap on every turn it stays in the history). Null
 *  when the model already knows (`last` = what it was told, from the session)
 *  or nothing was ever open. */
export function canvasNotice(cwd: string, state: PanelState, last: PanelState | null): string | null {
  const key = (s: PanelState | null) => JSON.stringify(s && [s.open, s.folder, s.file, s.lines?.from, s.lines?.to, s.errors ?? 0]);
  // The person's edits are news on their own, told once (not part of the state compared).
  const edited = state.open ? state.edited ?? [] : [];
  if (key(state) === key(last) && !edited.length) return null;
  if (!state.open) return last?.open ? '[vesper] canvas-off' : null;
  const names = existsSync(join(cwd, state.folder!)) ? readdirSync(join(cwd, state.folder!)).filter(n => !n.startsWith('.')) : [];
  const viewing = state.file ? ` · viewing ${state.file}${state.lines ? `:${state.lines.from}-${state.lines.to}` : ''}` : '';
  const health = state.errors ? ` · ${state.errors} console error${state.errors > 1 ? 's' : ''}` : ' · ok';
  const byPerson = edited.length ? ` · edited by the person: ${edited.map(p => p.slice(state.folder!.length + 1)).join(', ')}` : '';
  return `[vesper] canvas-on ${state.folder}/ (${names.join(', ') || 'empty'})${viewing}${byPerson}${health}`;
}

/** Each canvas note moved before the prompt it came with, as the person would
 *  read it ("[vesper] canvas-on …", then their words): the ask stays the last
 *  thing the model reads. Pi stores the note after the prompt; the swap is the
 *  same on every request, so the cached prefix holds. Null when none moved. */
export function noticesFirst<T extends { role?: string; customType?: string }>(messages: T[]): T[] | null {
  const out = [...messages];
  let moved = false;
  for (let i = 1; i < out.length; i++) {
    if (out[i].role !== 'custom' || out[i].customType !== CANVAS_KEY || out[i - 1].role !== 'user') continue;
    [out[i - 1], out[i]] = [out[i], out[i - 1]];
    moved = true;
  }
  return moved ? out : null;
}

type Pending = (reply: any) => void;
const pending = new Map<string, Pending>();
let seq = 0;
let lock: (Lines & { full: string; path: string }) | null = null;

/** The panel answers one of the model's requests (the first device wins).
 *  `to` names the request: the control channel keeps `id` for itself. */
export function canvasReply(request: { to?: string }) {
  const answer = pending.get(String(request.to));
  // Every open panel of the chat answers; the first one wins, a later one is not an error.
  if (!answer) return { late: true };
  answer(request);
  return {};
}

/** The next turn only: thinking off (llama.cpp) and the scope lock. */
export function canvasTurn(cwd: string, request: { think?: boolean; lock?: { path: string; from: number; to: number } | null }) {
  nextTurnThinking(request.think === false ? false : null);
  const full = request.lock ? inside(cwd, request.lock.path) : null;
  lock = full && request.lock ? { full, path: request.lock.path, from: Number(request.lock.from), to: Number(request.lock.to) } : null;
  return { think: request.think !== false, locked: Boolean(lock) };
}

const DESCRIPTION = [
  'The canvas: a panel beside the chat where you and the person build things together.',
  'Keep each canvas in its own folder under .vesper/canvas/<name>/ (for a page: index.html + style.css + app.js; the preview joins them).',
  'Write and edit its files with write / edit as usual: the panel follows your edits live.',
  'Actions: open {path} shows a file; focus {path, from, to, text} points the person at lines;',
  'note {path, from, to, text} leaves a margin note they may apply; ask {text, options} asks with buttons and returns the choice;',
  'pick {text} asks the person to click an element of the page and returns its lines;',
  'look {path, width} returns a picture of the page as the person sees it (375 phone, 768 tablet, 1366 desktop, 0 the panel) — check your work with it;',
  'console {path} returns the page\'s console (errors and logs);',
  'checkpoint {path, text} saves the canvas as a named version the person can go back to (do it before a big or risky change).',
  'A "[vesper] canvas-on <folder>/ (files) · viewing <file>:<lines> · edited by the person: <files> · ok | N console errors" line says what the person has open beside the chat: build there, read the files they edited before changing them, and read and fix any errors with console.',
  '"[vesper] canvas-off" says they closed it: answer in the chat, and use the canvas again only when they ask.',
].join(' ');

const GUIDELINES = [
  'After building or changing a canvas page, open it, then use canvas look (and console) to check it before saying it is done.',
  'When the person asks for suggestions on a canvas file, do not edit it: write your proposed version next to it as <file>.proposal.<ext> (style.css → style.proposal.css); they take or leave each change.',
  'When the person asks for variants of a canvas, write each one as a full copy in a sibling folder <name>.a/, <name>.b/, <name>.c/, starting its first file with a one-line comment saying what it is.',
];

const SCHEMA = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: ['open', 'focus', 'note', 'ask', 'pick', 'look', 'console', 'checkpoint'] },
    path: { type: 'string', description: 'A canvas file, relative to the chat\'s folder (.vesper/canvas/<name>/…).' },
    from: { type: 'integer', minimum: 1, description: 'First line (focus, note).' },
    to: { type: 'integer', minimum: 1, description: 'Last line (focus, note).' },
    text: { type: 'string', description: 'focus / note: what to say; ask / pick: the question; checkpoint: its name.' },
    options: { type: 'array', items: { type: 'string' }, description: 'ask: the buttons.' },
    width: { type: 'integer', description: 'look: 375, 768, 1366, or 0 for the panel\'s own width.' },
  },
  required: ['action'],
};

/** The picture a panel sent, or null when it is not one a model can load
 *  (a preview with no size draws `data:,`). */
export function pictureOf(image: unknown): { data: string; mimeType: string } | null {
  const [head, data = ''] = String(image ?? '').split(',');
  const mimeType = /^data:(image\/(?:jpeg|png|webp|gif));base64$/.exec(head)?.[1];
  return mimeType && data.length >= 100 ? { data, mimeType } : null;
}

// Images every provider decodes, and a size past which a local model chokes.
const READABLE = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const MAX_IMAGE_B64 = 8_000_000;
const broken = (c: any) => c?.type === 'image' && (!c.data || !READABLE.has(c.mimeType) || c.data.length > MAX_IMAGE_B64);

/** The chat doctor: the history with its unreadable images (empty, an odd
 *  type, too big) replaced by a line, since one of them makes llama.cpp (and
 *  others) refuse every later request of the chat ("Failed to load image").
 *  Null when nothing needed it. */
export function healedHistory<T extends { content?: unknown }>(messages: T[]): { messages: T[]; fixed: number } | null {
  let fixed = 0;
  const kept = messages.map(m => {
    if (!Array.isArray(m.content) || !m.content.some(broken)) return m;
    const content = m.content.map((c: any) => (broken(c) ? (fixed++, { type: 'text', text: '[an image that could not be read]' }) : c));
    return { ...m, content };
  });
  return fixed ? { messages: kept, fixed } : null;
}

export function installCanvas(pi: ExtensionAPI) {
  // What the person asked this run: the message of the model's version in the history.
  let asked = '';
  pi.on('before_agent_start', async (event: any, ctx) => {
    asked = String(event.prompt ?? '').trim();
    if (!panel) return;
    const entries: any[] = ctx.sessionManager.getBranch();
    const told = [...entries].reverse().find(e => e.type === 'custom_message' && e.customType === CANVAS_KEY)?.details ?? null;
    const text = canvasNotice(ctx.cwd, panel, told);
    if (text) editedByPerson.clear();
    return text ? { message: { customType: CANVAS_KEY, content: text, display: true, details: panel } } : undefined;
  });
  let told = 0;
  pi.on('context', async (event, ctx) => {
    const healed = healedHistory(event.messages as any[]);
    // Said once per new repair, not on every request of the run.
    if (healed && healed.fixed !== told) ctx.ui.notify(`vesper left out ${healed.fixed} unreadable image(s) of this chat's history so the model can keep answering.`, 'warning');
    if (healed) told = healed.fixed;
    const messages = healed?.messages ?? (event.messages as any[]);
    const ordered = noticesFirst(messages as any[]);
    return ordered || healed ? { messages: (ordered ?? messages) as any } : undefined;
  });
  const emit = (ctx: any, event: object) => ctx.ui.setStatus(CANVAS_KEY, JSON.stringify({ n: ++seq, ...event }));
  // A request the panel answers; nobody watching = no answer, said plainly.
  const request = (ctx: any, action: string, event: object, signal?: AbortSignal) => new Promise<any>(done => {
    const id = `${Date.now().toString(36)}-${++seq}`;
    const finish = (reply: any) => { clearTimeout(timer); pending.delete(id); done(reply); };
    const timer = setTimeout(() => finish({ error: 'No canvas panel answered in time: this chat may not be open in vesper, or its panel could not do it.' }), WAIT_MS[action]);
    signal?.addEventListener('abort', () => finish({ error: 'Cancelled.' }), { once: true });
    pending.set(id, finish);
    emit(ctx, { ...event, action, id });
  });

  pi.registerTool({
    name: 'canvas',
    label: 'canvas',
    description: DESCRIPTION,
    promptSnippet: 'canvas: show, point at, ask about and look at what you build in the panel beside the chat',
    promptGuidelines: GUIDELINES,
    parameters: SCHEMA as any,
    async execute(_id: string, params: any, signal: AbortSignal | undefined, _update: unknown, ctx: any) {
      const say = (text: string, details: object = {}) => ({ content: [{ type: 'text' as const, text }], details });
      const path = params.path ? String(params.path) : '';
      const full = path ? inside(ctx.cwd, path) : null;
      if (path && !full) throw new Error(`${path} is outside the chat's folder.`);
      const rel = full ? slash(relative(ctx.cwd, full)) : '';
      const lines = params.from ? { from: Number(params.from), to: Number(params.to ?? params.from) } : null;
      switch (params.action) {
        case 'open':
          if (!full || !existsSync(full)) throw new Error(`There is no ${path || 'file'} to open: write it first.`);
          emit(ctx, { action: 'open', path: rel });
          return say(`${rel} is open in the canvas beside the chat.`);
        case 'focus':
          if (!full || !lines) throw new Error('focus needs path, from and to.');
          emit(ctx, { action: 'focus', path: rel, lines, text: params.text ?? '' });
          return say(`Pointed the person at ${rel} lines ${lines.from}–${lines.to}.`);
        case 'note': {
          if (!full || !lines || !params.text) throw new Error('note needs path, from, to and text.');
          const folder = slash(relative(ctx.cwd, dirname(full)));
          const note: Note = { id: `${Date.now().toString(36)}-${++seq}`, path: rel, lines, text: String(params.text), by: 'Pi' };
          notes.set(folder, [...(notes.get(folder) ?? []), note]);
          emit(ctx, { action: 'note', path: rel, note });
          return say('Left a margin note; the person may apply it or ignore it.');
        }
        case 'ask': {
          const options: string[] = Array.isArray(params.options) && params.options.length ? params.options.map(String) : ['Yes', 'No'];
          const choice = await ctx.ui.select(String(params.text ?? 'Which one?'), options, { signal });
          return say(choice === undefined ? 'The person did not answer.' : `The person chose: ${choice}`);
        }
        case 'pick': {
          const reply = await request(ctx, 'pick', { path: rel, text: params.text ?? '' }, signal);
          if (reply.error) throw new Error(reply.error);
          const p = reply.picked;
          return say(`The person pointed at <${p.tag}> "${p.text}": ${reply.path} lines ${reply.lines.from}–${reply.lines.to}.`, reply);
        }
        case 'look': {
          const reply = await request(ctx, 'look', { path: rel, width: Number(params.width ?? 0) }, signal);
          if (reply.error) throw new Error(reply.error);
          const picture = pictureOf(reply.image);
          if (!picture) throw new Error('The canvas panel could not take the picture (its preview had no size): ask the person to show the canvas, then look again.');
          return { content: [{ type: 'text' as const, text: `The page as the person sees it, ${reply.width} px wide:` }, { type: 'image' as const, ...picture }], details: { width: reply.width } };
        }
        case 'console': {
          const reply = await request(ctx, 'console', { path: rel }, signal);
          if (reply.error) throw new Error(reply.error);
          const logged: { level: string; text: string }[] = reply.lines ?? [];
          return say(logged.length ? logged.map(l => `[${l.level}] ${l.text}`).join('\n') : 'The console is empty: no errors, no logs.');
        }
        case 'checkpoint': {
          const root = full && canvasRootOf(ctx.cwd, full);
          if (!root || !existsSync(root)) throw new Error('checkpoint needs the path of a canvas file or folder.');
          const label = String(params.text ?? '').trim().slice(0, 80) || 'checkpoint';
          if (!snapshot(ctx.cwd, root, { by: 'model', label })) throw new Error('The canvas has no files to keep yet.');
          emit(ctx, { action: 'checkpoint', path: rel });
          return say(`Saved the canvas as "${label}": the person can go back to it from its timeline.`);
        }
        default:
          throw new Error(`Unknown canvas action: ${params.action}`);
      }
    },
  });

  // The scope lock: an anchored instruction may only change its lines.
  pi.on('tool_call', async (event: any, ctx: any) => {
    if (!lock || (event.toolName !== 'edit' && event.toolName !== 'write')) return undefined;
    if (inside(ctx.cwd, String(event.input?.path ?? '')) !== lock.full) return undefined;
    const why = `The person locked this turn to ${lock.path} lines ${lock.from}–${lock.to}: change only those lines, with edit.`;
    if (event.toolName === 'write') return { block: true, reason: why };
    const text = readFileSync(lock.full, 'utf8');
    const edits = Array.isArray(event.input.edits) ? event.input.edits : [event.input];
    for (const edit of edits) {
      const span = linesOfText(text, String(edit.oldText ?? edit.old_text ?? ''));
      if (span && (span.from < lock.from || span.to > lock.to)) return { block: true, reason: why };
    }
    return undefined;
  });
  // History around each run: the canvas as the person left it, before the
  // model's first change to it; the model's result when the run ends.
  const touched = new Map<string, string>();
  pi.on('tool_call', async (event: any, ctx: any) => {
    if (event.toolName !== 'edit' && event.toolName !== 'write') return undefined;
    const full = inside(ctx.cwd, String(event.input?.path ?? ''));
    const root = full && canvasRootOf(ctx.cwd, full);
    if (root && !touched.has(root)) {
      touched.set(root, ctx.cwd);
      if (existsSync(root)) snapshot(ctx.cwd, root, { by: 'you' });
    }
    return undefined;
  });
  pi.on('agent_end', () => {
    lock = null;
    nextTurnThinking(null);
    for (const [root, cwd] of touched) snapshot(cwd, root, { by: 'model', ...(asked && { message: asked.slice(0, 160) }) });
    touched.clear();
  });
}
