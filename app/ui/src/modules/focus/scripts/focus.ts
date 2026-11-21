// Focus (the ADHD tab; "TDAH" is its provisional name): one thing now, a
// short list of what comes next, a parking lot for the ideas that show up
// mid-task, a sprint clock and today's wins. Built on productivity's tasks
// and clips (the parked ideas are clips tagged `idea`): no store of its own,
// live on every device like them. Ideas for the tab: docs/FOCUS.md.
import type { Clip, Task } from '../../productivity/scripts/productivity';

export const IDEA_TAG = 'idea';
/** A finished task's soft landing (what was done, what is left) is a clip with this tag. */
export const LOG_TAG = 'log';
/** Where this device keeps the running sprint ({ endsAt, minutes }): Focus writes it, the footer's disc reads it. */
export const SPRINT_KEY = 'vesper.focus.sprint';
/** How many of the next tasks show at once: more is a wall, not a list. */
export const NEXT_SHOWN = 3;
export const SPRINTS = [15, 25, 45] as const;
const RANK = { high: 0, normal: 1, low: 2 } as const;

/** The one task being done (the latest touched, if several say so). */
export const current = (tasks: Task[]) => tasks.filter(t => t.status === 'doing').sort((a, b) => b.updated_at - a.updated_at)[0] ?? null;

/** What comes after: open tasks, the most important first, then the ones waiting longest. */
export const upcoming = (tasks: Task[]) =>
  tasks.filter(t => t.status === 'open').sort((a, b) => RANK[a.priority] - RANK[b.priority] || a.updated_at - b.updated_at);

/** The parked ideas, newest first. */
export const parked = (clips: Clip[]) => clips.filter(c => c.tags.includes(IDEA_TAG)).sort((a, b) => b.created_at - a.created_at);

/** Done since this morning's midnight (local time). */
export function doneToday(tasks: Task[], now = Date.now()): Task[] {
  const morning = new Date(now);
  morning.setHours(0, 0, 0, 0);
  return tasks.filter(t => t.status === 'done' && t.updated_at >= morning.getTime());
}

const DAY = 86_400_000;
const midnight = (ms: number) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };

/** Done tasks per day, the last `days` days (oldest first): the heat map. */
export function heat(tasks: Task[], days = 84, now = Date.now()): { day: number; count: number }[] {
  const today = midnight(now);
  const out = Array.from({ length: days }, (_, i) => ({ day: today - (days - 1 - i) * DAY, count: 0 }));
  for (const t of tasks) {
    if (t.status !== 'done') continue;
    const at = out.findIndex(d => d.day === midnight(t.updated_at));
    if (at >= 0) out[at].count += 1;
  }
  return out;
}

/** Days in a row with at least one win, up to today (a day not yet won today keeps yesterday's streak). */
export function streak(tasks: Task[], now = Date.now()): number {
  const won = new Set(tasks.filter(t => t.status === 'done').map(t => midnight(t.updated_at)));
  let day = midnight(now);
  if (!won.has(day)) day -= DAY;
  let n = 0;
  while (won.has(day)) { n += 1; day -= DAY; }
  return n;
}

/** Low energy: the small, low-stakes ones first. */
export const forEnergy = (tasks: Task[], energy: 'high' | 'low') =>
  (energy === 'low' ? [...tasks].sort((a, b) => RANK[b.priority] - RANK[a.priority] || a.title.length - b.title.length) : tasks);

/** Sprints in a row: one that started within 10 min of the last one's end continues the run. */
export const nextRun = (run: { count: number; lastEnd: number } | null, startedAt: number, endedAt: number) =>
  ({ count: run && startedAt - run.lastEnd <= 10 * 60_000 ? run.count + 1 : 1, lastEnd: endedAt });
/** Three in a row: time for water and a look far away. */
export const HYPERFOCUS = 3;

/** A sprint's time left (ms), none when no sprint runs. */
export const left = (endsAt: number | null, now = Date.now()) => (endsAt === null ? null : Math.max(0, endsAt - now));

/** 83_000 → "1:23". */
export function clock(ms: number): string {
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Body doubling: during a sprint a gentle check-in every this long ("still on X?"). */
export const CHECK_IN_MS = 10 * 60_000;
export const checkInDue = (since: number, now = Date.now()) => now - since >= CHECK_IN_MS;

/** Tab-hopping mirror: this many tab switches within the window, during a sprint, earn a kind note. */
export const HOPS = 5;
export const HOP_WINDOW = 2 * 60_000;
export function hops(times: number[], now = Date.now()): { times: number[]; hopping: boolean } {
  const recent = times.filter(at => now - at <= HOP_WINDOW);
  return { times: recent, hopping: recent.length >= HOPS };
}

/** Estimated vs real: how much longer (or shorter) tasks take than guessed — the
 *  median of real / estimate over the last ones; null until there are three. */
export function timeFactor(history: { estimate: number; real: number }[]): number | null {
  const ratios = history.filter(h => h.estimate > 0 && h.real > 0).slice(-20).map(h => h.real / h.estimate).sort((a, b) => a - b);
  if (ratios.length < 3) return null;
  const mid = ratios.length >> 1;
  return ratios.length % 2 ? ratios[mid] : (ratios[mid - 1] + ratios[mid]) / 2;
}

/** Pick up where you left: back after this long away from a task, a welcome with it. */
export const AWAY_MS = 15 * 60_000;
export const welcomeBack = (left: { at: number } | null, sprinting: boolean, now = Date.now()) => !!left && !sprinting && now - left.at >= AWAY_MS;

/** Say it to Pi: during a sprint, each chat's first message says what the person is on (once per sprint and chat). */
export function sprintNote(chatId: string, now = Date.now()): string | null {
  try {
    const sprint = JSON.parse(localStorage.getItem(SPRINT_KEY) ?? 'null');
    if (!sprint?.task || sprint.endsAt <= now) return null;
    const key = `vesper.focus.told.${sprint.endsAt}`;
    const told: string[] = JSON.parse(sessionStorage.getItem(key) ?? '[]');
    if (told.includes(chatId)) return null;
    sessionStorage.setItem(key, JSON.stringify([...told, chatId]));
    return sprint.task;
  } catch { return null; }
}

/** Tasks from captures: what the browser extension caught lately and no task comes from yet, newest first. */
export const CAPTURE_DAYS = 3;
export function fromCaptures<C extends { id: string; created_at: number }>(captures: C[], tasks: { capture_id: string | null }[], now = Date.now(), max = 3): C[] {
  const taken = new Set(tasks.map(t => t.capture_id).filter(Boolean));
  return captures.filter(c => !taken.has(c.id) && now - c.created_at <= CAPTURE_DAYS * DAY).sort((a, b) => b.created_at - a.created_at).slice(0, max);
}

/** Unlockables: finished sprints (this device) open new looks for the sprint's disc. */
export const SPRINTS_DONE_KEY = 'vesper.focus.sprints_done';
export const DISC_KEY = 'vesper.focus.disc';
export const LOOKS = [{ look: 'classic', at: 0 }, { look: 'ring', at: 5 }, { look: 'comet', at: 15 }, { look: 'aurora', at: 30 }] as const;
export type Look = (typeof LOOKS)[number]['look'];
export const unlocked = (done: number) => LOOKS.filter(l => done >= l.at).map(l => l.look);
export const nextUnlock = (done: number) => LOOKS.find(l => done < l.at) ?? null;

/** Multifocus: which lane each task belongs to (this device); a task nobody placed is the main lane's. */
export const LANE_TASKS_KEY = 'vesper.lane.tasks';
export const inLane = <T extends { id: string }>(tasks: T[], placed: Record<string, string>, lane: string, main = 'main') =>
  tasks.filter(t => (placed[t.id] ?? main) === lane);
