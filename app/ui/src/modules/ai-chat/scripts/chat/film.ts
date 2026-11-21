// Session recorder: a conversation replayed as a film. Each message, thought,
// tool call and result becomes a frame at the moment it happened, each turn
// ends on what it changed in the files (a checkpoint diff); the pauses are
// squeezed so a long session plays in minutes, at 1×, 4× or 16×. The export
// is one HTML file with its player inside: it opens anywhere, offline.

export type FrameKind = 'user' | 'text' | 'thinking' | 'tool' | 'result' | 'diff';
export interface Frame { at: number; kind: FrameKind; title?: string; body: string; error?: boolean }

type Block = { type: string; text?: string; thinking?: string; id?: string; name?: string; arguments?: unknown };
type FilmMessage = { role: string; content: string | Block[]; timestamp?: number; entryId?: string; toolCallId?: string; toolName?: string; isError?: boolean };

/** A long result is cut: the film shows what happened, not every byte. */
const BODY_MAX = 2400;
/** No pause in the film is longer than this (ms, before the speed). */
export const MAX_GAP = 2500;

const cut = (text: string) => (text.length > BODY_MAX ? `${text.slice(0, BODY_MAX)}\n…` : text);
const textOf = (content: FilmMessage['content']) =>
  typeof content === 'string' ? content : content.flatMap(b => (b.type === 'text' && b.text ? [b.text] : b.type === 'image' ? ['[image]'] : [])).join('\n');

/** `diffs`: by the person's message (entry id), what that turn changed. */
export function frames(messages: FilmMessage[], diffs: Map<string, string> = new Map()): Frame[] {
  const out: Frame[] = [];
  const toolNames = new Map<string, string>();
  let last = 0;
  let turn: string | undefined;
  const closeTurn = () => {
    const diff = turn && diffs.get(turn);
    if (diff?.trim()) out.push({ at: last + 1, kind: 'diff', body: diff });
    turn = undefined;
  };
  for (const m of messages) {
    const at = Math.max(last, m.timestamp ?? last);
    if (m.role === 'user') {
      closeTurn();
      turn = m.entryId;
      out.push({ at, kind: 'user', body: textOf(m.content) });
    } else if (m.role === 'assistant' && Array.isArray(m.content)) {
      for (const b of m.content) {
        if (b.type === 'text' && b.text?.trim()) out.push({ at, kind: 'text', body: b.text });
        else if (b.type === 'thinking' && b.thinking?.trim()) out.push({ at, kind: 'thinking', body: cut(b.thinking) });
        else if (b.type === 'toolCall') {
          toolNames.set(b.id ?? '', b.name ?? 'tool');
          out.push({ at, kind: 'tool', title: b.name, body: cut(JSON.stringify(b.arguments ?? {}, null, 2)) });
        }
      }
    } else if (m.role === 'assistant') {
      out.push({ at, kind: 'text', body: textOf(m.content) });
    } else if (m.role === 'toolResult') {
      out.push({ at, kind: 'result', title: m.toolName ?? toolNames.get(m.toolCallId ?? ''), body: cut(textOf(m.content)), error: m.isError });
    }
    last = at;
  }
  closeTurn();
  return out;
}

/** When each frame shows in the film (ms from its start): real time with the pauses squeezed. */
export function timeline(list: Frame[], maxGap = MAX_GAP): number[] {
  let clock = 0;
  return list.map((f, i) => (clock += i ? Math.min(Math.max(0, f.at - list[i - 1].at), maxGap) : 0));
}

const escape = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** The film as one HTML file: the frames as data, a small player to watch them. */
export function filmHtml(title: string, list: Frame[]): string {
  const data = JSON.stringify({ frames: list, times: timeline(list) }).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)} · film</title>
<style>
:root { color-scheme: dark; --bg: #0f1117; --card: #171a23; --line: #2a2f3d; --text: #e6e6ef; --muted: #8b90a3; --accent: #a78bfa; --add: #3fb950; --del: #f85149; }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--text); font: 14px/1.55 system-ui, sans-serif; }
header { position: sticky; top: 0; z-index: 1; display: flex; flex-wrap: wrap; gap: 10px; align-items: center; padding: 10px 16px; background: color-mix(in srgb, var(--bg) 92%, transparent); border-bottom: 1px solid var(--line); backdrop-filter: blur(6px); }
header h1 { font-size: 15px; margin: 0 8px 0 0; }
button, select { background: var(--card); color: var(--text); border: 1px solid var(--line); border-radius: 6px; padding: 4px 10px; font: inherit; cursor: pointer; }
input[type=range] { flex: 1; min-width: 160px; accent-color: var(--accent); }
#clock { color: var(--muted); font-variant-numeric: tabular-nums; }
main { max-width: 860px; margin: 0 auto; padding: 16px; display: flex; flex-direction: column; gap: 10px; }
.f { background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 10px 14px; white-space: pre-wrap; word-break: break-word; animation: in .25s ease-out; }
.f[hidden] { display: none; }
.user { border-color: var(--accent); align-self: flex-end; max-width: 85%; }
.thinking { color: var(--muted); font-style: italic; }
.tool, .result, .diff { font: 12px/1.5 ui-monospace, monospace; }
.tool b, .result b { color: var(--accent); }
.result.error { border-color: var(--del); }
.diff .add { color: var(--add); } .diff .del { color: var(--del); } .diff .hunk { color: var(--accent); }
.label { display: block; font: 11px system-ui; color: var(--muted); text-transform: uppercase; letter-spacing: .06em; margin-bottom: 4px; }
@keyframes in { from { opacity: 0; transform: translateY(6px); } }
@media (prefers-reduced-motion: reduce) { .f { animation: none; } }
</style></head><body>
<header><h1>${escape(title)}</h1>
<button id="play">▶</button>
<select id="speed"><option value="1">1×</option><option value="4" selected>4×</option><option value="16">16×</option></select>
<input id="seek" type="range" min="0" value="0"><span id="clock"></span></header>
<main id="film"></main>
<script id="data" type="application/json">${data}</script>
<script>
const { frames, times } = JSON.parse(document.getElementById('data').textContent);
const film = document.getElementById('film'), seek = document.getElementById('seek'), play = document.getElementById('play'), speed = document.getElementById('speed'), clock = document.getElementById('clock');
const end = times.length ? times[times.length - 1] + 1500 : 0;
seek.max = end;
const LABEL = { user: 'You', text: 'Assistant', thinking: 'Thinking', tool: 'Tool', result: 'Result', diff: 'Files changed' };
const els = frames.map(f => {
  const el = document.createElement('div');
  el.className = 'f ' + f.kind + (f.error ? ' error' : '');
  const label = document.createElement('span');
  label.className = 'label';
  label.textContent = LABEL[f.kind] + (f.title ? ' · ' + f.title : '');
  el.append(label);
  if (f.kind === 'diff') for (const line of f.body.split('\\n')) {
    const row = document.createElement('div');
    row.className = /^\\+(?!\\+\\+)/.test(line) ? 'add' : /^-(?!--)/.test(line) ? 'del' : /^@@/.test(line) ? 'hunk' : '';
    row.textContent = line;
    el.append(row);
  } else el.append(f.body);
  el.hidden = true;
  film.append(el);
  return el;
});
let now = 0, running = false, last = 0;
const fmt = ms => { const s = Math.floor(ms / 1000); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
function show(t, follow) {
  now = Math.max(0, Math.min(end, t));
  let newest = null;
  els.forEach((el, i) => { const on = times[i] <= now; if (on && el.hidden) newest = el; el.hidden = !on; });
  seek.value = now;
  clock.textContent = fmt(now) + ' / ' + fmt(end);
  if (follow && newest) newest.scrollIntoView({ block: 'end', behavior: 'smooth' });
}
function tick(stamp) {
  if (!running) return;
  now += (stamp - last) * Number(speed.value);
  last = stamp;
  show(now, true);
  if (now >= end) { running = false; play.textContent = '▶'; return; }
  requestAnimationFrame(tick);
}
play.onclick = () => {
  running = !running;
  play.textContent = running ? '❚❚' : '▶';
  if (running) { if (now >= end) show(0); last = performance.now(); requestAnimationFrame(tick); }
};
seek.oninput = () => show(Number(seek.value), false);
addEventListener('keydown', e => { if (e.key === ' ') { e.preventDefault(); play.click(); } });
show(0);
</script></body></html>
`;
}
