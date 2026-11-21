// Model router ("Auto" in the model picker): before a message goes, the
// local model for small asks and a cloud one for big changes (a refactor,
// many files, a context the local window cannot hold), while the day's cloud
// budget lasts. A local model that keeps failing (reviews that find problems,
// failing tests, restores) hands its turns to the cloud one. Everything is
// kept on this device (localStorage).
// ponytail: the weight is a keyword + size heuristic; ask the local model to
// grade the message if it guesses wrong too often.

export interface RouterModel { provider: string; id: string; name?: string; baseUrl?: string; input?: string[]; contextWindow?: number; cost?: { input?: number; output?: number } }
export type Weight = 'small' | 'big';
export interface Score { ok: number; bad: number }

const BIG_WORDS = /\b(refactor\w*|architect\w*|migrat\w*|rewrite|redesign\w*|restructur\w*|reestructur\w*|arquitectura|migra\w*|reescrib\w*|rediseñ\w*|whole (project|codebase|repo)|entire|every file|todo el (proyecto|repo|código)|todos los archivos)\b/i;
const BIG_TEXT = 1500;
const BIG_FILES = 20_000;
/** Below this success rate (with enough turns), the local model gives up big-ish work too. */
const TRUST = 0.5;
const SAMPLES = 5;

export const isLocal = (m: RouterModel) => (m.baseUrl ? /\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(m.baseUrl) : !m.cost?.input && !m.cost?.output);
export const keyOf = (m: RouterModel) => `${m.provider}/${m.id}`;

export function weigh({ text, files, images }: { text: string; files: number; images: number }): Weight {
  return text.length > BIG_TEXT || files > BIG_FILES || images > 2 || BIG_WORDS.test(text) ? 'big' : 'small';
}

const trusted = (s: Score | undefined) => !s || s.ok + s.bad < SAMPLES || s.ok / (s.ok + s.bad) >= TRUST;

/** The model for this message and why (an i18n key suffix). */
export function route({ models, current, cloud, weight, needed, images, spent, budget, scores }: {
  models: RouterModel[];
  current?: RouterModel;
  /** The cloud model the person likes (the last one picked by hand). */
  cloud?: string;
  weight: Weight;
  /** Tokens the context will hold after this message. */
  needed: number;
  images: boolean;
  spent: number;
  budget: number;
  scores: Record<string, Score>;
}): { model: RouterModel; why: 'small' | 'big' | 'window' | 'images' | 'budget' | 'untrusted' } | null {
  const fits = (m: RouterModel) => (!images || (m.input ?? ['text']).includes('image')) && (!m.contextWindow || needed < m.contextWindow * 0.9);
  const locals = models.filter(m => isLocal(m) && fits(m));
  const clouds = models.filter(m => !isLocal(m) && fits(m));
  const local = locals.find(m => current && keyOf(m) === keyOf(current)) ?? locals[0];
  const remote = clouds.find(m => keyOf(m) === cloud) ?? clouds[0];
  const canPay = spent < budget;
  if (!local) return remote ? { model: remote, why: images && models.some(isLocal) ? 'images' : 'window' } : null;
  if (!remote || !canPay) return { model: local, why: remote ? 'budget' : weight };
  if (weight === 'big') return { model: remote, why: 'big' };
  return trusted(scores[keyOf(local)]) ? { model: local, why: 'small' } : { model: remote, why: 'untrusted' };
}

const today = () => new Date().toISOString().slice(0, 10);
const read = <T,>(key: string, fallback: T): T => { try { return { ...fallback, ...JSON.parse(localStorage.getItem(key) ?? '{}') }; } catch { return fallback; } };
const write = (key: string, value: unknown) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage off: this visit only */ } };

export const ROUTER_KEY = 'vesper.router';
export interface RouterPrefs { on: boolean; budget: number; cloud?: string }
export const prefs = (): RouterPrefs => read(ROUTER_KEY, { on: false, budget: 1 });
export const savePrefs = (next: Partial<RouterPrefs>) => write(ROUTER_KEY, { ...prefs(), ...next });

/** The cloud money spent today on this device ($), from each turn's usage. */
export const spentToday = () => { const s = read('vesper.router.spent', { day: today(), total: 0 }); return s.day === today() ? s.total : 0; };
export const addSpent = (usd: number) => { if (usd > 0) write('vesper.router.spent', { day: today(), total: spentToday() + usd }); };

export const scores = () => read<Record<string, Score>>('vesper.router.scores', {});
export function score(model: string, ok: boolean) {
  const all = scores();
  const s = all[model] ?? { ok: 0, bad: 0 };
  write('vesper.router.scores', { ...all, [model]: ok ? { ...s, ok: s.ok + 1 } : { ...s, bad: s.bad + 1 } });
}

/** What the last turn cost ($): its assistant messages' usage. */
export function turnCost(messages: { role: string; usage?: { cost?: { total?: number } } }[]): number {
  const last = messages.map(m => m.role).lastIndexOf('user');
  return messages.slice(last + 1).reduce((n, m) => n + (m.role === 'assistant' ? m.usage?.cost?.total ?? 0 : 0), 0);
}
