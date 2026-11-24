// Mission Control (the chat grid): an objective split into steps, each for
// one of the open chats. A step goes to its chat as a message; when that
// chat's turn ends, what it answered becomes the step's result. Pure: tested
// in missions.test.ts (the hook that talks to the server is useMissions.ts).

export type StepStatus = 'todo' | 'doing' | 'done' | 'blocked';
export interface Step { id: string; title: string; chat_id: string | null; status: StepStatus; result: string }
export type PlanStatus = 'idle' | 'queued' | 'running' | 'ready' | 'blocked';
export interface Mission {
  id: string; title: string; objective: string; steps: Step[]; updated_at: number;
  plan_status: PlanStatus; plan_result: string; plan_model: string; auto_plan: boolean;
}

export const STATUSES: StepStatus[] = ['todo', 'doing', 'done', 'blocked'];
export const newStep = (): Step => ({ id: `s-${Math.random().toString(36).slice(2, 10)}`, title: '', chat_id: null, status: 'todo', result: '' });

export function progress(steps: Step[]) {
  const done = steps.filter(s => s.status === 'done').length;
  return { done, total: steps.length, pct: steps.length ? Math.round((100 * done) / steps.length) : 0 };
}

/** A message's words: its text blocks (thinking and tool calls left out). */
export function messageText(content: string | { type: string; text?: string }[]): string {
  return typeof content === 'string' ? content : content.filter(b => b.type === 'text').map(b => b.text ?? '').join('\n');
}

/** What a finished turn reports for its step: its last `RESULT:` line (the
 *  prompt asks for one), else the start of the answer. */
export function resultOf(text: string, max = 280): string {
  const said = [...text.matchAll(/^\s*\**\s*(?:RESULT|RESULTADO)\s*\**\s*:\s*\**\s*(.+)$/gim)].pop()?.[1];
  const out = (said ?? text).replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
  return out.length > max ? `${out.slice(0, max - 1)}…` : out;
}

/** Steps being worked on by different chats that share a folder: two writers
 *  in one place step on each other (Forge's lesson), so the grid warns. */
export function sharedFolders(steps: Step[], folderOf: (chatId: string) => string | null): { folder: string; chats: string[] }[] {
  const by = new Map<string, Set<string>>();
  for (const s of steps) {
    const folder = s.status === 'doing' && s.chat_id ? folderOf(s.chat_id) : null;
    if (folder) by.set(folder, (by.get(folder) ?? new Set()).add(s.chat_id!));
  }
  return [...by].filter(([, chats]) => chats.size > 1).map(([folder, chats]) => ({ folder, chats: [...chats] }));
}

/** An agent team: one step per role, in this order, each for one of the open chats (in turn when fewer). */
export const ROLES = ['architect', 'builder', 'reviewer', 'tester'] as const;
export type Role = (typeof ROLES)[number];
export function teamSteps(chatIds: string[], brief: (role: Role) => string): Step[] {
  return ROLES.map((role, i) => ({ ...newStep(), title: brief(role), chat_id: chatIds.length ? chatIds[i % chatIds.length] : null }));
}

/** On autopilot, the step to hand out next: the first one to do, once nobody is working or stuck. */
export function nextStep(steps: Step[]): Step | null {
  if (steps.some(s => s.status === 'doing' || s.status === 'blocked')) return null;
  return steps.find(s => s.status === 'todo' && s.chat_id && s.title.trim()) ?? null;
}

/** What the earlier steps came to, for the one about to start. */
export function soFar(steps: Step[], step: Step): string {
  return steps.slice(0, steps.indexOf(step)).filter(s => s.status === 'done' && s.result).map(s => `- ${s.title.split(':')[0]}: ${s.result}`).join('\n');
}
