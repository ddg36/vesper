// Legacy full-workspace snapshots remain linked to messages. New automatic
// checkpoints belong only to edit/write tools and their recorded files.

export interface Checkpoint { id: string; at: number; label: string }
/** A file a restore touches: `A` created since (removed), `M` changed (back as it was), `D` deleted since (back). */
export interface Change { status: string; path: string }

/** A checkpoint is taken a moment before Pi stamps the message. */
const SLACK_MS = 2000;
/** A restore's own snapshot (to undo it) belongs to no message. */
const RESTORE_LABEL = 'before restoring';
/** One file saved just before a tool changed it: `tool <tool call id> <path>`. */
const TOOL = /^tool (\S+) (.+)$/;

export function checkpointsOf(messages: { entryId?: string; timestamp?: number }[], checkpoints: Checkpoint[]): Map<string, Checkpoint> {
  const taken = checkpoints.filter(c => !c.label.startsWith(RESTORE_LABEL) && !TOOL.test(c.label)).sort((a, b) => a.at - b.at);
  const mine = new Map<string, Checkpoint>();
  const used = new Set<string>();
  let since = -Infinity;
  for (const m of messages) {
    if (!m.entryId || !m.timestamp) continue;
    const found = taken.filter(c => !used.has(c.id) && c.at > since && c.at <= m.timestamp! + SLACK_MS).pop();
    if (found) { mine.set(m.entryId, found); used.add(found.id); }
    since = m.timestamp;
  }
  return mine;
}

/** The person's last message, when the turn after it changed files (an edit / write): what a review looks at. */
export function editedTurn(messages: { role: string; entryId?: string; content?: unknown }[]): string | null {
  const last = messages.map(m => m.role).lastIndexOf('user');
  if (last < 0 || !messages[last].entryId) return null;
  const edited = messages.slice(last + 1).some(m => m.role === 'assistant' && Array.isArray(m.content)
    && m.content.some((b: any) => b?.type === 'toolCall' && (b.name === 'edit' || b.name === 'write')));
  return edited ? messages[last].entryId! : null;
}

/** Mutating calls in the last user turn, in execution order. No file
 * history is requested for ordinary conversation or read-only tools. */
export function editedToolIds(messages: { role: string; content?: unknown }[]): string[] {
  const last = messages.map(m => m.role).lastIndexOf('user');
  if (last < 0) return [];
  return messages.slice(last + 1).flatMap(m => m.role === 'assistant' && Array.isArray(m.content)
    ? m.content.filter((b: any) => b?.type === 'toolCall' && (b.name === 'edit' || b.name === 'write') && typeof b.id === 'string').map((b: any) => b.id)
    : []);
}

/** Use the earliest saved state of each touched file; a file may be edited repeatedly. */
export function reviewCheckpoints(ids: string[], checkpoints: Checkpoint[]): string[] {
  const all = toolCheckpoints(checkpoints);
  const seen = new Set<string>();
  return ids.flatMap(id => {
    const tool = all.get(id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80));
    if (!tool || seen.has(tool.path)) return [];
    seen.add(tool.path);
    return [tool.checkpoint.id];
  });
}

/** What a checkpoint was taken for, for a timeline: before a message (its words), a tool's file, or a restore. */
export function momentOf(c: Checkpoint): { kind: 'message' | 'tool' | 'restore'; text: string } {
  const tool = TOOL.exec(c.label);
  if (tool) return { kind: 'tool', text: tool[2] };
  if (c.label.startsWith(RESTORE_LABEL)) return { kind: 'restore', text: '' };
  return { kind: 'message', text: c.label };
}

/** Each edit / write tool call → its file saved just before it ran. */
export function toolCheckpoints(checkpoints: Checkpoint[]): Map<string, { checkpoint: Checkpoint; path: string }> {
  const out = new Map<string, { checkpoint: Checkpoint; path: string }>();
  for (const c of checkpoints) {
    const m = TOOL.exec(c.label);
    if (m && !out.has(m[1])) out.set(m[1], { checkpoint: c, path: m[2] });
  }
  return out;
}

/** A git diff for people: each file under a `── path` line, its hunks and
 *  lines as they are; git's own headers (index, ---/+++, modes) left out. */
export function readableDiff(diff: string): string {
  return diff.split('\n').flatMap(line => {
    const file = /^diff --git a\/(.+) b\//.exec(line);
    if (file) return [`── ${file[1]}`];
    if (/^(index |--- |\+\+\+ |new file mode|deleted file mode|old mode|new mode|similarity|Binary files)/.test(line)) return /^Binary files/.test(line) ? ['(binary file)'] : [];
    return [line];
  }).join('\n').trim();
}

export interface Hunk { header: string; lines: string[] }
export interface DiffFile { path: string; binary: boolean; hunks: Hunk[] }

/** A git diff by file and hunk (the order the backend picks hunks by). */
export function parseDiff(diff: string): DiffFile[] {
  const files: DiffFile[] = [];
  for (const line of diff.split('\n')) {
    const file = /^diff --git a\/(.+) b\//.exec(line);
    const last = files[files.length - 1];
    if (file) files.push({ path: file[1], binary: false, hunks: [] });
    else if (!last) continue;
    else if (line.startsWith('Binary files')) last.binary = true;
    else if (line.startsWith('@@')) last.hunks.push({ header: line, lines: [] });
    else if (last.hunks.length && !line.startsWith('\\')) last.hunks[last.hunks.length - 1].lines.push(line);
  }
  return files;
}

/** A hunk's rows side by side: what the file has now (left) and what comes back (right). */
export function sideBySide(hunk: Hunk): { now?: string; then?: string; kind: 'same' | 'change' }[] {
  const rows: { now?: string; then?: string; kind: 'same' | 'change' }[] = [];
  let gone: string[] = [], back: string[] = [];
  const settle = () => {
    for (let i = 0; i < Math.max(gone.length, back.length); i++) rows.push({ now: gone[i], then: back[i], kind: 'change' });
    gone = []; back = [];
  };
  for (const line of hunk.lines) {
    if (line.startsWith('-')) gone.push(line.slice(1));
    else if (line.startsWith('+')) back.push(line.slice(1));
    else { settle(); if (line !== '' || rows.length) rows.push({ now: line.slice(1), then: line.slice(1), kind: 'same' }); }
  }
  settle();
  while (rows.length && rows[rows.length - 1].kind === 'same' && rows[rows.length - 1].now === '') rows.pop();
  return rows;
}

/** How many files a restore creates back, changes back and removes. */
export const tally = (changes: Change[]) => ({
  removed: changes.filter(c => c.status === 'A').length,
  changed: changes.filter(c => c.status === 'M').length,
  returned: changes.filter(c => c.status === 'D').length,
});
